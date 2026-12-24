// 在一次性空项目执行真实入口，拒绝必须发生在连接数据库和创建文件之前。
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:net';
import { once } from 'node:events';
import {
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { fileURLToPath } from 'node:url';

const root = mkdtempSync(join(tmpdir(), 'jim-tool-check-'));
const script = (name) =>
  fileURLToPath(new URL('../dist/scripts/' + name + '.js', import.meta.url));
const cases = [
  ...[
    'init',
    'sync',
    'profile',
    'delivery',
    'rollback',
    'benchmark',
    'verify',
  ].map((name) => ['jim', name, '--apply']),
  ['jim', 'runtime', '--live'],
  ['jim', 'reconcile', 'manifest.json'],
  ['codegen', 'test.json', '--write'],
  ['codegen-mcp', '--offline'],
  ['codegen-mcp'],
  ['export-openapi'],
  ['jim', 'plugin', 'keygen', join(root, 'offline')],
  ['jim', 'plugin', 'sign', 'input.json', 'key', 'out.jim'],
  ['bootstrap-local'],
  ['bootstrap-local', '--menus-only'],
  ['bootstrap-local', '--migrate-only'],
  ['jim', 'doctor', '--live'],
  ['jim', 'install', 'test.json', '--apply', 'digest'],
  ['jim', 'upgrade', 'before.json', 'after.json', '--apply', 'digest'],
];
let received = 0;
const receiver = createServer((socket) => {
  received++;
  socket.end();
});
const observer = new URL('./production-effects.mjs', import.meta.url).href;
async function run(args, env) {
  const child = spawn(
    process.execPath,
    ['--permission', '--allow-fs-read=*', '--import', observer, ...args],
    {
      cwd: root,
      timeout: 15000,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe', 'pipe'],
    },
  );
  let output = '',
    effects = '';
  for (const stream of [child.stdout, child.stderr])
    stream.on('data', (chunk) => (output += chunk));
  child.stdio[3].on('data', (chunk) => (effects += chunk));
  const [status] = await once(child, 'close');
  return { status, output, effects };
}
try {
  receiver.listen(0, '127.0.0.1');
  await once(receiver, 'listening');
  const port = String(receiver.address().port);
  const canary = await run(
    [
      '-e',
      "require('node:net').connect({host:'127.0.0.1',port:Number(process.env.DB_PORT)})",
    ],
    { DB_PORT: port, JIM_CANARY: '1' },
  );
  assert.equal(canary.status, 0);
  assert.equal(canary.effects, 'database');
  assert.equal(received, 1);
  // 每个拦截点须能独立报告尝试，避免把观测失效当成没有副作用。
  for (const [effect, code] of [
    ['dns', "require('node:dns').lookup('localhost',()=>{})"],
    ['dns', "require('node:dns/promises').resolve4('localhost')"],
    [
      'dns',
      "new (require('node:dns').Resolver)().resolve4('localhost',()=>{})",
    ],
    [
      'send',
      "require('node:dgram').createSocket('udp4').send('test',1,'127.0.0.1')",
    ],
    ['spawn', "require('node:child_process').spawn(process.execPath,['-v'])"],
    ['queue', "require('node:net').connect({host:'127.0.0.1',port:1})"],
  ]) {
    const blocked = await run(['-e', code], { REDIS_PORT: '1' });
    assert.equal(blocked.effects, effect);
    assert.equal(blocked.status, 1);
  }
  for (const production of ['process', 'project']) {
    const file = join(root, '.env');
    const content =
      'NODE_ENV=' + (production === 'project' ? 'production' : 'development');
    writeFileSync(file, content);
    for (const [name, ...args] of cases) {
      const result = await run([script(name), ...args], {
        NODE_ENV: production === 'process' ? 'production' : 'development',
        DB_HOST: '127.0.0.1',
        DB_PORT: port,
        REDIS_HOST: '127.0.0.1',
        REDIS_PORT: '1',
      });
      const label = [production, name, ...args].join(' ');
      assert.equal(result.status, 1, label);
      assert.match(result.output, /开发操作已拒绝/, label);
      assert.equal(result.effects, '', label);
      assert.equal(received, 1, label);
      assert.deepEqual(readdirSync(root), ['.env']);
      assert.equal(readFileSync(file, 'utf8'), content);
    }
  }
  console.log('开发工具生产拒绝检查通过', cases.length * 2);
} finally {
  receiver.close();
  rmSync(root, { recursive: true });
}
