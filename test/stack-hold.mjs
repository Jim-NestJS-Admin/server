// 仅挂载到本次一次性 Worker。等待真实认领事务提交后停住健康检查，供外部终止容器。
import assert from 'node:assert/strict';
import 'reflect-metadata';

assert.match(process.env.JIM_TEST_PROJECT ?? '', /^jimtest[0-9]+$/);
assert.equal(process.env.APP_ROLE, 'worker');
assert.equal(process.env.DB_HOST, 'mysql');
const { TaskCatalog } =
  await import('/app/dist/modules/task/service/task.service.js');
TaskCatalog.prototype.execute = async function (kind) {
  assert.equal(kind, 'health');
  console.log('JIM_TEST_CLAIMED');
  await new Promise(() => {});
};
