import 'reflect-metadata';
import type { DiscoveryService } from '@nestjs/core';
import { createHmac, randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { vi } from 'vitest';
import { z } from 'zod';
import type { AppConfigService } from '../config/app-config.service.js';
import type { RequestContext } from '../tenant/request-context.js';
import * as config from './config.js';
import { definitionOf, JimMethod, JimService } from './definition.js';
import { JimServiceRegistry } from './registry.js';
import { signedCall, signedServer, WireBusy, wirePoolOptions } from './wire.js';
import { createServiceWorker } from './worker.js';

const secret = randomBytes(32).toString('hex');
const servers: Server[] = [];
async function listen(server: Server) {
  servers.push(server);
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
  return () => signedCall('jim-module', { origin, secret }, { probe: false });
}
afterEach(async () => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});

describe('独立服务 HTTP 连接与过载保护', () => {
  it('复用同一连接，到期释放空闲连接，下一次调用重新建连', async () => {
    const server = signedServer('jim-module', secret, async () => true);
    const opened = vi.fn();
    const closed = vi.fn();
    server.on('connection', (socket) => {
      opened();
      socket.on('close', closed);
    });
    const call = await listen(server);
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await call();
    await call();
    expect(opened).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(wirePoolOptions.timeout);
    vi.useRealTimers();
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
    await call();
    expect(opened).toHaveBeenCalledTimes(2);
  });

  it('每个固定窗口最多通过 200 次，超限不执行，满一秒恢复', async () => {
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const handle = vi.fn(async () => true);
    const call = await listen(signedServer('jim-module', secret, handle));
    for (let i = 0; i < 200; i++) await call();
    clock.mockReturnValue(now + 999);
    await expect(call()).rejects.toBeInstanceOf(WireBusy);
    expect(handle).toHaveBeenCalledTimes(200);
    clock.mockReturnValue(now + 1000);
    await expect(call()).resolves.toBe(true);
  });

  it('纯计算过载只回退当前一次，下一窗口继续调用原远程目标', async () => {
    @JimService({
      name: 'echo',
      version: '1.0.0',
      contract: '1',
    })
    class Echo {
      @JimMethod({
        pure: true,
        input: z.object({}),
        output: z.object({}),
        sample: {},
      })
      async echo(value: object) {
        return value;
      }
    }
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
    const remote = vi.fn();
    const server = createServiceWorker(definitionOf(Echo)!, secret, remote);
    await listen(server);
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    vi.spyOn(config, 'readServiceConfig').mockResolvedValue({
      services: {
        echo: {
          source: 'test/echo',
          secret,
          active: 'blue',
          previous: 'local',
          targets: { blue: { origin, version: '1.0.0' } },
        },
      },
    });
    const instance = new Echo();
    const registry = new JimServiceRegistry(
      {
        getProviders: () => [{ metatype: Echo, instance }],
      } as unknown as DiscoveryService,
      { jimServicesConfig: '.env.services.json' } as AppConfigService,
      { current: () => ({ tenantId: '1' }) } as RequestContext,
    );
    await registry.onModuleInit();
    // 首次探针占用一次配额。
    for (let i = 0; i < 199; i++) await instance.echo({});
    await expect(instance.echo({})).resolves.toEqual({});
    expect(remote).toHaveBeenCalledTimes(199);
    expect(registry.snapshot()[0]).toMatchObject({
      active: 'blue',
      fallback: false,
    });
    clock.mockReturnValue(now + 1000);
    await instance.echo({});
    expect(remote).toHaveBeenCalledTimes(200);
  });

  it('每个目标 32 个在途请求，满载立即拒绝且不排队重发', async () => {
    let release!: () => void;
    const pending = new Promise<void>((resolve) => {
      release = resolve;
    });
    const handle = vi.fn(async () => {
      await pending;
      return true;
    });
    const call = await listen(signedServer('jim-module', secret, handle));
    const calls = Promise.all(Array.from({ length: 32 }, () => call()));
    try {
      await expect(call()).rejects.toBeInstanceOf(WireBusy);
    } finally {
      release();
      await calls;
    }
    expect(handle).toHaveBeenCalledTimes(32);
    await expect(call()).resolves.toBe(true);
  });

  it('仅认可与本次请求匹配的繁忙响应，伪造的 429 仍验签失败', async () => {
    const handle = vi.fn(async () => {
      throw new WireBusy();
    });
    const call = await listen(signedServer('jim-module', secret, handle));
    await expect(call()).rejects.toBeInstanceOf(WireBusy);
    expect(handle).toHaveBeenCalledTimes(1);
    const forged = await listen(
      createServer((req, res) => {
        res
          .writeHead(429, {
            'x-jim-signature': req.headers['x-jim-signature']!,
          })
          .end();
      }),
    );
    await expect(forged()).rejects.toThrow('认证失败');
  });

  it('同一签名的请求只能执行一次', async () => {
    const handle = vi.fn(async () => true);
    const server = signedServer('jim-module', secret, handle);
    await listen(server);
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const body = JSON.stringify({
      nonce: randomUUID(),
      sent: Date.now(),
      version: 1,
    });
    const signature = createHmac('sha256', Buffer.from(secret, 'hex'))
      .update('jim-module-v1/request\n' + body)
      .digest('hex');
    const send = async () => {
      const response = await fetch(origin + '/internal/jim-module', {
        method: 'POST',
        body,
        headers: { 'x-jim-signature': signature },
      });
      await response.text();
      return response.status;
    };
    expect(await send()).toBe(200);
    expect(await send()).toBe(400);
    expect(handle).toHaveBeenCalledTimes(1);
  });
});
