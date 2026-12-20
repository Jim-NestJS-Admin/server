import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { createServer, connect } from 'node:net';
import { once } from 'node:events';
import { submitBook, checkBook } from './runtime-load.mjs';

export async function upgrade({ launch, stop, call, login }) {
  const previous = await launch('api', {}, true);
  const user = await login(previous, previous);
  const png = Buffer.from(
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
    'base64',
  );
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'migration.png');
  const { id } = await call(previous, 'file/asset/upload', user, form);
  const verify = async (node) => {
    await call(node, 'session/profile', user);
    assert.deepEqual(
      await call(node, 'file/asset/download', user, { id }),
      png,
    );
  };
  const current = await launch('api');
  await verify(current);
  const pending = await submitBook(call, [previous, current], user);
  await stop(previous.child);
  const consumer = await launch('worker');
  await checkBook(call, current, user, pending);
  await stop(consumer.child);
  const rollback = await submitBook(call, [current], user);
  const fallback = await launch('all', {}, true);
  const start = performance.now();
  await verify(fallback);
  await current.message('drain');
  await stop(current.child);
  await checkBook(call, fallback, user, rollback);
  await checkBook(call, fallback, user, pending);
  console.log(
    '旧版、混跑、候选版和旧版单机回退通过，旧版就绪后至结果核对完成 ms',
    Math.round(performance.now() - start),
  );
}

// 将两个 API 与消费者到同一依赖的连接一起隔离，不影响测试进程的回读连接。
async function gate(port) {
  let down = false;
  const sockets = new Set();
  const proxy = createServer((client) => {
    if (down) return client.destroy();
    const target = connect(Number(port), '127.0.0.1');
    sockets.add(client);
    const close = () => {
      sockets.delete(client);
      client.destroy();
      target.destroy();
    };
    for (const socket of [client, target]) {
      socket.on('error', close);
      socket.once('close', close);
    }
    client.pipe(target).pipe(client);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  const block = () => {
    down = true;
    for (const client of sockets) client.destroy();
  };
  return {
    port: String(proxy.address().port),
    block,
    open: () => {
      down = false;
    },
    close: () => {
      block();
      proxy.close();
    },
  };
}

export async function outage({ launch, stop, call, login }) {
  const sql = await gate(process.env.DB_PORT);
  const redis = await gate(process.env.REDIS_PORT);
  const env = { DB_PORT: sql.port, REDIS_PORT: redis.port };
  const peers = [];
  try {
    const [a, b, w] = await Promise.all(
      ['api', 'api', 'worker'].map(async (role) => {
        const node = await launch(role, env);
        peers.push(node);
        return node;
      }),
    );
    const health = async (peer) => {
      const res = await fetch(new URL('/health', peer.url), {
        signal: AbortSignal.timeout(6000),
      });
      await res.arrayBuffer();
      return res.status;
    };
    for (const [name, dependency] of [
      ['MySQL', sql],
      ['Redis', redis],
    ]) {
      const admin = await login(a, b);
      const book = await submitBook(call, [a, b], admin);
      dependency.block();
      await sleep(500);
      assert.deepEqual(await Promise.all([health(a), health(b)]), [503, 503]);
      if (name === 'Redis')
        await call(b, 'session/profile', admin, undefined, 503);
      const start = performance.now();
      dependency.open();
      for (let i = 0; i < 100; i++) {
        await sleep(150);
        if ((await health(a)) === 200 && (await health(b)) === 200) break;
      }
      assert.equal(await health(b), 200);
      const ready = Math.round(performance.now() - start);
      await call(a, 'session/profile', admin);
      await checkBook(call, b, admin, book);
      await call(a, 'auth/logout', admin, {});
      await call(b, 'session/profile', admin, undefined, 401);
      assert.equal(w.child.exitCode, null);
      console.log(
        name,
        '双节点恢复 ms',
        ready,
        '回读和注销完成 ms',
        Math.round(performance.now() - start),
      );
    }
  } finally {
    sql.open();
    redis.open();
    try {
      await Promise.all(peers.map((n) => stop(n.child)));
    } finally {
      sql.close();
      redis.close();
    }
  }
}
