import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { PermissionSource } from '../src/core/permission/permission-source.js';
import { RequestContext } from '../src/core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../src/core/tenant/tenant-repository.js';
import {
  SystemTenant,
  TenantPackage,
  TenantQuotas,
} from '../src/modules/tenant/entity/tenant.entity.js';
import { TenantQuotaService } from '../src/modules/tenant/service/tenant-quota.service.js';
import { createTestModule } from './support/test-auth.js';
import { assertTestDatabase } from './support/test-database.js';
import { clearTestRedis, rawRedis } from './support/test-redis.js';

describe('T66 多站点与语言', () => {
  let app: INestApplication, db: DataSource, first: string, second: string;
  beforeAll(async () => {
    const m = await createTestModule({ imports: [AppModule] })
      .overrideProvider(TenantQuotaService)
      .useClass(TenantQuotaService)
      .overrideProvider(PermissionSource)
      .useValue({
        loadGrants: async (_t: string, u: string) =>
          u === '2'
            ? []
            : [
                {
                  roleId: 'admin',
                  scopeOrgId: null,
                  permissions: [],
                  allPermissions: true,
                  dataScope: 'all',
                },
              ],
        loadOrgs: async () => [],
        loadMenus: async () => [],
      })
      .compile();
    app = m.createNestApplication();
    configureApp(app);
    await app.init();
    db = app.get(DataSource);
    assertTestDatabase(db.options.database, process.env.DB_NAME);
    const redis = rawRedis();
    try {
      await clearTestRedis(redis);
    } finally {
      await redis.quit();
    }
    await db.query('DELETE FROM sys_tenant');
    await db.query('DELETE FROM sys_package');
    const repos = app.get(TenantRepositoryFactory);
    await app.get(RequestContext).run({ tenantId: '0' }, async () => {
      const packageId = await repos.for(TenantPackage).insert({
        code: 'cms',
        name: 'CMS',
        enabled: true,
        menuIds: [],
        quotas: Object.assign(new TenantQuotas(), { maxSites: 2 }),
      });
      const seed = (code: string) =>
        repos
          .for(SystemTenant)
          .insert({ code, name: code, enabled: true, domains: [], packageId });
      first = await seed('first');
      second = await seed('second');
    });
  });
  beforeEach(async () => {
    await db.query('DELETE FROM cms_site');
    await db.query('DELETE FROM cms_locale');
  });
  afterAll(async () => {
    await app?.close();
  });
  const post = (path: string, body: object = {}, tenant = first, user = '1') =>
    request(app.getHttpServer())
      .post('/admin/cms/' + path)
      .set('x-test-user', user)
      .set('x-test-tenant', tenant)
      .send(body);
  const locale = async (
    code: string,
    fallback: string | null = null,
    tenant = first,
  ) =>
    (
      await post(
        'locale/add',
        { data: { code, name: code, fallback } },
        tenant,
      ).expect(200)
    ).body.data;
  const site = (code: string) => ({
    code,
    name: code,
    domains: [code + '.EXAMPLE.COM'],
    locales: ['en'],
    defaultLocale: 'EN',
    timezone: 'Australia/Sydney',
  });
  const add = (code: string, overrides: object = {}, tenant = first) =>
    post('site/add', { data: { ...site(code), ...overrides } }, tenant);
  it('同租户多站点、跨租户读写隔离、套餐上限和时区目录权限', async () => {
    await post(
      'locale/add',
      { data: { code: 'en', name: 'English' } },
      '0',
    ).expect(400);
    await locale('en');
    const au = (await add('au').expect(200)).body.data;
    await add('sg', { timezone: 'Asia/Singapore' }).expect(200);
    await add('uk').expect(400);
    const saved = (await post('site/info', { id: au.id }).expect(200)).body
      .data;
    expect(saved).toMatchObject({
      domains: ['au.example.com'],
      defaultLocale: 'en',
      timezone: 'Australia/Sydney',
    });
    expect((await post('site/page').expect(200)).body.data.total).toBe(2);
    expect(
      (await post('site/page', {}, second).expect(200)).body.data.total,
    ).toBe(0);
    await post('site/info', { id: au.id }, second).expect(404);
    await post(
      'site/update',
      { id: au.id, version: saved.version, data: { name: 'x' } },
      second,
    ).expect(404);
    await add('au', {}, second).expect(400);
    await locale('en', null, second);
    await add('au', {}, second).expect(200);
    await post('site/timezones', {}, first, '2').expect(403);
    expect(
      (await post('site/timezones').expect(200)).body.data.list,
    ).toContainEqual(expect.objectContaining({ value: 'Australia/Sydney' }));
  });
  it('规范化语言代码，拒绝自引用、未知回退与多级环，批量删除检查外部引用', async () => {
    const en = await locale('en');
    const sg = await locale('EN-sg', 'en');
    const au = await locale('en-AU', 'en-sg');
    expect(
      (await post('locale/info', { id: sg.id }).expect(200)).body.data.code,
    ).toBe('en-SG');
    for (const fallback of ['en', 'fr', 'en-AU'])
      await post('locale/update', {
        id: en.id,
        version: 1,
        data: { fallback },
      }).expect(400);
    await post('locale/add', { data: { code: 'en_US', name: 'US' } }).expect(
      400,
    );
    await post('locale/delete', { ids: [sg.id, en.id] }).expect(400);
    await post('locale/delete', { ids: [au.id, sg.id, en.id] }).expect(200);
  });
  it('校验域名、默认语言、时区、局部更新与删除引用', async () => {
    const en = await locale('en');
    await locale('zh-CN');
    for (const data of [
      { domains: [] },
      { domains: ['AU.test', 'au.test'] },
      { domains: ['https://au.test'] },
      { locales: ['en', 'EN'] },
      { defaultLocale: 'zh-CN' },
      { timezone: 'Invalid/Zone' },
    ])
      await add('au', data).expect(400);
    const au = (
      await add('au', { domains: ['au.test', 'www.au.test'] }).expect(200)
    ).body.data;
    await add('sg', { domains: ['WWW.AU.TEST'] }).expect(400);
    await post('site/update', {
      id: au.id,
      version: 1,
      data: { locales: ['zh-CN'] },
    }).expect(400);
    await post('locale/delete', { ids: [en.id] }).expect(400);
    await post('site/update', {
      id: au.id,
      version: 1,
      data: { locales: ['zh-CN'], defaultLocale: 'zh-cn' },
    }).expect(200);
    await post('locale/delete', { ids: [en.id] }).expect(200);
  });
  it('同租户并发抢占域名只有一条写入', async () => {
    await locale('en');
    const responses = await Promise.all(
      ['a', 'b'].map((code) => add(code, { domains: ['shared.example.com'] })),
    );
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 400,
    ]);
  });
});
