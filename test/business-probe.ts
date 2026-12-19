import { setTimeout as wait } from 'node:timers/promises';
import { AsyncLocalStorage } from 'node:async_hooks';
import { vi } from 'vitest';
import type { DataSource } from 'typeorm';
// 仅挂在隔离基准的 HTTP 测试应用上，在每个请求中独立计数。
const queryScope = new AsyncLocalStorage<{ count: number }>();
let counters: { count: number }[] | undefined;
export function countQueries(_req: unknown, _res: unknown, next: () => void) {
  const counter = { count: 0 };
  counters?.push(counter);
  queryScope.run(counter, next);
}
// 只采集耗时和次数，不保留参数、SQL、账号或响应。
export async function measure(
  db: DataSource,
  request: () => Promise<unknown>,
  requests = 10,
) {
  const elapsed: number[] = [];
  let maxQueries = 0,
    slowQueries = 0,
    queries = 0;
  const create = db.createQueryRunner.bind(db);
  const spy = vi.spyOn(db, 'createQueryRunner').mockImplementation((mode) => {
    const runner = create(mode);
    const query = runner.query.bind(runner);
    runner.query = (async (...args: Parameters<typeof query>) => {
      queries++;
      const current = queryScope.getStore();
      if (current) current.count++;
      const at = performance.now();
      try {
        return await query(...args);
      } finally {
        if (performance.now() - at >= 100) slowQueries++;
      }
    }) as typeof query;
    return runner;
  });
  try {
    for (let i = 0; i < requests; i++) {
      queries = 0;
      const start = performance.now();
      await request();
      elapsed.push(performance.now() - start);
      maxQueries = Math.max(maxQueries, queries);
    }
  } finally {
    spy.mockRestore();
  }
  elapsed.sort((a, b) => a - b);
  const pct = (p: number) =>
    Number(elapsed[Math.ceil(requests * p) - 1].toFixed(2));
  return {
    requests,
    p50Ms: pct(0.5),
    p95Ms: pct(0.95),
    maxQueries,
    slowQueries,
  };
}

/** 按整批测量，两个请求都结束后才重置查询计数，失败也要等待另一请求释放。 */
export async function measurePairs(
  db: DataSource,
  request: () => Promise<unknown>,
) {
  const { requests, maxQueries, ...timings } = await measure(
    db,
    async () => {
      const results = await Promise.allSettled([request(), request()]);
      for (const item of results)
        if (item.status === 'rejected') throw item.reason;
    },
    5,
  );
  return {
    concurrency: 2,
    batches: requests,
    maxBatchQueries: maxQueries,
    ...timings,
  };
}

/** 同时保留客户端单请求耗时和整批耗时，不能以整批最大值推算单请求 SQL。 */
export async function measureLevels(
  db: DataSource,
  request: () => Promise<unknown>,
) {
  const levels = [];
  for (const concurrency of [1, 2, 5, 10]) {
    // 前三档共 40 次，最后一档 50 次。等待现有用户窗口自然过期，等待时间不计入延迟。
    if (concurrency === 10) await wait(61000);
    const samples: number[] = [];
    let failures = 0;
    counters = [];
    try {
      const batch = await measure(
        db,
        async () => {
          const results = await Promise.allSettled(
            Array.from({ length: concurrency }, async () => {
              const start = performance.now();
              try {
                await request();
              } finally {
                samples.push(performance.now() - start);
              }
            }),
          );
          failures += results.filter((r) => r.status === 'rejected').length;
        },
        5,
      );
      if (counters.length !== samples.length || counters.some((c) => !c.count))
        throw Error('请求范围 SQL 计数不完整');
      samples.sort((a, b) => a - b);
      levels.push({
        concurrency,
        batches: batch.requests,
        requests: samples.length,
        failures,
        errorRate: failures / samples.length,
        p95Ms: Number(samples[Math.ceil(samples.length * 0.95) - 1].toFixed(2)),
        batchP95Ms: batch.p95Ms,
        maxQueries: Math.max(...counters.map((c) => c.count)),
        maxBatchQueries: batch.maxQueries,
        slowQueries: batch.slowQueries,
      });
    } finally {
      counters = undefined;
    }
  }
  return levels;
}
