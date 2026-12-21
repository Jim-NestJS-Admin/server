import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { Worker } from 'node:worker_threads';
import { openLedger, receive, reconcile } from './ledger.mjs';

// post 使用当前会话，返回响应 data，遇到非成功响应必须抛错。
export function approvedSource(tenant, actor, post) {
  return {
    tenant,
    actor,
    async load(id) {
      const order = await post('receiving/request/info', { id });
      const supplier = await post('purchasing/supplier/info', {
        id: order.supplierId,
      });
      const document = await post('workflow/instance/document', {
        id: order.approvalId,
      });
      return { order, supplier, document };
    },
  };
}

// 测试入口接收两个独立 API 的只读适配器，库路径指向本轮新建的演练文件。
export async function verifyStock(path, primary, peer, input) {
  const a = openLedger(path),
    b = openLedger(path);
  try {
    const inventory = () =>
      a
        .prepare(
          'SELECT item,sum(quantity) AS qty FROM movement WHERE tenant=? GROUP BY item ORDER BY item',
        )
        .all(primary.tenant)
        .map((r) => [r.item, r.qty]);
    const count = () =>
      a
        .prepare('SELECT count(*) n FROM posting WHERE tenant=?')
        .get(primary.tenant).n;
    assert.deepEqual(inventory(), []);
    await assert.rejects(
      receive(a, primary, input, (i) => {
        if (i === 0) throw Error('first line');
      }),
      /first line/,
    );
    assert.deepEqual(inventory(), []);
    assert.equal(count(), 0);
    await assert.rejects(
      receive(a, primary, { ...input, version: input.version - 1 }),
      /unapproved/,
    );
    const [result, again] = await Promise.all([
      receive(a, primary, input),
      receive(b, peer, input),
    ]);
    assert.deepEqual(result, again);
    // 已提交的响应被丢弃，换键查询仍返回同一审批结果。
    assert.deepEqual(
      await receive(b, peer, { ...input, key: 'retry' }),
      result,
    );
    assert.equal(count(), 1);
    assert.deepEqual(inventory(), [
      ['PAD', 3],
      ['PEN', 4],
    ]);
    assert.equal(
      a
        .prepare('SELECT count(*) n FROM movement WHERE tenant=?')
        .get(primary.tenant).n,
      2,
    );
    return result;
  } finally {
    a.close();
    b.close();
  }
}

export async function verifyDelivery(path, tenant, event) {
  let db = openLedger(path),
    received = 0,
    accepted = 0;
  const receiver = createServer((req, res) => {
    received++;
    if (req.url === '/reject') {
      res.writeHead(422).end();
      return;
    }
    accepted++;
    if (req.url === '/disconnect') {
      req.socket.destroy();
      return;
    }
    res.writeHead(202).end();
  });
  receiver.listen(0, '127.0.0.1');
  try {
    await once(receiver, 'listening');
    // 每次重启一个独立消费者，不能依赖进程内的去重集合。
    const send = async (id, mode) => {
      const worker = new Worker(new URL('./consumer.mjs', import.meta.url), {
        workerData: { path, tenant, id, mode, port: receiver.address().port },
      });
      const [status] = await once(worker, 'exit');
      assert.equal(status, 0);
    };
    await send('control', 'ok');
    assert.equal(accepted, 1);
    await send(event, 'reject');
    await assert.rejects(send(event, 'disconnect'), /fetch failed/);
    db.close();
    db = openLedger(path);
    await send(event, 'ok');
    assert.equal(received, 3);
    assert.equal(reconcile(db, tenant, event, 1, 'accepted'), 0);
    assert.equal(reconcile(db, tenant, event, 2, 'accepted'), 1);
    assert.equal(reconcile(db, tenant, event, 2, 'accepted'), 0);
    assert.equal(reconcile(db, tenant, event, 1, 'rejected'), 0);
    await send('late', 'delay');
    await send('late', 'ok');
    assert.equal(reconcile(db, tenant, 'late', 1, 'accepted'), 1);
    const totals = db
      .prepare(
        'SELECT sum(attempt) attempts,sum(effects) effects FROM delivery WHERE tenant=?',
      )
      .get(tenant);
    const report = { ...totals, received, accepted };
    assert.deepEqual(report, {
      attempts: 4,
      received: 4,
      accepted: 3,
      effects: 3,
    });
    return report;
  } finally {
    receiver.close();
    db.close();
  }
}
