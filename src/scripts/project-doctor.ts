import { bootstrapCredentials } from './bootstrap-credentials.js';
import 'reflect-metadata';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { validateEnv } from '../core/config/env.validation.js';
import { syncModules } from './module-install.js';
import { auditModule } from './module-audit.js';

type Audit = ReturnType<typeof auditModule>;
type Check = {
  name: string;
  status: 'pass' | 'fail' | 'skipped';
  hint?: string;
};
function check(name: string, ok: boolean | null, hint: string): Check {
  return ok === true
    ? { name, status: 'pass' }
    : { name, status: ok === null ? 'skipped' : 'fail', hint };
}
function envFile(server: string) {
  return validateEnv(parseEnv(readFileSync(join(server, '.env'), 'utf8')));
}
function sorted(v: unknown): unknown {
  if (Array.isArray(v)) return v.map(sorted);
  if (!v || typeof v !== 'object') return v;
  return Object.fromEntries(
    Object.keys(v)
      .sort()
      .map((k) => [k, sorted((v as Record<string, unknown>)[k])]),
  );
}
export function apiHash(text: string) {
  return createHash('sha256')
    .update(JSON.stringify(sorted(JSON.parse(text))))
    .digest('hex');
}
export function contract(server: string, admin: string) {
  const hash = (file: string) => apiHash(readFileSync(file, 'utf8'));
  const manifest = JSON.parse(
    readFileSync(join(admin, 'src/api/manifest.json'), 'utf8'),
  ) as { schemaSha256: string };
  return (
    hash(join(server, 'openapi/admin.json')) === manifest.schemaSha256 &&
    hash(join(admin, 'api-source/admin.json')) === manifest.schemaSha256
  );
}
function safe(fn: () => boolean) {
  try {
    return fn();
  } catch {
    return false;
  }
}
/** 仅预览装配差异，不写注册表，不向 MCP 输出本机路径或配置值。 */
export function assemblyReport(server: string) {
  try {
    const plan = syncModules(server);
    return {
      state: plan.files.length ? ('drift' as const) : ('aligned' as const),
      declared: plan.events.length,
      enabled: plan.enabled.length,
      blockedPermissions: plan.blockedPermissions.length,
      changedFiles: plan.files.length,
      affected: plan.affected.slice(0, 20),
    };
  } catch {
    return { state: 'invalid' as const };
  }
}
export function projectDoctor(server: string, audit?: Audit) {
  const admin = join(server, '..', 'admin');
  const assembly = assemblyReport(server);
  const checks: Check[] = [
    check(
      'node',
      Number(process.versions.node.split('.')[0]) >= 22,
      '安装 Node.js 22 或更高版本',
    ),
    ...[server, admin].map((dir, i) =>
      check(
        i ? 'admin.dependencies' : 'server.dependencies',
        existsSync(
          join(dir, 'node_modules', i ? 'vue' : '@nestjs/core', 'package.json'),
        ) && existsSync(join(dir, 'node_modules/typescript/package.json')),
        '在对应目录执行 pnpm install --frozen-lockfile',
      ),
    ),
    check(
      'server.env',
      safe(() => !!envFile(server)),
      '检查 server/.env 必填项及环境限制，勿粘贴密钥',
    ),
    check(
      'module.sync',
      assembly.state === 'aligned',
      '保持 server 与 admin 并列，运行 pnpm jim sync 审核模块声明与登记差异',
    ),
    check(
      'api.contract',
      safe(() => contract(server, admin)),
      '先运行 server 的 pnpm openapi:export，再运行 admin 的 pnpm gen:api 和 pnpm gen:api:check',
    ),
  ];
  if (audit) {
    checks.push(
      check(
        'module.static',
        audit.valid && Object.values(audit.checks).every((v) => v === true),
        '检查模块注册、迁移、菜单和套餐权限，提供 --grants',
      ),
      check(
        'module.runtime',
        audit.valid && audit.runtime
          ? audit.runtime.menu &&
              audit.runtime.workflow &&
              !audit.runtime.missingMigrations.length &&
              !audit.runtime.missingPermissions.length
          : false,
        '提供 --evidence，核对已执行迁移、实际菜单、角色权限和发布流程',
      ),
    );
  }
  return {
    node: process.version,
    // 独立提示。已初始化的环境可移除凭据，不影响运行就绪判断。
    bootstrap: check(
      'bootstrap.credentials',
      safe(
        () =>
          !!bootstrapCredentials(
            parseEnv(readFileSync(join(server, '.env'), 'utf8')),
          ),
      ),
      '仅完整初始化需要本机 BOOTSTRAP_PASSWORD，请使用 jim init --setup 或自行设置。勿发送凭据。',
    ),
    assembly,
    checks,
    ...(audit ? { audit } : {}),
    ready: checks.every((c) => c.status === 'pass'),
    scope: 'offline',
  };
}

// 仅匹配 bootstrap 中实际启用的迁移，绝不导入或执行初始化脚本。
export function registeredMigrations(
  bootstrap: string,
  examples: string,
  installed?: string,
) {
  const body = bootstrap
    .split('migrations: process.argv')[1]
    ?.split('namingStrategy:')[0];
  if (!body) return [];
  const selected = examples.split('export const examples')[0];
  const active = body.replace(
    /\.\.\.\(examples\.includes\(['"](\w+)['"]\)\s*\?\s*\[([^\]]+)\]\s*:\s*\[\]\)/g,
    (_, name: string, list: string) =>
      selected.includes("'" + name + "'") || selected.includes('"' + name + '"')
        ? list
        : '',
  );
  // 只看启用模块的登记数组，包含新增表及后续升级，不把残留导入当作待执行迁移。
  const entries = installed?.match(
    /export\s+const\s+installedMigrations\s*=\s*\[([^\]]*)\]/,
  )?.[1];
  if (installed !== undefined && entries === undefined) return [];
  const names = (active + '\n' + (entries ?? '')).match(
    /\b[A-Za-z]\w*\d{13}\b/g,
  );
  return [...new Set(names ?? [])];
}
export async function localChecks(
  server: string,
  initial?: ReturnType<typeof validateEnv>,
): Promise<Check[]> {
  let env: ReturnType<typeof validateEnv>;
  try {
    env = initial ?? envFile(server);
    if (
      env.NODE_ENV !== 'development' ||
      (initial && env.DB_NAME !== 'jim_admin_local') ||
      ![env.DB_HOST, env.REDIS_HOST].every((h) =>
        ['127.0.0.1', '::1'].includes(h),
      )
    )
      throw Error();
  } catch {
    return [
      check(
        'live.guard',
        false,
        '仅限 .env 为 development 且 MySQL、Redis 均使用回环 IP',
      ),
    ];
  }
  const checks: Check[] = [];
  try {
    const { createConnection } = await import('mysql2/promise');
    const db = await createConnection({
      host: env.DB_HOST,
      port: env.DB_PORT,
      user: env.DB_USER,
      password: env.DB_PASSWORD,
      database: env.DB_NAME,
      connectTimeout: 3000,
    });
    try {
      checks.push(check('mysql', true, ''));
      if (initial) {
        const [tables] = await db.query<import('mysql2').RowDataPacket[]>({
          sql: 'SHOW TABLES',
          timeout: 3000,
        });
        checks.push(
          check(
            'empty',
            !tables.length,
            '请使用独立空库 jim_admin_local，已有项目不要重新初始化',
          ),
        );
      } else {
        const [applied] = await db.query<import('mysql2').RowDataPacket[]>({
          sql: 'SELECT name FROM migrations',
          timeout: 3000,
        });
        const registered = registeredMigrations(
          readFileSync(join(server, 'src/scripts/bootstrap-local.ts'), 'utf8'),
          readFileSync(join(server, 'src/examples.ts'), 'utf8'),
          readFileSync(join(server, 'src/installed.ts'), 'utf8'),
        );
        const missing = registered.filter(
          (name) => !applied.some((row) => row.name === name),
        );
        checks.push(
          check(
            'migrations',
            !!registered.length && !missing.length,
            registered.length
              ? '核对迁移注册及缺失项 ' + missing.join(', ')
              : '无法识别迁移登记，请核对 bootstrap-local.ts 和 installed.ts',
          ),
        );
      }
    } finally {
      db.destroy();
    }
  } catch (error) {
    const missingTable =
      checks.length > 0 &&
      error instanceof Error &&
      'code' in error &&
      error.code === 'ER_NO_SUCH_TABLE';
    checks.push(
      check(
        checks.length && !initial ? 'migrations' : 'mysql',
        false,
        initial
          ? '检查本机 MySQL 端口、账号、密码及 jim_admin_local 库访问权限'
          : missingTable
            ? '未找到 migrations 表。确认是全新本机空库后运行 pnpm bootstrap:local。已有数据请停止并核对目标库与迁移历史。'
            : '检查本机 MySQL 连接和 migrations 表只读访问权限',
      ),
    );
  }
  try {
    const { Redis } = await import('ioredis');
    const redis = new Redis({
      host: env.REDIS_HOST,
      port: env.REDIS_PORT,
      password: env.REDIS_PASSWORD || undefined,
      db: env.REDIS_DB,
      connectTimeout: 3000,
      commandTimeout: 3000,
      retryStrategy: () => null,
      lazyConnect: true,
      enableReadyCheck: false,
    });
    redis.on('error', () => undefined);
    try {
      await redis.connect();
      checks.push(
        check('redis', (await redis.ping()) === 'PONG', '检查本机 Redis PING'),
      );
    } finally {
      redis.disconnect();
    }
  } catch {
    checks.push(check('redis', false, '检查本机 Redis 连接与 PING 权限'));
  }
  return checks;
}
