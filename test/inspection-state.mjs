// 只对照巡检示例的已构建状态，不在这里执行迁移、菜单同步或授权。
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import request from 'supertest';
import { NestFactory } from '@nestjs/core';
import { validateEnv } from '../dist/core/config/env.validation.js';
import { RequestContext } from '../dist/core/tenant/request-context.js';
import { PLATFORM_TENANT_ID } from '../dist/core/tenant/tenant.constants.js';
import { TenantRepositoryFactory } from '../dist/core/tenant/tenant-repository.js';
import { PermissionRegistry } from '../dist/core/permission/permission-registry.js';
import { SystemMenu } from '../dist/modules/system/entity/system.entity.js';

const state = process.argv[2];
assert(['enabled', 'disabled', 'archived'].includes(state));
process.loadEnvFile();
const env = validateEnv(process.env);
const loopback = (host) => ['localhost', '127.0.0.1', '::1'].includes(host);
assert(
  env.NODE_ENV === 'development' &&
    env.DB_NAME === 'jim_admin_local' &&
    !env.OPENAPI_EXPORT &&
    loopback(env.DB_HOST) &&
    loopback(env.REDIS_HOST),
  '仅限本机隔离开发副本',
);
const enabled = state === 'enabled',
  id = 'equipment/inspection';
const { plugins } = await import('../dist/core/plugins.js');
const entry = plugins.entries.find((m) => m.id === id);
assert(
  entry?.resources &&
    entry.enabled === enabled &&
    !!entry.archived === (state === 'archived'),
);
const permissions = entry.resources.permissions;
assert.equal(permissions.length, 9);
const dict = 'sys.plugin.equipment.inspection.status';
assert.equal(plugins.dictionaries.has(dict), enabled);
const views = readFileSync('../admin/src/platform/installed.ts', 'utf8');
assert.equal(views.includes('"equipment/inspection"'), enabled);
const { AppModule } = await import('../dist/app.module.js');
const { configureApp } = await import('../dist/app.setup.js');
const app = await NestFactory.create(AppModule, {
  logger: false,
  abortOnError: false,
});
try {
  configureApp(app);
  await app.listen(0, '127.0.0.1');
  const route = await request(app.getHttpServer())
    .post('/admin/' + id + '/page')
    .send({});
  assert.equal(route.status, enabled ? 401 : 404);
  const available = new Set(
    app
      .get(PermissionRegistry)
      .all()
      .map((m) => m.code),
  );
  for (const code of permissions) {
    assert.equal(available.has(code), enabled);
    assert.equal(plugins.allows(code), enabled);
  }
  const rows = await app
    .get(RequestContext)
    .run({ tenantId: PLATFORM_TENANT_ID }, () =>
      app
        .get(TenantRepositoryFactory)
        .for(SystemMenu)
        .query('m')
        .andWhere('m.permission IN (:...codes)', { codes: permissions })
        .getMany(),
    );
  assert.deepEqual(
    rows.map((r) => r.permission).sort((a, b) => a.localeCompare(b)),
    [...permissions].sort((a, b) => a.localeCompare(b)),
  );
  assert(rows.every((r) => r.moduleArchived === (state === 'archived')));
  const identity = createHash('sha256')
    .update(
      JSON.stringify(
        rows
          .map((r) => [r.permission, r.id])
          .sort(([a], [b]) => a.localeCompare(b)),
      ),
    )
    .digest('hex');
  console.log(
    JSON.stringify({
      state,
      route: route.status,
      menus: rows.length,
      identity,
    }),
  );
} finally {
  await app.close();
}
