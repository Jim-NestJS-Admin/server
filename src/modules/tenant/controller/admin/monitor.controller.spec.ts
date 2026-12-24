import { expect, it } from 'vitest';
import type { JimModuleRegistry } from '../../../../core/module-runtime/index.js';
import type { JimServiceRegistry } from '../../../../core/services/index.js';
import { HealthService } from '../../../../core/health/health.service.js';
import { RuntimeMonitorController } from './monitor.controller.js';
it('T98 同时刷新合并为一次探测，失败不返回内部错误且下次可恢复', async () => {
  const health = new HealthService();
  let calls = 0;
  health.register('database', async () => {
    calls++;
  });
  health.register('redis', async () => {
    if (calls === 1) throw Error('private diagnostic');
  });
  const current = {
    name: 'test-worker',
    version: '1.1.0',
    contract: '1',
    active: 'green',
    mode: 'remote',
    fallback: false,
    calls: 7,
    inFlight: 1,
  };
  const registry = {
    snapshot: () => [
      {
        ...current,
        secret: 'private diagnostic',
        origin: 'private diagnostic',
      },
    ],
  } as unknown as JimServiceRegistry;
  const modules = {
    snapshot: () => [
      {
        ...current,
        origin: 'private diagnostic',
        writesBlocked: true,
        routes: ['private diagnostic'],
      },
    ],
  } as unknown as JimModuleRegistry;
  const controller = new RuntimeMonitorController(health, registry, modules);
  const [a, b] = await Promise.all([controller.info(), controller.info()]);
  expect(a).toEqual(b);
  expect(a.services).toEqual([
    { ...current, kind: 'service', writesBlocked: false },
    { ...current, kind: 'module', writesBlocked: true },
  ]);
  expect(a).toMatchObject({ database: true, redis: false });
  expect(JSON.stringify(a)).not.toContain('private diagnostic');
  expect(calls).toBe(1);
  expect(await controller.info()).toMatchObject({
    database: true,
    redis: true,
  });
  expect(calls).toBe(2);
});
