import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, realpath, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { LocalBlobStore } from '../src/modules/file/storage/local.store.js';
import {
  CompositionRunner,
  RetryStep,
  type LocalAction,
} from '../src/core/composition/runner.js';
import { CompositionRegistry } from '../src/core/composition/monitor.js';
import { SupplierEntity } from '../src/modules/purchasing/entity/supplier.entity.js';
import { assertTestDatabase } from './support/test-database.js';
import type { INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types.js';
import { DataSource } from 'typeorm';
import { AppModule } from '../src/app.module.js';
import { configureApp } from '../src/app.setup.js';
import { AdminAuth } from '../src/core/endpoint/endpoint-auth.js';
import { RequestContext } from '../src/core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../src/core/tenant/tenant-repository.js';
import { TenantSource } from '../src/core/tenant/tenant-source.js';
import {
  SystemTenant,
  TenantPackage,
  TenantQuotas,
} from '../src/modules/tenant/entity/tenant.entity.js';
import { DEFAULT_MENUS } from '../src/database/seeds/menus.js';
import { SystemMenu } from '../src/modules/system/entity/system.entity.js';
import { SystemTenantService } from '../src/modules/system/service/system-tenant.service.js';
import { PermissionRegistry } from '../src/core/permission/permission-registry.js';
import { BlobStore } from '../src/modules/file/storage/blob-store.js';
import { TestAdminAuth } from './support/test-auth.js';
import { clearTestRedis, rawRedis } from './support/test-redis.js';
import { buildOpenApiDocument } from '../src/core/swagger/swagger.js';
import { TenantSeedService } from '../src/modules/tenant/service/tenant-seed.service.js';
import { PlatformMenus1794412800001 } from '../src/database/migrations/1794412800001-PlatformMenus.js';
import { FileAssetEntity } from '../src/modules/file/entity/file-asset.entity.js';

/** 只替换HTTP登录取身份的入口；租户目录、真实系统角色/菜单/套餐/配额均不替换。 */
describe('T31 平台租户管理、初始化与事务配额', () => {
  let app: INestApplication<App>,
    ds: DataSource,
    context: RequestContext,
    repos: TenantRepositoryFactory,
    system: SystemTenantService;
  let platformUser: string,
    tenantUser: string,
    allMenus: string[],
    allPackage: string;
  // 每个用例使用全新的私有目录，真实落盘并从另一个适配器回读。
  let root: string;
  let writer: LocalBlobStore;
  let reader: LocalBlobStore;
  const store: BlobStore = {
    put: (key, data) => writer.put(key, data),
    get: (key, max) => reader.get(key, max),
    discard: (key) => writer.discard(key),
  };
  async function objects() {
    const entries = await readdir(root, {
      recursive: true,
      withFileTypes: true,
    });
    return entries
      .filter((e) => e.isFile())
      .map((e) =>
        join(e.parentPath, e.name)
          .slice(root.length + 1)
          .replaceAll('\\', '/'),
      );
  }
  afterEach(async () => {
    if (root) await rm(root, { recursive: true, maxRetries: 3, force: true });
  });
  const http = (
    path: string,
    body: object = {},
    tenant = '0',
    user = platformUser,
  ) =>
    request(app.getHttpServer())
      .post('/admin/' + path)
      .set('x-test-tenant', tenant)
      .set('x-test-user', user)
      .send(body);
  const get = (path: string, tenant = '0', user = platformUser) =>
    request(app.getHttpServer())
      .get('/admin/' + path)
      .set('x-test-tenant', tenant)
      .set('x-test-user', user);
  const pack = async (quotas: Partial<TenantQuotas> = {}) =>
    (
      await http('platform/package/add', {
        data: {
          code: 'basic',
          name: '基础版',
          enabled: true,
          menuIds: allMenus,
          quotas: Object.assign(new TenantQuotas(), quotas),
        },
      }).expect(200)
    ).body.data;
  const tenantBody = (packageId: string, code = 'demo') => ({
    data: {
      code,
      name: '演示租户',
      packageId,
      domains: [code + '.example.test'],
      enabled: true,
    },
    adminUsername: 'admin',
    adminPassword: 'StrongPassword8',
  });
  beforeAll(async () => {
    const module = await Test.createTestingModule({ imports: [AppModule] })
      .overrideProvider(AdminAuth)
      .useClass(TestAdminAuth)
      .overrideProvider(BlobStore)
      .useValue(store)
      .compile();
    app = module.createNestApplication();
    configureApp(app);
    await app.init();
    ds = app.get(DataSource);
    context = app.get(RequestContext);
    repos = app.get(TenantRepositoryFactory);
    system = app.get(SystemTenantService);
    assertTestDatabase(ds.options.database, process.env.DB_NAME);
  });
  afterAll(async () => {
    await app?.close();
  });
  beforeEach(async () => {
    assertTestDatabase(ds.options.database, process.env.DB_NAME);
    for (const table of [
      'sys_user_role',
      'sys_user_supervisor',
      'sys_user',
      'sys_role',
      'sys_org',
      'sys_menu',
      'file_asset',
      'sys_operation_log',
    ])
      await ds.query(`DELETE FROM ${table}`);
    await ds.query('TRUNCATE TABLE sys_tenant');
    await ds.query('TRUNCATE TABLE sys_package');
    const redis = rawRedis();
    try {
      await clearTestRedis(redis);
    } finally {
      await redis.quit();
    }
    root = await mkdtemp(join(await realpath(tmpdir()), 'jim-quota-'));
    writer = new LocalBlobStore(root);
    reader = new LocalBlobStore(root);
    const hash = await system.passwordHash('StrongPassword8');
    await context.run({ tenantId: '0' }, () =>
      ds.transaction(async (manager) => {
        const root = await repos.for(SystemMenu).insert(
          {
            scope: 'tenant',
            type: 'directory',
            path: '/system',
            title: '系统',
            parentId: null,
            icon: null,
            rank: 0,
            component: null,
            permission: null,
            hidden: false,
            keepAlive: false,
          },
          manager,
        );
        const page = await repos.for(SystemMenu).insert(
          {
            scope: 'tenant',
            type: 'page',
            path: '/system/user',
            title: '用户',
            parentId: root,
            component: 'system/user',
            permission: 'system:user:page',
            rank: 0,
            hidden: false,
            keepAlive: false,
          },
          manager,
        );
        allMenus = [root, page];
        for (const permission of app
          .get(PermissionRegistry)
          .all()
          .map((item) => item.code)
          .filter(
            (code) =>
              !code.startsWith('platform:') &&
              !code.startsWith('system:menu:') &&
              code !== 'system:parameter:page' &&
              code !== 'system:user:page',
          ))
          allMenus.push(
            await repos.for(SystemMenu).insert(
              {
                scope: 'tenant',
                type: 'button',
                path: '',
                title: permission,
                parentId: page,
                permission,
                rank: 0,
                hidden: false,
                keepAlive: false,
              },
              manager,
            ),
          );
        await repos.for(SystemMenu).insert(
          {
            scope: 'platform',
            type: 'page',
            path: '/platform/tenant',
            component: 'platform/tenant',
            title: '租户',
            parentId: null,
            permission: 'platform:tenant:page',
            rank: 0,
            hidden: false,
            keepAlive: false,
          },
          manager,
        );
        allPackage = await repos.for(TenantPackage).insert(
          {
            code: 'all',
            name: '全部',
            enabled: true,
            menuIds: allMenus,
            quotas: new TenantQuotas(),
          },
          manager,
        );
        const id = await repos.for(SystemTenant).insert(
          {
            code: 'default',
            name: '默认租户',
            packageId: allPackage,
            domains: [],
            enabled: true,
            expiresAt: null,
          },
          manager,
        );
        expect(id).toBe('1');
        platformUser = (
          await system.initialize(
            manager,
            '平台',
            'admin',
            hash,
            'platform_admin',
          )
        ).userId;
      }),
    );
    tenantUser = await context.run({ tenantId: '1' }, () =>
      ds.transaction(
        async (manager) =>
          (await system.initialize(manager, '默认组织', 'admin', hash)).userId,
      ),
    );
  });
  it('并行批次等待汇合，恢复时核验本人、版本和原始输入，不重放成功分支', async () => {
    const runner = app.get(CompositionRunner),
      key = randomUUID();
    const actor = { tenantId: '0', userId: platformUser };
    const plan = {
      name: 'parallelTest',
      mode: 'saga',
      steps: [
        { action: 'a.post', compensate: 'a.undo', after: [] },
        { action: 'b.post', compensate: 'b.undo', after: [] },
        { action: 'c.join', compensate: 'c.undo', after: ['a.post', 'b.post'] },
      ],
    };
    const log: string[] = [];
    const actions = new Map<string, LocalAction>();
    let unlock!: () => void, entered!: () => void;
    const barrier = new Promise<void>((resolve) => {
      unlock = resolve;
    });
    const waiting = new Promise<void>((resolve) => {
      entered = resolve;
    });
    let broken = true,
      fatal = false;
    for (const { action, compensate } of plan.steps)
      for (const name of [action, compensate])
        actions.set(name, {
          permission: 'purchasing:supplier:add',
          async execute() {
            log.push(name);
            if (name === 'a.post') await barrier;
            if (name === 'b.post') {
              entered();
              if (fatal) throw Error('拒绝');
              if (broken) throw new RetryStep();
            }
          },
        });
    const run = () =>
      context.run(actor, () => runner.run(plan, key, {}, actions));
    const pending = run();
    await waiting;
    expect((await run()).phase).toBe('running');
    unlock();
    expect(await pending).toEqual({
      phase: 'paused',
      completed: ['a.post'],
      failedAction: 'b.post',
    });
    broken = false;
    let changed = true;
    app.get(CompositionRegistry).register(plan.name, async () => ({
      plan,
      key,
      input: changed ? { wrong: true } : {},
      actions,
    }));
    const page = 'task/composition/page',
      resume = 'task/composition/resume';
    const data = (await http(page, { page: 1 }).expect(200)).body.data;
    expect(data.list[0]).toMatchObject({
      canResume: true,
      failureCode: 'retry_limit',
      name: plan.name,
    });
    expect(JSON.stringify(data)).not.toMatch(/fingerprint|runKey|lease/);
    const { id } = data.list[0];
    const operations = (
      await http('task/composition/operations', {
        page: 1,
        alertsOnly: true,
      }).expect(200)
    ).body.data;
    expect(operations.alerts).toBeGreaterThan(0);
    expect(
      operations.list.find((row: { id: string }) => row.id === id),
    ).toMatchObject({ canResume: false, canRequest: true, alert: true });
    const ref = { id, version: data.list[0].version };
    await http('task/composition/request-recovery', ref).expect(200);
    await http('task/composition/request-recovery', ref).expect(400);
    const logs = (
      await http('task/composition/operations-history', { id }).expect(200)
    ).body.data.list;
    expect(logs[0].kind).toBe('requested');
    const refreshed = (await http(page, { page: 1 })).body.data.list[0];
    expect(refreshed.recoveryRequested).toBe(true);
    const version = refreshed.version;
    await http(resume, { id, version: version + 1 }).expect(400);
    await http(resume, { id, version }).expect(400);
    changed = false;
    expect(
      (await http(resume, { id, version }).expect(200)).body.data.phase,
    ).toBe('completed');
    await http(resume, { id, version }).expect(400);
    expect(log.slice(0, 2).sort()).toEqual(['a.post', 'b.post']);
    expect(log.slice(2)).toEqual(['b.post', 'c.join']);
    const history = 'task/composition/history';
    const events = (await http(history, { id }).expect(200)).body.data.list;
    expect(events.map((e: { kind: string }) => e.kind)).toEqual([
      'committed',
      'committed',
      'resume',
      'requested',
      'failed',
      'committed',
    ]);
    expect(events[4]).toMatchObject({
      action: 'b.post',
      failureCode: 'retry_limit',
    });
    expect(JSON.stringify(events)).not.toMatch(
      /fingerprint|runKey|lease|createdBy|tenantId|input/,
    );
    expect(
      (await http(history, { id, before: events[2].id }).expect(200)).body.data
        .list,
    ).toEqual(events.slice(3));
    await http(history, { id, before: 'abc' }).expect(400);
    fatal = true;
    expect(
      (
        await context.run(actor, () =>
          runner.run(plan, randomUUID(), {}, actions),
        )
      ).phase,
    ).toBe('compensated');
    expect(log.at(-1)).toBe('a.undo');
  });
  it('编排事务同键并发只生效一次，条件、回滚、恢复和补偿按当前身份执行', async () => {
    const runner = app.get(CompositionRunner);
    const repo = repos.for(SupplierEntity);
    const name = randomUUID();
    const actor = { tenantId: '0', userId: platformUser };
    const actions = new Map<string, LocalAction>();
    const calls: string[] = [];
    const add = (action: string, execute: LocalAction['execute']) =>
      actions.set(action, { permission: 'purchasing:supplier:add', execute });
    add('purchase.post', async ({ manager }) => {
      await repo.insert({ name }, manager);
      calls.push('post');
    });
    add('stock.add', async () => {
      throw new Error('模拟永久失败');
    });
    add('purchase.reverse', async ({ manager }) => {
      const supplier = await repo
        .query('s', manager)
        .andWhere('s.name=:name', { name })
        .getOneOrFail();
      await repo.update([supplier.id], { enabled: false }, manager);
      calls.push('undo');
    });
    add('stock.reverse', async () => {
      throw Error('未执行的步骤不得补偿');
    });
    const saga = {
      name: 'receive',
      mode: 'saga',
      steps: [
        { action: 'purchase.post', compensate: 'purchase.reverse' },
        {
          action: 'stock.add',
          compensate: 'stock.reverse',
          retries: 1,
          when: { field: 'stock', equals: true },
        },
      ],
    };
    const run = (
      key: string,
      command: 'run' | 'resume' | 'cancel' = 'run',
      stock = true,
    ) => runner.run(saga, key, { stock }, actions, command);
    const count = () =>
      repo.query('s').andWhere('s.name=:name', { name }).getCount();
    await context.run(actor, async () => {
      const atomic = {
        name: 'roll',
        mode: 'atomic',
        steps: [{ action: 'purchase.post' }, { action: 'stock.add' }],
      };
      expect((await runner.run(atomic, name, {}, actions)).phase).toBe(
        'failed',
      );
      expect(await count()).toBe(0);
      calls.length = 0;
      const result = await Promise.all([run(name), run(name)]);
      expect(result.map((r) => r.phase)).toEqual([
        'compensated',
        'compensated',
      ]);
      expect(calls).toEqual(['post', 'undo']);
      expect(await count()).toBe(1);
      await expect(run(name, 'run', false)).rejects.toThrow(/幂等键/);
      expect((await run(randomUUID(), 'run', false)).phase).toBe('completed');
      let attempts = 0;
      add('stock.add', async () => {
        if (++attempts <= 2) throw new RetryStep();
      });
      const pending = randomUUID();
      expect((await run(pending)).phase).toBe('paused');
      expect((await run(pending)).phase).toBe('paused');
      expect(attempts).toBe(2);
      expect((await run(pending, 'resume')).phase).toBe('completed');
      expect(attempts).toBe(3);
      expect(await count()).toBe(3);
      add('stock.add', async () => {
        throw new RetryStep();
      });
      const cancel = randomUUID();
      expect((await run(cancel)).phase).toBe('paused');
      expect((await run(cancel, 'cancel')).phase).toBe('compensated');
      const reverseOrder: string[] = [];
      const extended = {
        ...saga,
        steps: [
          ...saga.steps,
          { action: 'supply.link', compensate: 'supply.unlink' },
        ],
      };
      const broken = randomUUID();
      add('stock.add', async () => {});
      add('supply.link', async () => {
        throw new Error('单据校验未通过');
      });
      add('supply.unlink', async () => {
        throw new Error('不应补偿未完成步骤');
      });
      add('stock.reverse', async () => {
        throw new Error('第一次补偿失败');
      });
      const retryUndo = () =>
        runner.run(extended, broken, { stock: true }, actions);
      expect(await retryUndo()).toMatchObject({
        phase: 'compensating',
        failedAction: 'stock.reverse',
      });
      add('stock.reverse', async () => {
        reverseOrder.push('stock');
      });
      add('purchase.reverse', async () => {
        reverseOrder.push('purchase');
      });
      expect((await retryUndo()).phase).toBe('compensated');
      expect(reverseOrder).toEqual(['stock', 'purchase']);
      const before = await count();
      add('stock.add', async () => {
        await new Promise((resolve) => setTimeout(resolve, 25));
      });
      expect(
        (
          await runner.run(
            {
              ...atomic,
              steps: [atomic.steps[0], { action: 'stock.add', timeoutMs: 10 }],
            },
            randomUUID(),
            {},
            actions,
          )
        ).phase,
      ).toBe('paused');
      expect(await count()).toBe(before);
      actions.get('stock.add')!.permission = 'file:storage:update';
      await expect(run(randomUUID())).rejects.toThrow(/高风险/);
    });
    actions.get('stock.add')!.permission = 'purchasing:supplier:add';
    await expect(
      context.run({ tenantId: '0', userId: '999999999' }, () => run(name)),
    ).rejects.toThrow();
  });

  it('升级旧库后不再授权内置 AI，旧套餐仍能回读和编辑，其他配额保留', async () => {
    const { id, menuIds } = await context.run({ tenantId: '0' }, async () => {
      const repo = repos.for(SystemMenu);
      const base = {
        scope: 'tenant' as const,
        rank: 0,
        hidden: false,
        keepAlive: false,
      };
      const parentId = await repo.insert({
        ...base,
        type: 'directory',
        title: 'AI能力',
        path: '/ai',
        parentId: null,
      });
      const page = await repo.insert({
        ...base,
        type: 'page',
        title: 'AI配置',
        path: '/ai/config',
        component: 'ai/config',
        permission: 'ai:config:info',
        parentId,
      });
      const button = await repo.insert({
        ...base,
        type: 'button',
        title: '配置',
        path: '',
        parentId: page,
        permission: 'ai:config:update',
      });
      const menuIds = [parentId, page, button];
      const quotas = Object.assign(new TenantQuotas(), {
        aiTokensMonthly: 50,
        mcpCallsMonthly: 23,
      });
      const id = await repos.for(TenantPackage).insert({
        code: 'legacy',
        name: '旧套餐',
        enabled: true,
        menuIds,
        quotas,
      });
      return { id, menuIds };
    });
    const menus = (await http('platform/package/menus').expect(200)).body.data;
    expect(JSON.stringify(menus)).not.toContain('ai:config');
    expect(
      JSON.stringify((await get('session/menu').expect(200)).body.data),
    ).not.toContain('ai:config');
    const old = (await http('platform/package/info', { id }).expect(200)).body
      .data;
    expect(old.quotas).not.toHaveProperty('aiTokensMonthly');
    expect(old.quotas.mcpCallsMonthly).toBe(23);
    await http('platform/package/update', {
      id,
      version: old.version,
      data: { name: '编辑旧套餐', quotas: old.quotas, menuIds },
    }).expect(200);
    await http('platform/package/add', {
      data: {
        code: 'extra',
        name: '新套餐',
        enabled: true,
        menuIds,
        quotas: old.quotas,
      },
    }).expect(400);
  });
  it('T98 只有平台可读进程快照，响应不包含主机和连接信息', async () => {
    const directory = DEFAULT_MENUS.find((dir) => dir.path === '/platform')!;
    const page = directory.pages.find((p) => p.path === '/platform/monitor')!;
    expect(page.permission).toBe('platform:monitor:info');
    const scope = page.scope ?? directory.scope;
    expect(scope).toBe('platform');
    await context.run({ tenantId: '0' }, () =>
      repos.for(SystemMenu).insert({
        scope,
        type: 'page',
        path: page.path,
        component: page.component,
        title: page.title,
        parentId: null,
        permission: page.permission,
        rank: 10,
        hidden: page.hidden ?? false,
        keepAlive: false,
      }),
    );
    const visible = (await get('session/menu').expect(200)).body.data;
    expect(visible.menus).toContainEqual(
      expect.objectContaining({
        path: '/platform/monitor',
        component: 'platform/monitor',
      }),
    );
    const tenant = (await get('session/menu', '1', tenantUser).expect(200)).body
      .data;
    expect(JSON.stringify(tenant.menus)).not.toContain('/platform/monitor');
    const packages = (await http('platform/package/menus').expect(200)).body
      .data;
    expect(JSON.stringify(packages)).not.toContain('platform:monitor:info');
    await get('platform/monitor/info', '1', tenantUser).expect(403);
    const response = await get('platform/monitor/info').expect(200);
    expect(response.headers['cache-control']).toContain('no-store');
    expect(response.body.data).toEqual({
      services: expect.arrayContaining([
        expect.objectContaining({
          name: 'code-preview',
          mode: 'local',
        }),
      ]),
      cpuPercent: expect.any(Number),
      memoryPercent: expect.any(Number),
      diskPercent: expect.any(Number),
      sampledAt: expect.any(String),
      uptimeSeconds: expect.any(Number),
      rssBytes: expect.any(Number),
      heapUsedBytes: expect.any(Number),
      heapTotalBytes: expect.any(Number),
      database: true,
      redis: true,
      elapsedMs: expect.any(Number),
    });
    expect(response.body.data.rssBytes).toBeGreaterThan(0);
  });
  it('schema和OpenAPI保留新增能力及固定operationId，套餐菜单树含按钮且无平台菜单', async () => {
    const schema = (await get('platform/tenant/schema').expect(200)).body.data;
    expect(schema.api).toContain('add');
    expect(schema.actions.add.writable).toContain('packageId');
    const menus = (await http('platform/package/menus').expect(200)).body.data;
    expect(
      menus[0].children[0].children.some(
        (menu: { type: string }) => menu.type === 'button',
      ),
    ).toBe(true);
    expect(JSON.stringify(menus)).not.toContain('platform:tenant:page');
    const doc = buildOpenApiDocument(app, 'test');
    expect(doc.paths['/admin/platform/tenant/add'].post?.operationId).toBe(
      'platformTenantAdd',
    );
    expect(doc.paths['/admin/platform/package/menus'].post?.operationId).toBe(
      'platformPackageMenus',
    );
  });
  it('创建租户与组织/超管角色/账号同事务完成，密码不外露，概况只读且有持久化审计', async () => {
    const p = await pack({ maxUsers: 5 });
    const created = (
      await http('platform/tenant/add', tenantBody(p.id)).expect(200)
    ).body.data;
    expect(created.id).not.toBe('1');
    expect(JSON.stringify(created)).not.toMatch(/StrongPassword|passwordHash/);
    const [users] = await ds.query(
      'SELECT COUNT(*) count FROM sys_user WHERE tenant_id=?',
      [created.id],
    );
    expect(Number(users.count)).toBe(1);
    const usage = (
      await http('platform/tenant/usage', { id: created.id }).expect(200)
    ).body.data;
    expect(usage).toMatchObject({
      tenantId: created.id,
      users: 1,
      storageBytes: '0',
      quotas: { maxUsers: 5 },
    });
    const [audit] = await ds.query(
      "SELECT COUNT(*) count FROM sys_operation_log WHERE tenant_id=0 AND action='platform:cross-tenant-read'",
    );
    expect(Number(audit.count)).toBeGreaterThan(0);
    expect(await app.get(TenantSource).byCode('demo')).toMatchObject({
      id: created.id,
      enabled: true,
    });
  });
  it('密码策略错误定位adminPassword，初始化失败回滚租户，弱口令不创建记录', async () => {
    const p = await pack();
    const response = await http('platform/tenant/add', {
      ...tenantBody(p.id),
      adminPassword: '123456',
    }).expect(400);
    expect(
      response.body.data.errors.some(
        (error: { field: string }) => error.field === 'adminPassword',
      ),
    ).toBe(true);
    const initialize = vi
      .spyOn(system, 'initialize')
      .mockRejectedValueOnce(new Error('模拟初始化失败'));
    await http('platform/tenant/add', tenantBody(p.id)).expect(500);
    initialize.mockRestore();
    const [rows] = await ds.query('SELECT COUNT(*) count FROM sys_tenant');
    expect(Number(rows.count)).toBe(1);
  });
  it('域名并发竞争只成功一个，归一化后全局唯一；停用套餐不可新分配但不影响已有租户', async () => {
    const p = await pack();
    const a = tenantBody(p.id, 'tenant-a'),
      b = tenantBody(p.id, 'tenant-b');
    a.data.domains = ['SHARED.EXAMPLE.TEST:80'];
    b.data.domains = ['shared.example.test'];
    const results = await Promise.all([
      http('platform/tenant/add', a),
      http('platform/tenant/add', b),
    ]);
    expect(
      results.map((result) => result.status).sort((a, b) => a - b),
    ).toEqual([200, 400]);
    const winner = results.find((result) => result.status === 200)!.body.data;
    await http('platform/package/update', {
      id: p.id,
      version: p.version,
      data: { enabled: false },
    }).expect(200);
    expect(await app.get(TenantSource).packageMenuIds(winner.id)).toEqual(
      expect.arrayContaining(allMenus),
    );
    await http('platform/tenant/add', tenantBody(p.id, 'disabled-pack')).expect(
      400,
    );
    await http('platform/package/delete', { ids: [p.id] }).expect(400);
  });
  it('普通租户不能访问平台接口或菜单管理，也不能授予套餐外/平台权限', async () => {
    for (const path of [
      'platform/tenant/page',
      'platform/package/menus',
      'system/menu/page',
    ])
      await http(path, {}, '1', tenantUser).expect(403);
    await http(
      'system/role/add',
      {
        data: {
          code: 'forbidden-role',
          name: '越权',
          enabled: true,
          permissions: ['platform:tenant:page'],
          dataScope: 'all',
          customOrgIds: [],
        },
      },
      '1',
      tenantUser,
    ).expect(400);
  });
  it('模块配置按套餐菜单分组排序，角色缺少读取权限时仍能看到对应目录项', async () => {
    const parentId = allMenus[0];
    const addPage = (
      component: string,
      title: string,
      rank: number,
      hidden = false,
      directory = parentId,
    ) =>
      context.run({ tenantId: '0' }, () =>
        repos.for(SystemMenu).insert({
          scope: 'tenant',
          type: 'page',
          parentId: directory,
          path: `/${component}`,
          component,
          title,
          permission:
            component === 'workflow/workbench'
              ? 'workflow:instance:page'
              : `${component.replaceAll('/', ':')}:page`,
          rank,
          hidden,
        }),
      );
    const directory = await context.run({ tenantId: '0' }, () =>
      repos.for(SystemMenu).insert({
        scope: 'tenant',
        type: 'directory',
        parentId,
        path: '/access',
        title: '角色 / 权限',
        rank: 20,
      }),
    );
    const rolePage = await addPage(
      'system/role',
      '角色管理',
      10,
      false,
      directory,
    );
    const orgPage = await addPage('system/org', '组织管理', 10);
    const workbench = await addPage('workflow/workbench', '审批工作台', 30);
    const hidden = await addPage('system/user-role', '角色分配', 40, true);
    await addPage('system/parameter', '未开通的系统参数', 50);
    const pkg = (
      await http('platform/package/info', { id: allPackage }).expect(200)
    ).body.data;
    await http('platform/package/update', {
      id: pkg.id,
      version: pkg.version,
      data: {
        menuIds: [...allMenus, directory, rolePage, orgPage, workbench, hidden],
      },
    }).expect(200);

    const catalog = 'system/page-config/catalog';
    const menuTree = (readAll: boolean) => [
      {
        id: parentId,
        title: '系统',
        children: [
          {
            id: allMenus[1],
            resource: 'system:user',
            title: '用户',
            selectable: true,
          },
          {
            id: orgPage,
            resource: 'system:org',
            title: '组织管理',
            selectable: readAll,
          },
          {
            id: directory,
            title: '角色 / 权限',
            children: [
              {
                id: rolePage,
                resource: 'system:role',
                title: '角色管理',
                selectable: true,
              },
            ],
          },
        ],
      },
    ];
    expect((await get(catalog, '1', tenantUser).expect(200)).body.data).toEqual(
      {
        menus: menuTree(true),
      },
    );
    const grantable = 'system/permission/grantable';
    const options = (await get(grantable, '1', tenantUser).expect(200)).body
      .data.list;
    const orderedCodes = options.map((item: { code: string }) => item.code);
    expect(orderedCodes.indexOf('system:user:page')).toBeLessThan(
      orderedCodes.indexOf('system:org:page'),
    );
    expect(orderedCodes.indexOf('system:org:page')).toBeLessThan(
      orderedCodes.indexOf('system:role:page'),
    );
    expect(options).toContainEqual({
      code: 'system:role:page',
      label: '查看',
      groups: ['系统', '角色 / 权限', '角色管理'],
    });
    expect(options).not.toContainEqual(
      expect.objectContaining({ code: 'system:parameter:page' }),
    );
    expect(options).not.toContainEqual(
      expect.objectContaining({ code: 'platform:tenant:page' }),
    );

    const user = (
      await http(
        'system/user/create',
        {
          username: 'config-editor',
          nickname: '配置管理员',
          password: 'StrongPassword8',
        },
        '1',
        tenantUser,
      ).expect(200)
    ).body.data;
    await get(catalog, '1', user.id).expect(403);
    await get(grantable, '1', user.id).expect(403);
    const role = (
      await http(
        'system/role/add',
        {
          data: {
            code: 'config-editor',
            name: '配置管理员',
            enabled: true,
            permissions: [
              'system:page-config:info',
              'system:role:page',
              'system:user:page',
            ],
            dataScope: 'all',
            customOrgIds: [],
          },
        },
        '1',
        tenantUser,
      ).expect(200)
    ).body.data;
    await http(
      'system/user-role/add',
      { data: { userId: user.id, roleId: role.id } },
      '1',
      tenantUser,
    ).expect(200);
    expect((await get(catalog, '1', user.id).expect(200)).body.data).toEqual({
      menus: menuTree(false),
    });
    const editorOptions = (await get(grantable, '1', user.id).expect(200)).body
      .data.list;
    expect(editorOptions).toHaveLength(3);
    expect(editorOptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ code: 'system:page-config:info' }),
        expect.objectContaining({ code: 'system:role:page' }),
        expect.objectContaining({ code: 'system:user:page' }),
      ]),
    );
    await get('system/org/schema', '1', user.id).expect(403);
  });
  it('菜单管理可移动到组织与权限，仍仅在平台菜单中显示', async () => {
    const organization = await context.run({ tenantId: '0' }, () =>
      repos
        .for(SystemMenu)
        .query('m')
        .where('m.path = :path', { path: '/system' })
        .getOneOrFail(),
    );
    const platform = (
      await http('system/menu/add', {
        data: {
          type: 'directory',
          path: '/platform',
          title: '平台管理',
          scope: 'platform',
          rank: 10,
          hidden: false,
          keepAlive: false,
        },
      }).expect(200)
    ).body.data;
    const menu = (
      await http('system/menu/add', {
        data: {
          type: 'page',
          path: '/system/menu',
          component: 'system/menu',
          permission: 'system:menu:page',
          title: '菜单管理',
          parentId: platform.id,
          scope: 'platform',
          rank: 30,
          hidden: false,
          keepAlive: false,
        },
      }).expect(200)
    ).body.data;
    await http('system/menu/update', {
      id: menu.id,
      version: menu.version,
      data: { parentId: organization.id },
    }).expect(200);
    await http('system/menu/update', {
      id: organization.id,
      version: organization.version,
      data: { title: '组织与权限' },
    }).expect(200);
    const platformMenu = (await get('session/menu').expect(200)).body.data;
    expect(platformMenu.menus).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          path: '/system',
          children: expect.arrayContaining([
            expect.objectContaining({ id: menu.id, path: '/system/menu' }),
          ]),
        }),
      ]),
    );
    const tenantMenu = (await get('session/menu', '1', tenantUser).expect(200))
      .body.data;
    expect(JSON.stringify(tenantMenu.menus)).not.toContain('/system/menu');
    const packageMenus = (await http('platform/package/menus').expect(200)).body
      .data;
    expect(JSON.stringify(packageMenus)).not.toContain('system:menu:page');
  });
  it('并发新增用户在同事务锁租户后只允许剩余一个名额', async () => {
    const p = await pack({ maxUsers: 2 });
    const t = (await http('platform/tenant/add', tenantBody(p.id)).expect(200))
      .body.data;
    const [admin] = await ds.query(
      'SELECT id FROM sys_user WHERE tenant_id=?',
      [t.id],
    );
    const results = await Promise.all(
      ['user-a', 'user-b'].map((username) =>
        http(
          'system/user/create',
          { username, nickname: username, password: 'StrongPassword8' },
          t.id,
          admin.id,
        ),
      ),
    );
    expect(
      results.map((result) => result.status).sort((a, b) => a - b),
    ).toEqual([200, 400]);
    expect(
      results.find((result) => result.status === 400)!.body.message,
    ).toContain('用户数上限');
    const [count] = await ds.query(
      'SELECT COUNT(*) count FROM sys_user WHERE tenant_id=?',
      [t.id],
    );
    expect(Number(count.count)).toBe(2);
  });
  it('存储配额在写元数据事务检查，失败清理本次对象', async () => {
    const p = await pack({ storageMb: 0 });
    const t = (await http('platform/tenant/add', tenantBody(p.id)).expect(200))
      .body.data;
    const [admin] = await ds.query(
      'SELECT id FROM sys_user WHERE tenant_id=?',
      [t.id],
    );
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
      'base64',
    );
    await request(app.getHttpServer())
      .post('/admin/file/asset/upload')
      .set('x-test-tenant', t.id)
      .set('x-test-user', admin.id)
      .attach('file', png, 'probe.png')
      .expect(400);
    expect(await objects()).toHaveLength(0);
    const [count] = await ds.query(
      'SELECT COUNT(*) count FROM file_asset WHERE tenant_id=?',
      [t.id],
    );
    expect(Number(count.count)).toBe(0);
  });
  it('部分更新不重置域名/启用值，软删除立即停用目录且不物理删除业务数据', async () => {
    const p = await pack(),
      created = (
        await http('platform/tenant/add', tenantBody(p.id)).expect(200)
      ).body.data;
    const disabled = (
      await http('platform/tenant/update', {
        id: created.id,
        version: created.version,
        data: { enabled: false },
      }).expect(200)
    ).body.data;
    const renamed = (
      await http('platform/tenant/update', {
        id: created.id,
        version: disabled.version,
        data: { name: '新名称' },
      }).expect(200)
    ).body.data;
    expect(renamed.enabled).toBe(false);
    expect(renamed.domains).toEqual(['demo.example.test']);
    await http('platform/tenant/delete', { ids: [created.id] }).expect(200);
    expect(await app.get(TenantSource).byId(created.id)).toBeNull();
    const [userCount] = await ds.query(
      'SELECT COUNT(*) count FROM sys_user WHERE tenant_id=?',
      [created.id],
    );
    expect(Number(userCount.count)).toBe(1);
  });
  it('并发文件上传只占用剩余一个名额，失败请求不遗留新对象', async () => {
    const p = await pack({ storageMb: 1 }),
      t = (await http('platform/tenant/add', tenantBody(p.id)).expect(200)).body
        .data;
    const [admin] = await ds.query(
      'SELECT id FROM sys_user WHERE tenant_id=?',
      [t.id],
    );
    // 独立测试库中的已有用量夹具；本用例只验证配额事务，不下载此夹具。
    await context.run({ tenantId: t.id }, () =>
      repos.for(FileAssetEntity).insert({
        name: 'fixture.png',
        mime: 'image/png',
        bytes: 1048576 - 67,
        objectKey: `tenants/${t.id}/00000000-0000-4000-8000-000000000000.png`,
        sha256: '0'.repeat(64),
      }),
    );
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
      'base64',
    );
    expect(png.length).toBe(67);
    const responses = await Promise.all(
      [1, 2].map(() =>
        request(app.getHttpServer())
          .post('/admin/file/asset/upload')
          .set('x-test-tenant', t.id)
          .set('x-test-user', admin.id)
          .attach('file', png, 'probe.png'),
      ),
    );
    expect(
      responses.map((response) => response.status).sort((a, b) => a - b),
    ).toEqual([200, 400]);
    const keys = await objects();
    expect(keys).toHaveLength(1);
    expect(await reader.get(keys[0]!, png.length)).toEqual(png);
  });
  it('seed可重复执行，保留现有账号密码，登记默认租户与demo及基础配额', async () => {
    const before = await ds.query(
      'SELECT id,password_hash FROM sys_user ORDER BY id',
    );
    const hash = await system.passwordHash('DifferentPassword9');
    for (let count = 0; count < 2; count++)
      await context.run({ tenantId: '0', userId: platformUser }, () =>
        ds.transaction((manager) =>
          app.get(TenantSeedService).seed(manager, hash),
        ),
      );
    const after = await ds.query(
      'SELECT id,password_hash FROM sys_user ORDER BY id',
    );
    for (const user of before)
      expect(
        after.find((row: { id: string }) => row.id === user.id).password_hash,
      ).toBe(user.password_hash);
    expect(after).toHaveLength(before.length + 1);
    const demo = await app.get(TenantSource).byCode('demo');
    expect(demo?.id).not.toBe('1');
    const [basic] = await ds.query(
      'SELECT quotas FROM sys_package WHERE code=?',
      ['basic'],
    );
    const quotas =
      typeof basic.quotas === 'string'
        ? JSON.parse(basic.quotas)
        : basic.quotas;
    expect(quotas.maxUsers).toBe(5);
  });
  it('菜单迁移保留原页面/按钮编号并移归平台，回退要求备份而非盲改新数据', async () => {
    await ds.query('DELETE FROM sys_menu');
    const original = await context.run({ tenantId: '1' }, async () => {
      const root = await repos.for(SystemMenu).insert({
        scope: 'tenant',
        type: 'directory',
        path: '/system',
        title: '系统',
        parentId: null,
        rank: 0,
        hidden: false,
        keepAlive: false,
      });
      const menu = await repos.for(SystemMenu).insert({
        scope: 'tenant',
        type: 'page',
        path: '/system/menu',
        component: 'system/menu',
        permission: 'system:menu:page',
        title: '菜单',
        parentId: root,
        rank: 0,
        hidden: false,
        keepAlive: false,
      });
      const button = await repos.for(SystemMenu).insert({
        scope: 'tenant',
        type: 'button',
        path: '',
        title: '删除',
        parentId: menu,
        permission: 'system:menu:delete',
        rank: 0,
        hidden: false,
        keepAlive: false,
      });
      return { menu, button };
    });
    await ds.query('ALTER TABLE sys_menu DROP COLUMN scope');
    const runner = ds.createQueryRunner();
    await runner.connect();
    try {
      const migration = new PlatformMenus1794412800001();
      await migration.up(runner);
      const existing = await ds.query(
        'SELECT id,tenant_id,scope FROM sys_menu WHERE id IN (?,?)',
        [original.menu, original.button],
      );
      expect(existing).toHaveLength(2);
      expect(
        existing.every(
          (row: { tenant_id: string; scope: string }) =>
            row.tenant_id === '0' && row.scope === 'platform',
        ),
      ).toBe(true);
      const pages = await ds.query(
        "SELECT component FROM sys_menu WHERE path IN ('/platform/tenant','/platform/package') ORDER BY path",
      );
      expect(pages.map((row: { component: string }) => row.component)).toEqual([
        'platform/package',
        'platform/tenant',
      ]);
      await expect(migration.down(runner)).rejects.toThrow('备份');
    } finally {
      await runner.release();
    }
  });
});
