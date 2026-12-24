import { randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import type { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { mkdir, realpath, open, unlink, lstat, access } from 'node:fs/promises';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { resolve, dirname, isAbsolute } from 'node:path';
import {
  assertBlobKey,
  BlobStore,
  boundedBuffer,
  verifiedChunks,
  type BlobIntegrity,
} from './blob-store.js';

/** 根目录必须是管理员配置的私有目录，不能挂在 Express/Nginx 静态目录里。 */
export class LocalBlobStore extends BlobStore {
  private readonly root: string;
  private checking?: Promise<void>;
  constructor(
    root: string,
    private readonly volumeId?: string,
  ) {
    super();
    if (!isAbsolute(root)) throw new Error('文件根目录必须是绝对路径');
    this.root = resolve(root);
  }
  // 多节点部署中挂载可能在启动后消失。合并并发探测，不缓存成功结果。
  checkVolume(): Promise<void> {
    if (!this.volumeId) return Promise.resolve();
    if (this.checking) return this.checking;
    // 超时只结束等待。硬挂载可能仍阻塞内核线程，原探测返回前禁止排队新探测。
    let timer: NodeJS.Timeout;
    const pending = this.verifyVolume().finally(() => {
      clearTimeout(timer);
      this.checking = undefined;
    });
    const deadline = new Promise<void>((_, reject) => {
      timer = setTimeout(() => reject(this.unavailable()), 2000);
    });
    return (this.checking = Promise.race([pending, deadline]));
  }
  private unavailable() {
    return new BusinessException(
      ErrorCode.ServiceUnavailable,
      '共享存储暂不可用',
      503,
    );
  }
  private async verifyVolume() {
    if (!this.volumeId) return;
    try {
      await this.directory(this.root, false);
      await access(this.root, constants.R_OK | constants.W_OK);
      // NFS 可能从缓存返回卷标及目录属性。查询一次性名称，避免复用旧的
      // 目录项。只读探测也受 checkVolume 的同一超时与并发合并约束。
      await this.checkLookup();
      const path = resolve(this.root, '.jim-volume');
      const stat = await lstat(path);
      if (!stat.isFile() || stat.size > 100) throw new Error();
      const marker = await open(
        path,
        constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
      );
      try {
        const { buffer, bytesRead } = await marker.read(
          Buffer.alloc(101),
          0,
          101,
          0,
        );
        if (
          bytesRead > 100 ||
          buffer.toString('utf8', 0, bytesRead).trim() !== this.volumeId
        )
          throw new Error();
      } finally {
        await marker.close();
      }
    } catch {
      throw this.unavailable();
    }
  }
  private async checkLookup() {
    try {
      await lstat(resolve(this.root, '.jim-probe-' + randomUUID()));
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') return;
      throw error;
    }
    throw this.unavailable();
  }
  private async path(key: string, create = false): Promise<string> {
    assertBlobKey(key);
    if (this.volumeId) await this.checkVolume();
    else await this.directory(this.root, create);
    const target = resolve(this.root, ...key.split('/'));
    await this.directory(resolve(this.root, 'tenants'), create);
    await this.directory(dirname(target), create);
    return target;
  }
  private async directory(target: string, create: boolean): Promise<void> {
    try {
      if ((await realpath(target)) !== target)
        throw new Error('文件目录不能经过符号链接');
      if (!(await lstat(target)).isDirectory()) throw new Error('目标不是目录');
    } catch (error) {
      if (!create || (error as NodeJS.ErrnoException).code !== 'ENOENT')
        throw error;
      // 先验证已有父目录，再逐级创建；不能先穿过 junction/symlink 创建目录再检查。
      if (this.volumeId && target === this.root)
        throw new BusinessException(
          ErrorCode.ServiceUnavailable,
          '共享存储暂不可用',
          503,
        );
      await this.directory(dirname(target), true);
      try {
        await mkdir(target, { mode: 0o700 });
      } catch (reason) {
        if ((reason as NodeJS.ErrnoException).code !== 'EEXIST') throw reason;
      }
      await this.directory(target, false);
    }
  }
  async put(key: string, data: Buffer): Promise<void> {
    return this.write(key, data);
  }
  async putStream(key: string, data: Readable): Promise<void> {
    return this.write(key, data);
  }
  private async write(key: string, data: Buffer | Readable): Promise<void> {
    const target = await this.path(key, true);
    const handle = await open(target, 'wx', 0o600);
    try {
      if (Buffer.isBuffer(data)) await handle.writeFile(data);
      else await pipeline(data, handle.createWriteStream());
    } catch (error) {
      await handle.close();
      await unlink(target).catch(() => undefined);
      throw error;
    }
    await handle.close();
  }
  private async reader(key: string) {
    const target = await this.path(key);
    if (!(await lstat(target)).isFile())
      throw new Error('文件不能经过符号链接');
    const handle = await open(
      target,
      constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
    );
    try {
      if (!(await handle.stat()).isFile()) throw new Error('目标不是普通文件');
      return handle;
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  async getVerifiedStream(key: string, expected: BlobIntegrity) {
    const handle = await this.reader(key);
    try {
      // 同一文件描述符校验并回放，避免校验后再次按路径打开。
      const input = handle.createReadStream({ autoClose: false });
      for await (const _chunk of verifiedChunks(input, expected)) {
        // 校验阶段不向客户端输出任何内容。
      }
      return handle.createReadStream({ start: 0, end: expected.bytes - 1 });
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  async get(key: string, maxBytes: number): Promise<Buffer> {
    const handle = await this.reader(key);
    try {
      return await boundedBuffer(
        handle.createReadStream({ autoClose: false }),
        maxBytes,
      );
    } finally {
      await handle.close();
    }
  }
  async discard(key: string): Promise<void> {
    try {
      const target = await this.path(key);
      if ((await lstat(target)).isSymbolicLink())
        throw new Error('文件不能经过符号链接');
      await unlink(target);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    }
  }
}
