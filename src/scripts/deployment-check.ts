import { existsSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { X509Certificate, createPrivateKey } from 'node:crypto';
import { isIP } from 'node:net';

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
  return {
    valid: !issues.length,
    issues,
    mode: mode === 'init' ? 'init' : 'upgrade',
    runtimeVerified: false,
    rollbackVerified: false,
  };
}
