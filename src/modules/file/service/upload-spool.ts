import { constants, createReadStream } from 'node:fs';
import {
  lstat,
  mkdir,
  open,
  readdir,
  realpath,
  statfs,
  unlink,
} from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { basename, dirname, resolve } from 'node:path';
import { LocalBlobStore } from '../storage/local.store.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';

const validId =
  /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const noFollow = constants.O_NOFOLLOW ?? 0;

// 私有目录，仅用服务端 UUID 命名；共享卷掉线时禁止回落到本机磁盘。
export class UploadSpool {
  private readonly store: LocalBlobStore;
  private readonly directory: string;
  constructor(
    private readonly root: string,
    private readonly volumeId?: string,
  ) {
    this.store = new LocalBlobStore(root, volumeId);
    this.directory = resolve(root, '.upload-parts');
  }
  private async ready() {
    if (this.volumeId) await this.store.checkVolume();
    else await mkdir(this.root, { recursive: true, mode: 0o700 });
    if ((await realpath(this.root)) !== this.root)
      throw new Error('无效上传目录');
    await mkdir(this.directory, { recursive: true, mode: 0o700 });
    if ((await realpath(this.directory)) !== this.directory)
      throw new Error('无效分片目录');
  }
  private path(id: string) {
    if (!validId.test(id)) throw new Error('无效上传编号');
    const path = resolve(this.directory, basename(id));
    if (dirname(path) !== this.directory) throw new Error('无效分片路径');
    return path;
  }
  async write(id: string, offset: number, data: Buffer) {
    await this.ready();
    const path = this.path(id);
    const { bavail, bsize } = await statfs(this.directory);
    if (bavail * bsize < data.length + 64 * 1024 * 1024)
      throw new BusinessException(
        ErrorCode.ServiceUnavailable,
        '临时存储空间不足',
        503,
      );
    const flags = constants.O_WRONLY | noFollow;
    const handle = await open(
      path,
      flags | (offset === 0 ? constants.O_CREAT : 0),
      0o600,
    );
    try {
      const stat = await handle.stat();
      if (!stat.isFile() || stat.nlink !== 1 || stat.size < offset)
        throw new Error('分片文件无效');
      let written = 0;
      while (written < data.length) {
        const result = await handle.write(
          data,
          written,
          data.length - written,
          offset + written,
        );
        if (!result.bytesWritten) throw new Error('分片写入失败');
        written += result.bytesWritten;
      }
    } finally {
      await handle.close();
    }
  }
  async verify(id: string, bytes: number, digest: string) {
    await this.ready();
    const path = this.path(id);
    const file = await lstat(path);
    if (!file.isFile() || file.nlink !== 1 || file.size !== bytes) return;
    const hash = createHash('sha256');
    for await (const chunk of createReadStream(path, {
      highWaterMark: 512 * 1024,
      end: bytes - 1,
    }))
      hash.update(chunk);
    if (hash.digest('hex') === digest) return path;
  }
  async discard(id: string) {
    await this.ready();
    await unlink(this.path(id)).catch((e: NodeJS.ErrnoException) => {
      if (e.code !== 'ENOENT') throw e;
    });
  }
  async sweep(now = Date.now()) {
    await this.ready();
    for (const name of await readdir(this.directory)) {
      if (!validId.test(name)) continue;
      const path = this.path(name);
      const file = await lstat(path).catch(() => undefined);
      if (file?.isFile() && now - file.mtimeMs > 40 * 60 * 1000)
        await unlink(path).catch(() => undefined);
    }
  }
}
