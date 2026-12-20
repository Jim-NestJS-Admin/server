// 专用于已运行第一版巡检夹具的临时项目。关闭自动建表，先读取旧数据，再验证单一的新增列迁移。
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { DataSource } from 'typeorm';
import { Test } from '@nestjs/testing';

const env = process.env;
assert.equal(env.JIM_INSPECTION_UPGRADE, '1');
assert.equal(env.DB_HOST, '127.0.0.1');
assert.equal(env.REDIS_HOST, '127.0.0.1');
assert.match(env.DB_TEST_NAME ?? '', /^inspection\w*_test$/);
assert.notEqual(env.DB_NAME, env.DB_TEST_NAME);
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
const { WorkflowInstance } =
  await import('../dist/modules/workflow/entity/workflow-runtime.entity.js');
const { InspectionEntity } =
  await import('../dist/modules/equipment/entity/inspection.entity.js');
const { installedMigrations } = await import('../dist/installed.js');
const module = await Test.createTestingModule({
  imports: [AppModule],
}).compile();
try {
  const db = module.get(DataSource),
    ctx = module.get(RequestContext),
    repos = module.get(TenantRepositoryFactory);
  assert.equal(db.options.database, env.DB_TEST_NAME);
  assert.ok(!db.options.synchronize);
  const candidates = installedMigrations.filter((m) =>
    /^UpdateEquipmentInspection[a-f0-9]{10}\d{13}$/.test(m.name),
  );
  assert.equal(candidates.length, 1);
  const org = await ctx.run({ tenantId: '0' }, () =>
    repos
      .for(SystemTenant)
      .query('t')
      .andWhere('t.code LIKE :prefix', { prefix: 'smokea-%' })
      .orderBy('t.id', 'DESC')
      .getOneOrFail(),
  );
  const read = () =>
    ctx.run({ tenantId: org.id }, async () => ({
      rows: await repos
        .for(InspectionEntity)
        .query('r')
        .select([
          'r.id',
          'r.version',
          'r.inspector',
          'r.inspectionNo',
          'r.approvalStatus',
        ])
        .orderBy('r.id', 'ASC')
        .getMany(),
      snapshots: await repos
        .for(WorkflowInstance)
        .query('w')
        .select(['w.id', 'w.businessSnapshot'])
        .andWhere('w.businessType=:name', { name: 'equipment/inspection' })
        .orderBy('w.id', 'ASC')
        .getMany(),
    }));
  const old = await read();
  assert.ok(old.rows.some((r) => r.approvalStatus === 'approved'));
  assert.ok(
    old.snapshots.some((w) => w.businessSnapshot?.inspector === '初检'),
  );
  const runner = db.createQueryRunner();
  try {
    assert.equal(
      await runner.hasColumn('equipment_inspection', 'location'),
      false,
    );
    await new candidates[0]().up(runner);
    assert.equal(
      await runner.hasColumn('equipment_inspection', 'location'),
      true,
    );
  } finally {
    await runner.release();
  }
  assert.deepEqual(await read(), old);
  const upgraded = await ctx.run({ tenantId: org.id }, () =>
    repos.for(InspectionEntity).query('r').getMany(),
  );
  assert.ok(
    upgraded.length === old.rows.length &&
      upgraded.every((r) => r.location === null),
  );
  console.log(
    'PASS T227',
    JSON.stringify({ rows: old.rows.length, snapshots: old.snapshots.length }),
  );
} finally {
  await module.close();
}
