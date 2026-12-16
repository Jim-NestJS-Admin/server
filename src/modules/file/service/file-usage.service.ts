import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { FileAssetEntity } from '../entity/file-asset.entity.js';
@Injectable()
export class FileUsageService {
  constructor(private readonly repos: TenantRepositoryFactory) {}
  async owned(
    ids: string[],
    userId: string,
    manager: EntityManager,
  ): Promise<boolean> {
    if (!ids.length) return true;
    const rows = await this.repos
      .for(FileAssetEntity)
      .query('f', manager)
      .andWhere(
        'f.formAttachment = 0 AND f.id IN (:...ids) AND f.createdBy = :userId',
        { ids, userId },
      )
      .setLock('pessimistic_read')
      .getMany();
    return rows.length === ids.length;
  }
  async formFiles(
    ids: string[],
    userId: string,
    orgId: string | null | undefined,
    manager: EntityManager,
  ) {
    if (!ids.length) return true;
    const files = await this.repos
      .for(FileAssetEntity)
      .query('f', manager)
      .andWhere(
        'f.formAttachment = 1 AND f.id IN (:...ids) AND f.createdBy = :userId AND f.orgId <=> :orgId',
        { ids, userId, orgId: orgId ?? null },
      )
      .setLock('pessimistic_read')
      .getMany();
    return (
      files.length === ids.length &&
      files.every(
        (file) =>
          file.bytes > 0 &&
          file.bytes <= 10 * 1024 * 1024 &&
          ['image/jpeg', 'image/png', 'image/webp', 'application/pdf'].includes(
            file.mime,
          ),
      )
    );
  }
  async bytes(manager?: EntityManager): Promise<bigint> {
    const query = this.repos
      .for(FileAssetEntity)
      .query('f', manager)
      .withDeleted()
      .select(['f.id', 'f.bytes']);
    if (manager?.queryRunner?.isTransactionActive)
      query.setLock('pessimistic_read');
    return (await query.getMany()).reduce(
      (sum, row) => sum + BigInt(row.bytes),
      0n,
    );
  }
}
