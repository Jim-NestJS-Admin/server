// 仅用于一次性验收子进程。把任何连接、发包和拉起子进程的尝试记录到独立管道。
// 只允许本地接收器的正对照，不能把被拦截的连接当成业务层拒绝。
import { writeSync } from 'node:fs';
import dns from 'node:dns';
import { syncBuiltinESMExports } from 'node:module';
import { Socket } from 'node:net';
import { Socket as Datagram } from 'node:dgram';
import { ChildProcess } from 'node:child_process';

const connect = Reflect.get(Socket.prototype, 'connect');
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  const port = Number(options?.port ?? args[0]);
  const kind =
    port === Number(process.env.DB_PORT)
      ? 'database'
      : port === Number(process.env.REDIS_PORT)
        ? 'queue'
        : 'outbound';
  writeSync(3, kind);
  if (
    process.env.JIM_CANARY === '1' &&
    options?.host === '127.0.0.1' &&
    port === Number(process.env.DB_PORT)
  )
    return connect.apply(this, args);
  throw Error('测试环境禁止连接');
};
// DNS 解析可以早于 TCP 连接。覆盖回调、Promise 和独立 Resolver。
function denyDns() {
  writeSync(3, 'dns');
  throw Error('测试环境禁止解析域名');
}
for (const api of [dns, dns.promises]) {
  for (const key of Object.keys(api)) {
    if (!/^(lookup(Service)?|resolve\w*|reverse)$/.test(key)) continue;
    api[key] = denyDns;
    if (typeof api.Resolver.prototype[key] === 'function')
      api.Resolver.prototype[key] = denyDns;
  }
}
syncBuiltinESMExports();
for (const [proto, method] of [
  [Datagram.prototype, 'send'],
  [ChildProcess.prototype, 'spawn'],
]) {
  proto[method] = () => {
    writeSync(3, method);
    throw Error('测试环境禁止外发或启动进程');
  };
}
