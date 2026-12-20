import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { runtimePlan } from '../core/config/runtime.js';

/** 只核对启动分工，不能由路径存在推断挂载共享或集群就绪。 */
export function inspectRuntime(server: string) {
  const path = join(server, '.env');
  const local = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  return runtimePlan({
    APP_ROLE: process.env.APP_ROLE ?? local.APP_ROLE,
    SHARED_FILE_ROOT: process.env.SHARED_FILE_ROOT ?? local.SHARED_FILE_ROOT,
  });
}
