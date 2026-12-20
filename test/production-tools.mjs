// 在一次性空项目执行真实入口，拒绝必须发生在连接数据库和创建文件之前。
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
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
  ['codegen', 'test.json', '--write'],
  ['codegen-mcp', '--offline'],
  ['codegen-mcp'],
  ['export-openapi'],
  ['bootstrap-local'],
  ['bootstrap-local', '--menus-only'],
];
try {
  for (const production of ['process', 'project']) {
    const file = join(root, '.env');
    const content =
      'NODE_ENV=' + (production === 'project' ? 'production' : 'development');
    writeFileSync(file, content);
    for (const [name, ...args] of cases) {
      const result = spawnSync(process.execPath, [script(name), ...args], {
        cwd: root,
        timeout: 15000,
        encoding: 'utf8',
        env: {
          NODE_ENV: production === 'process' ? 'production' : 'development',
          DB_HOST: '127.0.0.1',
          DB_PORT: '1',
          REDIS_HOST: '127.0.0.1',
          REDIS_PORT: '1',
        },
      });
      const label = [production, name, ...args].join(' ');
      assert.equal(result.status, 1, label);
      assert.match(result.stderr + result.stdout, /开发操作已拒绝/, label);
      assert.deepEqual(readdirSync(root), ['.env']);
      assert.equal(readFileSync(file, 'utf8'), content);
    }
  }
  console.log('开发工具生产拒绝检查通过', cases.length * 2);
} finally {
  rmSync(root, { recursive: true });
}
