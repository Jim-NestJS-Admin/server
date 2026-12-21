import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { isIP } from 'node:net';

// 只核对路径编排的静态约束。卷是否存在、迁移是否成功须由目标主机另验。
function inspectPanel(
  dir: string,
  env: ReturnType<typeof parseEnv>,
  issues: string[],
) {
  const file = join(dir, 'docker-compose.panel.yml');
  const project = env.JIM_PANEL_PROJECT;
  const generated = existsSync(file);
  if (project === undefined && !generated) return null;
  if (
    !/^[a-z0-9][a-z0-9_-]{0,62}$/.test(project ?? '') ||
    (env.COMPOSE_PROJECT_NAME !== undefined &&
      env.COMPOSE_PROJECT_NAME !== project)
  )
    issues.push('PANEL_PROJECT');
  if (generated) {
    try {
      const config = JSON.parse(readFileSync(file, 'utf8')) as {
        name: string;
        volumes: Record<
          string,
          { name: string; labels: Record<string, string> }
        >;
        services: Record<
          string,
          {
            volumes?: {
              type: string;
              source: string;
              target: string;
              read_only: boolean;
              bind?: { create_host_path?: boolean };
            }[];
          }
        >;
      };
      if (
        !project ||
        config.name !== project ||
        Object.keys(config.volumes).length !== 3 ||
        ['database', 'queue', 'private'].some((key) => {
          const volume = config.volumes[key];
          return (
            volume?.name !== project + '_' + key ||
            volume.labels?.['org.jim.stack-dir'] !== dir
          );
        })
      )
        issues.push('PANEL_VOLUME_OWNER');
      const binds = new Map([
        [
          'mysql:/docker-entrypoint-initdb.d/20-jim-runtime.sh',
          'runtime-user.sh',
        ],
        ['web:/etc/nginx/tls', 'tls'],
        ['web:/etc/nginx/conf.d/default.conf', 'gateway.conf'],
      ]);
      for (const [service, spec] of Object.entries(config.services)) {
        for (const mount of spec.volumes ?? []) {
          if (mount.type !== 'bind') continue;
          const key = service + ':' + mount.target;
          const source = binds.get(key);
          if (
            !source ||
            mount.source !== join(dir, source) ||
            mount.read_only !== true ||
            mount.bind?.create_host_path !== false
          )
            throw Error();
          binds.delete(key);
        }
      }
      if (binds.size) throw Error();
    } catch {
      issues.push('PANEL_CONFIG');
    }
  }
  return {
    generated,
    volumeOwnershipVerified: false,
    migrationVerified: false,
    next: generated
      ? 'node deploy/stack/panel.mjs --check'
      : 'node deploy/stack/panel.mjs',
    afterStart: 'node deploy/stack/panel.mjs --status',
  };
}

// 固定路径离线检查，不执行 Docker，不向调用方暴露任何值。
export function inspectDeployment(server: string) {
  const issues: string[] = [];
  const dir = join(server, 'deploy', 'stack');
  for (const [file, issue] of [
    ['Dockerfile', 'SERVER_IMAGE'],
    ['../admin/Dockerfile', 'ADMIN_IMAGE'],
    ['deploy/stack/docker-compose.yml', 'COMPOSE'],
    ['deploy/stack/gateway.conf', 'GATEWAY'],
    ['deploy/stack/runtime-user.sh', 'RUNTIME_ACCOUNT'],
  ] as const)
    if (!existsSync(join(server, file))) issues.push(issue);
  const init = statSync(join(dir, 'runtime-user.sh'), {
    throwIfNoEntry: false,
  });
  if (
    init &&
    (!init.isFile() || (process.platform === 'linux' && !(init.mode & 0o004)))
  )
    issues.push('RUNTIME_ACCOUNT_PERMISSIONS');
  let env: ReturnType<typeof parseEnv> = {};
  try {
    env = parseEnv(readFileSync(join(dir, '.env'), 'utf8'));
  } catch {
    issues.push('DEPLOY_ENV');
  }
  if (
    !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(env.JIM_VERSION ?? '') ||
    env.JIM_VERSION === 'latest'
  )
    issues.push('RELEASE_TAG');
  const mode = env.JIM_MODE ?? 'upgrade';
  if (mode !== 'init' && mode !== 'upgrade') issues.push('MODE');
  if (mode === 'upgrade' && (env.BOOTSTRAP_PASSWORD || env.PLATFORM_PASSWORD))
    issues.push('RETIRE_INITIAL_PASSWORDS');
  const secrets = [
    'DB_PASSWORD',
    'RUNTIME_DB_PASSWORD',
    'MYSQL_ROOT_PASSWORD',
    'REDIS_PASSWORD',
    'AUTH_JWT_SECRET',
    'AUTH_TOTP_KEY',
    'INTEGRATION_MASTER_KEY',
    ...(mode === 'init' ? ['PLATFORM_PASSWORD', 'BOOTSTRAP_PASSWORD'] : []),
  ].map((key) => env[key]);
  if (
    secrets.some((s) => !s || !/^[a-zA-Z0-9_-]{32,72}$/.test(s)) ||
    new Set(secrets).size !== secrets.length ||
    ![env.AUTH_TOTP_KEY, env.INTEGRATION_MASTER_KEY].every((s) =>
      /^[0-9a-f]{64}$/i.test(s ?? ''),
    )
  )
    issues.push('CREDENTIALS');
  try {
    const url = new URL(env.PUBLIC_ORIGIN ?? '');
    if (url.protocol !== 'https:' || url.origin !== env.PUBLIC_ORIGIN)
      throw Error();
    const cert = new X509Certificate(
      readFileSync(join(dir, 'tls/fullchain.pem')),
    );
    const host = url.hostname.replace(/^\[|\]$/g, '');
    if (
      !(isIP(host) ? cert.checkIP(host) : cert.checkHost(host)) ||
      Date.parse(cert.validFrom) > Date.now() ||
      Date.parse(cert.validTo) <= Date.now() ||
      !cert.checkPrivateKey(
        createPrivateKey(readFileSync(join(dir, 'tls/privkey.pem'))),
      )
    )
      throw Error();
  } catch {
    issues.push('HTTPS_OR_CERTIFICATE');
  }
  const panel = inspectPanel(dir, env, issues);
  return {
    panel,
    valid: !issues.length,
    issues,
    mode: mode === 'init' ? 'init' : 'upgrade',
    runtimeVerified: false,
    imageIdentityVerified: false,
    recoveryReconciled: false,
    rollbackVerified: false,
  };
}
