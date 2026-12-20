import {
  accessSync,
  constants,
  realpathSync,
  statSync,
  readFileSync,
  lstatSync,
} from 'node:fs';
import { isAbsolute, parse, resolve, join } from 'node:path';

export const roles = ['all', 'api', 'worker'] as const;
export type AppRole = (typeof roles)[number];

/** 启动与离线诊断共享规则。只返回固定标记，不回显路径、地址、密钥。 */
export function runtimePlan(env: {
  APP_ROLE?: unknown;
  SHARED_FILE_ROOT?: unknown;
  SHARED_VOLUME_ID?: unknown;
}) {
  const value = env.APP_ROLE ?? 'all';
  const role = roles.find((r) => r === value);
  const issues: string[] = [];
  if (!role) issues.push('APP_ROLE_INVALID');
  const root = env.SHARED_FILE_ROOT;
  const volume = env.SHARED_VOLUME_ID;
  if (!root) {
    if (volume) issues.push('SHARED_VOLUME_MISMATCH');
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
      if (volume) {
        const marker = join(root, '.jim-volume');
        try {
          const stat = lstatSync(marker);
          if (
            typeof volume !== 'string' ||
            !/^[a-zA-Z0-9_-]{8,80}$/.test(volume) ||
            !stat.isFile() ||
            stat.size > 100 ||
            readFileSync(marker, 'utf8').trim() !== volume
          )
            throw new Error();
        } catch {
          issues.push('SHARED_VOLUME_MISMATCH');
        }
      }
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
