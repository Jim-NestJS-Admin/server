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
    await db.query('DELETE FROM cms_channel');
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

  describe('T70 栏目管理', () => {
    let siteId: string;
    beforeEach(async () => {
      await locale('en');
      siteId = (await add('au').expect(200)).body.data.id;
    });
    const create = (slug: string, fields: object = {}, tenant = first) =>
      post(
        'channel/add',
        {
          data: { siteId, name: slug, slug, type: 'list', sort: 0, ...fields },
        },
        tenant,
      );
    const update = (row: { id: string; version: number }, data: object) =>
      post('channel/update', { id: row.id, version: row.version, data });
    const tree = async (tenant = first) =>
      (await post('channel/tree', { siteId }, tenant).expect(200)).body.data
        .list;
    it('按站点排序、搜索和隔离，拒绝跨站挂载、越权和重复路径', async () => {
      const sg = (await add('sg').expect(200)).body.data;
      const news = (await create('NEWS', { sort: 5 }).expect(200)).body.data;
      await create('about', { type: 'page' }).expect(200);
      await create('news').expect(400);
      const other = (await create('news', { siteId: sg.id }).expect(200)).body
        .data;
      await update(news, { parentId: other.id }).expect(400);
      await create('bad', { siteId: sg.id, parentId: news.id }).expect(400);
      await update(news, { siteId: sg.id }).expect(400);
      expect(await tree()).toMatchObject([{ slug: 'about' }, { slug: 'news' }]);
      expect(
        (
          await post('channel/page', {
            eq: { siteId },
            keyword: 'news',
          }).expect(200)
        ).body.data.total,
      ).toBe(1);
      await post('channel/tree', {}).expect(400);
      await post('channel/tree', { siteId }, first, '2').expect(403);
      expect(await tree(second)).toEqual([]);
      await post('channel/info', { id: news.id }, second).expect(404);
      await create('foreign', {}, second).expect(400);
    });
    it('不能形成环，非空站点和非叶节点不可单删，移动到根节点后可删和复用路径', async () => {
      const a = (await create('a').expect(200)).body.data;
      const b = (await create('b', { parentId: a.id }).expect(200)).body.data;
      await update(a, { parentId: a.id }).expect(400);
      await update(a, { parentId: b.id }).expect(400);
      await post('channel/delete', { ids: [a.id] }).expect(400);
      await post('site/delete', { ids: [siteId] }).expect(400);
      await update(b, { parentId: null }).expect(200);
      await update(b, { name: 'stale' }).expect(409);
      await post('channel/delete', { ids: [a.id, b.id] }).expect(200);
      const c = (await create('a').expect(200)).body.data;
      await post('channel/delete', { ids: [c.id] }).expect(200);
      await post('site/delete', { ids: [siteId] }).expect(200);
    });
    it('限制路径和外链地址，切换类型清空链接', async () => {
      await create('../a').expect(400);
      await create('bad', { type: 'external' }).expect(400);
      for (const linkUrl of [
        'javascript:alert(1)',
        '//example.org',
        'https://user@host',
      ]) {
        await create('bad', { type: 'external', linkUrl }).expect(400);
      }
      const a = (
        await create('a', {
          type: 'external',
          linkUrl: 'https://example.org',
        }).expect(200)
      ).body.data;
      await update(a, { linkUrl: null }).expect(400);
      await update(a, { type: 'list' }).expect(200);
      expect(await tree()).toMatchObject([{ linkUrl: null, type: 'list' }]);
    });
    it('保护深层子树、站点容量及其他站点的可用性', async () => {
      const a = (await create('root').expect(200)).body.data;
      await create('leaf', { parentId: a.id }).expect(200);
      const start = Number(a.id) + 2;
      const values = Array.from({ length: 4998 }, (_, i) => [
        first,
        siteId,
        start + i,
        i && i < 100 ? start + i - 1 : null,
        'fixture',
        'n' + i,
        'list',
        1,
      ]);
      for (let i = 0; i < values.length; i += 500) {
        const chunk = values.slice(i, i + 500);
        await db.query(
          'INSERT INTO cms_channel (tenant_id,site_id,id,parent_id,name,slug,type,version) VALUES ' +
            chunk.map(() => '(?,?,?,?,?,?,?,?)').join(','),
          chunk.flat(),
        );
      }
      const tooDeep = await update(a, { parentId: String(start + 98) }).expect(
        400,
      );
      expect(tooDeep.body.message).toContain('100');
      const over = await create('full').expect(400);
      expect(over.body.message).toContain('5000');
      const sg = (await add('sg').expect(200)).body.data;
      await create('ok', { siteId: sg.id }).expect(200);
    });
    it('并发互移最多成功一次', async () => {
      const a = (await create('a').expect(200)).body.data;
      const b = (await create('b').expect(200)).body.data;
      const results = await Promise.all([
        update(a, { parentId: b.id }),
        update(b, { parentId: a.id }),
      ]);
      expect(results.map((r) => r.status).sort((a, b) => a - b)).toEqual([
        200, 400,
      ]);
    });
  });
});
