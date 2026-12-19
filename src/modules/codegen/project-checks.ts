import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
const timeout = 120_000;
const maxBuffer = 1024 * 1024;

// 子进程的错误对象包含命令行、日志或环境路径。仅返回白名单字段。
export function checkFailure(error: unknown, command?: string) {
  const { code, killed, signal } = (error ?? {}) as {
    code?: unknown;
    killed?: boolean;
    signal?: unknown;
  };
  if (code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER')
    return {
      reason: 'output-limit',
      hint: '输出超过 1 MiB，请在对应目录单独复跑并检查重复日志',
    };
  if (code === 'ENOENT')
    return { reason: 'not-found', hint: '检查项目目录、pnpm 和命令解释器路径' };
  if (killed)
    return { reason: 'timeout', hint: '执行超过 120 秒，请单独复跑并检查耗时' };
  if (signal)
    return { reason: 'signal', hint: '进程被中断，请检查可用内存和执行环境' };
  if (command === 'pnpm test' && typeof code === 'number') {
    const failure = error as { stdout?: unknown; stderr?: unknown };
    // 仅识别内置套件。不得回显来自子进程的任意文件名、用例标题或路径。
    const output = [failure.stdout, failure.stderr]
      .filter((s): s is string => typeof s === 'string')
      .join('\n');
    const suites = [
      'codegen-guide',
      'project-doctor',
      'jim',
      'module-install',
      'platform-upgrade',
    ].filter((name) =>
      output
        .split(/\r?\n/)
        .some(
          (line) =>
            line.includes('FAIL') &&
            line
              .replaceAll('\\', '/')
              .includes('src/scripts/' + name + '.spec.ts'),
        ),
    );
    const details = suites.length ? { suites } : {};
    const timedOut = [failure.stdout, failure.stderr].some(
      (s) => typeof s === 'string' && /Test timed out in \d+ms/.test(s),
    );
    if (timedOut)
      return {
        ...details,
        reason: 'test-timeout',
        exitCode: code,
        hint: '单个测试超时，请在本地用 pnpm test --reporter=verbose 核对冷启动耗时',
      };
    if (suites.length)
      return {
        ...details,
        reason: 'exit',
        exitCode: code,
        hint: '在本机单独复跑对应内置测试，检查首个失败项',
      };
  }
  if (typeof code === 'number')
    return {
      reason: 'exit',
      exitCode: code,
      hint: '请在对应项目中复跑该命令，先核对首个失败项',
    };
  return { reason: 'execution', hint: '检查本地执行权限和工具链' };
}
export async function projectChecks(serverRoot?: string, adminRoot?: string) {
  const results = [];

  for (const [project, cwd, commands] of [
    ['server', serverRoot, ['pnpm typecheck', 'pnpm lint', 'pnpm test']],
    [
      'admin',
      adminRoot,
      [
        'pnpm gen:api:check',
        'pnpm gen:crud-schema:check',
        'pnpm typecheck',
        'pnpm lint',
        'pnpm test',
      ],
    ],
  ] as const)
    for (const command of commands) {
      const startedAt = new Date().toISOString();
      const start = performance.now();
      const duration = () => Math.round(performance.now() - start);
      if (!cwd) {
        results.push({
          command,
          project,
          startedAt,
          status: 'skipped',
          durationMs: 0,
          reason: 'missing-root',
          ok: false,
          output: '未配置项目目录',
        });
        continue;
      }
      try {
        if (process.platform === 'win32')
          await execute('cmd.exe', ['/d', '/s', '/c', command], {
            cwd,
            windowsHide: true,
            timeout,
            maxBuffer,
          });
        else
          await execute('pnpm', command.split(' ').slice(1), {
            cwd,
            timeout,
            maxBuffer,
          });
        results.push({
          command,
          project,
          startedAt,
          status: 'passed',
          durationMs: duration(),
          ok: true,
          output: '',
        });
      } catch (error) {
        results.push({
          command,
          project,
          startedAt,
          status: 'failed',
          durationMs: duration(),
          ...checkFailure(error, command),
          ok: false,
          output: '请在本地检查该命令的输出，日志不回传',
        });
      }
    }
  return results;
}
