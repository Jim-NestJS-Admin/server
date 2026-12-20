import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { workerSample } from './worker-metrics.js';
import { runtimePlan } from './runtime.js';

it('区分心跳过期、损坏和有效计数，丢弃其他字段', () => {
  expect(workerSample(null, null)).toEqual({ state: 'missing' });
  for (const raw of [
    'null',
    '{',
    '{"waiting":-1}',
    '{"waiting":null,"active":0,"oldestMs":0}',
  ])
    expect(workerSample(raw, null)).toEqual({ state: 'unknown' });
  expect(
    workerSample(
      JSON.stringify({ waiting: 3, active: 1, oldestMs: 1300, other: 'x' }),
      '2',
    ),
  ).toEqual({
    state: 'recent',
    waiting: 3,
    active: 1,
    oldestMs: 1300,
    failures: 2,
  });
});
it('启用卷标识后拒绝空挂载点与其他卷，不泄露标识和路径', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-volume-'));
  const marker = join(root, '.jim-volume');
  const check = () =>
    runtimePlan({
      APP_ROLE: 'api',
      SHARED_FILE_ROOT: root,
      SHARED_VOLUME_ID: 'private-001',
    });
  try {
    expect(check().issues).toContain('SHARED_VOLUME_MISMATCH');
    writeFileSync(marker, 'private-002');
    expect(check().valid).toBe(false);
    writeFileSync(marker, 'private-001\n');
    expect(check().valid).toBe(true);
    expect(JSON.stringify(check())).not.toContain(root);
    expect(JSON.stringify(check())).not.toContain('private-001');
  } finally {
    rmSync(root, { recursive: true });
  }
});
