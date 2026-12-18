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
const report = z
  .object({
    scope: z.literal('isolated-business-v1'),
    login: sample,
    crudOne: sample,
    crudPage: sample,
    workflow: sample,
    mcp: sample,
  })
  .strict();
export function compareBusiness(current: unknown, baseline: unknown) {
  const a = report.parse(current),
    b = report.parse(baseline);
  const checks = (
    ['login', 'crudOne', 'crudPage', 'workflow', 'mcp'] as const
  ).map((name) => {
    const before = b[name],
      after = a[name];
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
  });
  const queryGrowth = a.crudPage.maxQueries - a.crudOne.maxQueries;
  return {
    checks,
    queryGrowth,
    valid: queryGrowth <= 2 && checks.every((c) => c.valid),
  };
}
