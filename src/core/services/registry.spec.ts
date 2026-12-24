import 'reflect-metadata';
import { DiscoveryModule, DiscoveryService } from '@nestjs/core';
import { Test, type TestingModule } from '@nestjs/testing';
import { ClsServiceManager } from 'nestjs-cls';
import { z } from 'zod';
import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { RequestContext } from '../tenant/request-context.js';
import type { AppConfigService } from '../config/app-config.service.js';
import {
  JimService,
  JimMethod,
  JimServiceRegistry,
  createServiceWorker,
  definitionOf,
  loadService,
  probeService,
  serviceTenant,
  validateServiceConfig,
  type ServiceDefinition,
  type ServiceEntry,
} from './index.js';
import { signedCall } from './wire.js';

const method = {
  pure: true as const,
  input: z.strictObject({ quantity: z.int().min(1) }),
  output: z.strictObject({ owner: z.string(), total: z.int() }),
  sample: { quantity: 2 },
};
@JimService({ name: 'freight', version: '1.0.0', contract: '1' })
class Freight {
  @JimMethod(method)
  async quote({ quantity }: { quantity: number }) {
    return { owner: serviceTenant(), total: quantity * 10 };
  }
  async book() {
    throw Error('此方法只允许原业务本机调用');
  }
}
@JimService({ name: 'fixed', version: '1.0.0', contract: '1' })
class Fixed {
  @JimMethod(method)
  async quote({ quantity }: { quantity: number }) {
    return { owner: serviceTenant(), total: quantity * 20 };
  }
}
const def = definitionOf(Freight)!;
const context = new RequestContext(ClsServiceManager.getClsService());
const secret = randomBytes(32).toString('hex');
const root = await mkdtemp(join(tmpdir(), 'jim-services-'));
const path = join(root, 'services.json');
const workers: Server[] = [];
let app: TestingModule;
async function create(path?: string) {
  app = await Test.createTestingModule({
    imports: [DiscoveryModule],
    providers: [
      Freight,
      Fixed,
      {
        provide: JimServiceRegistry,
        inject: [DiscoveryService],
        useFactory: (d: DiscoveryService) =>
          new JimServiceRegistry(
            d,
            { jimServicesConfig: path } as AppConfigService,
            context,
          ),
      },
    ],
  }).compile();
  await app.init();
  const freight = app.get(Freight);
  const registry = app.get(JimServiceRegistry);
  return {
    freight,
    quote: (tenantId = '5') =>
      context.run({ tenantId }, () => freight.quote({ quantity: 3 })),
    snapshot: () =>
      registry.snapshot().find((item) => item.name === 'freight')!,
  };
}
async function listen(
  definition: ServiceDefinition = def,
  onCall?: (name: string) => void,
) {
  const server = createServiceWorker(definition, secret, onCall);
  workers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  return {
    origin: 'http://127.0.0.1:' + (server.address() as AddressInfo).port,
    version: definition.version,
  };
}
async function route(active: string, targets: ServiceEntry['targets']) {
  const entry = {
    source: 'freight/freight',
    secret,
    active,
    previous: 'local',
    targets,
  };
  await writeFile(path, JSON.stringify({ services: { freight: entry } }), {
    mode: 0o600,
  });
  return entry;
}
afterEach(async () => {
  await app?.close();
  for (const server of workers.splice(0)) {
    server.closeAllConnections();
    if (server.listening)
      await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
afterAll(async () => {
  await rm(root, { recursive: true });
});

describe('通用纯计算服务', () => {
  it('同一宿主的服务共享启动清单，未配置的服务使用本机', async () => {
    const targets = { blue: await listen(definitionOf(Fixed)!) };
    const fixed = {
      source: 'demo/fixed',
      active: 'blue',
      previous: 'local',
      secret,
      targets,
    };
    const config = { services: { fixed } };
    await writeFile(path, JSON.stringify(config), { mode: 0o600 });
    const host = await create(path);
    const quote = () =>
      context.run({ tenantId: '4' }, () =>
        app.get(Fixed).quote({ quantity: 4 }),
      );
    expect(await quote()).toEqual({ owner: '4', total: 80 });
    fixed.active = 'local';
    await writeFile(path, JSON.stringify(config));
    expect(await quote()).toEqual({ owner: '4', total: 80 });
    expect(
      await probeService(definitionOf(Fixed)!, fixed, 'blue'),
    ).toMatchObject({ calls: 2 });
    expect(await host.quote('3')).toEqual({ owner: '3', total: 30 });
    expect(host.snapshot()).toMatchObject({ mode: 'local', calls: 1 });
  });
  it('默认单机使用 Nest 实例，同一服务并发隔离租户并拒绝缺失身份', async () => {
    const host = await create();
    expect(await Promise.all([host.quote('2'), host.quote('3')])).toEqual([
      { owner: '2', total: 30 },
      { owner: '3', total: 30 },
    ]);
    await expect(host.freight.quote({ quantity: 1 })).rejects.toThrow(
      '没有租户上下文',
    );
    expect(host.snapshot()).toMatchObject({
      active: 'local',
      methods: ['quote'],
      calls: 2,
      inFlight: 0,
    });
    await expect(host.freight.book()).rejects.toThrow('本机调用');
  });
  it('运行期间目标固定，故障时同租户本机重算，重启后更新版本', async () => {
    const calls: string[] = [];
    const targets = {
      blue: await listen(def, (name) => calls.push(name)),
      green: await listen({ ...def, version: '1.2.0' }, () =>
        calls.push('green'),
      ),
      wrong: await listen({ ...def, contract: '2' }),
    };
    const first = await route('blue', targets);
    const host = await create(path);
    await Promise.all([host.quote('6'), host.quote('7')]);
    expect(await probeService(def, first, 'blue')).toMatchObject({
      calls: 2,
      methods: ['quote'],
      inFlight: 0,
    });
    await route('green', targets);
    await host.quote('8');
    expect(host.snapshot()).toMatchObject({ active: 'blue', fallback: false });
    await new Promise<void>((resolve) => workers[0].close(() => resolve()));
    expect(await host.quote('9')).toEqual({ owner: '9', total: 30 });
    expect(host.snapshot()).toMatchObject({ active: 'local', fallback: true });
    await app.close();
    const newer = await create(path);
    await newer.quote();
    expect(newer.snapshot()).toMatchObject({
      version: '1.2.0',
      active: 'green',
      fallback: false,
    });
    expect(JSON.stringify(newer.snapshot())).not.toContain(secret);
    await app.close();
    await route('wrong', targets);
    const wrong = await create(path);
    expect(await wrong.quote('2')).toEqual({ owner: '2', total: 30 });
    expect(wrong.snapshot()).toMatchObject({ active: 'local', fallback: true });
    expect(calls).toEqual(['quote', 'quote', 'quote', 'green']);
  });
  it('签名通过仍拒绝写方法、额外字段、错误版本及租户缺失', async () => {
    const target = await listen();
    const base = {
      name: def.name,
      release: def.version,
      contract: def.contract,
      fingerprint: def.fingerprint,
      probe: false,
      tenantId: '1',
      method: 'quote',
      input: { quantity: 2 },
    };
    for (const diff of [
      { method: 'book' },
      { method: 'constructor' },
      { tenantId: undefined },
      { input: { quantity: 2, tenantId: '3' } },
      { release: '9.0.0' },
    ])
      await expect(
        signedCall('jim-service', { ...target, secret }, { ...base, ...diff }),
      ).rejects.toThrow('拒绝请求');
    await expect(
      probeService(
        def,
        {
          source: 'demo/test',
          secret: randomBytes(32).toString('hex'),
          active: 'blue',
          previous: 'local',
          targets: { blue: target },
        },
        'blue',
      ),
    ).rejects.toThrow('拒绝请求');
  });
  it('禁止从清单加载任意路径，不接受写入或同步方法声明', async () => {
    await expect(loadService('freight', '../system')).rejects.toThrow();
    expect(() =>
      validateServiceConfig({
        services: {
          freight: {
            source: '../system',
            active: 'local',
            previous: 'local',
            targets: {},
            secret,
          },
        },
      }),
    ).toThrow();
    const target = {
      async save(this: void, value: number) {
        return value;
      },
      sync(this: void, value: number) {
        return value;
      },
    };
    expect(() =>
      JimMethod({ ...method, pure: false as true })(target, 'save', {
        value: target.save,
      }),
    ).toThrow('纯计算');
    expect(() =>
      JimMethod(method)(target, 'sync', { value: target.sync }),
    ).toThrow('纯计算');
  });
});
