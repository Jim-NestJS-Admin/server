import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { runtimePlan } from '../core/config/runtime.js';
import { Redis } from 'ioredis';
import {
  heartbeatKey,
  failureKey,
  workerSample,
} from '../core/config/worker-metrics.js';

/** 只核对启动分工，不能由路径存在推断挂载共享或集群就绪。 */
export function inspectRuntime(server: string) {
  const path = join(server, '.env');
  const local = existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {};
  return runtimePlan({
    APP_ROLE: process.env.APP_ROLE ?? local.APP_ROLE,
    SHARED_FILE_ROOT: process.env.SHARED_FILE_ROOT ?? local.SHARED_FILE_ROOT,
    SHARED_VOLUME_ID: process.env.SHARED_VOLUME_ID ?? local.SHARED_VOLUME_ID,
  });
}

/** 仅允许显式读取本机 Redis。无参数时 CLI 和 MCP 仍完全离线。 */
export async function observeRuntime(server: string) {
  const plan = inspectRuntime(server);
  const path = join(server, '.env');
  const env = {
    ...(existsSync(path) ? parseEnv(readFileSync(path, 'utf8')) : {}),
    ...process.env,
  };
  const unknown = { ...plan, worker: { state: 'unknown' } };
  const host = env.REDIS_HOST ?? '127.0.0.1';
  const port = Number(env.REDIS_PORT ?? 6379);
  const db = Number(env.REDIS_DB ?? 0);
  if (
    !plan.valid ||
    !['localhost', '127.0.0.1', '::1'].includes(host) ||
    !Number.isInteger(port) ||
    port < 1 ||
    port > 65535 ||
    !Number.isSafeInteger(db) ||
    db < 0
  )
    return unknown;
  const redis = new Redis({
    host: host === 'localhost' ? '127.0.0.1' : host,
    port,
    db,
    password: env.REDIS_PASSWORD || undefined,
    keyPrefix: env.REDIS_KEY_PREFIX ?? 'jna:',
    lazyConnect: true,
    connectTimeout: 1500,
    commandTimeout: 1500,
    retryStrategy: () => null,
  });
  redis.on('error', () => undefined);
  try {
    await redis.connect();
    const [raw, errors] = await redis.mget(heartbeatKey, failureKey);
    return { ...plan, worker: workerSample(raw ?? null, errors ?? null) };
  } catch {
    return unknown;
  } finally {
    redis.disconnect();
  }
}
