import { createHash, randomUUID } from 'node:crypto';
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
import { BlobStore, assertBlobKey, BLOB_KEY } from '../storage/blob-store.js';

const missing = () =>
  new BusinessException(ErrorCode.NotFound, '文件不存在或无权访问', 404);
const digest = (data: Buffer) =>
  createHash('sha256').update(data).digest('hex');
@Injectable()
export class FileService {
  @Optional() @Inject(RequestContext) private readonly context?: RequestContext;
  @Optional()
  @Inject(FileStorageService)
  private readonly settings?: FileStorageService;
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
  async upload(data: Buffer, formAttachment = false) {
    const principal = await this.access.current('upload');
    assertPrincipal(principal);
    await this.catalog.ready();
    const detected = await inspectFile(data, this.policy);
    const target = await this.settings?.open();
    const store = target?.store ?? this.store;
    const key = `tenants/${principal.tenantId}/${target?.prefix ?? ''}${randomUUID()}.${detected.ext}`;
    try {
      try {
        await store.put(key, data, detected.mime);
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
          bytes: data.length,
          sha256: digest(data),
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
    return this.readStored(id, principal.tenantId);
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
    const file = await this.catalog.find(id, formAttachment);
    // 即使未来 Catalog 实现出错，也不能用别的租户的对象名去读取存储。
    if (!file || !file.key.startsWith(`tenants/${tenantId}/`)) throw missing();
    assertBlobKey(file.key);
    const profile = BLOB_KEY.exec(file.key)?.[1];
    if (profile && !this.settings) throw missing();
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
