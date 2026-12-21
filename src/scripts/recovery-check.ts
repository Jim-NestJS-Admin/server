import { z } from 'zod';

// 清单按一个租户、一个存储范围导出；只接受脱敏标识，不读取清单内的路径。
const key = z.string().regex(/^[A-Za-z0-9_-]{1,64}$/);
const count = z.number().int().min(0).max(Number.MAX_SAFE_INTEGER);
const file = z
  .object({ id: key, bytes: count, sha256: z.string().regex(/^[a-f0-9]{64}$/) })
  .strict();
const task = z.object({ id: key, status: key, attempts: count }).strict();
const snapshot = z
  .object({
    complete: z.literal(true),
    scope: key,
    migrations: z.array(key).min(1).max(2000),
    files: z.array(file).max(5000),
    objects: z.array(file).max(5000),
    usedBytes: count,
    tasks: z.array(task).max(5000),
    markers: z.array(key).min(1).max(5000),
  })
  .strict();
const manifest = z.object({ expected: snapshot, actual: snapshot }).strict();
type Snapshot = z.infer<typeof snapshot>;

export function reconcileRecovery(input: unknown) {
  const insufficient = {
    valid: false,
    status: 'insufficient',
    runtimeVerified: false,
    findings: [],
  };
  const parsed = manifest.safeParse(input);
  if (
    !parsed.success ||
    parsed.data.expected.scope !== parsed.data.actual.scope
  )
    return insufficient;
  const { expected, actual } = parsed.data;
  const findings: { side: string; code: string; row: number }[] = [];
  let total = 0;
  function issue(side: string, code: string, row = 0) {
    total++;
    if (findings.length < 50) findings.push({ side, code, row });
  }
  function compare<T extends { id: string }>(
    before: T[],
    after: T[],
    kind: string,
    side: string,
  ) {
    const map = new Map(before.map((item, i) => [item.id, { item, i }]));
    for (const [index, item] of after.entries()) {
      const old = map.get(item.id);
      if (!old)
        issue(
          side,
          kind + (kind === 'object' ? '.orphan' : '.extra'),
          index + 1,
        );
      else if (JSON.stringify(old.item) !== JSON.stringify(item))
        issue(side, kind + '.changed', index + 1);
      map.delete(item.id);
    }
    for (const { i } of map.values()) issue(side, kind + '.missing', i + 1);
  }
  function verify(s: Snapshot, side: string) {
    for (const field of [
      'files',
      'objects',
      'tasks',
      'markers',
      'migrations',
    ] as const) {
      const seen = new Set<string>();
      for (const [i, item] of s[field].entries()) {
        const id = typeof item === 'string' ? item : item.id;
        if (seen.has(id)) issue(side, field + '.duplicate', i + 1);
        seen.add(id);
      }
    }
    compare(s.files, s.objects, 'object', side);
    if (
      s.files.reduce((sum, f) => sum + BigInt(f.bytes), 0n) !==
      BigInt(s.usedBytes)
    )
      issue(side, 'quota.mismatch');
  }
  verify(expected, 'expected');
  verify(actual, 'actual');
  compare(expected.files, actual.files, 'file', 'actual');
  compare(expected.tasks, actual.tasks, 'task', 'actual');
  compare(
    expected.markers.map((id) => ({ id })),
    actual.markers.map((id) => ({ id })),
    'marker',
    'actual',
  );
  if (JSON.stringify(expected.migrations) !== JSON.stringify(actual.migrations))
    issue('actual', 'migration.sequence');
  return {
    valid: !total,
    status: total ? 'different' : 'match',
    runtimeVerified: false,
    total,
    findings,
  };
}

export function readRecoveryJson(text: string) {
  try {
    return reconcileRecovery(JSON.parse(text.replace(/^\uFEFF/, '')));
  } catch {
    return reconcileRecovery(null);
  }
}
