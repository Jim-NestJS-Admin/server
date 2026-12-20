import assert from 'node:assert/strict';
import { once } from 'node:events';
import { setTimeout as sleep } from 'node:timers/promises';
import { submitBook, checkBook } from './runtime-load.mjs';
import WebSocket from 'ws';

export async function recover({
  launch,
  stop,
  call,
  login,
  origin,
  observeRuntime,
}) {
  const [a, b] = await Promise.all([launch('api'), launch('api')]);
  const admin = await login(a, b);
  for (const stage of ['before', 'commit', 'ack']) {
    const holder = await launch('worker', { JIM_STOP_AT: stage });
    const barrier = once(holder.child, 'message', {
      signal: AbortSignal.timeout(45000),
    });
    const book = await submitBook(call, [a, b], admin);
    assert.equal((await barrier)[0].stage, stage);
    const status = await call(b, 'task/import/status', admin, {
      resource: 'purchasing/supplier',
      id: book.id,
    });
    assert.equal(status.processed, { before: 0, commit: 1, ack: 8 }[stage]);
    const other = await launch('worker');
    await stop(holder.child, true);
    const start = performance.now();
    await checkBook(call, b, admin, book);
    // 即使业务已经提交，也必须等剩余消费者清理失去锁的活动作业。
    for (let i = 0; i < 110; i++) {
      await sleep(1000);
      const { worker } = await observeRuntime(process.cwd());
      if (
        worker.state === 'recent' &&
        worker.active === 0 &&
        worker.waiting === 0 &&
        performance.now() - start > 6500
      )
        break;
      if (i === 109) throw Error('队列尚未恢复');
    }
    await checkBook(call, a, admin, book);
    console.log('恢复成功', stage, Math.round(performance.now() - start));
    await stop(other.child);
  }
  await sleep(21000);
  assert.equal((await observeRuntime(process.cwd())).worker.state, 'missing');
  const next = await launch('worker');
  await sleep(6300);
  assert.equal((await observeRuntime(process.cwd())).worker.state, 'recent');
  const connect = async (peer) => {
    const { ticket } = await call(peer, 'realtime/ticket', admin, {});
    assert(ticket);
    const socket = new WebSocket(
      peer.url.replace('http:', 'ws:') + 'realtime/ws',
      { origin },
    );
    await once(socket, 'open', { signal: AbortSignal.timeout(10000) });
    const ready = once(socket, 'message', {
      signal: AbortSignal.timeout(10000),
    });
    socket.send(ticket);
    assert.equal(String((await ready)[0]), 'ready');
    return socket;
  };
  const ws = await connect(a);
  await a.message('drain');
  const denied = await fetch(new URL('/health', a.url));
  assert.equal(denied.status, 503);
  const closed = once(ws, 'close', { signal: AbortSignal.timeout(12000) });
  await stop(a.child);
  await closed;
  const fresh = await connect(b);
  fresh.terminate();
  await call(b, 'auth/logout', admin, {});
  await call(b, 'realtime/ticket', admin, {}, 401);
  await stop(next.child);
  console.log('心跳过期、恢复、摘流、重新签发与注销拒绝通过');
}
