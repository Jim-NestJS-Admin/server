import { checkFailure, projectChecks } from './project-checks.js';

it.each([
  [{ code: 1 }, 'exit'],
  [{ code: 'ENOENT' }, 'not-found'],
  [{ killed: true, signal: 'SIGTERM' }, 'timeout'],
  [{ code: 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER', killed: true }, 'output-limit'],
  [{ signal: 'SIGKILL' }, 'signal'],
  [{}, 'execution'],
])('仅返回安全的固定检查诊断 %j', (error, reason) => {
  const result = checkFailure({
    ...error,
    stdout: 'sensitive',
    stderr: 'sensitive',
    message: 'sensitive',
    cmd: 'sensitive',
  });
  expect(result.reason).toBe(reason);
  expect(JSON.stringify(result)).not.toContain('sensitive');
});
it('缺少项目目录时八项均不得算作成功', async () => {
  const checks = await projectChecks();
  expect(checks).toHaveLength(8);
  for (const check of checks)
    expect(check).toMatchObject({
      ok: false,
      reason: 'missing-root',
      durationMs: 0,
    });
});

it('区分命令总时限和单例超时，不把用户日志带入诊断', () => {
  const error = { code: 1, stderr: 'sensitive Test timed out in 5000ms.' };
  const result = checkFailure(error, 'pnpm test');
  expect(result).toMatchObject({ reason: 'test-timeout', exitCode: 1 });
  expect(JSON.stringify(result)).not.toContain('sensitive');
  expect(checkFailure(error, 'pnpm lint').reason).toBe('exit');
});

it('冷启动诊断仅列出已知套件，过滤路径及原始失败消息', () => {
  const stderr =
    ' FAIL C:\\sensitive\\src\\scripts\\codegen-guide.spec.ts > sensitive\n FAIL src/scripts/sensitive.spec.ts > name';
  const info = checkFailure({ code: 1, stderr }, 'pnpm test');
  expect(info).toMatchObject({ suites: ['codegen-guide'], reason: 'exit' });
  expect(JSON.stringify(info)).not.toContain('sensitive');
  expect(
    checkFailure(
      { code: 1, stderr: stderr + ' Test timed out in 30000ms' },
      'pnpm test',
    ),
  ).toMatchObject({ reason: 'test-timeout', suites: ['codegen-guide'] });
});
