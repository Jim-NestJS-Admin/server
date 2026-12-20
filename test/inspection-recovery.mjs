// 在浏览器验收进程退出后启动。仅消费独立测试项目的站内消息，禁止外部渠道。
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
const env = process.env;
const originalDatabase = env.DB_NAME;
const step = process.argv[2];
assert(
  ['resume', 'repeat', 'race', 'delivery'].includes(step) ||
    (process.send &&
      ['after-insert', 'after-claim', 'received', 'late'].includes(step)),
);
// 两个进程通过 IPC 在实际数据库事务边界会合。子进程直接退出，模拟未执行关闭钩子的中断。
async function pauseAtBoundary() {
  assert(process.connected);
  const stop = once(process, 'message', { signal: AbortSignal.timeout(30000) });
  process.send('paused');
  const [action] = await stop;
  if (step === 'late') {
    assert.equal(action, 'continue');
    return;
  }
  assert.equal(action, 'interrupt');
  process.exit(91);
}
async function compete(stage, act) {
  const child = fork(fileURLToPath(import.meta.url), [stage], {
    stdio: ['ignore', 'inherit', 'inherit', 'ipc'],
    env: { ...process.env, DB_NAME: originalDatabase },
  });
  const exit = once(child, 'exit');
  try {
    const ready = await Promise.race([
      once(child, 'message', { signal: AbortSignal.timeout(45000) }),
      exit,
    ]);
    assert.equal(ready[0], 'paused');
    await act();
    child.send(stage === 'late' ? 'continue' : 'interrupt');
    assert.deepEqual(await exit, [stage === 'late' ? 0 : 91, null]);
  } finally {
    if (child.exitCode === null && child.signalCode === null) {
      child.kill();
      await exit;
    }
  }
}

assert(
  existsSync('../jim-project.json') &&
    existsSync('src/modules/equipment/inspection.jim.json'),
);
assert.equal(env.JIM_INSPECTION_RECOVERY, '1');
assert.equal(env.DB_HOST, '127.0.0.1');
assert.equal(env.REDIS_HOST, '127.0.0.1');
assert(env.DB_PORT && env.REDIS_PORT);
assert.match(env.DB_TEST_NAME ?? '', /^inspection\w*_test$/);
assert.notEqual(env.DB_TEST_NAME, env.DB_NAME);
Object.assign(env, {
  NODE_ENV: 'test',
  DB_NAME: env.DB_TEST_NAME,
  DB_SYNCHRONIZE: 'false',
  AUTH_JWT_SECRET: randomBytes(32).toString('hex'),
  LOG_LEVEL: 'silent',
  APP_ROLE: 'all',
  SHARED_FILE_ROOT: '',
  REDIS_KEY_PREFIX: `jna-test:${env.DB_TEST_NAME}:`,
  CODEGEN_ENABLED: 'false',
});
const { AppModule } = await import('../dist/app.module.js');
const { RequestContext } =
  await import('../dist/core/tenant/request-context.js');
const { TenantRepositoryFactory } =
  await import('../dist/core/tenant/tenant-repository.js');
const { SystemTenant } =
  await import('../dist/modules/tenant/entity/tenant.entity.js');
const { WorkflowInstance, WorkflowOutbox } =
  await import('../dist/modules/workflow/entity/workflow-runtime.entity.js');
const { NotifyMessage, NotifyReceipt, NotifyDelivery } =
  await import('../dist/modules/notify/entity/notify.entity.js');
const { NotificationChannel } =
  await import('../dist/modules/notify/service/notify-ports.js');
const { NotifyWorkerService } =
  await import('../dist/modules/notify/service/notify-worker.service.js');
let localSends = 0;
const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(NotificationChannel)
  .useValue({
    channels: async () => [],
    // lost 渠道只有首个发送进程声明支持去重，接管进程不得降级补发。
    supportsIdempotency: (channel) =>
      channel.startsWith('key-') ||
      (channel.startsWith('lost-') && !!process.send),
    send: async (channel, _message, key) => {
      if (/^(key|plain|lost)-(received|late)$/.test(channel)) {
        const port = Number(env.JIM_LOOP_PORT);
        assert(Number.isInteger(port) && port > 0 && port < 65536);
        const response = await fetch(`http://127.0.0.1:${port}/`, {
          method: 'POST',
          redirect: 'error',
          signal: AbortSignal.timeout(5000),
          headers: key ? { 'Idempotency-Key': key } : {},
        });
        const ack = await response.text();
        if (process.send) await pauseAtBoundary();
        return ack;
      }
      assert.equal(channel, 'local-test');
      localSends++;
      return 'local-only';
    },
  })
  .compile();
try {
  await module.init();
  const db = module.get(DataSource),
    ctx = module.get(RequestContext),
    repos = module.get(TenantRepositoryFactory);
  assert.equal(db.options.database, env.DB_TEST_NAME);
  assert(!db.options.synchronize);
  const org = await ctx.run({ tenantId: '0' }, () =>
    repos
      .for(SystemTenant)
      .query('t')
      .andWhere('t.code LIKE :prefix', { prefix: 'smokea-%' })
      .orderBy('t.id', 'DESC')
      .getOneOrFail(),
  );
  await ctx.run({ tenantId: org.id }, async () => {
    const approved = await repos
      .for(WorkflowInstance)
      .query('w')
      .andWhere('w.businessType=:type AND w.status=:status', {
        type: 'equipment/inspection',
        status: 'approved',
      })
      .getMany();
    assert(approved.length >= 3, '请先完成双语浏览器验收');
    const events = () =>
      repos
        .for(WorkflowOutbox)
        .query('e')
        .andWhere('e.event=:event AND e.instanceId IN (:...ids)', {
          event: 'instance.approved',
          ids: approved.map((i) => i.id),
        })
        .getMany();
    const before = await events();
    assert.equal(before.length, approved.length * 2);
    const worker = module.get(NotifyWorkerService);
    if (step === 'received' || step === 'late') {
      await worker.deliver();
      assert.equal(step, 'late');
      return;
    }
    if (step === 'after-insert') {
      const pending = before.find(
        (e) => e.recipientId && e.status === 'pending',
      );
      assert(pending);
      const outbox = worker.outbox;
      const ack = outbox.acknowledge.bind(outbox);
      outbox.acknowledge = async (id, manager) => {
        if (id === pending.id) {
          assert.equal(
            await repos
              .for(NotifyMessage)
              .query('m', manager)
              .andWhere('m.eventKey=:key', { key: pending.eventKey })
              .getCount(),
            1,
          );
          await pauseAtBoundary();
        }
        return ack(id, manager);
      };
      await worker.consume();
      assert.fail('未到达站内信写入后、事务提交前的中断点');
    }
    if (step === 'after-claim') {
      const run = db.transaction.bind(db);
      db.transaction = async (fn) => {
        const result = await run(fn);
        assert(result.some((job) => job.channel === 'local-test'));
        await pauseAtBoundary();
      };
      await worker.deliver();
      assert.fail('未到达租约提交后的中断点');
    }
    assert.equal(
      before.filter((e) => e.status === 'pending').length,
      step === 'repeat' || step === 'delivery' ? 0 : 4,
    );
    if (step === 'race') {
      const pending = before.find(
        (e) => e.recipientId && e.status === 'pending',
      );
      const count = () =>
        repos
          .for(NotifyMessage)
          .query('m')
          .andWhere('m.eventKey=:key', { key: pending.eventKey })
          .getCount();
      await compete('after-insert', async () => {
        await worker.consume();
        assert.equal(await count(), 0);
      });
      assert.equal(await count(), 0);
    }
    for (let i = 0; i < 3; i++) await worker.consume();
    const after = await events();
    assert.equal(after.length, before.length);
    for (const event of after) {
      assert.equal(event.status, 'sent');
      const entity = event.recipientId ? NotifyMessage : NotifyReceipt;
      const count = await repos
        .for(entity)
        .query('r')
        .andWhere('r.eventKey=:key', { key: event.eventKey })
        .getCount();
      assert.equal(count, 1);
    }
    if (step === 'race') {
      const event = after.find((e) => e.recipientId);
      const message = await repos
        .for(NotifyMessage)
        .query('m')
        .andWhere('m.eventKey=:key', { key: event.eventKey })
        .getOneOrFail();
      const jobs = repos.for(NotifyDelivery);
      const id = await db.transaction((manager) =>
        jobs.insert(
          {
            messageId: message.id,
            channel: 'local-test',
            status: 'pending',
            attempts: 0,
            nextAttemptAt: new Date(0),
            claimToken: null,
            claimedUntil: null,
            lastError: '',
            externalId: null,
          },
          manager,
        ),
      );
      const job = () =>
        repos
          .for(NotifyDelivery)
          .query('d')
          .andWhere('d.id=:id', { id })
          .getOne();
      await compete('after-claim', async () => {
        await worker.deliver();
        const claimed = await job();
        assert.equal(claimed.status, 'reserved');
        assert.equal(claimed.attempts, 1);
        assert.equal(localSends, 0);
      });
      const other = await ctx.run({ tenantId: '0' }, job);
      assert(!other);
      await jobs.update([id], { claimedUntil: new Date(Date.now() - 1000) });
      await worker.deliver();
      await worker.deliver();
      const final = await job();
      assert.equal(final.attempts, 2);
      assert.equal(final.status, 'sent');
      assert.equal(final.claimToken, null);
      assert.equal(localSends, 1);
    }
    if (step === 'delivery') {
      const event = after.find((e) => e.recipientId);
      const message = await repos
        .for(NotifyMessage)
        .query('m')
        .andWhere('m.eventKey=:key', { key: event.eventKey })
        .getOneOrFail();
      const jobs = repos.for(NotifyDelivery);
      const requests = [];
      const accepted = new Set();
      const receiver = createServer((req, res) => {
        const key = req.headers['idempotency-key'];
        requests.push(key);
        // 无键时每个请求都会产生一次效果。有键时只接收第一份，回执编号仍按请求计。
        if (!key || !accepted.has(key))
          accepted.add(key ?? randomBytes(12).toString('hex'));
        res.end('ack-' + requests.length);
      });
      try {
        receiver.listen(0, '127.0.0.1');
        await once(receiver, 'listening');
        env.JIM_LOOP_PORT = String(receiver.address().port);
        for (const stage of ['received', 'late'])
          for (const mode of ['key', 'plain', 'lost']) {
            requests.length = 0;
            accepted.clear();
            const id = await db.transaction((manager) =>
              jobs.insert(
                {
                  messageId: message.id,
                  channel: mode + '-' + stage,
                  status: 'pending',
                  attempts: 0,
                  nextAttemptAt: new Date(0),
                  claimedUntil: null,
                  claimToken: null,
                  externalId: null,
                  lastError: '',
                },
                manager,
              ),
            );
            const job = () =>
              jobs.query('d').andWhere('d.id=:id', { id }).getOneOrFail();
            await compete(stage, async () => {
              assert.equal(requests.length, 1);
              await worker.deliver();
              assert.equal((await job()).attempts, 1);
              await jobs.update([id], {
                claimedUntil: new Date(Date.now() - 1000),
              });
              await worker.deliver();
            });
            await worker.deliver();
            const row = await job();
            const keyed = mode === 'key';
            assert.deepEqual(
              requests,
              mode === 'plain'
                ? [undefined]
                : Array(keyed ? 2 : 1).fill(`notify:${org.id}:${id}`),
            );
            assert.equal(row.status, keyed ? 'sent' : 'review');
            assert.equal(accepted.size, 1);
            assert.equal(row.externalId, keyed ? 'ack-2' : null);
            assert.equal(row.attempts, keyed ? 2 : 1);
            assert.equal(row.claimToken, null);
          }
      } finally {
        delete env.JIM_LOOP_PORT;
        receiver.closeAllConnections();
        await new Promise((resolve) => receiver.close(resolve));
      }
    }
    console.log('PASS', step, {
      approved: approved.length,
      events: after.length,
    });
  });
} finally {
  await module.close();
}
