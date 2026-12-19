import { vi } from 'vitest';
import type { DataSource } from 'typeorm';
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
