import { randomBytes, randomUUID } from 'node:crypto';
import { vi } from 'vitest';
import { McpPipeline, planPipeline } from './mcp-pipeline.js';
import type { RedisService } from '../core/redis/redis.service.js';

const identity = { tenantId: '2', userId: '4', orgId: '8', clientId: 'test' };
const first = {
  name: 'ticket',
  resource: 'work.ticket',
  id: '42',
  fields: ['supplierId', 'active'],
};
const second = {
  name: 'supplier',
  resource: 'supply.vendor',
  id: { from: 'ticket', field: 'supplierId' },
  fields: ['name'],
  when: { from: 'ticket', field: 'active', equals: true },
};
const plan = { steps: [first, second] };
function fixture() {
  const entries = new Map<string, string>();
  const client = {
    get: (key: string) => entries.get(key) ?? null,
    eval: (_: string, _n: number, key: string, old: string, next: string) => {
      if ((entries.get(key) ?? '') !== old) return 0;
      entries.set(key, next);
      return 1;
    },
  };
  const redis = {
    tenantKey: (...parts: string[]) => parts.join(':'),
    call: async (fn: (r: typeof client) => unknown) => fn(client),
  } as unknown as RedisService;
  const key = randomBytes(32);
  const data = {
    id: '42',
    supplierId: '8',
    active: true,
    privateNote: 'private-data',
  };
  const invoke = vi.fn(
    async (
      _name: 'get',
      args: { resource: string; input: { id: string } },
    ) => ({
      structuredContent: {
        data:
          args.resource === 'work.ticket'
            ? data
            : { id: '8', name: 'test-vendor' },
      },
    }),
  );
  return { host: () => new McpPipeline(redis, key), invoke, entries, data };
}
it('拒绝脚本、未投影字段和前向引用', () => {
  for (const steps of [
    [second, first],
    [first, first],
    [{ ...first, script: 'do()' }],
    [first, { ...second, id: { from: 'ticket', field: 'privateNote' } }],
  ])
    expect(() => planPipeline({ steps })).toThrow();
});
it('按条件跨模块传递编号，只输出声明字段', async () => {
  const { host, invoke, entries, data } = fixture();
  const runId = randomUUID();
  const out = await host().run(identity, runId, plan, invoke);
  expect(out.rows).toEqual({
    ticket: { supplierId: '8', active: true },
    supplier: { name: 'test-vendor' },
  });
  expect(invoke).toHaveBeenLastCalledWith('get', {
    resource: 'supply.vendor',
    input: { id: '8' },
  });
  expect([...entries.values()].join('')).not.toMatch(
    /private-data|test-vendor|supplierId/,
  );
  await expect(
    host().run(identity, runId, plan, invoke, out.version),
  ).rejects.toThrow();
  data.active = false;
  expect(
    (await host().run(identity, randomUUID(), plan, invoke)).rows,
  ).not.toHaveProperty('supplier');
});
it('中断后新宿主可恢复，拒绝数据漂移、伪造计划、越权和过期进度', async () => {
  const { host, invoke, data } = fixture();
  const runId = randomUUID();
  const fail = async (name: 'get', args: Parameters<typeof invoke>[1]) => {
    if (args.resource === 'supply.vendor') throw Error('offline');
    return invoke(name, args);
  };
  await expect(host().run(identity, runId, plan, fail)).rejects.toThrow(
    'offline',
  );
  const status = await host().status(identity, runId);
  expect(status?.processed).toBe(1);
  const resume = () =>
    host().run(identity, runId, plan, invoke, status!.version);
  await expect(
    host().run(identity, runId, { steps: [first] }, invoke, status!.version),
  ).rejects.toThrow();
  await expect(
    host().run(
      { ...identity, orgId: '9' },
      runId,
      plan,
      invoke,
      status!.version,
    ),
  ).rejects.toThrow();
  data.supplierId = '9';
  await expect(resume()).rejects.toThrow(/变化/);
  data.supplierId = '8';
  const outcomes = await Promise.allSettled([resume(), resume()]);
  expect(outcomes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
  await expect(resume()).rejects.toThrow();
});
it('缺失、脱敏或隐藏的字段不得流入后续模块', async () => {
  for (const state of ['hidden', 'masked']) {
    const { host, invoke, data } = fixture();
    Object.assign(data, { _fieldState: { supplierId: state } });
    await expect(
      host().run(identity, randomUUID(), plan, invoke),
    ).rejects.toThrow(/字段/);
    expect(invoke).toHaveBeenCalledTimes(1);
  }
});
