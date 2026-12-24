import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import type { EntityManager } from 'typeorm';
import type { CrudAction } from '../../../core/crud/crud.types.js';
import { Injectable, Inject } from '@nestjs/common';
import { BaseService } from '../../../core/crud/index.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { FileAssetEntity } from '../entity/file-asset.entity.js';
import type { FileCatalog, StoredFile } from '../file.ports.js';
import { FileMetadataWriteFailure, FileStorageQuota } from '../file.ports.js';
import { assertBlobKey } from '../storage/blob-store.js';
import { BASIC_MIMES } from '../file.policy.js';
import { MAX_UPLOAD_BYTES, UPLOAD_MIMES } from '../upload-formats.js';

/** 文件目录的数据库实现：读写统一复用 core 的上下文、租户范围和事务。 */
@Injectable()
export class FileAssetService
  extends BaseService<FileAssetEntity>
  implements FileCatalog
{
  @Inject(FileStorageQuota)
  private readonly quota!: FileStorageQuota;
  async ownedUpload(id: string, m: EntityManager) {
    const uid = this.crud.context.current().userId;
    if (!uid) return null;
    return this.catalog
      .for(FileAssetEntity)
      .query('f', m)
      .andWhere('f.formAttachment = 0 AND f.id=:id AND f.createdBy=:uid', {
        id,
        uid,
      })
      .andWhere('f.mime IN (:...allowedMime)', { allowedMime: BASIC_MIMES })
      .andWhere('f.bytes <= :attachmentLimit', {
        attachmentLimit: 10 * 1024 * 1024,
      })
      .setLock('pessimistic_read')
      .getOne();
  }
  @Inject(TenantRepositoryFactory)
  private readonly catalog!: TenantRepositoryFactory;
  async ready(): Promise<void> {
    const ds = this.crud.dataSource;
    this.crud.context.current();
    if (!ds.isInitialized || !ds.hasMetadata(FileAssetEntity))
      throw new BusinessException(
        ErrorCode.ServiceUnavailable,
        '文件目录尚未就绪',
        503,
      );
  }

  async insert(file: Omit<StoredFile, 'id'>): Promise<StoredFile> {
    await this.ready();
    assertBlobKey(file.key);
    const ctx = this.crud.context.current();
    if (!file.key.startsWith(`tenants/${ctx.tenantId}/`))
      throw new BusinessException(
        ErrorCode.Forbidden,
        '文件对象不属于当前租户',
        403,
      );
    if (
      !Number.isSafeInteger(file.bytes) ||
      file.bytes < 1 ||
      file.bytes >
        (file.formAttachment ? 20 * 1024 * 1024 : MAX_UPLOAD_BYTES) ||
      !/^[0-9a-f]{64}$/.test(file.sha256) ||
      !(
        file.formAttachment ? BASIC_MIMES : Object.values(UPLOAD_MIMES)
      ).includes(file.mime)
    )
      throw new BusinessException(ErrorCode.BadRequest, '文件元数据无效');
    const values = {
      formAttachment: file.formAttachment === true,
      name: file.key.split('/').at(-1)!,
      objectKey: file.key,
      mime: file.mime,
      bytes: file.bytes,
      sha256: file.sha256,
    };
    // 不接收任何身份/系统字段，由 insertRow 按事务上下文填租户和审计主体。
    let workFinished = false;
    let receipt: { id: string; name: string; mime: string; bytes: number };
    try {
      receipt = await this.transaction(async (tx) => {
        await this.quota.assertStorage(tx.ctx.tenantId, file.bytes, tx.manager);
        const id = await this.insertRow(tx, values);
        // 账本在这个事务中记录公开回执，崩溃重放不返回内部key/hash或单独的id。
        const result = {
          id,
          name: values.name,
          mime: values.mime,
          bytes: values.bytes,
        };
        workFinished = true;
        return result;
      });
    } catch (reason) {
      throw new FileMetadataWriteFailure(reason, !workFinished);
    }
    return {
      id: receipt.id,
      key: values.objectKey,
      mime: values.mime,
      bytes: values.bytes,
      sha256: values.sha256,
    };
  }

  protected override select(manager: EntityManager, action: CrudAction) {
    return super.select(manager, action).andWhere('e.formAttachment = 0');
  }
  async find(id: string, formAttachment = false): Promise<StoredFile | null> {
    await this.ready();
    const row = await super
      .select(this.crud.dataSource.manager, 'info')
      .andWhere('e.formAttachment = :formAttachment', { formAttachment })
      .addSelect(['e.objectKey', 'e.sha256'])
      .andWhere('e.id = :__fileId', { __fileId: id })
      .getOne();
    return row
      ? {
          id: row.id,
          key: row.objectKey,
          mime: row.mime,
          bytes: row.bytes,
          sha256: row.sha256,
        }
      : null;
  }
}
