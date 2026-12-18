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
  @Column({ type: 'char', length: 64 }) runKey!: string;
  @Column({ type: 'char', length: 64 }) fingerprint!: string;
  @Column({ type: 'varchar', length: 16 }) phase!: Phase;
  @Column({ type: 'json' }) completed!: string[];
  @Column({ type: 'varchar', length: 96, nullable: true }) failedAction!:
    string | null;
}
