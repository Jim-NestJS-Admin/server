import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/index.js';

@Entity('file_upload_policy')
@Index('uk_file_upload_policy_tenant', ['tenantId', 'activeGuard'], {
  unique: true,
})
export class UploadPolicyEntity extends BaseEntity {
  @Column({ type: 'int', unsigned: true, name: 'max_mib' }) maxMiB!: number;
  @Column({ type: 'json' }) extensions!: string[];
}
