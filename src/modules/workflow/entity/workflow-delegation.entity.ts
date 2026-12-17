import { Entity, Index, Column } from 'typeorm';
import { BaseEntity } from '../../../core/crud/base.entity.js';
@Entity('wf_delegation')
@Index(
  'uk_wf_delegation_owner',
  ['tenantId', 'ownerId', 'orgKey', 'activeGuard'],
  { unique: true },
)
export class WorkflowDelegation extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) ownerId!: string;
  @Column({ type: 'bigint', unsigned: true }) orgKey!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) delegateId!:
    string | null;
  @Column({ type: 'datetime', precision: 3, nullable: true })
  startsAt!: Date | null;
  @Column({ type: 'datetime', precision: 3, nullable: true })
  endsAt!: Date | null;
}
