// 复用隔离集群脚本提供的真实登录、令牌与进程统计。并发数和请求节奏固定。
import assert from 'node:assert/strict';
import { setTimeout as sleep } from 'node:timers/promises';
import { once } from 'node:events';
import WebSocket from 'ws';
import { randomUUID } from 'node:crypto';
import ExcelJS from 'exceljs';

const resource = 'purchasing/supplier';
export async function submitBook(call, peers, admin, count = 8) {
  const key = 'r' + randomUUID().slice(0, 8);
  const book = new ExcelJS.Workbook();
  const sheet = book.addWorksheet('供应商');
  sheet.addRow(['name', 'enabled']);
  for (let i = 0; i < count; i++) sheet.addRow([key + '-' + i, true]);
  const workbookBase64 = Buffer.from(await book.xlsx.writeBuffer()).toString(
    'base64',
  );
  const { digest, invalid } = await call(
    peers[0],
    'task/import/preview',
    admin,
    { resource, workbookBase64 },
  );
  assert.equal(invalid, 0);
  const receipts = await Promise.all(
    peers.map((p) =>
      call(p, 'task/import/submit', admin, {
        resource,
        workbookBase64,
        digest,
      }),
    ),
  );
  const id = receipts[0].id;
  assert(receipts.every((r) => r.id === id));
  return { id, key };
}

export async function checkBook(call, peer, admin, book, count = 8) {
  const status = () =>
    call(peer, 'task/import/status', admin, { resource, id: book.id });
  let result = await status();
  for (let i = 0; i < 110 && result.state !== 'done'; i++) {
    await sleep(1000);
    result = await status();
  }
  assert.equal(result.state, 'done');
  assert.equal(result.processed, count);
  assert.equal(result.failed, 0);
  const { list, total } = await call(peer, resource + '/page', admin, {
    keyword: book.key,
    size: 20,
    page: 1,
  });
  assert.equal(total, count);
  assert.equal(new Set(list.map((r) => r.name)).size, count);
}

export async function benchmark({ launch, stop, call, login, origin, redis }) {
  const seconds = Number(process.env.JIM_SAMPLE_SECONDS ?? 1800);
  const rounds = Number(process.env.JIM_SAMPLE_ROUNDS ?? 3);
  assert(Number.isInteger(seconds) && seconds >= 5 && seconds <= 3600);
  assert(Number.isInteger(rounds) && rounds > 0 && rounds <= 10);
  for (let round = 1; round <= rounds; round++)
    for (const mode of ['all', 'split']) {
      const peers =
        mode === 'all'
          ? [await launch('all')]
          : await Promise.all([launch('api'), launch('api')]);
      const workers =
        mode === 'all'
          ? []
          : await Promise.all([launch('worker'), launch('worker')]);
      const nodes = [...peers, ...workers];
      const a = peers[0],
        b = peers.at(-1);
      const admin = await login(a, b);
      const sockets = [];
      try {
        const config = await login(a, b, 'platform');
        const info = await call(a, 'platform/realtime/info', config);
        if (!info.enabled)
          await call(a, 'platform/realtime/save', config, {
            ...info,
            enabled: true,
          });
        for (const node of [a, b]) {
          const { ticket } = await call(a, 'realtime/ticket', admin, {});
          const ws = new WebSocket(
            node.url.replace('http:', 'ws:') + 'realtime/ws',
            { origin },
          );
          sockets.push(ws);
          await once(ws, 'open', { signal: AbortSignal.timeout(10000) });
          const ready = once(ws, 'message', {
            signal: AbortSignal.timeout(10000),
          });
          ws.send(ticket);
          assert.equal(String((await ready)[0]), 'ready');
        }
        const png = Buffer.from(
          'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
          'base64',
        );
        const form = new FormData();
        form.append('file', new Blob([png], { type: 'image/png' }), 'load.png');
        const { id } = await call(a, 'file/asset/upload', admin, form);
        const jobs = [
          ['session/profile', undefined],
          ['workflow/instance/page', {}],
          ['task/plan/page', {}],
          ['file/asset/download', { id }],
          ['task/import/history', { resource }],
        ];
        const stats = () => Promise.all(nodes.map((n) => n.message('stats')));
        const samples = {};
        let failures = 0,
          peakQueueMs = 0;
        const run = async (i, measure) => {
          const [path, body] = jobs[i % jobs.length];
          const t = performance.now();
          try {
            const value = await call(
              peers[i % peers.length],
              path,
              admin,
              body,
            );
            if (path.endsWith('/download')) assert(value.equals(png));
          } catch (err) {
            if (!measure) throw err;
            failures++;
            return;
          }
          if (measure) (samples[path] ??= []).push(performance.now() - t);
        };
        for (let i = 0; i < 10; i++) await run(i, false);
        await stats();
        const start = performance.now();
        let next = 0,
          imports = 0;
        const writes = [];
        for (let i = 0; performance.now() - start < seconds * 1000; i += 5) {
          if (performance.now() - start >= next) {
            next += 60000;
            writes.push(await submitBook(call, [a], admin));
            imports++;
            if (imports > 1) await login(a, b, 'demo');
          }
          await Promise.all(jobs.map((_, k) => run(i + k, true)));
          const sample = await redis.get(
            process.env.REDIS_KEY_PREFIX + 'runtime:worker:v1',
          );
          if (sample)
            peakQueueMs = Math.max(peakQueueMs, JSON.parse(sample).oldestMs);
          await sleep(250);
        }
        const elapsed = performance.now() - start;
        const results = await stats();
        for (const book of writes) await checkBook(call, b, admin, book);
        for (const ws of sockets) assert.equal(ws.readyState, WebSocket.OPEN);
        const sum = (k) => results.reduce((n, x) => n + x[k], 0);
        const percentiles = (values) => {
          values.sort((x, y) => x - y);
          return [0.5, 0.95, 0.99].map((p) =>
            Math.ceil(values[Math.ceil(values.length * p) - 1]),
          );
        };
        const all = Object.values(samples).flat();
        console.log(
          JSON.stringify({
            mode,
            round,
            seconds,
            requests: all.length,
            failures,
            imports,
            peakQueueMs,
            rps: +((all.length * 1000) / elapsed).toFixed(2),
            ms: percentiles(all),
            byPath: Object.fromEntries(
              Object.entries(samples).map(([path, v]) => [
                path,
                percentiles(v),
              ]),
            ),
            queries: sum('queries'),
            cpuCores: +(sum('cpuUs') / 1000 / elapsed).toFixed(3),
            rssMiB: Math.round(sum('rss') / 1048576),
            connections: sum('connections'),
          }),
        );
        assert.equal(failures, 0);
      } finally {
        for (const ws of sockets) ws.terminate();
        await Promise.all(nodes.map((n) => stop(n.child)));
      }
    }
}
