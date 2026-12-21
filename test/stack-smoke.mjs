// 仅连接隔离验收入口。调用者指定本轮自签证书为额外信任根。
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { once } from 'node:events';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { execFileSync } from 'node:child_process';
import { parseEnv } from 'node:util';
import { Redis } from 'ioredis';
import WebSocket from 'ws';

const env = process.env;
const compose = env.COMPOSE_PROJECT_NAME;
const local = !compose;
if (local) {
  assert.equal(env.JIM_LIVE_TLS, '1');
  assert.equal(env.REDIS_HOST, '127.0.0.1');
  assert.match(env.REDIS_KEY_PREFIX ?? '', /^stack\d+:$/);
  assert.ok(Number(env.REDIS_PORT) > 1024);
} else {
  assert.match(compose, /^jimtest[0-9]+$/);
}
const origin = 'https://localhost:18443';
const config = local
  ? env
  : parseEnv(readFileSync('deploy/stack/.env', 'utf8'));
const mode = process.argv[2];
assert.ok(
  ['write', 'read', 'logout', 'queue', 'consume', 'replay'].includes(mode),
);
const state = env.JIM_TEST_STATE;
assert(state && env.NODE_EXTRA_CA_CERTS);
const timeout = () => ({ signal: AbortSignal.timeout(15000) });
const png = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
  'base64',
);
async function request(
  path,
  data,
  token,
  status = 200,
  tenant = 'default',
  key,
) {
  const headers = { Origin: origin, 'X-Tenant-Code': tenant };
  if (token) headers.Authorization = 'Bearer ' + token;
  if (key) headers['Idempotency-Key'] = key;
  const upload = data instanceof FormData;
  if (data && !upload) headers['Content-Type'] = 'application/json';
  const res = await fetch(origin + '/admin/' + path, {
    headers,
    method: data ? 'POST' : 'GET',
    body: upload ? data : JSON.stringify(data),
    redirect: 'error',
    ...timeout(),
  });
  assert.equal(res.status, status, path + ' HTTP ' + res.status);
  if (path.endsWith('/download')) return Buffer.from(await res.arrayBuffer());
  return (await res.json()).data;
}
async function challenge(id, tenantId = 1) {
  const key =
    (local ? env.REDIS_KEY_PREFIX : 'jna:') +
    't:' +
    tenantId +
    ':auth:captcha:' +
    id;
  if (!local)
    return execFileSync(
      'docker',
      [
        'compose',
        '--env-file',
        'deploy/stack/.env',
        '-f',
        'deploy/stack/docker-compose.yml',
        'exec',
        '-T',
        'redis',
        'redis-cli',
        '--raw',
        'GET',
        key,
      ],
      { encoding: 'utf8' },
    );
  const client = new Redis({
    host: '127.0.0.1',
    port: Number(env.REDIS_PORT),
    password: env.REDIS_PASSWORD,
    retryStrategy: () => null,
  });
  try {
    return await client.get(key);
  } finally {
    client.disconnect();
  }
}
async function fixture() {
  if (mode !== 'write') return JSON.parse(readFileSync(state, 'utf8'));
  const platform = async (path, data, token) =>
    request(path, data, token, 200, 'platform');
  const cap = await platform('auth/captcha?purpose=login&account=admin');
  const { accessToken: root } = await platform('auth/login', {
    username: 'admin',
    password: config.PLATFORM_PASSWORD,
    captchaId: cap.captchaId,
    captchaCode: JSON.parse(await challenge(cap.captchaId, 0)).answer,
  });
  const settings = await platform('platform/realtime/info', undefined, root);
  if (!settings.enabled)
    await platform(
      'platform/realtime/save',
      { ...settings, enabled: true },
      root,
    );
  await platform('auth/logout', {}, root);
  const { captchaId } = await request(
    'auth/captcha?purpose=login&account=admin',
  );
  const { accessToken: token } = await request('auth/login', {
    username: 'admin',
    password: config.BOOTSTRAP_PASSWORD,
    captchaId,
    captchaCode: JSON.parse(await challenge(captchaId)).answer,
  });
  const form = new FormData();
  form.append('file', new Blob([png], { type: 'image/png' }), 'stack.png');
  const { id } = await request('file/asset/upload', form, token);
  assert(id && token);
  writeFileSync(state, JSON.stringify({ id, token }), {
    flag: 'wx',
    mode: 0o600,
  });
  return { id, token };
}
// A successful SPA fallback can still hide an unreadable runtime configuration.
const platform = await fetch(origin + '/platform-config.json', timeout());
assert.equal(platform.status, 200);
assert.equal(typeof (await platform.json()).Title, 'string');
for (const path of ['/health', '/', '/deep-link'])
  assert.equal((await fetch(origin + path, timeout())).status, 200);
for (const path of [
  '/admin',
  '/app',
  '/web',
  '/open',
  '/oauth',
  '/mcp',
  '/.well-known',
  '/assets',
]) {
  const res = await fetch(origin + path + '/missing-jim-route', timeout());
  assert.ok(
    res.status >= 400 && res.status < 500,
    path + ' returned ' + res.status,
  );
}
const { id, token } = await fixture();
assert((await request('session/profile', undefined, token)).user);
assert.deepEqual(await request('file/asset/download', { id }, token), png);
const { ticket } = await request('realtime/ticket', {}, token);
const ws = new WebSocket(
  origin.replace('https', 'wss') + '/admin/realtime/ws',
  { origin },
);
try {
  await once(ws, 'open', timeout());
  const ready = once(ws, 'message', timeout());
  ws.send(ticket);
  assert.equal(String((await ready)[0]), 'ready');
} finally {
  ws.terminate();
}
if (['queue', 'consume', 'replay'].includes(mode)) {
  assert.ok(compose);
  const file = state + '.job';
  const start = Date.now();
  if (mode === 'queue') {
    const plan = await request(
      'task/plan/save',
      {
        name: 'stack-' + randomUUID().slice(0, 8),
        kind: 'health',
        rule: {
          mode: 'daily',
          zone: 'Asia/Shanghai',
          start: '2099-01-01T00:00:00',
          times: ['02:00'],
          step: 1,
          unit: 'minute',
          afterFinish: false,
          weekdays: [],
          dates: [],
          ordinal: 0,
          clamp: false,
          cron: '',
        },
        enabled: true,
        notify: false,
        timeout: 10,
        retries: 1,
        retryDelay: 10,
        overlap: 'skip',
        missed: 'once',
      },
      token,
    );
    writeFileSync(file, JSON.stringify({ id: plan.id, key: randomUUID() }), {
      flag: 'wx',
      mode: 0o600,
    });
  }
  const job = JSON.parse(readFileSync(file, 'utf8'));
  const submit = () =>
    request(
      'task/plan/run',
      { id: job.id, version: 1 },
      token,
      200,
      'default',
      job.key,
    );
  if (mode === 'queue' || mode === 'replay') {
    await submit();
    await submit();
    await sleep(1500);
  }
  for (;;) {
    const { list } = await request(
      'task/run/page',
      { eq: { planId: job.id } },
      token,
    );
    assert.equal(list.length, 1, '同一幂等键应只有一条执行记录');
    if (mode === 'queue') {
      assert.notEqual(list[0].status, 'succeeded');
      break;
    }
    if (list[0].status === 'succeeded') break;
    assert.ok(Date.now() - start < 90000, '等待消费者接管超时');
    await sleep(500);
  }
  console.log('task', mode, 'ms', Date.now() - start);
}
if (mode === 'logout') {
  await request('auth/logout', {}, token);
  await request('session/profile', undefined, token, 401);
}
console.log(mode, 'OK: HTTPS, routing, session, attachment, WebSocket');
