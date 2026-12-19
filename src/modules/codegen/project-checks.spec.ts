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
