// 仅在显式启用的 E2E 测试中复用已构建版本。对端不得再次同步表结构。
import assert from 'node:assert/strict';
import { createRuntime } from '../dist/runtime-bootstrap.js';
import { RequestContext } from '../dist/core/tenant/request-context.js';
import { WorkflowTimerService } from '../dist/modules/workflow/service/workflow-timer.service.js';
assert(
  process.send &&
    process.env.NODE_ENV === 'test' &&
    process.env.JIM_RECOVERY_E2E === '1',
);
assert(
  process.env.DB_NAME.endsWith('_test') &&
    process.env.DB_SYNCHRONIZE === 'false',
);
const { http } = await createRuntime();
await http.listen(0, '127.0.0.1');
process.once(
  'disconnect',
  () => void http.close().finally(() => process.exit(0)),
);
process.on('message', async (tenantId) => {
  assert.match(tenantId, /^\d+$/);
  await http
    .get(RequestContext)
    .run({ tenantId }, () =>
      http.get(WorkflowTimerService).scanTenant(tenantId),
    );
  process.send('scanned');
});
process.send(http.getHttpServer().address().port);
