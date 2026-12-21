// 子进程只监听回环临时端口，IPC 只传计数和就绪状态。
import assert from 'node:assert/strict';
import { DataSource } from 'typeorm';
import { AsyncLocalStorage } from 'node:async_hooks';
import { ImportService } from '../dist/modules/task/service/import.service.js';
import { ModulesContainer } from '@nestjs/core';
import { createRuntime } from '../dist/runtime-bootstrap.js';
import { RealtimeService } from '../dist/modules/realtime/service/realtime.service.js';
import { TaskWorker } from '../dist/modules/task/task.module.js';
import { AppConfigService } from '../dist/core/config/app-config.service.js';
assert(process.send && process.env.JIM_CLUSTER_TEST === '1');
assert.equal(process.env.DB_HOST, '127.0.0.1');
assert.equal(process.env.REDIS_HOST, '127.0.0.1');
if (process.env.JIM_LOAD_TEST === '1') {
  assert.match(process.env.DB_NAME ?? '', /^jimload[0-9]+_test$/);
  assert.equal(process.env.DB_USER, process.env.DB_NAME);
  assert.equal(
    process.env.REDIS_KEY_PREFIX,
    'cluster-' + process.env.DB_NAME.slice(0, -5) + ':',
  );
} else assert.equal(process.env.DB_NAME, 'jim_admin_local');
const { context, http, drain } = await createRuntime();
const role = context.get(AppConfigService).role;
assert.equal(!!http, role !== 'worker');
const loaded = [...context.get(ModulesContainer).values()].some((m) =>
  m.providers.has(TaskWorker),
);
assert.equal(loaded, role !== 'api');
if (http) await http.listen(0, '127.0.0.1');
const db = context.get(DataSource);
const realtime = context.get(RealtimeService);
// 仅在隔离的 API 子进程内暂停上传，父进程将模拟进程故障。
if (role === 'api' && process.env.JIM_UPLOAD_STOP) {
  const { BlobStore } =
    await import('../dist/modules/file/storage/blob-store.js');
  const { FileAssetService } =
    await import('../dist/modules/file/service/file-asset.service.js');
  const stage = process.env.JIM_UPLOAD_STOP;
  assert(['before', 'object', 'receipt'].includes(stage));
  const target =
    stage === 'receipt'
      ? context.get(FileAssetService)
      : context.get(BlobStore);
  const method = stage === 'receipt' ? 'insert' : 'put';
  const original = target[method].bind(target);
  target[method] = async (...args) => {
    if (stage !== 'before') await original(...args);
    process.send({ stage });
    await new Promise(() => {});
  };
}
// 仅测试子进程安装故障点。等待父进程硬终止，绝不在生产服务里读取故障开关。
if (role === 'worker' && process.env.JIM_STOP_AT) {
  const storage = new AsyncLocalStorage();
  const worker = context.get(ImportService);
  const run = worker.execute.bind(worker);
  const sync = async (stage) => {
    process.send({ stage });
    await new Promise(() => {});
  };
  worker.execute = async (...args) =>
    storage.run('import', async () => {
      if (process.env.JIM_STOP_AT === 'before') await sync('before');
      const result = await run(...args);
      if (process.env.JIM_STOP_AT === 'ack') await sync('ack');
      return result;
    });
  const commit = db.transaction.bind(db);
  db.transaction = async (...args) => {
    const result = await commit(...args);
    if (storage.getStore() === 'import' && process.env.JIM_STOP_AT === 'commit')
      await sync('commit');
    return result;
  };
}
let cpu = process.cpuUsage();
let queries = 0;
const original = db.logger.logQuery.bind(db.logger);
db.logger.logQuery = (...args) => {
  queries++;
  original(...args);
};
let closing = false;
async function close() {
  if (closing) return;
  closing = true;
  await drain?.begin();
  await context.close();
  process.exit(0);
}
process.once('disconnect', () => void close());
process.on('message', async (request) => {
  if (request === 'close') return close();
  if (request === 'drain' && drain) {
    await drain.begin();
    process.send({ drained: true });
    return;
  }
  if (request === 'stats') {
    const pool = db.driver.pool;
    process.send({
      cpuUs: process.cpuUsage(cpu).user + process.cpuUsage(cpu).system,
      queries,
      rss: process.memoryUsage().rss,
      connections: pool._allConnections.length,
      busy: pool._allConnections.length - pool._freeConnections.length,
    });
    cpu = process.cpuUsage();
    queries = 0;
  } else if (request?.topic === 'counts' && role === 'worker') {
    await realtime.publish('1', request.userId, 'counts');
    process.send({ published: true });
  }
});
process.send({ port: http?.getHttpServer().address().port ?? null, role });
