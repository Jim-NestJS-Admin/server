import 'reflect-metadata';
import { createHash, randomBytes } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, lstatSync, mkdirSync, realpathSync } from 'node:fs';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { z } from 'zod';
import {
  createServiceWorker,
  loadService,
  probeService,
  type ServiceEntry,
} from '../core/services/index.js';
import { serviceName, sourceName } from '../core/services/definition.js';
import { loadModule } from '../core/module-runtime/definition.js';
import { probeModule } from '../core/module-runtime/protocol.js';
import { assertDevelopmentTool } from './development-context.js';
import {
  nextRoute,
  publicService,
  readManifest,
  replaceManifest,
  manifestFile,
  type RuntimeKind,
} from './service-manifest.js';

export class ServiceAdvice extends Error {}
const operation = z.enum(['init', 'start', 'status', 'switch']);
const port = z
  .string()
  .regex(/^[1-9]\d{3,4}$/)
  .transform(Number)
  .pipe(z.int().min(1024).max(65535));

function help(kind: RuntimeKind) {
  const cli = 'pnpm jim ' + kind;
  return [
    cli + ' init NAME AREA/FILE [--port ' + defaultPort(kind) + ']',
    cli + ' start NAME [blue]',
    cli + ' status [NAME]',
    cli + ' switch NAME remote|local',
    'local 仅检查磁盘构建，宿主状态请另行核实。Local checks the disk build only.',
    'init/switch 先预览，确认后追加 --apply DIGEST。重启主站生效。Preview first, confirm with --apply DIGEST and restart the host.',
    'pnpm jim read ' +
      kind +
      ' --lang zh  /  pnpm jim read ' +
      kind +
      ' --lang en',
  ];
}
function defaultPort(kind: RuntimeKind) {
  return kind === 'module' ? '17901' : '17801';
}

function parse(args: string[], kind: RuntimeKind) {
  const { values, positionals } = parseArgs({
    args,
    allowPositionals: true,
    options: {
      port: { type: 'string' },
      apply: { type: 'string' },
    },
  });
  const [command, rawName, param] = positionals;
  const action = operation.parse(command);
  const apply = z
    .string()
    .regex(/^[0-9a-f]{64}$/)
    .optional()
    .parse(values.apply);
  if (
    (action !== 'init' && values.port !== undefined) ||
    (apply && (action === 'start' || action === 'status')) ||
    positionals.length > (action === 'status' ? 2 : 3)
  )
    throw Error();
  if (action === 'status')
    return { action, name: serviceName.optional().parse(rawName) };
  const name = serviceName.parse(rawName);
  if (action === 'init') {
    const blue = port.parse(values.port ?? defaultPort(kind));
    return {
      action,
      name,
      source: sourceName.parse(param),
      blue,
      apply,
    };
  }
  if (action === 'start')
    return { action, name, slot: z.literal('blue').parse(param ?? 'blue') };
  return {
    action,
    name,
    route: z.enum(['local', 'remote']).parse(param),
    apply,
  };
}

async function load(kind: RuntimeKind, name: string, source: string) {
  if (kind === 'module') {
    const def = await loadModule(name, source);
    return {
      kind,
      def,
      probe: (entry: ServiceEntry, slot: string) =>
        probeModule(def, entry, slot),
    };
  }
  const def = await loadService(name, source);
  return {
    kind,
    def,
    probe: (entry: ServiceEntry, slot: string) =>
      probeService(def, entry, slot),
  };
}

async function inspect(name: string, entry: ServiceEntry, kind: RuntimeKind) {
  const local = entry.active === 'local';
  const safe = {
    ...publicService(name, entry),
    probe: local ? 'local-build' : 'worker',
    hostVerified: false,
  };
  try {
    const { def, probe } = await load(kind, name, entry.source);
    const status = await probe(entry, entry.active);
    // 本机探针在 CLI 进程内执行，磁盘构建可能与仍在运行的宿主版本不同。
    if (local)
      return { ...safe, buildVersion: def.version, status: null, ready: true };
    return { ...safe, status, ready: true };
  } catch {
    return { ...safe, status: null, ready: false };
  }
}

// 模块进程复用宿主配置，禁止消费后台任务和自动修改表。先加载环境，再导入业务。
function prepareModuleWorker(root: string) {
  assertDevelopmentTool(root, true);
  const file = join(root, '.env');
  if (existsSync(file)) process.loadEnvFile(file);
  process.env.APP_ROLE = 'api';
  process.env.DB_SYNCHRONIZE = 'false';
  if (!process.env.SHARED_FILE_ROOT && !process.env.SHARED_VOLUME_ID) {
    let path = realpathSync(root);
    for (const part of ['deploy', 'data', 'files']) {
      path = join(path, part);
      if (!existsSync(path)) mkdirSync(path, { recursive: true, mode: 0o700 });
      if (!lstatSync(path).isDirectory() || realpathSync(path) !== path)
        throw Error('文件目录无效');
    }
    process.env.SHARED_FILE_ROOT = realpathSync(path);
  }
}

async function start(
  name: string,
  entry: ServiceEntry,
  target: string,
  kind: RuntimeKind,
  root: string,
) {
  const instance = entry.targets[target];
  if (!instance) throw Error();
  const origin = new URL(instance.origin);
  if (
    origin.protocol !== 'http:' ||
    origin.hostname !== '127.0.0.1' ||
    !origin.port
  )
    throw Error();
  const listenPort = port.parse(origin.port);
  if (kind === 'module') prepareModuleWorker(root);
  const runtime = await load(kind, name, entry.source);
  const { def } = runtime;
  if (instance.version !== def.version) throw Error();
  if (runtime.kind === 'module') {
    const { startModuleWorker } = await import('./module-worker.js');
    const worker = await startModuleWorker(runtime.def, entry, target);
    const signals = ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGBREAK'] as const;
    const drain = () => {
      for (const signal of signals) process.off(signal, drain);
      void worker.close().catch(() => {
        process.exitCode = 1;
      });
    };
    for (const signal of signals) process.once(signal, drain);
  } else {
    const worker = createServiceWorker(runtime.def, entry.secret);
    worker.listen(listenPort, '127.0.0.1');
    await once(worker, 'listening');
    const drain = () => worker.close();
    process.once('SIGTERM', drain);
    process.once('SIGINT', drain);
    worker.once('close', () => {
      process.off('SIGTERM', drain);
      process.off('SIGINT', drain);
    });
  }
  return {
    action: 'start',
    name,
    target,
    version: def.version,
    port: listenPort,
    pid: process.pid,
    ready: true,
  };
}

export async function serviceCommand(
  args: string[],
  root = process.cwd(),
  kind: RuntimeKind = 'service',
) {
  if (!args.length || (args.length === 1 && args[0] === '--help'))
    return { help: help(kind) };
  let input: ReturnType<typeof parse>;
  try {
    input = parse(args, kind);
  } catch {
    throw new ServiceAdvice(
      '服务命令参数无效，请运行 pnpm jim ' + kind + ' --help',
    );
  }
  const { name, action } = input;
  const before = await readManifest(root, kind);
  const entries = before?.services ?? {};
  const entry =
    name && Object.hasOwn(entries, name) ? entries[name] : undefined;
  if (action === 'status') {
    if (name && !entry) throw new ServiceAdvice('服务未登记');
    const services = await Promise.all(
      Object.entries(entries)
        .filter(([key]) => !name || name === key)
        .map(([key, value]) => inspect(key, value, kind)),
    );
    return {
      action,
      configured: !!before,
      ...(kind === 'module' ? { modules: services } : { services }),
      ready: services.every((s) => s.ready),
    };
  }
  if (action !== 'init' && !entry) throw new ServiceAdvice('服务未登记');
  if (action === 'start') return start(name, entry!, input.slot, kind, root);
  if (action === 'init' && entry) throw new ServiceAdvice('已有同名服务');
  const source = action === 'init' ? input.source : entry!.source;
  const { def, probe } = await load(kind, name, source);
  let updated: ServiceEntry;
  if (action === 'init') {
    const instance = (n: number) => ({
      origin: 'http://127.0.0.1:' + n,
      version: def.version,
    });
    const targets = {
      blue: instance(input.blue),
    };
    if (
      Object.values(entries).some((s) =>
        Object.values(s.targets).some((t) => t.origin === targets.blue.origin),
      )
    )
      throw new ServiceAdvice('端口已登记');
    updated = {
      source,
      active: 'local',
      previous: 'local',
      targets,
      secret: randomBytes(32).toString('hex'),
    };
  } else {
    const target = nextRoute(entry!, input.route);
    updated = { ...entry!, active: target };
  }
  const active = entry?.active ?? 'local';
  const target = updated.active;
  const plan = {
    kind,
    action,
    name,
    source,
    active,
    target,
    ...(target === 'local'
      ? { version: null, buildVersion: def.version, hostVerified: false }
      : { version: updated.targets[target].version }),
    contract: def.contract,
    restartRequired: true,
    ...(action === 'init' ? { ports: { blue: input.blue } } : {}),
  };
  const digest = createHash('sha256')
    .update(JSON.stringify([root, before, plan, def.fingerprint]))
    .digest('hex');
  if (!input.apply)
    return { ...plan, digest, applied: false, runtimeVerified: false };
  if (input.apply !== digest) throw new ServiceAdvice('摘要已过期，请重新预览');
  const after = { services: { ...entries, [name]: updated } };
  await replaceManifest(
    root,
    before,
    after,
    async () => {
      await probe(updated, target);
    },
    kind,
  );
  return { ...plan, applied: true, manifest: manifestFile(kind) };
}
