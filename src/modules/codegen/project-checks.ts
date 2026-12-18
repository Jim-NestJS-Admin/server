import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const execute = promisify(execFile);
export async function projectChecks(serverRoot?: string, adminRoot?: string) {
  const results = [];

  const startedAt = new Date().toISOString();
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
      if (!cwd) {
        results.push({
          command,
          project,
          startedAt,
          status: 'skipped',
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
            timeout: 120000,
            maxBuffer: 1024 * 1024,
          });
        else
          await execute('pnpm', command.split(' ').slice(1), {
            cwd,
            timeout: 120000,
            maxBuffer: 1024 * 1024,
          });
        results.push({
          command,
          project,
          startedAt,
          status: 'passed',
          ok: true,
          output: '',
        });
      } catch {
        results.push({
          command,
          project,
          startedAt,
          status: 'failed',
          ok: false,
          output: '请在本地检查该命令的输出，日志不回传',
        });
      }
    }
  return results;
}
