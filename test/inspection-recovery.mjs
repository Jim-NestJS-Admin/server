// 在浏览器验收进程退出后启动。仅消费独立测试项目的站内消息，禁止外部渠道。
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { Test } from '@nestjs/testing';
import { DataSource } from 'typeorm';
const env = process.env;
const step = process.argv[2];
assert(['resume', 'repeat'].includes(step));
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
  REDIS_KEY_PREFIX: 'jna-test:',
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
const { NotifyMessage, NotifyReceipt } =
  await import('../dist/modules/notify/entity/notify.entity.js');
const { NotificationChannel } =
  await import('../dist/modules/notify/service/notify-ports.js');
const { NotifyWorkerService } =
  await import('../dist/modules/notify/service/notify-worker.service.js');
const module = await Test.createTestingModule({ imports: [AppModule] })
  .overrideProvider(NotificationChannel)
  .useValue({ channels: async () => [] })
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
    assert.equal(
      before.filter((e) => e.status === 'pending').length,
      step === 'resume' ? 4 : 0,
    );
    const worker = module.get(NotifyWorkerService);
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
    console.log('PASS', step, {
      approved: approved.length,
      events: after.length,
    });
  });
} finally {
  await module.close();
}
