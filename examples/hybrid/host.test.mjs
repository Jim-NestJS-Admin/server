import assert from 'node:assert/strict';
import test from 'node:test';
import { inventoryHost } from './host.mjs';
import { localInventory } from './inventory.mjs';
import { remoteInventory } from './remote.mjs';

test('停用后快速恢复仍拒绝旧请求，其他租户在途结果可用', async (t) => {
  const host = inventoryHost();
  t.after(() => host.close());
  host.toggle('beta', 'inventory', true);
  const beta = host.read('beta');
  const alpha = host.read('alpha');
  host.toggle('beta', 'inventory', false);
  host.toggle('beta', 'inventory', true);
  await assert.rejects(beta, /租户配置已变化/);
  assert.equal((await alpha).quantity, 12);
  assert.equal((await host.read('beta')).quantity, 2);
});

test('上线后发生错误时拒绝返回其他租户的数据，可显式回退', async (t) => {
  const host = inventoryHost();
  t.after(() => host.close());
  const candidate = localInventory(2);
  await host.switchTo(() => candidate);
  candidate.read = () => localInventory(2).read('beta');
  await assert.rejects(host.read('alpha'), /库存响应不符合约定/);
  await host.switchTo(() => localInventory(1));
  assert.equal((await host.read('alpha')).revision, 1);
});

test('开关按租户隔离，拒绝依赖冲突并保留原状态', async (t) => {
  const host = inventoryHost();
  t.after(() => host.close());
  await assert.rejects(host.read('beta'), /未启用库存/);
  await assert.rejects(host.read('unknown'), /未知测试租户/);
  assert.throws(() => host.toggle('alpha', 'inventory', false), /补货依赖库存/);
  assert.throws(
    () => host.toggle('beta', 'replenishment', true),
    /补货依赖库存/,
  );
  assert.equal(await host.needsRestock('alpha'), false);
  host.toggle('beta', 'inventory', true);
  host.toggle('beta', 'replenishment', true);
  assert.equal(await host.needsRestock('beta'), true);
  host.toggle('alpha', 'replenishment', false);
  host.toggle('alpha', 'inventory', false);
  await assert.rejects(host.read('alpha'), /未启用库存/);
  assert.equal((await host.read('beta')).quantity, 2);
  host.toggle('alpha', 'inventory', true);
  assert.equal((await host.read('alpha')).quantity, 12);
  await assert.rejects(host.needsRestock('alpha'), /未启用补货/);
});

test('回环独立进程与单体读数一致，切换和回退保留租户配置', async (t) => {
  const host = inventoryHost();
  t.after(() => host.close());
  const local = await host.read('alpha');
  await host.switchTo(() => remoteInventory(1));
  assert.deepEqual(await host.read('alpha'), local);
  await host.switchTo(() => remoteInventory(2));
  assert.deepEqual(await host.read('alpha'), {
    ...local,
    revision: 2,
    lowStock: false,
  });
  await assert.rejects(host.read('beta'), /未启用库存/);
  await host.switchTo(() => localInventory(1));
  assert.deepEqual(await host.read('alpha'), local);
  await host.close();
  await assert.rejects(host.read('alpha'), /宿主已停止/);
});

test('候选版本启动失败或返回错误租户时拒绝切换并释放候选', async (t) => {
  const host = inventoryHost();
  t.after(() => host.close());
  let disposed = false;
  await assert.rejects(
    host.switchTo(() => remoteInventory(9)),
    /未知库存版本/,
  );
  await assert.rejects(
    host.switchTo(async () => {
      const candidate = await remoteInventory(2);
      return {
        ...candidate,
        read: () => candidate.read('alpha'),
        async close() {
          await candidate.close();
          disposed = true;
        },
      };
    }),
    /库存响应不符合约定/,
  );
  assert.equal(disposed, true);
  assert.equal((await host.read('alpha')).revision, 1);
});

test('切换后新请求走新版，旧请求完成前保留旧实例并拒绝重入', async (t) => {
  const host = inventoryHost();
  t.after(() => host.close());
  const hold = Promise.withResolvers();
  const old = localInventory(1);
  let closed = false;
  const delayed = {
    ...old,
    close: async () => {
      closed = true;
    },
  };
  await host.switchTo(() => delayed);
  // 在候选探针完成后精确阻塞一次旧请求，不依赖网络延迟。
  delayed.read = async (tenant) => {
    if (tenant === 'alpha') await hold.promise;
    return old.read(tenant);
  };
  const started = host.read('alpha');
  const switching = host.switchTo(() => localInventory(2));
  try {
    await new Promise((resolve) => setImmediate(resolve));
    host.toggle('beta', 'inventory', true);
    assert.equal((await host.read('beta')).revision, 2);
    assert.equal(closed, false);
    await assert.rejects(
      host.switchTo(() => localInventory()),
      /当前无法切换/,
    );
  } finally {
    hold.resolve();
    await switching;
  }
  assert.equal((await started).revision, 1);
  assert.equal(closed, true);
});
