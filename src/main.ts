// 静态模块与权限快照在 Nest 启动前产生，先读入与应用相同的环境标记。
import { existsSync, readFileSync } from 'node:fs';
import { parseEnv } from 'node:util';

// 不能因漏配环境标记而把正式实例按开发默认值启动。
const image = existsSync(new URL('./.production', import.meta.url));
const local = existsSync('.env')
  ? parseEnv(readFileSync('.env', 'utf8'))
  : undefined;
if (local) process.loadEnvFile();
if (
  !process.env.NODE_ENV ||
  ((image || local?.NODE_ENV === 'production') &&
    process.env.NODE_ENV !== 'production')
)
  throw new Error('启动需要显式 NODE_ENV，生产镜像只接受 production');
const { createRuntime } = await import('./runtime-bootstrap.js');

const runtime = await createRuntime();
if (runtime.http) {
  const { http, drain } = runtime;
  let closing = false;
  const close = () => {
    if (closing) return;
    closing = true;
    void drain
      .begin()
      .then(() => http.close())
      .catch(() => {
        console.error('服务关闭失败');
        process.exitCode = 1;
      });
  };
  // Nest 的销毁钩子会停止消费者并释放资源，应在 HTTP 摘流完成后才调用。
  for (const signal of ['SIGTERM', 'SIGINT', 'SIGHUP', 'SIGBREAK'] as const)
    process.once(signal, close);
  await http.listen(runtime.port);
}
