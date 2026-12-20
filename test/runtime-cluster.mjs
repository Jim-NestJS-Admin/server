// 仅用于一次性引导的本地专库。脚本创建合成计划和附件，不能连接常用开发库。
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createServer, connect } from 'node:net';
import { mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { setTimeout as sleep } from 'node:timers/promises';
import { Redis } from 'ioredis';
import WebSocket from 'ws';
const env = process.env;
assert.equal(env.JIM_CLUSTER_TEST, '1');
assert.equal(env.NODE_ENV, 'development');
assert.equal(env.DB_NAME, 'jim_admin_local');
assert.equal(env.DB_HOST, '127.0.0.1');
assert.equal(env.REDIS_HOST, '127.0.0.1');
assert.match(env.REDIS_KEY_PREFIX ?? '', /^cluster-[a-z0-9]+:$/);
for (const port of [env.DB_PORT, env.REDIS_PORT])
  assert(
    Number(port) > 1024 &&
      Number(port) <= 65535 &&
      !['3306', '6379'].includes(port),
  );
assert(env.SHARED_FILE_ROOT && env.BOOTSTRAP_PASSWORD && env.AUTH_JWT_SECRET);
const origin = 'http://127.0.0.1:18859';
const nodes = new Set();
const redis = new Redis({
  host: env.REDIS_HOST,
  port: Number(env.REDIS_PORT),
  password: env.REDIS_PASSWORD,
  db: Number(env.REDIS_DB ?? 0),
  maxRetriesPerRequest: 1,
});
const timeout = () => ({ signal: AbortSignal.timeout(45000) });
const cwd = mkdtempSync(join(realpathSync(tmpdir()), 'jim-runtime-'));
async function launch(role, extra = {}) {
  const child = fork(new URL('./runtime-node.mjs', import.meta.url), [], {
    cwd,
    env: {
      ...env,
      ...extra,
      APP_ROLE: role,
      DB_SYNCHRONIZE: 'false',
      CODEGEN_ENABLED: 'false',
      AUTH_ADMIN_ORIGINS: origin,
      LOG_LEVEL: 'silent',
    },
    execArgv: [],
    silent: true,
  });
  nodes.add(child);
  child.stdout.resume();
  child.stderr.resume();
  const done = once(child, 'exit').then(([code]) => {
    nodes.delete(child);
    throw Error('进程退出 ' + role + ' ' + code);
  });
  async function message(cmd) {
    const reply = once(child, 'message', timeout());
    if (cmd) child.send(cmd);
    const [data] = await Promise.race([done, reply]);
    return data;
  }
  const { port, role: actual } = await message();
  assert.equal(actual, role);
  assert.equal(port === null, role === 'worker');
  return {
    child,
    message,
    url: port ? 'http://127.0.0.1:' + port + '/admin/' : null,
  };
}
async function stop(child, force = false) {
  if (!nodes.has(child)) return;
  const done = once(child, 'exit', timeout());
  if (force) child.kill('SIGKILL');
  else child.send('close');
  const [code] = await done;
  if (!force) assert.equal(code, 0);
}
async function call(node, path, session = {}, data, status = 200, key) {
  const headers = {
    Origin: origin,
    'X-Tenant-Code': session.tenant ?? 'default',
  };
  if (session.token) headers.Authorization = 'Bearer ' + session.token;
  if (key) headers['Idempotency-Key'] = key;
  const upload = data instanceof FormData;
  if (!upload && data) headers['Content-Type'] = 'application/json';
  const res = await fetch(node.url + path, {
    method: data ? 'POST' : 'GET',
    headers,
    body: upload ? data : JSON.stringify(data),
    redirect: 'error',
    ...timeout(),
  });
  assert.equal(res.status, status, path + ' HTTP ' + res.status);
  if (path.endsWith('/download')) return Buffer.from(await res.arrayBuffer());
  return (await res.json()).data;
}
async function login(a, b, tenant = 'default', prefix = env.REDIS_KEY_PREFIX) {
  const username = env.BOOTSTRAP_USERNAME || 'admin';
  const { captchaId } = await call(
    a,
    'auth/captcha?purpose=login&account=' + encodeURIComponent(username),
    { tenant },
  );
  const tenantId = { default: 1, platform: 0, demo: 2 }[tenant];
  const challenge = await redis.get(
    prefix + 't:' + tenantId + ':auth:captcha:' + captchaId,
  );
  assert.ok(challenge);
  const { accessToken } = await call(
    b,
    'auth/login',
    { tenant },
    {
      username,
      password: env.BOOTSTRAP_PASSWORD,
      captchaId,
      captchaCode: JSON.parse(challenge).answer,
    },
  );
  assert.ok(accessToken);
  return { tenant, token: accessToken };
}
async function measure(label, peers, admin) {
  const hit = (i) => call(peers[i % peers.length], 'session/profile', admin);
  await Promise.all([hit(0), hit(1)]);
  const sample = () => Promise.all(peers.map((n) => n.message('stats')));
  await sample();
  const times = [];
  const start = performance.now();
  for (let i = 0; i < 10; i++)
    await Promise.all(
      Array.from({ length: 4 }, async (_, k) => {
        const since = performance.now();
        await hit(k);
        times.push(performance.now() - since);
      }),
    );
  const elapsed = performance.now() - start;
  const stats = await sample();
  const sum = (k) => stats.reduce((n, v) => n + v[k], 0);
  console.log(
    JSON.stringify({
      label,
      requests: times.length,
      p95Ms: Math.ceil(times.sort((a, b) => a - b)[37]),
      rps: Math.round(40000 / elapsed),
      queries: sum('queries'),
      rssMiB: Math.round(sum('rss') / 1048576),
      connections: sum('connections'),
      busy: sum('busy'),
    }),
  );
}
// 只切断本轮 API 子进程的回环代理，保留真实 Redis 和其他节点。
async function resilience() {
  const sockets = new Set();
  let blocked = false;
  const proxy = createServer((incoming) => {
    if (blocked) {
      incoming.destroy();
      return;
    }
    const target = connect(Number(env.REDIS_PORT), '127.0.0.1');
    sockets.add(incoming);
    const close = () => {
      sockets.delete(incoming);
      incoming.destroy();
      target.destroy();
    };
    for (const s of [incoming, target]) {
      s.once('error', close);
      s.once('close', close);
    }
    incoming.pipe(target).pipe(incoming);
  });
  proxy.listen(0, '127.0.0.1');
  await once(proxy, 'listening');
  try {
    const testPrefix = 'cluster-' + randomUUID().replaceAll('-', '') + ':';
    const common = {
      REDIS_KEY_PREFIX: testPrefix,
      RATE_LIMIT_IP_PER_MINUTE: '10',
    };
    const [one, two] = await Promise.all([
      launch('api', { ...common, REDIS_PORT: String(proxy.address().port) }),
      launch('api', common),
    ]);
    const session = await login(one, two, 'default', testPrefix);
    await call(one, 'session/profile', session);
    blocked = true;
    for (const s of sockets) s.destroy();
    await sleep(300);
    await call(one, 'session/profile', session, undefined, 503);
    await call(two, 'session/profile', session);
    blocked = false;
    const start = performance.now();
    for (let i = 0; i < 50; i++) {
      await sleep(100);
      const res = await fetch(one.url + 'session/profile', {
        headers: {
          Authorization: 'Bearer ' + session.token,
          'X-Tenant-Code': 'default',
        },
        ...timeout(),
      });
      await res.arrayBuffer();
      if (res.status === 200) break;
      assert.equal(res.status, 503);
    }
    await call(one, 'session/profile', session);
    const count = Number(await redis.get(testPrefix + 'rl:ip:127.0.0.1'));
    assert(count >= 5 && count < 10);
    for (let i = count; i < 10; i++)
      await call(i % 2 ? one : two, 'session/profile', session);
    await call(two, 'session/profile', session, undefined, 429);
    console.log(
      'Redis 中断返回 503，恢复并共享限流',
      Math.round(performance.now() - start),
    );
    await Promise.all([stop(one.child), stop(two.child)]);
  } finally {
    for (const s of sockets) s.destroy();
    proxy.close();
  }
}
async function run() {
  const single = await launch('all');
  const platform = await login(single, single, 'platform');
  const realtime = 'platform/realtime/';
  const config = await call(single, realtime + 'info', platform);
  if (!config.enabled)
    await call(single, realtime + 'save', platform, {
      ...config,
      enabled: true,
    });
  const session = await login(single, single);
  await measure('all', [single], session);
  await stop(single.child);
  const [a, b] = await Promise.all([launch('api'), launch('api')]);
  await call(b, 'session/profile', session);
  const admin = await login(a, b);
  await measure('api+api', [a, b], admin);
  const user = (await call(b, 'session/profile', admin)).user;
  const { ticket } = await call(a, 'realtime/ticket', admin, {});
  assert.ok(ticket);
  const ws = new WebSocket(b.url.replace('http:', 'ws:') + 'realtime/ws', {
    origin,
  });
  try {
    await once(ws, 'open', timeout());
    const ready = once(ws, 'message', timeout());
    ws.send(ticket);
    assert.equal(String((await ready)[0]), 'ready');
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
      'base64',
    );
    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'cluster.png');
    const { id } = await call(a, 'file/asset/upload', admin, form);
    assert.deepEqual(await call(b, 'file/asset/download', admin, { id }), png);
    const isolated = await login(b, a, 'demo');
    await call(b, 'file/asset/info', isolated, { id }, 403);
    console.log('共享文件回读与租户拒绝通过');
    const name = 'cluster-' + randomUUID().slice(0, 8);
    const rule = {
      mode: 'daily',
      zone: 'Asia/Shanghai',
      start: '2020-01-01T00:00:00',
      times: ['02:00'],
      step: 1,
      unit: 'minute',
      afterFinish: false,
      weekdays: [],
      dates: [],
      ordinal: 0,
      clamp: false,
      cron: '',
    };
    const plan = await call(a, 'task/plan/save', admin, {
      kind: 'health',
      name,
      rule,
      enabled: true,
      notify: true,
      timeout: 10,
      retries: 1,
      retryDelay: 10,
      overlap: 'skip',
      missed: 'once',
    });
    const key = randomUUID(),
      submit = (peer) =>
        call(
          peer,
          'task/plan/run',
          admin,
          { id: plan.id, version: 1 },
          200,
          key,
        );
    await submit(a);
    await submit(b);
    const runs = async () =>
      (await call(b, 'task/run/page', admin, { eq: { planId: plan.id } })).list;
    await sleep(4000);
    const pending = await runs();
    assert.equal(pending.length, 1);
    assert.notEqual(pending[0].status, 'succeeded');
    const [w1, w2] = await Promise.all([launch('worker'), launch('worker')]);
    const frames = [];
    ws.on('message', (data) => {
      if (Buffer.isBuffer(data)) frames.push(data.toString('utf8'));
    });
    await w1.message({ topic: 'counts', userId: user.id });
    for (let i = 0; i < 50 && !frames.includes('counts'); i++) await sleep(100);
    assert(frames.includes('counts'));
    for (let i = 0; i < 40 && (await runs())[0]?.status !== 'succeeded'; i++)
      await sleep(500);
    const rows = await runs();
    assert.deepEqual(
      rows.map((r) => r.status),
      ['succeeded'],
    );
    console.log('双消费者与跨进程实时通知通过');
    await stop(w1.child, true);
    const again = randomUUID();
    const findPlan = async (peer) =>
      (await call(peer, 'task/plan/page', admin, { keyword: name })).list.find(
        (item) => item.id === plan.id,
      );
    await call(
      b,
      'task/plan/run',
      admin,
      { id: plan.id, version: (await findPlan(b)).version },
      200,
      again,
    );
    await stop(a.child, true);
    const since = performance.now();
    for (
      let i = 0;
      i < 40 &&
      (await runs()).filter((r) => r.status === 'succeeded').length < 2;
      i++
    )
      await sleep(500);
    assert.deepEqual(
      (await runs()).map((r) => r.status),
      ['succeeded', 'succeeded'],
    );
    console.log(
      '单消费者接手及提交后节点退出',
      Math.round(performance.now() - since),
    );
    await call(b, 'session/profile', admin);
    const next = await launch('api');
    const current = await findPlan(next);
    await call(next, 'task/plan/toggle', admin, {
      id: plan.id,
      version: current.version,
    });
    await call(next, 'auth/logout', admin, {});
    await call(b, 'session/profile', admin, undefined, 401);
    assert.ok(nodes.has(w2.child));
    console.log('摘除节点、补回与跨节点注销通过');
  } finally {
    ws.terminate();
  }
}
try {
  await run();
  await Promise.all([...nodes].map((c) => stop(c)));
  await resilience();
} finally {
  redis.disconnect();
  await Promise.all(
    [...nodes].map((c) => stop(c).catch(() => c.kill('SIGKILL'))),
  );
  // 启动时会生成 logs/code-usage-manifest.json。只回收本次创建的临时目录。
  assert.equal(realpathSync(cwd), cwd);
  rmSync(cwd, { recursive: true, maxRetries: 3 });
}
