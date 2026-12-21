// 演练专用，目标固定为父线程创建的回环接收器。
import { workerData } from 'node:worker_threads';
import { openLedger, claim, reconcile } from './ledger.mjs';

const { path, tenant, id, mode, port } = workerData;
if (!Number.isInteger(port) || port < 1 || port > 65535)
  throw Error('invalid local port');
const db = openLedger(path);
try {
  const n = claim(db, tenant, id);
  if (n) {
    const response = await fetch('http://127.0.0.1:' + port + '/' + mode, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(3000),
    });
    if (response.status === 422) reconcile(db, tenant, id, n, 'rejected');
    if (response.status === 202 && mode === 'ok')
      reconcile(db, tenant, id, n, 'accepted');
  }
} finally {
  db.close();
}
