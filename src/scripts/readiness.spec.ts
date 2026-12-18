import { mkdtempSync, mkdirSync, writeFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { onTestFinished } from 'vitest';
import { assemblyReport } from './project-doctor.js';
import { boundaries, benchmark } from './readiness.js';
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
