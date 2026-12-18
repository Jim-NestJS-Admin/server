import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { onTestFinished } from 'vitest';
import { assemblyReport } from './project-doctor.js';
import {
  boundaries,
  benchmark,
  compareBenchmark,
  releaseCheck,
} from './readiness.js';
import { parseLogoutTargets } from '../core/config/env.validation.js';

it('依赖扫描阻止 core 反向引用业务，排除测试和声明', () => {
  const root = mkdtempSync(join(tmpdir(), 'jim-boundary-'));
  onTestFinished(() => rmSync(root, { force: true, recursive: true }));
  const dir = join(root, 'server/src/core');
  mkdirSync(dir, { recursive: true });
  for (const name of ['index.ts', 'demo.spec.ts', 'types.d.ts'])
    writeFileSync(
      join(dir, name),
      "import { demo } from '../modules/demo.js';",
    );
  expect(boundaries(join(root, 'server'))).toMatchObject({
    counts: { server: 1, admin: 0 },
    violations: ['core/index.ts'],
  });
});
it('性能回归只接受相同负载且无错误的样本，超出相对和绝对容差时报错', () => {
  const base = {
    scope: 'loopback-health',
    valid: true,
    failures: 0,
    requests: 200,
    concurrency: 8,
    p95Ms: 12,
  };
  expect(compareBenchmark({ ...base, p95Ms: 17 }, base).valid).toBe(true);
  expect(compareBenchmark({ ...base, p95Ms: 18 }, base).valid).toBe(false);
  expect(() => compareBenchmark(base, { ...base, failures: 1 })).toThrow();
  expect(() => compareBenchmark(base, { ...base, concurrency: 1 })).toThrow();
});
it('候选发布的性能证据缺失和实测退化分别阻断', () => {
  const dir = mkdtempSync(join(tmpdir(), 'benchmark-check-'));
  onTestFinished(() => rmSync(dir, { force: true, recursive: true }));
  const samples = {
    current: join(dir, 'current.json'),
    baseline: join(dir, 'before.json'),
  };
  const run = () => releaseCheck(dir, join(dir, 'missing'), samples);
  expect(run().blockers).toContain('benchmark.invalid');
  const base = {
    scope: 'loopback-health',
    requests: 200,
    concurrency: 8,
    valid: true,
    failures: 0,
    p95Ms: 40,
  };
  writeFileSync(samples.baseline, JSON.stringify(base));
  writeFileSync(samples.current, JSON.stringify({ ...base, p95Ms: 51 }));
  expect(run().blockers).toContain('benchmark.regression');
  writeFileSync(samples.current, JSON.stringify({ ...base, p95Ms: 50 }));
  expect(run().performanceCheck?.valid).toBe(true);
});
it('缺少注册表时装配审计拒绝通过且不返回路径', () => {
  expect(assemblyReport(join(tmpdir(), 'missing-jim-repo', 'server'))).toEqual({
    state: 'invalid',
  });
});
it('只接受明确的退出端点和本机非特权压测端口', async () => {
  expect(parseLogoutTargets('{"a":"https://app.example/logout"}').size).toBe(1);
  for (const url of [
    'http://app.example/logout',
    'https://user@app.example/logout',
    'https://app.example/logout?x=1',
    'https://app.example/logout#key',
  ])
    expect(() => parseLogoutTargets(JSON.stringify({ a: url }))).toThrow();
  await expect(benchmark(0)).rejects.toThrow();
});
