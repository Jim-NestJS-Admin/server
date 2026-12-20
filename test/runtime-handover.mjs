// 只核对应用侧切换。复制、隔离原主和提升副本由隔离环境的操作者执行。
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { submitBook, checkBook } from './runtime-load.mjs';

export async function handover({ launch, stop, login, call, redis }) {
  const replica = {
    DB_PORT: process.env.JIM_NEXT_DB_PORT,
    REDIS_PORT: process.env.JIM_NEXT_REDIS_PORT,
  };
  for (const [key, value] of Object.entries(replica)) {
    const port = Number(value);
    assert(
      Number.isInteger(port) &&
        port > 1024 &&
        port <= 65535 &&
        ![
          3306,
          6379,
          Number(process.env.DB_PORT),
          Number(process.env.REDIS_PORT),
        ].includes(port),
      key,
    );
  }
  const source = await launch('api');
  const user = await login(source, source);
  const job = await submitBook(call, [source], user);
  const saved = await call(source, 'session/profile', user);
  await stop(source.child);
  redis.disconnect();
  console.log('READY_FOR_HANDOVER');
  const [answer] = await once(process.stdin, 'data', {
    signal: AbortSignal.timeout(180000),
  });
  process.stdin.pause();
  assert.equal(String(answer).trim(), 'PROMOTED');
  const start = performance.now();
  const [a, b] = await Promise.all([
    launch('api', replica),
    launch('worker', replica),
  ]);
  const restored = await call(a, 'session/profile', user);
  assert.equal(restored.user.id, saved.user.id);
  assert.equal(restored.tenant.id, saved.tenant.id);
  await checkBook(call, a, user, job);
  await call(a, 'auth/logout', user, {});
  await call(a, 'session/profile', user, undefined, 401);
  await stop(b.child);
  console.log(
    '切换后新进程恢复会话、导入与注销通过 ms',
    Math.round(performance.now() - start),
  );
}
