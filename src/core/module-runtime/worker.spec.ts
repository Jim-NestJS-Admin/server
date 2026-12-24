import 'reflect-metadata';
import { Controller, Headers, Post } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { vi } from 'vitest';
import { HealthService } from '../health/health.service.js';
import type { ModuleDefinition } from './definition.js';
import { callModule } from './protocol.js';
import { JimModuleRegistry } from './registry.js';
import { createModuleWorker } from './worker.js';

@Controller('admin/test')
class EchoController {
  @Post('add')
  add(@Headers() headers: Record<string, string>) {
    const data = [
      headers.authorization,
      headers.host,
      headers['x-request-id'],
      headers['idempotency-key'],
      headers['x-jim-ticket'] ?? null,
    ];
    return { code: 1000, message: 'ok', data };
  }
}

it('模块复用 Nest 回环连接，逐请求传身份和幂等键，关闭外层服务时释放连接', async () => {
  const testing = await Test.createTestingModule({
    controllers: [EchoController],
    providers: [
      { provide: JimModuleRegistry, useValue: { asWorker: vi.fn() } },
      { provide: HealthService, useValue: {} },
    ],
  }).compile();
  const app = testing.createNestApplication();
  const def: ModuleDefinition = {
    name: 'echo',
    module: class {},
    version: '1.0.0',
    contract: '1',
    fingerprint: randomUUID(),
    routes: [
      {
        method: 'POST',
        path: '/admin/test/add',
        permission: 'test:add',
        read: false,
      },
    ],
  };
  const secret = randomBytes(32).toString('hex');
  const server = await createModuleWorker(def, secret, app);
  const opened = vi.fn();
  const closed = vi.fn();
  (app.getHttpServer() as Server).on('connection', (socket) => {
    opened();
    socket.on('close', closed);
  });
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const origin = 'http://127.0.0.1:' + (server.address() as AddressInfo).port;
    const entry = {
      secret,
      source: 'test/echo',
      previous: 'local',
      active: 'blue',
      targets: { blue: { origin, version: def.version } },
    };
    for (const tenantId of ['1', '2']) {
      const host = 'test-' + tenantId + '.invalid';
      const token = randomUUID();
      const requestId = randomUUID();
      const key = randomUUID();
      const response = await callModule(def, entry, {
        path: def.routes[0].path,
        method: 'POST',
        query: '',
        body: {},
        host,
        token,
        requestId,
        key,
        expected: { tenantId, userId: '3', orgId: null },
      });
      expect(response.body.data).toEqual([
        'Bearer ' + token,
        host,
        requestId,
        key,
        null,
      ]);
    }
    expect(opened).toHaveBeenCalledTimes(1);
    await new Promise<void>((resolve) => server.close(() => resolve()));
    await vi.waitFor(() => expect(closed).toHaveBeenCalledTimes(1));
  } finally {
    if (server.listening) server.close();
    await app.close();
  }
});
