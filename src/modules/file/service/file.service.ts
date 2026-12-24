import { createHash, randomUUID } from 'node:crypto';
import { constants } from 'node:fs';
import { open, realpath, lstat } from 'node:fs/promises';
import { isAbsolute } from 'node:path';
import { Readable } from 'node:stream';
import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { documentAccess } from '../../../core/permission/document-access.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import {
  FileAccess,
  FileCatalog,
  FileMetadataWriteFailure,
  assertPrincipal,
  type StoredFile,
} from '../file.ports.js';
import { FILE_POLICY, inspectFile, type FilePolicy } from '../file.policy.js';
import { FileStorageService } from './file-storage.service.js';
import {
  BlobStore,
  assertBlobKey,
  BLOB_KEY,
  verifiedChunks,
  boundedBuffer,
} from '../storage/blob-store.js';
import { MAX_UPLOAD_BYTES, UPLOAD_MIMES } from '../upload-formats.js';
import { UploadPolicyService } from './upload-policy.service.js';

const missing = () =>
  new BusinessException(ErrorCode.NotFound, '文件不存在或无权访问', 404);
const unavailable = () =>
  new BusinessException(ErrorCode.ServiceUnavailable, '文件暂不可用', 503);
const digest = (data: Buffer) =>
  createHash('sha256').update(data).digest('hex');
@Injectable()
export class FileService {
  @Optional() @Inject(RequestContext) private readonly context?: RequestContext;
  @Optional()
  @Inject(FileStorageService)
  private readonly settings?: FileStorageService;
  @Optional()
  @Inject(UploadPolicyService)
  private readonly uploads?: UploadPolicyService;
  private activeReads = 0;
  private readonly logger = new Logger('FileService');
  constructor(
    @Inject(FileAccess) private readonly access: FileAccess,
    @Inject(FileCatalog) private readonly catalog: FileCatalog,
    @Inject(BlobStore) private readonly store: BlobStore,
    @Inject(FILE_POLICY) private readonly policy: FilePolicy,
  ) {}
  private receipt(file: StoredFile) {
    return {
      id: file.id,
      name: file.key.split('/').at(-1)!,
      mime: file.mime,
      bytes: file.bytes,
    };
  }
  async upload(
    data: Buffer,
    formAttachment = false,
    source: 'direct' | 'file-center' = 'direct',
  ) {
    const principal = await this.access.current('upload');
    assertPrincipal(principal);
    await this.catalog.ready();
    const detected = await inspectFile(
      data,
      this.policy,
      !formAttachment && source === 'file-center',
    );
    if (!formAttachment)
      await this.uploads?.validateStart(data.length, detected.ext);
    return this.save(
      principal.tenantId,
      detected,
      data.length,
      digest(data),
      formAttachment,
      (store, key) => store.put(key, data, detected.mime),
    );
  }
  /** 仅接收上传会话在私有目录内合并并检查过的临时文件，不接受请求参数中的路径。 */
  async uploadStream(
    path: string,
    bytes: number,
    detected: { mime: string; ext: string },
    sha256: string,
  ) {
    const principal = await this.access.current('upload');
    assertPrincipal(principal);
    await this.catalog.ready();
    if (
      !Number.isSafeInteger(bytes) ||
      bytes < 1 ||
      bytes > MAX_UPLOAD_BYTES ||
      !Object.hasOwn(UPLOAD_MIMES, detected.ext) ||
      UPLOAD_MIMES[detected.ext] !== detected.mime ||
      !/^[a-f0-9]{64}$/.test(sha256)
    )
      throw new BusinessException(ErrorCode.BadRequest, '文件元数据无效');
    await this.uploads?.validateStart(bytes, detected.ext);
    if (
      !isAbsolute(path) ||
      (await realpath(path)) !== path ||
      !(await lstat(path)).isFile()
    )
      throw unavailable();
    return this.save(
      principal.tenantId,
      detected,
      bytes,
      sha256,
      false,
      async (store, key) => {
        const handle = await open(
          path,
          constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
        );
        try {
          const stat = await handle.stat();
          if (!stat.isFile() || stat.size !== bytes || stat.nlink !== 1)
            throw unavailable();
          const source = handle.createReadStream({ highWaterMark: 256 * 1024 });
          const verified = Readable.from(
            verifiedChunks(source, { bytes, sha256 }),
            { objectMode: false },
          );
          try {
            // 源码只以附件保存，避免云存储按站点脚本或网页响应。
            const storageMime = ['html', 'css', 'js'].includes(detected.ext)
              ? 'application/octet-stream'
              : detected.mime;
            if (store.putStream)
              await store.putStream(key, verified, storageMime, bytes);
            else if (bytes <= this.policy.maxBytes)
              await store.put(
                key,
                await boundedBuffer(verified, bytes),
                storageMime,
              );
            else throw unavailable();
          } finally {
            verified.destroy();
            source.destroy();
          }
        } finally {
          await handle.close();
        }
      },
    );
  }
  private async save(
    tenantId: string,
    detected: { mime: string; ext: string },
    bytes: number,
    sha256: string,
    formAttachment: boolean,
    write: (store: BlobStore, key: string) => Promise<void>,
  ) {
    const target = await this.settings?.open(
      undefined,
      bytes > this.policy.maxBytes,
    );
    const store = target?.store ?? this.store;
    const key = `tenants/${tenantId}/${target?.prefix ?? ''}${randomUUID()}.${detected.ext}`;
    try {
      try {
        await write(store, key);
      } catch (error) {
        if (!target?.prefix) throw error;
        throw new BusinessException(
          ErrorCode.ServiceUnavailable,
          '文件上传失败，请检查云存储配置',
          503,
        );
      }
      try {
        const file = await this.catalog.insert({
          key,
          ...(formAttachment ? { formAttachment } : {}),
          mime: detected.mime,
          bytes,
          sha256,
        });
        return this.receipt(file);
      } catch (reason) {
        if (
          reason instanceof FileMetadataWriteFailure &&
          reason.commitNotAttempted
        ) {
          try {
            await store.discard(key);
          } catch {
            this.logger.error(
              '文件写入未提交，但对象清理失败，需要维护任务回收孤立对象',
            );
          }
        } else {
          this.logger.error(
            '文件元数据提交状态不确定，保留对象，需维护任务核对引用后再回收',
          );
        }
        throw reason instanceof FileMetadataWriteFailure
          ? reason.reason
          : reason;
      }
    } finally {
      target?.close();
    }
  }
  async download(id: string) {
    const principal = await this.access.current('read');
    assertPrincipal(principal);
    const { file, profile } = await this.lookup(id, principal.tenantId);
    if (file.bytes <= this.policy.maxBytes) return this.buffer(file, profile);
    if (file.bytes > MAX_UPLOAD_BYTES || this.activeReads >= 8)
      throw unavailable();
    this.activeReads++;
    try {
      const target = profile
        ? await this.settings!.open(profile, true)
        : undefined;
      try {
        const store = target?.store ?? this.store;
        if (!store.getVerifiedStream) throw unavailable();
        const data = await store.getVerifiedStream(file.key, file);
        data.once('close', () => {
          this.activeReads--;
        });
        return { ...this.receipt(file), data };
      } finally {
        target?.close();
      }
    } catch {
      this.activeReads--;
      throw unavailable();
    }
  }
  /** workflow先核实记录/附件查看权限，再签发仅此文件、仅此回调内的授权。 */
  async workflowDownload(id: string, formAttachment = false) {
    const ctx = this.context?.current();
    if (!ctx?.userId || documentAccess(ctx, 'file:asset') !== id)
      throw missing();
    return this.readStored(id, ctx.tenantId, formAttachment);
  }
  async publishedDownload(id: string) {
    const ctx = this.context?.current();
    if (ctx?.endpoint !== 'open' || documentAccess(ctx, 'file:asset') !== id)
      throw missing();
    return this.readStored(id, ctx.tenantId);
  }
  private async readStored(
    id: string,
    tenantId: string,
    formAttachment = false,
  ) {
    const { file, profile } = await this.lookup(id, tenantId, formAttachment);
    return this.buffer(file, profile);
  }
  private async lookup(id: string, tenantId: string, formAttachment = false) {
    const file = await this.catalog.find(id, formAttachment);
    // 即使未来 Catalog 实现出错，也不能用别的租户的对象名去读取存储。
    if (!file || !file.key.startsWith(`tenants/${tenantId}/`)) throw missing();
    assertBlobKey(file.key);
    const profile = BLOB_KEY.exec(file.key)?.[1];
    if (profile && !this.settings) throw missing();
    return { file, profile };
  }
  private async buffer(file: StoredFile, profile?: string) {
    if (file.bytes > this.policy.maxBytes) throw unavailable();
    const data = profile
      ? await this.settings!.read(profile, file.key, this.policy.maxBytes)
      : await this.store.get(file.key, this.policy.maxBytes);
    if (data.length !== file.bytes || digest(data) !== file.sha256)
      throw new BusinessException(
        ErrorCode.ServiceUnavailable,
        '文件暂不可用',
        503,
      );
    return { ...this.receipt(file), data };
  }
}
