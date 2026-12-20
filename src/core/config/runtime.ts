import { accessSync, constants, realpathSync, statSync } from 'node:fs';
import { isAbsolute, parse, resolve } from 'node:path';

export const roles = ['all', 'api', 'worker'] as const;
export type AppRole = (typeof roles)[number];

/** 启动与离线诊断共享规则。只返回固定标记，不回显路径、地址、密钥。 */
export function runtimePlan(env: {
  APP_ROLE?: unknown;
  SHARED_FILE_ROOT?: unknown;
}) {
  const value = env.APP_ROLE ?? 'all';
  const role = roles.find((r) => r === value);
  const issues: string[] = [];
  if (!role) issues.push('APP_ROLE_INVALID');
  const root = env.SHARED_FILE_ROOT;
  if (!root) {
    if (role && role !== 'all') issues.push('SHARED_FILE_ROOT_REQUIRED');
  } else {
    try {
      if (
        typeof root !== 'string' ||
        !isAbsolute(root) ||
        resolve(root) === parse(root).root ||
        realpathSync(root) !== resolve(root) ||
        !statSync(root).isDirectory()
      )
        throw new Error();
      accessSync(root, constants.R_OK | constants.W_OK);
    } catch {
      issues.push('SHARED_FILE_ROOT_UNAVAILABLE');
    }
  }
  return {
    valid: issues.length === 0,
    role: role ?? null,
    http: !!role && role !== 'worker',
    background: !!role && role !== 'api',
    storage: root ? 'shared-path' : 'local',
    migrations: 'explicit',
    runtimeVerified: false,
    issues,
  };
}
