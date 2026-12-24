import { Logger } from '@nestjs/common';
import type { ServiceEntry } from './config.js';

// undefined 表示未配置独立部署，null 表示指定的清单无法读取，两者写入策略不同。
export async function startupEntries(
  path: string | undefined,
  load: (file: string) => Promise<Record<string, ServiceEntry>>,
) {
  if (!path) return () => undefined;
  try {
    const entries = await load(path);
    return (name: string) =>
      Object.hasOwn(entries, name) ? entries[name] : undefined;
  } catch {
    return () => null;
  }
}

/** 仅在启动时选择目标。并发首访及断线后的探测共享同一请求。 */
export class FixedTarget {
  private current?: ServiceEntry;
  private pending?: Promise<void>;
  private retryAfter = 0;
  private readonly log = new Logger('JimRuntime');

  constructor(
    private readonly name: string,
    private readonly entry: ServiceEntry | null | undefined,
    private readonly probe: (entry: ServiceEntry) => Promise<unknown>,
  ) {
    if (entry === null) this.log.warn(name + ' 无法读取启动清单');
  }

  get active() {
    return this.current;
  }
  get fallback() {
    return this.entry === null || this.retryAfter !== 0;
  }
  get local() {
    return this.entry === undefined || this.entry?.active === 'local';
  }
  disconnect(selected: ServiceEntry) {
    if (this.current !== selected) return;
    this.current = undefined;
    this.fail();
  }
  private fail() {
    if (!this.retryAfter) this.log.warn(this.name + ' 独立部署目标暂不可用');
    this.retryAfter = Date.now() + 5000;
  }
  private async connect(entry: ServiceEntry) {
    try {
      await this.probe(entry);
      // 重新连接后，旧请求的迟到错误不能摘除已恢复的目标。
      this.current = { ...entry };
      this.retryAfter = 0;
    } catch {
      this.fail();
    }
  }
  async ready() {
    if (
      !this.entry ||
      this.local ||
      this.current ||
      Date.now() < this.retryAfter
    )
      return;
    this.pending ??= this.connect(this.entry).finally(() => {
      this.pending = undefined;
    });
    await this.pending;
  }
}
