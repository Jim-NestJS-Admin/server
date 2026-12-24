import { createServer, type Server } from 'node:http';
import { once } from 'node:events';
import {
  linkSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { onTestFinished, vi } from 'vitest';
import { z } from 'zod';
import { serviceCommand } from './service-cli.js';
import { serviceOverview } from './service-guide.js';
import {
  readManifest,
  replaceManifest,
  serviceFile,
} from './service-manifest.js';
import { createServiceWorker, loadService } from '../core/services/index.js';
import {
  definitionOf,
  JimMethod,
  JimService,
} from '../core/services/definition.js';

vi.mock('../core/services/index.js', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../core/services/index.js')>();
  return {
    ...original,
    loadService: vi.fn(),
    createServiceWorker: vi.fn(original.createServiceWorker),
  };
});

@JimService({
  name: 'shipping',
  version: '1.0.0',
  contract: '1',
})
class Shipping {
  @JimMethod({
    pure: true,
    input: z.strictObject({ value: z.int() }),
    output: z.strictObject({ value: z.int() }),
    sample: { value: 5 },
  })
  async quote(input: { value: number }) {
    return input;
  }
}
const definition = definitionOf(Shipping)!;

function lab() {
  const root = mkdtempSync(join(tmpdir(), 'jim-service-'));
  const file = join(root, serviceFile);
  const workers: Server[] = [];
  vi.mocked(loadService).mockReset().mockResolvedValue(definition);
  vi.mocked(createServiceWorker).mockImplementation((...args) => {
    const actual = originalWorker(...args);
    workers.push(actual);
    return actual;
  });
  onTestFinished(async () => {
    for (const worker of workers) {
      if (!worker.listening) continue;
      const closed = once(worker, 'close');
      worker.close();
      await closed;
    }
    rmSync(root, { recursive: true, force: true });
  });
  const cli = (...args: string[]) => serviceCommand(args, root);
  async function confirm(...args: string[]) {
    const result = await cli(...args);
    if (!('digest' in result) || !result.digest) throw Error('缺少预览摘要');
    return cli(...args, '--apply', result.digest);
  }
  return { cli, root, file, confirm };
}
import { createServiceWorker as originalWorker } from '../core/services/worker.js';

async function freePort() {
  const server = createServer();
  try {
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string') throw Error();
    return String(address.port);
  } finally {
    server.close();
  }
}

it('回环进程演练：预览、探测、独立部署和恢复本机', async () => {
  const { cli, root, file, confirm } = lab();
  const init = [
    'init',
    'shipping',
    'logistics/shipping',
    '--port',
    await freePort(),
  ];
  const preview = await cli(...init);
  expect(preview).toMatchObject({ applied: false, active: 'local' });
  expect(readdirSync(root)).toEqual([]);
  await confirm(...init);
  const config = await readManifest(root);
  const key = config!.services.shipping.secret;
  expect(/^[0-9a-f]{64}$/.test(key)).toBe(true);
  if (process.platform !== 'win32')
    expect(statSync(file).mode & 0o777).toBe(0o600);
  const info = await serviceOverview(root);
  expect(JSON.stringify([info, preview])).not.toMatch(
    /secret|origin|127\.0\.0\.1/,
  );
  expect(JSON.stringify(info).includes(key)).toBe(false);
  await expect(
    serviceOverview(root, 'shipping', 'remote'),
  ).resolves.toMatchObject({
    target: 'blue',
    preview: 'pnpm jim service switch shipping remote',
    runtimeVerified: false,
  });
  await expect(cli('start', 'shipping')).resolves.toMatchObject({
    target: 'blue',
    version: '1.0.0',
  });
  expect(await confirm('switch', 'shipping', 'remote')).toMatchObject({
    restartRequired: true,
  });
  await expect(cli('status')).resolves.toMatchObject({
    services: [{ active: 'blue', status: { version: '1.0.0' } }],
  });
  vi.mocked(loadService).mockResolvedValue({ ...definition, version: '1.1.0' });
  const local = {
    target: 'local',
    version: null,
    buildVersion: '1.1.0',
    hostVerified: false,
  };
  await expect(cli('switch', 'shipping', 'local')).resolves.toMatchObject(
    local,
  );
  await expect(confirm('switch', 'shipping', 'local')).resolves.toMatchObject(
    local,
  );
  const checked = await cli('status', 'shipping');
  expect(checked).toMatchObject({
    services: [
      {
        active: 'local',
        probe: 'local-build',
        buildVersion: '1.1.0',
        hostVerified: false,
        status: null,
        ready: true,
      },
    ],
  });
  expect(JSON.stringify(checked)).not.toMatch(/"pid"|"calls"|"inFlight"/);
  expect((await readManifest(root))!.services.shipping.active).toBe('local');
  expect(readdirSync(root)).toEqual([serviceFile]);
}, 30000);

it('多个服务共享清单，过期摘要、锁冲突和并发改动均保留现状', async () => {
  const { root, file, cli, confirm } = lab();
  await confirm('init', 'shipping', 'logistics/shipping');
  const preview = await cli('switch', 'shipping', 'remote');
  if (!('digest' in preview) || !preview.digest) throw Error();
  await expect(cli('init', 'shipping', 'logistics/shipping')).rejects.toThrow(
    '同名',
  );
  await expect(cli('init', 'other', 'logistics/other')).rejects.toThrow('端口');
  vi.mocked(loadService).mockResolvedValue({ ...definition, name: 'other' });
  await confirm('init', 'other', 'logistics/other', '--port', '17803');
  vi.mocked(loadService).mockResolvedValue(definition);
  const manifest = (await readManifest(root))!;
  expect(Object.keys(manifest.services)).toEqual(['shipping', 'other']);
  expect(
    manifest.services.shipping.secret === manifest.services.other.secret,
  ).toBe(false);
  await expect(
    cli('switch', 'shipping', 'remote', '--apply', preview.digest),
  ).rejects.toThrow('过期');
  const modified = structuredClone(manifest);
  modified.services.shipping.active = 'blue';
  await expect(
    replaceManifest(root, manifest, modified, async () => {
      await expect(
        replaceManifest(root, manifest, modified, async () => {}),
      ).rejects.toMatchObject({ code: 'EEXIST' });
      writeFileSync(file, JSON.stringify({ services: {} }));
    }),
  ).rejects.toThrow('清单发生变化');
  expect(await readManifest(root)).toEqual({ services: {} });
  expect(readdirSync(root)).toEqual([serviceFile]);
}, 20000);

it('拒绝路径穿越、自定义执行参数、硬链接和额外参数，不导入服务', async () => {
  const { root, file, cli } = lab();
  for (const args of [
    ['init', 'shipping', '../shipping'],
    ['init', 'shipping', 'logistics/../shipping'],
    ['init', 'constructor', 'logistics/shipping'],
    ['init', 'shipping', 'logistics/%2e%2e'],
    ['init', 'shipping', 'logistics/shipping', '--exec', 'calc'],
    ['init', 'shipping', 'logistics/shipping', '--port', '0'],
    ['status', 'shipping', 'extra'],
    ['start', 'shipping', '../../target'],
    ['unknown', 'shipping', 'blue'],
    ['switch', 'shipping', 'https://example.org'],
  ])
    await expect(cli(...args)).rejects.toThrow('参数无效');
  writeFileSync(join(root, 'other'), '{"services":{}}', { mode: 0o600 });
  linkSync(join(root, 'other'), file);
  await expect(cli('status')).rejects.toThrow();
  await expect(serviceOverview(root)).rejects.toThrow();
  expect(loadService).not.toHaveBeenCalled();
});
