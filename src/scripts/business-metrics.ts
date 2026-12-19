import { z } from 'zod';
const sample = z
  .object({
    requests: z.number().int().min(3).max(500),
    p50Ms: z.number().positive(),
    p95Ms: z.number().positive(),
    maxQueries: z.number().int().nonnegative(),
    slowQueries: z.number().int().nonnegative(),
  })
  .strict()
  .refine((s) => s.p95Ms >= s.p50Ms);
const pair = z
  .object({
    concurrency: z.literal(2),
    batches: z.number().int().min(3).max(250),
    p50Ms: z.number().positive(),
    p95Ms: z.number().positive(),
    maxBatchQueries: z.number().int().nonnegative(),
    slowQueries: z.number().int().nonnegative(),
  })
  .strict()
  .refine((s) => s.p95Ms >= s.p50Ms);
const level = z
  .object({
    concurrency: z.number().int(),
    batches: z.number().int().min(3).max(50),
    requests: z.number().int(),
    failures: z.number().int().nonnegative(),
    errorRate: z.number().min(0).max(1),
    p95Ms: z.number().positive(),
    batchP95Ms: z.number().positive(),
    maxQueries: z.number().int().positive(),
    maxBatchQueries: z.number().int().positive(),
    slowQueries: z.number().int().nonnegative(),
  })
  .strict()
  .refine(
    (l) =>
      l.requests === l.batches * l.concurrency &&
      l.errorRate === l.failures / l.requests &&
      l.maxBatchQueries >= l.maxQueries,
  );
const report = z
  .object({
    scope: z.literal('isolated-business-v1'),
    login: sample,
    crudOne: sample,
    crudPage: sample,
    workflow: sample,
    mcp: sample,
    levels: z
      .array(level)
      .length(4)
      .refine((levels) =>
        levels.every((l, i) => l.concurrency === [1, 2, 5, 10][i]),
      )
      .optional(),
    pairs: z
      .object({ crudPage: pair, workflow: pair, mcp: pair })
      .strict()
      .optional(),
  })
  .strict();
export function compareBusiness(current: unknown, baseline: unknown) {
  const a = report.parse(current),
    b = report.parse(baseline);
  if (!!a.pairs !== !!b.pairs || !!a.levels !== !!b.levels)
    throw Error('两份样本的并发模式必须相同');
  type Metrics = Pick<
    z.infer<typeof sample>,
    'requests' | 'p95Ms' | 'maxQueries' | 'slowQueries'
  >;
  const compare = (name: string, before: Metrics, after: Metrics) => {
    if (after.requests !== before.requests)
      throw Error('两份样本的请求次数必须相同');
    const limitMs = Math.max(before.p95Ms * 1.25, before.p95Ms + 5);
    return {
      name,
      limitMs,
      currentMs: after.p95Ms,
      queryDelta: after.maxQueries - before.maxQueries,
      valid:
        after.p95Ms <= limitMs &&
        after.maxQueries <= before.maxQueries + 2 &&
        after.slowQueries <= before.slowQueries,
    };
  };
  const checks = (
    ['login', 'crudOne', 'crudPage', 'workflow', 'mcp'] as const
  ).map((name) => compare(name, b[name], a[name]));
  const batch = (s: z.infer<typeof pair>) => ({
    requests: s.batches,
    p50Ms: s.p50Ms,
    p95Ms: s.p95Ms,
    maxQueries: s.maxBatchQueries,
    slowQueries: s.slowQueries,
  });
  if (a.pairs && b.pairs)
    for (const name of ['crudPage', 'workflow', 'mcp'] as const) {
      checks.push(
        compare('pairs.' + name, batch(b.pairs[name]), batch(a.pairs[name])),
      );
    }
  if (a.levels && b.levels)
    for (const [i, v] of a.levels.entries()) {
      const prev = b.levels[i];
      const request = (l: z.infer<typeof level>) => ({
        requests: l.requests,
        maxQueries: l.maxQueries,
        slowQueries: l.slowQueries,
        p95Ms: l.p95Ms,
      });
      const result = compare('mcp.' + v.concurrency, request(prev), request(v));
      result.valid &&= v.failures === 0 && prev.failures === 0;
      checks.push(result);
      const batchResult = compare(
        'mcp.batch.' + v.concurrency,
        {
          ...request(prev),
          requests: prev.batches,
          maxQueries: prev.maxBatchQueries,
          p95Ms: prev.batchP95Ms,
        },
        {
          ...request(v),
          requests: v.batches,
          maxQueries: v.maxBatchQueries,
          p95Ms: v.batchP95Ms,
        },
      );
      checks.push(batchResult);
    }
  const queryGrowth = a.crudPage.maxQueries - a.crudOne.maxQueries;
  return {
    checks,
    queryGrowth,
    valid: queryGrowth <= 2 && checks.every((c) => c.valid),
  };
}
