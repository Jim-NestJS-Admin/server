// 子进程只监听回环临时端口，IPC 只传计数和就绪状态。
import assert from 'node:assert/strict';
import { DataSource } from 'typeorm';
import { ModulesContainer } from '@nestjs/core';
import { createRuntime } from '../dist/runtime-bootstrap.js';
import { RealtimeService } from '../dist/modules/realtime/service/realtime.service.js';
import { TaskWorker } from '../dist/modules/task/task.module.js';
import { AppConfigService } from '../dist/core/config/app-config.service.js';
assert(process.send && process.env.JIM_CLUSTER_TEST === '1');
assert.equal(process.env.DB_HOST, '127.0.0.1');
assert.equal(process.env.REDIS_HOST, '127.0.0.1');
assert.equal(process.env.DB_NAME, 'jim_admin_local');
const { context, http } = await createRuntime();
const role = context.get(AppConfigService).role;
assert.equal(!!http, role !== 'worker');
const loaded = [...context.get(ModulesContainer).values()].some((m) =>
  m.providers.has(TaskWorker),
);
assert.equal(loaded, role !== 'api');
if (http) await http.listen(0, '127.0.0.1');
const db = context.get(DataSource);
const realtime = context.get(RealtimeService);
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
  await context.close();
  process.exit(0);
}
process.once('disconnect', () => void close());
process.on('message', async (request) => {
  if (request === 'close') return close();
  if (request === 'stats') {
    const pool = db.driver.pool;
    process.send({
      queries,
      rss: process.memoryUsage().rss,
      connections: pool._allConnections.length,
      busy: pool._allConnections.length - pool._freeConnections.length,
    });
    queries = 0;
  } else if (request?.topic === 'counts' && role === 'worker') {
    await realtime.publish('1', request.userId, 'counts');
    process.send({ published: true });
  }
});
process.send({ port: http?.getHttpServer().address().port ?? null, role });
