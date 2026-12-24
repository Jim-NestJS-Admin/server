import {
  mkdtempSync,
  realpathSync,
  rmSync,
  readFileSync,
  writeFileSync,
  linkSync,
  existsSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished } from 'vitest';
import { runJim } from './jim.js';
import { createPublicKey } from 'node:crypto';
import { verifyPlugin } from '../core/plugins/format.js';

function setup() {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'jim-plugin-')));
  onTestFinished(() => rmSync(root, { recursive: true }));
  const cli = (...args: string[]) => runJim(['plugin', ...args], root);
  cli('create', 'fulfillment', 'project');
  const src = join(root, 'project');
  const file = join(src, 'plugin.json');
  const manifest = JSON.parse(readFileSync(file, 'utf8'));
  return { root, src, file, manifest, cli };
}
it('插件脚手架、只读检查、构建、离线签发和输出保护', () => {
  const { cli, root, file, manifest } = setup();
  expect(cli('check', file)).toMatchObject({
    id: 'fulfillment',
    version: '1.0.0',
    resources: ['order'],
    valid: true,
    built: false,
    runtimeVerified: false,
  });
  expect(manifest.resources[0].search).toEqual(['orderNo', 'remark']);
  expect(() => cli('create', 'fulfillment', 'project')).toThrow();
  expect(() => cli('create', 'bad/name', 'other')).toThrow();
  expect(existsSync(join(root, 'other'))).toBe(false);
  expect(cli('build', file, 'out.json')).toMatchObject({ built: true });
  expect(() => cli('build', file, 'out.json')).toThrow();
  expect(JSON.parse(readFileSync(join(root, 'out.json'), 'utf8'))).toEqual(
    manifest,
  );
  expect(cli('keygen', 'keys')).toMatchObject({ publicKey: 'verify.pem' });
  const key = join(root, 'keys', 'signing.pem');
  const output = cli('sign', 'out.json', key, 'order.jim');
  expect(output).toMatchObject({ signed: true, runtimeVerified: false });
  expect(JSON.stringify(output)).not.toMatch(
    /signing.pem|PRIVATE|signature|payload/,
  );
  const pkg = JSON.parse(readFileSync(join(root, 'order.jim'), 'utf8'));
  const publicKey = createPublicKey(
    readFileSync(join(root, 'keys', 'verify.pem')),
  );
  expect(
    verifyPlugin(JSON.stringify(pkg), [
      { key: publicKey, plugins: ['fulfillment'] },
    ]).manifest,
  ).toEqual(manifest);
  expect(() =>
    verifyPlugin(JSON.stringify(pkg), [{ key: publicKey, plugins: ['other'] }]),
  ).toThrow();
  expect(pkg.format).toBe('jim.plugin.v1');
  expect(JSON.parse(Buffer.from(pkg.payload, 'base64').toString())).toEqual(
    manifest,
  );
  expect(() => cli('sign', 'out.json', key, 'order.jim')).toThrow();
  expect(() => cli('keygen', 'keys')).toThrow();
  expect(() =>
    cli('sign', 'out.json', 'keys/signing.pem', 'other.jim'),
  ).toThrow();
});
it('插件构建只合并同目录文件，脚本不在开发机运行，拒绝链接和外部路径', () => {
  const { cli, root, src, file, manifest } = setup();
  const item = manifest.resources[0];
  item.pageFile = 'order.page.js';
  item.validateFile = 'order.validate.js';
  const page = 'self.onmessage=()=>self.postMessage({title:"订单"})';
  const validate = 'data.quantity === undefined || data.quantity > 0';
  writeFileSync(join(src, item.validateFile), validate);
  writeFileSync(join(src, item.pageFile), page);
  writeFileSync(file, JSON.stringify(manifest));
  cli('build', file, 'built.json');
  const built = JSON.parse(readFileSync(join(root, 'built.json'), 'utf8'));
  expect(built.resources[0]).toMatchObject({ page, validate });
  expect(JSON.stringify(built)).not.toMatch(/validateFile|pageFile/);
  item.page = page;
  writeFileSync(file, JSON.stringify(manifest));
  expect(() => cli('check', file)).toThrow();
  delete item.page;
  for (const name of [
    '../order.page.js',
    '../keys/signing.pem',
    'file:///test.js',
    'other.js',
    '..\\evil.js',
    join(src, 'order.page.js'),
  ]) {
    item.pageFile = name;
    writeFileSync(file, JSON.stringify(manifest));
    expect(() => cli('check', file)).toThrow();
  }
  linkSync(join(src, 'order.page.js'), join(root, 'same.js'));
  item.pageFile = 'order.page.js';
  writeFileSync(file, JSON.stringify(manifest));
  expect(() => cli('check', file)).toThrow();
});
it('生产标识禁止插件开发和签发', () => {
  const { root, cli, file } = setup();
  writeFileSync(join(root, '.env'), 'NODE_ENV=production\n');
  expect(() => cli('check', file)).toThrow('已拒绝');
  expect(() => cli('keygen', 'keys')).toThrow('已拒绝');
  expect(existsSync(join(root, 'keys'))).toBe(false);
});
