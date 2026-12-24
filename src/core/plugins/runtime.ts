import { fork, type ChildProcess } from 'node:child_process';
import { once } from 'node:events';
import { fileURLToPath } from 'node:url';
import type { PluginManifest } from './format.js';
type Job = {
  resolve: (value: boolean) => void;
  reject: (e: Error) => void;
  timeout: NodeJS.Timeout;
};
// 插件进程仅经 IPC 接收资源名和本次待校验的字段，不继承主站凭据。
export class PluginProcess {
  private readonly child: ChildProcess;
  private seq = 0;
  private readonly jobs = new Map<number, Job>();
  private failed = false;
  private constructor() {
    this.child = fork(
      fileURLToPath(new URL('./worker.js', import.meta.url)),
      [],
      {
        execArgv: ['--max-old-space-size=64', '--disable-proto=throw'],
        env: { SystemRoot: process.env.SystemRoot, WINDIR: process.env.WINDIR },
        stdio: ['ignore', 'ignore', 'ignore', 'ipc'],
      },
    );
    const fail = () => {
      this.failed = true;
      for (const job of this.jobs.values()) {
        clearTimeout(job.timeout);
        job.reject(Error('插件进程已退出'));
      }
      this.jobs.clear();
    };
    this.child.once('error', fail);
    this.child.once('exit', fail);
    this.child.once('disconnect', fail);
    this.child.on(
      'message',
      (m: { seq: number; ok?: boolean; error?: boolean }) => {
        const job = this.jobs.get(m.seq);
        if (!job) return;
        this.jobs.delete(m.seq);
        clearTimeout(job.timeout);
        if (m.error) job.reject(Error('插件规则失败'));
        else job.resolve(m.ok === true);
      },
    );
  }
  static async launch(m: PluginManifest) {
    const proc = new PluginProcess();
    try {
      if (
        !(await proc.request(
          { init: m.resources.map((r) => [r.key, r.validate ?? '']) },
          8000,
        ))
      )
        throw Error('插件未就绪');
      return proc;
    } catch (error) {
      await proc.close();
      throw error;
    }
  }
  alive() {
    return (
      !this.failed &&
      this.child.connected &&
      this.child.exitCode === null &&
      !this.child.killed
    );
  }
  check(resource: string, data?: unknown) {
    return this.request({ resource, data }, 2500);
  }
  private request(payload: object, limit: number) {
    if (!this.alive() || this.jobs.size >= 32) throw Error('插件进程不可用');
    const seq = ++this.seq;
    return new Promise<boolean>((resolve, reject) => {
      const timeout = setTimeout(() => {
        this.jobs.delete(seq);
        reject(Error('插件超时'));
        this.child.kill();
      }, limit);
      this.jobs.set(seq, { resolve, reject, timeout });
      this.child.send({ seq, ...payload }, (err) => {
        if (err) {
          this.jobs.delete(seq);
          clearTimeout(timeout);
          reject(err);
        }
      });
    });
  }
  async close() {
    if (this.child.exitCode !== null || this.child.signalCode !== null) return;
    const done = once(this.child, 'exit').catch(() => undefined);
    this.child.kill();
    await done;
  }
}
