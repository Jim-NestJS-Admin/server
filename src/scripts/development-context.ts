import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

export class DevelopmentDenied extends Error {
  constructor() {
    super('开发操作已拒绝，请在独立开发或测试副本核对 NODE_ENV');
  }
}

// 检查原始来源，不能让命令行覆盖项目里的生产标识。只读离线预览可用于全新检出。
export function assertDevelopmentTool(
  root: string,
  requireTarget = false,
  env = process.env,
  files = ['.env'],
) {
  const modes = [env.NODE_ENV];
  if (existsSync(new URL('../.production', import.meta.url)))
    modes.push('production');
  for (const file of files) {
    const path = join(root, file);
    if (existsSync(path))
      modes.push(parseEnv(readFileSync(path, 'utf8')).NODE_ENV);
  }
  const declared = modes.filter((mode) => mode !== undefined);
  if (
    (requireTarget && declared.length === 0) ||
    declared.some((mode) => mode !== 'development' && mode !== 'test')
  )
    throw new DevelopmentDenied();
}

export function assertJimCommand(argv: string[], root: string) {
  const [cmd] = argv;
  if (
    !cmd ||
    cmd === '--help' ||
    (argv.length === 1 && ['deployment', 'runtime'].includes(cmd))
  )
    return;
  const active =
    ['benchmark', 'verify'].includes(cmd) ||
    (cmd === 'module' && argv[1] === 'start') ||
    argv.some((arg) => /^--(apply|live|local)(=|$)/.test(arg));
  assertDevelopmentTool(root, active);
}
