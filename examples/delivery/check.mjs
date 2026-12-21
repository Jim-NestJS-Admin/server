// 可选的本机回归。临时文件只含合成输入，通知接收端固定为回环地址。
import assert from 'node:assert/strict';
import { mkdtemp, unlink, rmdir } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { Worker, isMainThread, workerData } from 'node:worker_threads';
import { once } from 'node:events';
import { openLedger, receive } from './ledger.mjs';
import { verifyStock, verifyDelivery } from './replay.mjs';

const input = { id: '2', version: 8, key: 'first' };
const access = {
  tenant: 'sample',
  actor: 'buyer',
  load: async (id) => {
    const order = {
      id,
      version: 8,
      enabled: true,
      approvalStatus: 'approved',
      approvalId: 'flow-' + id,
      orderNo: 'PO-' + id,
      supplierId: '1',
      reviewTotal: '5.30',
    };
    return {
      order,
      supplier: { id: '1', enabled: true },
      document: {
        instance: {
          id: order.approvalId,
          status: 'approved',
          businessType: 'receiving/request',
          businessId: id + ':6',
        },
        businessSnapshot: {
          orderNo: order.orderNo,
          supplierId: '1',
          reviewTotal: '5.30',
          _reviewLines: JSON.stringify([
            { item: 'PEN', quantity: '4', unitPrice: '1.25' },
            { item: 'PAD', quantity: '3', unitPrice: '0.10' },
          ]),
        },
      },
    };
  },
};

if (!isMainThread) {
  const db = openLedger(workerData);
  try {
    await receive(db, access, input);
  } finally {
    db.close();
  }
} else {
  const dir = await mkdtemp(join(tmpdir(), 'jim-example-'));
  const path = join(dir, 'demo.sqlite');
  try {
    console.log(await verifyStock(path, access, access, input));
    const db = openLedger(path);
    try {
      await assert.rejects(
        receive(db, access, { ...input, id: '3' }),
        /key conflict/,
      );
      await assert.rejects(
        receive(
          db,
          {
            ...access,
            load: async () => {
              throw Error('revoked');
            },
          },
          input,
        ),
        /revoked/,
      );
      const pending = {
        ...access,
        load: async (id) => {
          const state = await access.load(id);
          state.order.approvalStatus = 'running';
          return state;
        },
      };
      await assert.rejects(receive(db, pending, input), /unapproved/);
      assert.equal(
        db.prepare('SELECT sum(quantity) n FROM movement').get().n,
        7,
      );
    } finally {
      db.close();
    }
    console.log(await verifyDelivery(path, 'sample', 'ticket.reminder'));
    // 两个线程独立开库写入，忽略所有响应，再以另一连接重试。
    const race = join(dir, 'race.sqlite');
    try {
      await Promise.all(
        [0, 1].map(async () => {
          const worker = new Worker(new URL(import.meta.url), {
            workerData: race,
          });
          assert.deepEqual(await once(worker, 'exit'), [0]);
        }),
      );
      const peer = openLedger(race);
      try {
        assert.equal(
          (await receive(peer, access, { ...input, key: 'lost' })).count,
          2,
        );
        assert.equal(
          peer.prepare('SELECT sum(quantity) n FROM movement').get().n,
          7,
        );
        assert.equal(peer.prepare('SELECT count(*) n FROM posting').get().n, 1);
      } finally {
        peer.close();
      }
    } finally {
      await unlink(race);
    }
  } finally {
    await unlink(path);
    await rmdir(dir);
  }
}
