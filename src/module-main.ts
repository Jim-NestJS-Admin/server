import 'reflect-metadata';
import { isAbsolute } from 'node:path';
import { readModuleConfig } from './core/module-runtime/config.js';
import { loadModule } from './core/module-runtime/definition.js';
import { probeModule } from './core/module-runtime/protocol.js';

/** 独立构建的运行入口。只读已发布的私有清单，不引入开发 CLI 或代码生成器。 */
async function run() {
  const [action, name, slot, ...extra] = process.argv.slice(2);
  const config = process.env.JIM_MODULES_CONFIG;
  if (
    process.env.NODE_ENV !== 'production' ||
    !config ||
    !isAbsolute(config) ||
    !name ||
    !slot ||
    extra.length ||
    !['start', 'probe'].includes(action)
  )
    throw Error();
  const { modules } = await readModuleConfig(config);
  if (!Object.hasOwn(modules, name)) throw Error();
  const entry = modules[name];
  if (!Object.hasOwn(entry.targets, slot)) throw Error();
  process.env.APP_ROLE = 'api';
  process.env.DB_SYNCHRONIZE = 'false';
  const def = await loadModule(name, entry.source);
  if (action === 'probe') {
    const { version, pid, calls, inFlight } = await probeModule(
      def,
      entry,
      slot,
    );
    console.log(JSON.stringify({ name, slot, version, pid, calls, inFlight }));
    return;
  }
  if (entry.targets[slot].version !== def.version) throw Error();
  // 跨机时由同机反向代理终止 TLS，签名端口始终只监听回环地址。
  if (entry.targets[slot].origin.startsWith('https://')) {
    const port = process.env.JIM_MODULE_PORT;
    if (
      !port ||
      !/^[1-9]\d{3,4}$/.test(port) ||
      Number(port) < 1024 ||
      Number(port) > 65535
    )
      throw Error();
    entry.targets[slot].origin = 'http://127.0.0.1:' + port;
  }
  const { startModuleWorker } = await import('./scripts/module-worker.js');
  const worker = await startModuleWorker(def, entry, slot);
  const drain = () => {
    process.off('SIGTERM', drain);
    process.off('SIGINT', drain);
    void worker.close().catch(() => {
      process.exitCode = 1;
    });
  };
  process.once('SIGTERM', drain);
  process.once('SIGINT', drain);
  console.log(
    JSON.stringify({
      name,
      slot,
      version: def.version,
      ready: true,
      pid: process.pid,
    }),
  );
}

void run().catch(() => {
  console.error('独立模块启动或探测失败，请检查模块版本、私有清单与运行环境');
  process.exitCode = 1;
});
