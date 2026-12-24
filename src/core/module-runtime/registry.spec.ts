import 'reflect-metadata';
import {
  Body,
  ForbiddenException,
  Get,
  Inject,
  Module,
  Post,
  UnauthorizedException,
  type INestApplication,
} from '@nestjs/common';
import {
  APP_FILTER,
  APP_GUARD,
  APP_INTERCEPTOR,
  DiscoveryModule,
  DiscoveryService,
  Reflector,
} from '@nestjs/core';
import { Test } from '@nestjs/testing';
import { ClsModule, ClsServiceManager } from 'nestjs-cls';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { link, mkdtemp, rm, writeFile } from 'node:fs/promises';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import request from 'supertest';
import { vi } from 'vitest';
import type { AppConfigService } from '../config/app-config.service.js';
import { AdminController } from '../endpoint/endpoint.decorators.js';
import { EndpointGuard } from '../endpoint/endpoint.guard.js';
import { InternalAction } from '../endpoint/internal-action.js';
import { AllExceptionsFilter } from '../filters/all-exceptions.filter.js';
import { HealthService } from '../health/health.service.js';
import { ResponseInterceptor } from '../interceptors/response.interceptor.js';
import { Perms } from '../permission/perms.decorator.js';
import { RequestContext } from '../tenant/request-context.js';
import { signedCall, WireBusy } from '../services/wire.js';
import * as privateFiles from '../services/config.js';
import * as protocol from './protocol.js';
import {
  JimModule,
  JimModuleRegistry,
  createModuleWorker,
  loadModule,
  moduleDefinitionOf,
  probeModule,
  validateModuleConfig,
  type ModuleEntry,
} from './index.js';

class Profile {
  writes = 0;
  allowed = true;
  tenantId = '1';
  pause?: () => Promise<void>;
  constructor(readonly name: string) {}
}
@AdminController('parcel/order')
class OrderController {
  constructor(@Inject(Profile) private readonly profile: Profile) {}
  @Post('add')
  @Perms('parcel:order:add')
  async add(@Body() input: { quantity: number }) {
    this.profile.writes++;
    await this.profile.pause?.();
    return { name: this.profile.name, quantity: input.quantity };
  }
  @Get('info')
  @Perms('parcel:order:info')
  info() {
    return this.profile.name;
  }
  @Post('preview')
  @Perms('parcel:order:preview', { effect: 'read' })
  preview() {
    return this.profile.name;
  }
}
@JimModule({
  name: 'parcel-order',
  version: '1.0.0',
  contract: '1',
})
@Module({ controllers: [OrderController], providers: [Profile] })
class OrderModule {}
const def = moduleDefinitionOf(OrderModule)!;
const secret = randomBytes(32).toString('hex');
const root = await mkdtemp(join(tmpdir(), 'jim-module-'));
const path = join(root, 'manifest.json');
const replacement = join(root, 'next.json');
const apps: INestApplication[] = [];
const servers: Server[] = [];
async function create(name: string, config?: string) {
  const profile = new Profile(name);
  const context = new RequestContext(ClsServiceManager.getClsService());
  const reflector = new Reflector();
  const internal = new InternalAction();
  const guard = new EndpointGuard(
    reflector,
    context,
    {
      async authenticate(req) {
        if (req.headers.authorization !== 'Bearer test-token')
          throw new UnauthorizedException();
        const principal = {
          tenantId: profile.tenantId,
          userId: '2',
          orgId: '3',
        };
        return principal;
      },
      async resolveTenant() {
        throw Error('不支持免登录');
      },
    },
    {
      async authorize() {
        if (!profile.allowed) throw new ForbiddenException();
      },
    },
  );
  const testing = await Test.createTestingModule({
    imports: [
      DiscoveryModule,
      ClsModule.forRoot({ middleware: { mount: true } }),
      OrderModule,
    ],
    providers: [
      HealthService,
      {
        provide: JimModuleRegistry,
        inject: [DiscoveryService],
        useFactory: (discovery: DiscoveryService) =>
          new JimModuleRegistry(
            discovery,
            { jimModulesConfig: config } as AppConfigService,
            context,
            internal,
          ),
      },
      { provide: APP_GUARD, useValue: guard },
      {
        provide: APP_INTERCEPTOR,
        useValue: new ResponseInterceptor(reflector),
      },
      { provide: APP_INTERCEPTOR, useExisting: JimModuleRegistry },
      { provide: APP_FILTER, useClass: AllExceptionsFilter },
    ],
  })
    .overrideProvider(Profile)
    .useValue(profile)
    .compile();
  const app = testing.createNestApplication();
  apps.push(app);
  return { app, profile };
}
async function host(config?: string) {
  const { app, profile } = await create('local', config);
  await app.listen(0, '127.0.0.1');
  const http = request(app.getHttpServer() as Server);
  return {
    profile,
    http,
    info: () =>
      http
        .get('/admin/parcel/order/info')
        .auth('test-token', { type: 'bearer' }),
    add: () =>
      http
        .post('/admin/parcel/order/add')
        .auth('test-token', { type: 'bearer' })
        .send({ quantity: 2 }),
    snapshot: () => app.get(JimModuleRegistry).snapshot()[0],
  };
}
async function worker(name: string) {
  const { app, profile } = await create(name, path);
  const server = await createModuleWorker(def, secret, app);
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  return { app, server, profile, target: { origin, version: def.version } };
}
async function route(active: string, targets: ModuleEntry['targets']) {
  const entry: ModuleEntry = {
    active,
    previous: 'local',
    secret,
    source: 'parcel/order',
    targets,
  };
  await writeFile(path, JSON.stringify({ modules: { [def.name]: entry } }), {
    mode: 0o600,
  });
  return entry;
}
afterEach(async () => {
  vi.restoreAllMocks();
  for (const server of servers.splice(0))
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  for (const app of apps.splice(0)) await app.close();
  await rm(path, { force: true });
  await rm(replacement, { force: true });
});
afterAll(async () => {
  await rm(root, { recursive: true, force: true });
});

describe('独立业务模块', () => {
  it('仅在启动时读取一次私有清单，并发请求只探测一次', async () => {
    const blue = await worker('blue');
    await route('blue', { blue: blue.target });
    const read = vi.spyOn(privateFiles, 'readPrivateText');
    const probe = vi.spyOn(protocol, 'probeModule');
    const h = await host(path);
    await route('local', {});
    const responses = await Promise.all(
      Array.from({ length: 8 }, () => h.info()),
    );
    expect(responses.every((r) => r.body.data === 'blue')).toBe(true);
    expect(read).toHaveBeenCalledTimes(1);
    expect(probe).toHaveBeenCalledTimes(1);
    expect((await (await host(path)).info()).body.data).toBe('local');
  });
  it('启动时配置文件缺失、链接或损坏，写操作必须阻断至重启', async () => {
    const missing = await host(path);
    await route('local', {});
    await missing.add().expect(503);
    await link(path, replacement);
    const linked = await host(path);
    await linked.add().expect(503);
    await rm(replacement);
    await writeFile(path, '{');
    const broken = await host(path);
    await broken.add().expect(503);
    await route('local', {});
    await broken.add().expect(503);
    await (await host(path)).add().expect(201);
  });
  it('故障窗口结束后只复查启动目标，恢复后才允许远程写入', async () => {
    const blue = await worker('blue');
    await route('blue', { blue: blue.target });
    const h = await host(path);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const probe = vi.spyOn(protocol, 'probeModule');
    const call = vi
      .spyOn(protocol, 'callModule')
      .mockRejectedValueOnce(Error());
    await h.add().set('Idempotency-Key', 'test-connection-1').expect(503);
    await route('local', {});
    clock.mockReturnValue(now + 4999);
    await h.add().set('Idempotency-Key', 'test-connection-2').expect(503);
    expect(probe).toHaveBeenCalledTimes(1);
    expect(call).toHaveBeenCalledTimes(1);
    clock.mockReturnValue(now + 5000);
    await h.add().set('Idempotency-Key', 'test-connection-3').expect(201);
    expect(probe).toHaveBeenCalledTimes(2);
    expect(h.profile.writes).toBe(0);
    expect(blue.profile.writes).toBe(1);
    expect(h.snapshot()).toMatchObject({
      active: 'blue',
      writesBlocked: false,
    });
  });
  it('过载明确回复 503，不摘除目标、不回放读写请求', async () => {
    const blue = await worker('blue');
    await route('blue', { blue: blue.target });
    const h = await host(path);
    const call = vi
      .spyOn(protocol, 'callModule')
      .mockRejectedValueOnce(new WireBusy())
      .mockRejectedValueOnce(new WireBusy());
    const busy = await h
      .add()
      .set('Idempotency-Key', 'test-key-busy')
      .expect(503);
    expect(busy.body.message).toBe('独立模块繁忙，请核对写入结果');
    await h.info().expect(503);
    expect(call).toHaveBeenCalledTimes(2);
    expect(h.snapshot()).toMatchObject({
      active: 'blue',
      fallback: false,
      writesBlocked: false,
    });
    expect((await h.info()).body.data).toBe('blue');
    expect(h.profile.writes + blue.profile.writes).toBe(0);
  });
  it('运行期间保持初始目标，断线后也不能切到别的地址', async () => {
    const blue = await worker('blue'),
      green = await worker('green');
    const targets = { blue: blue.target, green: green.target };
    await route('blue', targets);
    const h = await host(path);
    expect((await h.info()).body.data).toBe('blue');
    await route('green', targets);
    expect((await h.info()).body.data).toBe('blue');
    await new Promise<void>((resolve) => blue.server.close(() => resolve()));
    expect((await h.info()).body.data).toBe('local');
    await h.add().set('Idempotency-Key', 'test-key-0').expect(503);
    expect(h.snapshot()).toMatchObject({ writesBlocked: true });
    expect(green.profile.writes).toBe(0);
  });
  it('已声明只读的 POST 可以在失联后本机执行，后续写入保持阻断', async () => {
    const blue = await worker('blue');
    await route('blue', { blue: blue.target });
    const h = await host(path);
    const preview = () =>
      h.http
        .post('/admin/parcel/order/preview')
        .auth('test-token', { type: 'bearer' })
        .send({});
    expect((await preview()).body.data).toBe('blue');
    await new Promise<void>((resolve) => blue.server.close(() => resolve()));
    expect((await preview()).body.data).toBe('local');
    await h.add().set('Idempotency-Key', 'test-key-7').expect(503);
    expect(h.profile.writes).toBe(0);
  });
  it('默认保留本机路由和统一响应，禁止随意加载模块', async () => {
    const read = vi.spyOn(privateFiles, 'readPrivateText');
    const h = await host();
    expect((await h.add().expect(201)).body.data).toEqual({
      name: 'local',
      quantity: 2,
    });
    expect(h.snapshot()).toMatchObject({
      active: 'local',
      calls: 1,
      inFlight: 0,
      writesBlocked: false,
    });
    expect(read).not.toHaveBeenCalled();
    await expect(loadModule('parcel-order', '../system')).rejects.toThrow();
    expect(() =>
      validateModuleConfig({
        modules: { [def.name]: { source: '../system' } },
      }),
    ).toThrow();
  });
  it('实际工作进程复验凭证、权限和租户，网关不重放受拒请求，写操作强制幂等键', async () => {
    const w = await worker('blue');
    const entry = await route('blue', { blue: w.target });
    const h = await host(path);
    await request(w.app.getHttpServer() as Server)
      .get('/admin/parcel/order/info')
      .set('x-jim-ticket', 'fake')
      .expect(404);
    await h.http
      .get('/admin/parcel/order/info')
      .set('x-user-id', '2')
      .expect(401);
    expect((await h.info().expect(200)).body.data).toBe('blue');
    await h.add().expect(400);
    await h.add().set('Idempotency-Key', 'abc').expect(400);
    expect(
      (await h.add().set('Idempotency-Key', 'test-key-1').expect(201)).body
        .data,
    ).toEqual({ name: 'blue', quantity: 2 });
    w.profile.allowed = false;
    await h.info().expect(403);
    w.profile.allowed = true;
    w.profile.tenantId = '4';
    await h.add().set('Idempotency-Key', 'test-key-2').expect(403);
    expect(h.profile.writes).toBe(0);
    expect(w.profile.writes).toBe(1);
    expect(await probeModule(def, entry, 'blue')).toMatchObject({
      calls: 4,
      inFlight: 0,
    });
    expect(JSON.stringify(h.snapshot())).not.toContain(secret);
  });
  it('提交不明时不自动写本机，改清单并重启后允许写入本机', async () => {
    const w = await worker('blue');
    const targets = { blue: w.target };
    await route('blue', targets);
    const h = await host(path);
    w.profile.pause = async () => {
      w.server.closeAllConnections();
    };
    await h.add().set('Idempotency-Key', 'test-key-3').expect(503);
    expect(w.profile.writes).toBe(1);
    expect(h.profile.writes).toBe(0);
    expect(h.snapshot().writesBlocked).toBe(true);
    await h.add().set('Idempotency-Key', 'test-key-3').expect(503);
    await route('local', targets);
    await h.add().expect(503);
    const restarted = await host(path);
    await restarted.add().expect(201);
  });
  it('契约错误只读请求回退本机，禁止写入', async () => {
    const w = await worker('blue');
    await route('blue', { blue: { ...w.target, version: '2.0.0' } });
    const h = await host(path);
    expect((await h.info()).body.data).toBe('local');
    await h.add().set('Idempotency-Key', 'test-key-5').expect(503);
    expect(h.snapshot()).toMatchObject({ fallback: true, writesBlocked: true });
    expect(w.profile.writes + h.profile.writes).toBe(0);
  });
  it('签名合法也禁止跨模块请求、缺少幂等键或带伪造用户头', async () => {
    const w = await worker('blue');
    const payload = {
      name: def.name,
      release: def.version,
      contract: def.contract,
      fingerprint: def.fingerprint,
      probe: false,
    };
    const input = {
      method: 'POST',
      path: '/admin/parcel/order/add',
      host: 'localhost',
      query: '',
      token: 'test-token',
      requestId: 'test-0000',
      expected: { tenantId: '1', userId: '2', orgId: '3' },
    };
    for (const diff of [
      {},
      { path: '/admin/system/user/add', key: 'test-key-6' },
      { key: 'test-key-6', headers: { 'x-user-id': '2' } },
    ]) {
      await expect(
        signedCall(
          'jim-module',
          { ...w.target, secret },
          { ...payload, input: { ...input, ...diff } },
        ),
      ).rejects.toThrow();
    }
    expect(w.profile.writes).toBe(0);
  });
});
