import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/index.js';

export const providers = ['local', 'cos', 'oss', 's3'] as const;
export type StorageProvider = (typeof providers)[number];

/** 仅追加配置版本。云对象的内部路径引用写入时的配置，切换不会改写历史对象。 */
@Entity('file_storage')
@Index('uk_file_storage_revision', ['tenantId', 'revision', 'activeGuard'], {
  unique: true,
})
export class FileStorage extends BaseEntity {
  @Column({ type: 'int', unsigned: true }) revision!: number;
  @Column({ type: 'varchar', length: 8 }) provider!: StorageProvider;
  @Column({ type: 'varchar', length: 64 }) region!: string;
  @Column({ type: 'varchar', length: 64 }) bucket!: string;
  @Column({ type: 'text', nullable: true, select: false }) secretCipher!:
    string | null;
}
