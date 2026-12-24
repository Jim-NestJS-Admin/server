import { fork } from 'node:child_process';
import { once } from 'node:events';

export async function remoteInventory(revision) {
  if (![1, 2].includes(revision)) throw Error('未知库存版本');
  const child = fork(
    new URL('./service.mjs', import.meta.url),
    [String(revision)],
    {
      execArgv: [],
      env:
        process.platform === 'win32'
          ? { SystemRoot: process.env.SystemRoot }
          : {},
      windowsHide: true,
    },
  );
  // 等待进程退出。父进程主动断开 IPC 后，部分 Node 版本不会再发出 close。
  const exited = new Promise((resolve) => {
    child.once('exit', resolve);
    child.once('error', resolve);
  });
  async function close() {
    if (child.connected) child.disconnect();
    const timer = setTimeout(() => child.kill(), 2000);
    await exited;
    clearTimeout(timer);
  }
  try {
    const [port] = await once(child, 'message', {
      signal: AbortSignal.timeout(5000),
    });
    if (!Number.isInteger(port) || port < 1 || port > 65535)
      throw Error('地址无效');
    return {
      revision,
      pid: child.pid,
      async read(tenant) {
        if (!['alpha', 'beta'].includes(tenant)) throw Error('未知测试租户');
        const response = await fetch(
          'http://127.0.0.1:' + port + '/inventory/' + tenant,
          {
            redirect: 'error',
            signal: AbortSignal.timeout(2000),
          },
        );
        if (!response.ok) throw Error('库存服务不可用');
        return response.json();
      },
      close,
    };
  } catch (error) {
    await close();
    throw error;
  }
}
