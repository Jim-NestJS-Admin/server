import { randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { validateEnv } from '../core/config/env.validation.js';

export function localSetup(root: string) {
  const secret = () => randomBytes(32).toString('hex');
  const settings: Record<string, string> = {
    DB_HOST: '127.0.0.1',
    DB_NAME: 'jim_admin_local',
    DB_PASSWORD: secret(),
    MYSQL_ROOT_PASSWORD: secret(),
    REDIS_HOST: '127.0.0.1',
    REDIS_PASSWORD: secret(),
    REDIS_KEY_PREFIX: 'jna-' + secret().slice(0, 10) + ':',
    AUTH_JWT_SECRET: secret(),
    AUTH_TOTP_KEY: secret(),
    BOOTSTRAP_USERNAME: 'admin',
    BOOTSTRAP_PASSWORD: 'A1' + secret(),
    AUTH_ADMIN_ORIGINS: 'http://localhost:8851,http://127.0.0.1:8851',
  };
  const template = readFileSync(join(root, 'server/.env.example'), 'utf8');
  const env =
    template
      .split(/\r?\n/)
      .filter((line) => !Object.hasOwn(settings, line.split('=')[0].trim()))
      .concat(Object.entries(settings).map(([k, v]) => k + '=' + v))
      .join('\n') + '\n';
  validateEnv(parseEnv(env));
  writeFileSync(join(root, 'server/.env'), env, { mode: 0o600, flag: 'wx' });
  writeFileSync(
    join(root, 'admin/.env.local'),
    'VITE_PORT=8851\nVITE_ADMIN_PROXY_TARGET=http://127.0.0.1:3000\n',
    { mode: 0o600, flag: 'wx' },
  );
}
