import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../crud/base.entity.js';

export type Phase =
  | 'running'
  | 'compensating'
  | 'completed'
  | 'compensated'
  | 'paused'
  | 'failed';
@Entity('sys_composition_run')
@Index('uk_composition_run', ['tenantId', 'runKey', 'activeGuard'], {
  unique: true,
})
export class CompositionRun extends BaseEntity {
  @Column({ type: 'varchar', length: 64, nullable: true }) name!: string | null;
  @Column({ type: 'varchar', length: 36, nullable: true }) lease!:
    string | null;
  @Column({ type: 'datetime', precision: 3, nullable: true })
  leaseUntil!: Date | null;
  @Column({ type: 'varchar', length: 24, nullable: true }) failureCode!:
    string | null;
  @Column({ type: 'boolean', default: false }) recoveryRequested!: boolean;
  @Column({ type: 'char', length: 64 }) runKey!: string;
  @Column({ type: 'char', length: 64 }) fingerprint!: string;
  @Column({ type: 'varchar', length: 16 }) phase!: Phase;
  @Column({ type: 'json' }) completed!: string[];
  @Column({ type: 'varchar', length: 96, nullable: true }) failedAction!:
    string | null;
}

@Entity('sys_composition_event')
@Index('idx_composition_event', ['tenantId', 'runId', 'id'])
export class CompositionEvent extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) runId!: string;
  @Column({ type: 'varchar', length: 24 }) kind!:
    | 'requested'
    | 'resume'
    | 'cancel'
    | 'committed'
    | 'failed'
    | 'retry'
    | 'compensated';
  @Column({ type: 'varchar', length: 96, nullable: true }) action!:
    string | null;
  @Column({ type: 'varchar', length: 24, nullable: true }) failureCode!:
    string | null;
}
