import 'reflect-metadata';
import { createInterface } from 'node:readline/promises';
import { Writable } from 'node:stream';
import { pathToFileURL } from 'node:url';
import { DevelopmentDenied } from './development-context.js';
import { LocalSetupError, setupLocalProject } from './local-setup.js';

export async function askConnections(
  stdin: NodeJS.ReadableStream & { isTTY?: boolean } = process.stdin,
  stdout: NodeJS.WritableStream & { isTTY?: boolean } = process.stdout,
) {
  if (!stdin.isTTY || !stdout.isTTY)
    throw new LocalSetupError('请使用交互式终端输入本机凭据');
  stdout.write('本机 127.0.0.1 · MySQL 空库 jim_admin_local · 密码不回显\n');
  let hidden = false;
  const output = new Writable({
    write(chunk, _encoding, callback) {
      if (!hidden) stdout.write(chunk);
      callback();
    },
  });
  const rl = createInterface({
    input: stdin,
    output,
    terminal: true,
    historySize: 0,
  });
  const controller = new AbortController();
  const cancel = () => controller.abort();
  rl.on('SIGINT', cancel);
  rl.on('close', cancel);
  async function ask(label: string, fallback?: string) {
    hidden = fallback === undefined;
    if (hidden) stdout.write(label + ' ');
    const answer = await rl.question(hidden ? '' : `${label} [${fallback}] `, {
      signal: controller.signal,
    });
    if (fallback !== undefined) return answer.trim() || fallback;
    stdout.write('\n');
    return answer;
  }
  try {
    return {
      DB_PORT: await ask('MySQL 端口', '3306'),
      DB_USER: await ask('MySQL 用户', 'jim_admin'),
      DB_PASSWORD: await ask('MySQL 密码'),
      REDIS_PORT: await ask('Redis 端口', '6379'),
      REDIS_PASSWORD: await ask('Redis 密码（无密码直接回车）'),
    };
  } catch {
    throw new LocalSetupError('已取消，本次未写入配置');
  } finally {
    rl.close();
  }
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    const args = process.argv.slice(2);
    const compose = args.length === 1 && args[0] === '--compose';
    if (args.length && !compose)
      throw new LocalSetupError('用法：pnpm setup:local [--compose]');
    await setupLocalProject(
      process.cwd(),
      compose ? undefined : askConnections,
    );
    console.log(
      '已创建 server/.env 和 admin/.env.local。初始账号 admin，密码见本机 server/.env 的 BOOTSTRAP_PASSWORD。',
    );
    console.log(
      compose
        ? '请先在全新 Compose 卷启动 MySQL 和 Redis。'
        : '本机 MySQL 空库检查及 Redis PING 通过。',
    );
    console.log(
      '确认是独立开发空库后，执行 pnpm bootstrap:local，再执行 pnpm start:dev。',
    );
  } catch (error) {
    console.error(
      error instanceof LocalSetupError || error instanceof DevelopmentDenied
        ? error.message
        : '本地配置失败，请核对 .env.example、目录权限及两端文件状态。',
    );
    process.exitCode = 1;
  }
}
