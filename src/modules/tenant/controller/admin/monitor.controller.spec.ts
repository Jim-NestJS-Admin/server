import { expect, it } from 'vitest';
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
  const controller = new RuntimeMonitorController(health);
  const [a, b] = await Promise.all([controller.info(), controller.info()]);
  expect(a).toEqual(b);
  expect(a).toMatchObject({ database: true, redis: false });
  expect(JSON.stringify(a)).not.toContain('private diagnostic');
  expect(calls).toBe(1);
  expect(await controller.info()).toMatchObject({
    database: true,
    redis: true,
  });
  expect(calls).toBe(2);
});
