// 在一次性项目分别完成每轮构建、菜单同步后输入状态。父进程只在内存中持有首个登录会话。
import assert from 'node:assert/strict';
import { fork } from 'node:child_process';
import { once } from 'node:events';
import { createInterface } from 'node:readline';
import { fileURLToPath } from 'node:url';

assert.equal(process.env.JIM_INSPECTION_SESSION, '1', '请先启用本机登录验收');
const states = ['enabled', 'disabled', 'archived', 'archived', 'enabled'];
const input = createInterface({ input: process.stdin, crlfDelay: Infinity });
let original;
try {
  console.log('完成本轮构建和菜单同步后输入', states[0]);
  for await (const line of input) {
    const state = line.trim();
    assert.equal(state, states[0], '验收次序不符');
    const child = fork(
      fileURLToPath(new URL('./inspection-state.mjs', import.meta.url)),
      [state],
      {
        execArgv: [],
        windowsHide: true,
        stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
        timeout: 60000,
        env: { ...process.env, LOG_LEVEL: 'silent' },
      },
    );
    child.stdout.pipe(process.stdout, { end: false });
    child.stderr.pipe(process.stderr, { end: false });
    let received = false;
    child.on('message', (message) => {
      if (message?.ready) child.send(original ?? null);
      if (typeof message?.current === 'string') {
        original ??= message.current;
        received = true;
        child.disconnect();
      }
    });
    const [code] = await once(child, 'exit');
    assert.equal(code, 0, '本轮验收未通过');
    assert(received, '未收到登录验收结果');
    states.shift();
    if (!states.length) break;
    console.log('完成本轮构建和菜单同步后输入', states[0]);
  }
  assert.equal(states.length, 0, '验收未完成');
} finally {
  original = undefined;
  input.close();
}
