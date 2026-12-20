import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

const [, , origin, tag] = process.argv;
if (
  !origin?.startsWith('https://') ||
  new URL(origin).origin !== origin ||
  !/^[a-zA-Z0-9][a-zA-Z0-9_.-]{0,79}$/.test(tag ?? '') ||
  tag === 'latest'
)
  throw Error(
    'Usage: node deploy/stack/configure.mjs https://admin.example.org release-1',
  );
const values = [
  'MYSQL_ROOT_PASSWORD',
  'DB_PASSWORD',
  'RUNTIME_DB_PASSWORD',
  'REDIS_PASSWORD',
  'AUTH_JWT_SECRET',
  'AUTH_TOTP_KEY',
  'INTEGRATION_MASTER_KEY',
  'BOOTSTRAP_PASSWORD',
  'PLATFORM_PASSWORD',
].map(
  (key) =>
    key +
    '=' +
    (key.endsWith('PASSWORD') ? 'Aa9' : '') +
    randomBytes(32).toString('hex'),
);
writeFileSync(
  new URL('./.env', import.meta.url),
  [
    'PUBLIC_ORIGIN=' + origin,
    'JIM_VERSION=' + tag,
    'JIM_MODE=init',
    ...values,
    '',
  ].join('\n'),
  { flag: 'wx', mode: 0o600 },
);
console.log(
  'Created deploy/stack/.env. Protect it, install TLS, then retire both initial passwords and set JIM_MODE=upgrade.',
);
