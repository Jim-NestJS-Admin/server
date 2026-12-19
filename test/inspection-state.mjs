// 只对照巡检示例的已构建状态，不在这里执行迁移、菜单同步或授权。
import 'reflect-metadata';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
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
  if (process.env.JIM_INSPECTION_SESSION === '1') {
    assert(
      existsSync('../jim-project.json') &&
        process.env.BOOTSTRAP_PASSWORD &&
        process.env.DB_PORT &&
        process.env.REDIS_PORT,
    );
    const client = request(app.getHttpServer());
    const { RedisService } =
      await import('../dist/core/redis/redis.service.js');
    const redis = app.get(RedisService);
    const tenant = 'default';
    const account = process.env.BOOTSTRAP_USERNAME || 'admin';
    const challenge = await client
      .get('/admin/auth/captcha')
      .set('X-Tenant-Code', tenant)
      .query({ purpose: 'login', account })
      .expect(200);
    const captchaId = challenge.body.data.captchaId;
    const raw = await redis.call((r) =>
      r.get(redis.tenantKey('1', 'auth', 'captcha', captchaId)),
    );
    const auth = await client
      .post('/admin/auth/login')
      .set('X-Tenant-Code', tenant)
      .send({
        username: account,
        password: process.env.BOOTSTRAP_PASSWORD,
        captchaId,
        captchaCode: JSON.parse(raw).answer,
      })
      .expect(200);
    const current = auth.body.data.accessToken;
    assert(current);
    const check = async (token, old) => {
      const bearer = 'Bearer ' + token;
      const access = await client
        .get('/admin/session/menu')
        .set('Authorization', bearer);
      if (old && access.status === 401) {
        await client
          .post('/admin/' + id + '/page')
          .set('Authorization', bearer)
          .send({})
          .expect(enabled ? 401 : 404);
        return 'expired';
      }
      assert.equal(access.status, 200);
      const { menus, permissions: codes } = access.body.data;
      const granted = codes.filter((code) => permissions.includes(code)).sort();
      assert.deepEqual(granted, enabled ? [...permissions].sort() : []);
      const contains = (items) =>
        items.some(
          (item) => item.path === '/' + id || contains(item.children ?? []),
        );
      assert.equal(contains(menus), enabled);
      const result = await client
        .post('/admin/' + id + '/page')
        .set('Authorization', bearer)
        .send({});
      assert.equal(result.status, enabled ? 200 : 404);
      return result.status;
    };
    const currentStatus = await check(current, false);
    // 独立测试父进程通过 IPC 传递上次启动的会话，凭据不落盘、不输出。
    let previous;
    if (process.send) {
      const incoming = new Promise((resolve) =>
        process.once('message', resolve),
      );
      process.send({ ready: true });
      const token = await incoming;
      if (token) previous = await check(token, true);
      process.send({ current });
    }
    console.log(JSON.stringify({ state, currentStatus, previous }));
  }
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
