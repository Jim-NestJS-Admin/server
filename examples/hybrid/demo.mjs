import assert from 'node:assert/strict';
import { inventoryHost } from './host.mjs';
import { localInventory } from './inventory.mjs';
import { remoteInventory } from './remote.mjs';

const host = inventoryHost();
try {
  console.log('单体 · 宿主 PID', process.pid, await host.read('alpha'));
  await assert.rejects(host.read('beta'), /未启用库存/);
  host.toggle('beta', 'inventory', true);
  host.toggle('beta', 'replenishment', true);
  console.log('乙租户需要补货', await host.needsRestock('beta'));
  assert.throws(() => host.toggle('alpha', 'inventory', false), /补货依赖库存/);
  host.toggle('alpha', 'replenishment', false);
  host.toggle('alpha', 'inventory', false);
  await assert.rejects(host.read('alpha'), /未启用库存/);
  console.log('甲租户停用库存，乙租户仍可读', await host.read('beta'));

  for (const revision of [1, 2]) {
    await host.switchTo(async () => {
      const service = await remoteInventory(revision);
      console.log('独立库存服务 PID', service.pid);
      return service;
    });
    console.log('切换完成', await host.read('beta'));
  }
  await assert.rejects(
    host.switchTo(() => ({ ...localInventory(1), read: async () => null })),
    /库存响应不符合约定/,
  );
  console.log(
    '候选服务未通过检查，仍使用版本',
    (await host.read('beta')).revision,
  );
  await host.switchTo(() => localInventory(1));
  console.log('回到单体 · 宿主 PID', process.pid, await host.read('beta'));
} finally {
  await host.close();
}
