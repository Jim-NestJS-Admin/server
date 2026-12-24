import 'reflect-metadata';
import { once } from 'node:events';
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { onTestFinished, vi } from 'vitest';
import {
  loadModule,
  type ModuleDefinition,
} from '../core/module-runtime/definition.js';
import { readModuleConfig } from '../core/module-runtime/config.js';
import { describeModule } from '../core/module-runtime/protocol.js';
import { signedServer } from '../core/services/wire.js';
import { serviceCommand } from './service-cli.js';
import { moduleFile, serviceFile } from './service-manifest.js';
import { startModuleWorker } from './module-worker.js';

vi.mock('../core/module-runtime/definition.js', () => ({
  loadModule: vi.fn(),
}));
vi.mock('./module-worker.js', () => ({ startModuleWorker: vi.fn() }));

const name = 'fulfillment-order';
const source = 'fulfillment/order';
const def: ModuleDefinition = {
  name,
  version: '1.0.0',
  contract: '1',
  fingerprint: 'demo',
  module: class FixtureModule {},
  routes: [
    {
      path: '/admin/fulfillment/order/page',
      method: 'POST',
      permission: 'fulfillment:order:page',
      read: true,
    },
  ],
};

function setup() {
  const root = mkdtempSync(join(tmpdir(), 'jim-module-cli-'));
  const file = join(root, moduleFile);
  vi.mocked(loadModule).mockReset().mockResolvedValue(def);
  vi.mocked(startModuleWorker).mockReset();
  onTestFinished(() => {
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true, force: true });
  });
  const cli = (...args: string[]) => serviceCommand(args, root, 'module');
  async function apply(...args: string[]) {
    const preview = await cli(...args);
    if (!('digest' in preview) || !preview.digest) throw Error('缺少摘要');
    return cli(...args, '--apply', preview.digest);
  }
  return { root, file, cli, apply };
}

it('整模块独立清单，探测路由不符时保留本机，确认后允许选择独立部署和恢复单机', async () => {
  const { root, file, cli, apply } = setup();
  const init = ['init', name, source];
  expect(await cli(...init)).toMatchObject({
    kind: 'module',
    ports: { blue: 17901 },
    applied: false,
  });
  expect(existsSync(file)).toBe(false);
  await apply(...init);
  expect(existsSync(join(root, serviceFile))).toBe(false);
  const manifest = await readModuleConfig(file);
  const holder = manifest.modules[name];
  let stale = true;
  const worker = signedServer('jim-module', holder.secret, async () => {
    const result = describeModule(def);
    return stale ? { ...result, routes: [] } : result;
  });
  worker.listen(0, '127.0.0.1');
  await once(worker, 'listening');
  onTestFinished(() => new Promise<void>((done) => worker.close(() => done())));
  const address = worker.address();
  if (!address || typeof address === 'string') throw Error();
  holder.targets.blue.origin = 'http://127.0.0.1:' + address.port;
  writeFileSync(file, JSON.stringify(manifest));
  const before = readFileSync(file, 'utf8');
  await expect(apply('switch', name, 'remote')).rejects.toThrow();
  expect(readFileSync(file, 'utf8') === before).toBe(true);
  stale = false;
  await apply('switch', name, 'remote');
  const result = await cli('status', name);
  expect(result).toMatchObject({
    modules: [
      {
        name,
        active: 'blue',
        ready: true,
        hostVerified: false,
        status: { version: '1.0.0' },
      },
    ],
  });
  expect(JSON.stringify(result)).not.toMatch(/secret|127\.0\.0\.1|origin/);
  expect(JSON.stringify(result).includes(holder.secret)).toBe(false);
  await apply('switch', name, 'local');
  expect(await cli('status')).toMatchObject({
    modules: [{ name, active: 'local', status: null, probe: 'local-build' }],
  });
}, 20000);

it('整模块启动只启用 API，禁止自动同步表，使用练习目录并监听排空信号', async () => {
  const { root, cli, apply } = setup();
  await apply('init', name, source);
  for (const key of [
    'APP_ROLE',
    'DB_SYNCHRONIZE',
    'SHARED_FILE_ROOT',
    'SHARED_VOLUME_ID',
  ])
    vi.stubEnv(key, undefined);
  vi.stubEnv('NODE_ENV', 'test');
  writeFileSync(join(root, '.env'), 'NODE_ENV=production\n');
  await expect(cli('start', name)).rejects.toThrow('开发操作已拒绝');
  expect(startModuleWorker).not.toHaveBeenCalled();
  writeFileSync(join(root, '.env'), 'NODE_ENV=test\n');
  const close = vi.fn().mockResolvedValue(undefined);
  vi.mocked(startModuleWorker).mockResolvedValue({ close });
  vi.mocked(loadModule).mockImplementationOnce(async () => {
    expect(process.env.APP_ROLE).toBe('api');
    expect(process.env.DB_SYNCHRONIZE).toBe('false');
    expect(process.env.SHARED_FILE_ROOT).toBe(
      realpathSync(join(root, 'deploy', 'data', 'files')),
    );
    return def;
  });
  const old = new Set(process.listeners('SIGTERM'));
  const result = await cli('start', name, 'blue');
  const drain = process.listeners('SIGTERM').find((fn) => !old.has(fn));
  if (!drain) throw Error('未注册退出监听');
  drain('SIGTERM');
  expect(close).toHaveBeenCalledTimes(1);
  expect(result).toMatchObject({
    name,
    target: 'blue',
    port: 17901,
    version: '1.0.0',
  });
  expect(startModuleWorker).toHaveBeenCalledTimes(1);
  expect(vi.mocked(startModuleWorker).mock.calls[0][2]).toBe('blue');
}, 10000);

it('整模块命令不接受外部路径、显式密钥或动态程序', async () => {
  const { cli } = setup();
  for (const args of [
    ['init', name, '../order'],
    ['init', name, 'fulfillment/order.js'],
    ['init', name, source, '--secret', 'unsafe'],
    ['start', name, '--exec', 'program'],
    ['status', '../order'],
    ['start', name, 'https://invalid.example'],
  ])
    await expect(cli(...args)).rejects.toThrow('参数无效');
  expect(loadModule).not.toHaveBeenCalled();
  expect(startModuleWorker).not.toHaveBeenCalled();
});
