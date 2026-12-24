import { createServer } from 'node:http';
import { stock } from './inventory.mjs';

// 只允许由示例宿主启动。无写接口、外部配置、用户凭据或真实库存。
if (!process.send) throw Error('请运行 demo.mjs');
const revision = Number(process.argv[2]);
const routes = new Map([
  ['/inventory/alpha', 'alpha'],
  ['/inventory/beta', 'beta'],
]);
const server = createServer((request, response) => {
  const tenant = routes.get(request.url);
  if (request.method !== 'GET' || !tenant) {
    response.writeHead(404).end();
    return;
  }
  response.writeHead(200, {
    'content-type': 'application/json',
    'cache-control': 'no-store',
  });
  response.end(JSON.stringify(stock(tenant, revision)));
});

server.listen(0, '127.0.0.1', () => process.send(server.address().port));
process.once('disconnect', () => server.close());
