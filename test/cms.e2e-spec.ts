import { CommonCodeRuleStatus1794618000000 } from '../src/database/migrations/1794618000000-CommonCodeRuleStatus.js';
import { DictionaryTags1794614400000 } from '../src/database/migrations/1794614400000-DictionaryTags.js';
import type { INestApplication } from '@nestjs/common';
import request from 'supertest';
import { createHash, randomBytes } from 'node:crypto';
import { TenantSource } from '../src/core/tenant/tenant-source.js';
import { TenantDirectorySource } from '../src/modules/tenant/service/tenant-directory.source.js';
import { BlobStore } from '../src/modules/file/storage/blob-store.js';
import { CmsPublicationWorker } from '../src/modules/cms/service/publication.worker.js';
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
    const blobs = new Map<string, Buffer>();
    const m = await createTestModule({ imports: [AppModule] })
      .overrideProvider(BlobStore)
      .useValue({
        put: async (key: string, value: Buffer) => {
          blobs.set(key, value);
        },
        get: async (key: string) => blobs.get(key),
      })
      .overrideProvider(TenantSource)
      .useClass(TenantDirectorySource)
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
    for (const table of [
      'cms_content_i18n',
      'cms_content_version',
      'cms_content',
      'cms_content_type',
      'cms_media',
      'cms_delivery',
      'cms_event',
    ])
      await db.query('DELETE FROM ' + table);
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
  it('平台可自建站点，不继承套餐上限，不跨租户访问，仍校验角色权限', async () => {
    await locale('en', null, '0');
    const au = (await add('AU', {}, '0').expect(200)).body.data;
    await add('sg', {}, '0').expect(200);
    await add('uk', {}, '0').expect(200);
    await post('site/add', { data: site('disabled') }, '0', '2').expect(403);
    const other = (await add('au').expect(200)).body.data;
    await post('site/info', { id: other.id }, '0').expect(404);
    await post('site/info', { id: au.id }, first).expect(404);
    expect((await post('site/page', {}, '0').expect(200)).body.data.total).toBe(
      3,
    );
    expect((await post('site/page').expect(200)).body.data.total).toBe(1);
  });
  it('同租户多站点、跨租户读写隔离、套餐上限和时区目录权限', async () => {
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
    await add(
      'au',
      { locales: ['xx-XX'], defaultLocale: 'xx-XX' },
      second,
    ).expect(400);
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
  it.each(['平台', '业务租户'])('%s并发抢占域名只有一条写入', async (scope) => {
    const tenant = scope === '平台' ? '0' : first;
    await locale('en', null, tenant);
    const responses = await Promise.all(
      ['a', 'b'].map((code) =>
        add(code, { domains: ['shared.example.com'] }, tenant),
      ),
    );
    expect(responses.map((r) => r.status).sort((a, b) => a - b)).toEqual([
      200, 400,
    ]);
  });

  it('T79 共用表单，双站 FAQ、菜单、单例和发布语言独立', async () => {
    const runner = db.createQueryRunner();
    try {
      await new DictionaryTags1794614400000().up(runner);
      await new CommonCodeRuleStatus1794618000000().up(runner);
    } finally {
      await runner.release();
    }
    for (const table of [
      'form_definition',
      'sys_code_allocation',
      'sys_code_sequence',
      'sys_code_binding',
      'sys_code_rule_version',
      'sys_code_rule',
    ])
      await db.query('DELETE FROM ' + table);
    const admin = (path: string, body: object) =>
      request(app.getHttpServer())
        .post('/admin/' + path)
        .set('x-test-user', '1')
        .set('x-test-tenant', first)
        .send(body)
        .expect(200);
    const rule = await admin('system/code-rule/add', {
      data: {
        code: 'forms',
        name: '表单编码',
        description: '',
        timezone: 'Asia/Shanghai',
        resetPeriod: 'never',
        segments: [
          { type: 'literal', value: 'form_' },
          { type: 'sequence', width: 6 },
        ],
        start: '1',
        status: '1',
      },
    });
    await admin('system/code-rule/binding/set', {
      usageKey: 'form_definition_code',
      ruleId: rule.body.data.id,
    });
    const form = await admin('form/definition/add', {
      data: {
        name: '常见问题',
        designer: {
          schemaVersion: 1,
          rule: [
            { type: 'input', field: 'answer', title: '回答', $required: true },
          ],
        },
      },
    });
    const typeId = (
      await post('content/type', {
        code: 'faq',
        name: '常见问题',
        enabled: true,
        mode: 'collection',
        formId: form.body.data.id,
      }).expect(200)
    ).body.data.id;
    async function prepare(
      code: string,
      lang: string,
      fallbackToDefault: boolean,
    ) {
      const siteId = (
        await add(code, {
          locales: [lang, 'zh-CN'],
          defaultLocale: lang,
          fallbackToDefault,
        }).expect(200)
      ).body.data.id;
      const secret = randomBytes(32).toString('hex');
      await post('content/configure', {
        siteId,
        keyHash: createHash('sha256').update(secret).digest('hex'),
        version: 0,
        webhook: '',
      }).expect(200);
      const read = (
        path = 'contents?type=faq',
        language = 'zh-CN',
        site = code,
      ) =>
        request(app.getHttpServer())
          .get('/open/v2/' + site + '/' + language + '/' + path)
          .set(
            'Authorization',
            'Bearer cms.' + first + '.' + siteId + '.' + secret,
          );
      const draft = {
        siteId,
        typeId,
        sort: 0,
        slug: 'shipping',
        locale: lang,
        title: 'Delivery?',
        body: '',
        summary: '',
        extra: { answer: code },
        seo: {},
        mediaIds: [],
        translateStatus: 'reviewed',
        version: 0,
      };
      await post('content/save', { ...draft, extra: {} }).expect(400);
      const contentId = (await post('content/save', draft).expect(200)).body
        .data.id;
      const publish = (
        id: string,
        locale = lang,
        version = 1,
        action = 'publish',
      ) =>
        post('content/action', {
          siteId,
          contentId: id,
          locale,
          action,
          version,
        }).expect(200);
      await publish(contentId);
      const node = {
        id: 'help',
        parent: '',
        kind: 'path',
        labels: { [lang]: 'Help', 'zh-CN': '帮助' },
        links: {},
        hidden: [],
        target: '/faq',
      };
      const menu = {
        siteId,
        slot: 'header',
        version: 0,
        items: [
          node,
          {
            ...node,
            id: 'delivery',
            kind: 'content',
            target: contentId,
            labels: { [lang]: code },
          },
        ],
      };
      const menuId = (await post('content/save-menu', menu).expect(200)).body
        .data.id;
      await read('menus/header').expect(404);
      await publish(menuId);
      return { siteId, contentId, read, draft, menu, publish, menuId };
    }
    const au = await prepare('au', 'en-AU', true);
    const sg = await prepare('sg', 'en-SG', false);
    expect((await au.read().expect(200)).body.data).toMatchObject({
      total: 1,
      list: [
        { requestedLocale: 'zh-CN', locale: 'en-AU', extra: { answer: 'au' } },
      ],
    });
    expect((await sg.read().expect(200)).body.data.total).toBe(0);
    expect(
      (await sg.read(undefined, 'en-SG').expect(200)).body.data.list[0].extra
        .answer,
    ).toBe('sg');
    await au.read(undefined, 'en-SG').expect(401);
    await au.read(undefined, 'zh-CN', 'sg').expect(401);
    expect(
      (await au.read('menus/header').expect(200)).body.data.items,
    ).toMatchObject([{ label: '帮助' }, { target: 'shipping', label: 'au' }]);
    expect(
      (await sg.read('menus/header').expect(200)).body.data.items,
    ).toHaveLength(1);
    const query = { siteId: au.siteId, slot: 'header' };
    await post('content/menu', query, first, '2').expect(403);
    const version = (await post('content/menu', query).expect(200)).body.data
      .version;
    await post('content/save-menu', {
      ...au.menu,
      version,
      items: [{ ...au.menu.items[1], target: sg.contentId }],
    }).expect(400);
    await post('content/save-menu', {
      ...au.menu,
      version,
      items: [{ ...au.menu.items[0], hidden: ['zh-CN'] }],
    }).expect(200);
    expect(
      (await au.read('menus/header').expect(200)).body.data.items,
    ).toHaveLength(2);
    await au.publish(au.menuId, 'en-AU', version + 1);
    expect(
      (await au.read('menus/header').expect(200)).body.data.items,
    ).toHaveLength(0);
    const page = (filter: string) =>
      post('content/page', {
        siteId: au.siteId,
        typeId,
        locale: 'zh-CN',
        filter,
      }).expect(200);
    expect((await page('missing')).body.data.total).toBe(1);
    const zh = {
      ...au.draft,
      contentId: au.contentId,
      locale: 'zh-CN',
      title: '配送范围？',
      extra: { answer: '澳洲' },
    };
    await post('content/save', zh).expect(200);
    await au.publish(au.contentId, 'zh-CN');
    expect((await page('published')).body.data.total).toBe(1);
    expect((await au.read().expect(200)).body.data.list[0].extra.answer).toBe(
      '澳洲',
    );
    await post('content/save', {
      ...au.draft,
      contentId: au.contentId,
      version: 2,
      title: 'New question',
    }).expect(200);
    await au.publish(au.contentId, 'en-AU', 3);
    expect((await page('stale')).body.data.total).toBe(1);
    await au.publish(au.contentId, 'zh-CN', 3, 'offline');
    expect((await au.read().expect(200)).body.data.total).toBe(0);
    const single = (
      await post('content/type', {
        code: 'settings',
        name: '网站设置',
        enabled: true,
        mode: 'single',
      }).expect(200)
    ).body.data.id;
    const settings = { ...au.draft, slug: 'home', typeId: single, extra: {} };
    const id = (await post('content/save', settings).expect(200)).body.data.id;
    await post('content/save', { ...settings, slug: 'other' }).expect(400);
    await au.publish(id);
    expect((await au.read('single/settings').expect(200)).body.data.slug).toBe(
      'home',
    );
  });
  describe('T78 内容与分发', () => {
    async function prepare(tenant = first) {
      const write = (path: string, body: object) => post(path, body, tenant);
      await locale('en', null, tenant);
      await locale('en-AU', 'en', tenant);
      const siteId = (
        await add('au', { locales: ['en', 'en-AU'] }, tenant).expect(200)
      ).body.data.id;
      const channelId = (
        await write('channel/add', {
          data: { siteId, name: '首页', slug: 'home', type: 'page', sort: 0 },
        }).expect(200)
      ).body.data.id;
      const typeId = (
        await write('content/type', {
          code: 'post',
          name: '文章',
          enabled: true,
        }).expect(200)
      ).body.data.id;
      const draft = {
        siteId,
        channelId,
        typeId,
        sort: 0,
        slug: 'welcome',
        locale: 'en',
        title: 'Welcome',
        body: '<p>内容</p><script>bad()</script>',
        summary: '摘要',
        extra: {},
        seo: {},
        mediaIds: [],
        translateStatus: 'reviewed',
        version: 0,
      };
      const contentId = (await write('content/save', draft).expect(200)).body
        .data.id;
      const query = { siteId, contentId, locale: 'en' };
      const secret = randomBytes(32).toString('hex');
      const keyHash = createHash('sha256').update(secret).digest('hex');
      await write('content/configure', {
        siteId,
        keyHash,
        version: 0,
        webhook: '',
      }).expect(200);
      const read = (language = 'en', key = secret) =>
        request(app.getHttpServer())
          .get('/open/v1/au/' + language + '/contents/welcome')
          .set(
            'Authorization',
            'Bearer cms.' + tenant + '.' + siteId + '.' + key,
          );
      return { draft, query, read, secret };
    }
    it('平台自有栏目、内容和分发独立于同编码的业务站点', async () => {
      const platform = await prepare('0');
      const business = await prepare();
      await post('content/detail', business.query, '0').expect(404);
      await post('content/detail', platform.query, first).expect(404);
      await platform.read().expect(404);
      await post(
        'content/action',
        {
          ...platform.query,
          action: 'publish',
          version: 1,
        },
        '0',
      ).expect(200);
      expect((await platform.read('en-AU').expect(200)).body.data.title).toBe(
        'Welcome',
      );
      await business.read().expect(404);
      await platform.read('en', business.secret).expect(401);
    });
    it('已发布内容的媒体可读，拒绝未引用的附件和下线后的旧地址', async () => {
      const { draft, query, read, secret } = await prepare();
      const png = Buffer.from(
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a4VsAAAAASUVORK5CYII=',
        'base64',
      );
      const fileId = (
        await request(app.getHttpServer())
          .post('/admin/file/asset/upload')
          .set('x-test-user', '1')
          .set('x-test-tenant', first)
          .attach('file', png, {
            filename: 'cover.png',
            contentType: 'image/png',
          })
          .expect(200)
      ).body.data.id;
      const media = {
        fileId,
        siteId: query.siteId,
        name: 'cover.png',
        folder: 'cover',
        alt: { en: 'Cover' },
      };
      await post('content/media', media, first, '3').expect(400);
      const id = (await post('content/media', media).expect(200)).body.data.id;
      await post('content/save', {
        ...draft,
        ...query,
        mediaIds: [id],
        version: 1,
      }).expect(200);
      await post('content/action', {
        ...query,
        action: 'publish',
        version: 2,
      }).expect(200);
      const m = (await read().expect(200)).body.data.media[0];
      expect(m).toMatchObject({ id, alt: 'Cover' });
      const fetchMedia = (path: string) =>
        request(app.getHttpServer())
          .get(path)
          .set(
            'Authorization',
            'Bearer cms.' + first + '.' + query.siteId + '.' + secret,
          );
      await fetchMedia(m.url + '1').expect(404);
      expect((await fetchMedia(m.url).expect(200)).body).toEqual(png);
      await post('content/action', {
        ...query,
        action: 'offline',
        version: 3,
      }).expect(200);
      await fetchMedia(m.url).expect(404);
    });
    it('按站点校验密钥，回退到已发布版本，草稿隔离、版本还原和下线立即生效', async () => {
      const { draft, query, read } = await prepare();
      await post('content/detail', query, second).expect(404);
      await post('content/page', { siteId: query.siteId }, first, '2').expect(
        403,
      );
      await read('en', 'bad').expect(401);
      await read().expect(404);
      await post('content/action', {
        ...query,
        version: 1,
        action: 'publish',
      }).expect(200);
      expect((await read('en-AU').expect(200)).body.data).toMatchObject({
        locale: 'en',
        title: 'Welcome',
        body: '<p>内容</p>',
      });
      await post('content/save', {
        ...draft,
        ...query,
        title: 'New',
        version: 2,
      }).expect(200);
      await post('content/save', { ...draft, ...query, version: 2 }).expect(
        400,
      );
      expect((await read().expect(200)).body.data.title).toBe('Welcome');
      expect(
        (
          await post('content/page', {
            siteId: query.siteId,
            keyword: 'New',
          }).expect(200)
        ).body.data.total,
      ).toBe(1);
      const { history } = (await post('content/detail', query).expect(200)).body
        .data;
      expect(history).toHaveLength(2);
      await post('content/action', {
        ...query,
        version: 3,
        action: 'restore',
        versionId: history[1].id,
      }).expect(200);
      expect(
        (await post('content/detail', query).expect(200)).body.data.title,
      ).toBe('Welcome');
      await post('content/action', {
        ...query,
        version: 4,
        action: 'offline',
      }).expect(200);
      await read().expect(404);
      await post('content/configure', {
        siteId: query.siteId,
        version: 1,
        keyHash: '',
        webhook: '',
      }).expect(200);
      await read().expect(401);
    });
    it('拒绝跨站、外链、单页重复与多余字段，按语言定时发布', async () => {
      const { draft, query, read } = await prepare();
      const sg = (await add('sg').expect(200)).body.data;
      await post('content/save', { ...draft, siteId: sg.id }).expect(400);
      const external = (
        await post('channel/add', {
          data: {
            siteId: query.siteId,
            name: '链接',
            type: 'external',
            linkUrl: 'https://example.com',
            sort: 1,
            slug: 'out',
          },
        }).expect(200)
      ).body.data;
      await post('content/save', {
        ...draft,
        channelId: external.id,
        slug: 'out',
      }).expect(400);
      await post('content/save', { ...draft, slug: 'second' }).expect(400);
      await post('content/save', draft).expect(400);
      await post('content/save', {
        ...draft,
        ...query,
        version: 1,
        extra: { invalid: 1 },
      }).expect(400);
      await post('content/save', {
        ...draft,
        ...query,
        locale: 'en-AU',
        title: 'Local',
      }).expect(200);
      await post('content/save', { ...draft, ...query, version: 1 }).expect(
        200,
      );
      const local = { ...query, locale: 'en-AU' };
      const detail = (
        await post('content/page', { siteId: query.siteId }).expect(200)
      ).body.data.list[0];
      expect(detail.editions).toContainEqual(
        expect.objectContaining({ locale: 'en-AU', translateStatus: 'stale' }),
      );
      await post('content/action', {
        ...local,
        action: 'publish',
        version: 2,
        publishAt: new Date(Date.now() + 60000).toISOString(),
      }).expect(200);
      await read('en-AU').expect(404);
      await db.query(
        'UPDATE cms_content_i18n SET publish_at=UTC_TIMESTAMP() WHERE status=?',
        ['scheduled'],
      );
      await app
        .get(RequestContext)
        .run({ tenantId: first }, () => app.get(CmsPublicationWorker).tick());
      expect((await read('en-AU').expect(200)).body.data.title).toBe('Local');
      await read().expect(404);
      await post('channel/update', {
        id: draft.channelId,
        version: 1,
        data: { type: 'list' },
      }).expect(400);
    });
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
