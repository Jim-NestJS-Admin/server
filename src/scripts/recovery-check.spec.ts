import { describe, expect, it } from 'vitest';
import { readRecoveryJson, reconcileRecovery } from './recovery-check.js';

const sample = () => ({
  scope: 'tenantA',
  complete: true,
  files: [
    {
      id: 'f1',
      bytes: 67,
      sha256:
        '1111111111111111111111111111111111111111111111111111111111111111',
    },
  ],
  objects: [
    {
      id: 'f1',
      bytes: 67,
      sha256:
        '1111111111111111111111111111111111111111111111111111111111111111',
    },
  ],
  usedBytes: 67,
  tasks: [{ id: 't1', status: 'succeeded', attempts: 1 }],
  migrations: ['m1'],
  markers: ['b1'],
});
describe('只读恢复比对', () => {
  it('允许对象无序，但不能代替运行核验', () => {
    const expected = sample();
    expected.objects.push({ ...expected.objects[0], id: 'f2' });
    expected.files.push({ ...expected.files[0], id: 'f2' });
    expected.usedBytes *= 2;
    const actual = structuredClone(expected);
    actual.objects.reverse();
    expect(
      readRecoveryJson(JSON.stringify({ expected, actual })),
    ).toMatchObject({ valid: true, status: 'match', runtimeVerified: false });
  });
  it('拒绝缺证、范围错配、附加字段及非法格式', () => {
    const expected = sample();
    for (const change of [
      { scope: 'other' },
      { complete: false },
      { files: undefined },
      { secret: 'hidden' },
      { usedBytes: -1 },
      { markers: [] },
      { migrations: [] },
    ]) {
      const result = reconcileRecovery({
        expected,
        actual: { ...sample(), ...change },
      });
      expect(result.status).toBe('insufficient');
      expect(JSON.stringify(result)).not.toContain('hidden');
    }
    expect(readRecoveryJson('{').valid).toBe(false);
  });
  it('标出差异，不回显标记、摘要和正文', () => {
    const expected = sample(),
      actual = sample();
    actual.tasks[0].attempts++;
    actual.objects[0].id = 'extra';
    actual.files[0].bytes++;
    actual.markers = ['fork99'];
    actual.migrations.reverse();
    actual.migrations.push('m2');
    const result = reconcileRecovery({ expected, actual });
    expect(result.status).toBe('different');
    expect(result.findings.map((x) => x.code)).toEqual(
      expect.arrayContaining([
        'object.orphan',
        'object.missing',
        'quota.mismatch',
        'file.changed',
        'task.changed',
        'migration.sequence',
        'marker.missing',
        'marker.extra',
      ]),
    );
    expect(JSON.stringify(result)).not.toContain('fork99');
  });
  it('不放行两端相同的损坏快照，限制输出条数', () => {
    const expected = sample();
    expected.objects[0].sha256 = '2'.repeat(64);
    expected.files.push(...Array(80).fill(expected.files[0]));
    const result = reconcileRecovery({ expected, actual: expected });
    expect(result.valid).toBe(false);
    expect(result.findings).toHaveLength(50);
    expect(result.findings[0].code).toEqual('files.duplicate');
  });
});
