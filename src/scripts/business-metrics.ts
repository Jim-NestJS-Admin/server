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
const report = z
  .object({
    scope: z.literal('isolated-business-v1'),
    login: sample,
    crudOne: sample,
    crudPage: sample,
    workflow: sample,
    mcp: sample,
    pairs: z
      .object({ crudPage: pair, workflow: pair, mcp: pair })
      .strict()
      .optional(),
  })
  .strict();
export function compareBusiness(current: unknown, baseline: unknown) {
  const a = report.parse(current),
    b = report.parse(baseline);
  if (!!a.pairs !== !!b.pairs) throw Error('两份样本的并发模式必须相同');
  const compare = (
    name: string,
    before: z.infer<typeof sample>,
    after: z.infer<typeof sample>,
  ) => {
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
  const queryGrowth = a.crudPage.maxQueries - a.crudOne.maxQueries;
  return {
    checks,
    queryGrowth,
    valid: queryGrowth <= 2 && checks.every((c) => c.valid),
  };
}
