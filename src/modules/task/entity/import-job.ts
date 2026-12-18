import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/base.entity.js';
import type { ImportRow, Problem } from '../service/import-sheet.js';

@Entity('task_import')
@Index('uq_task_import_digest', ['tenantId', 'digest'], { unique: true })
@Index('ix_task_import_pending', ['tenantId', 'state', 'id'])
export class ImportJob extends BaseEntity {
  @Column({ length: 128 }) resource: string;
  @Column({ length: 64 }) digest: string;
  @Column({ type: 'varchar', length: 16 }) state:
    'queued' | 'running' | 'failed' | 'done';
  @Column({ type: 'int', unsigned: true }) total: number;
  @Column({ type: 'int', unsigned: true, default: 0 }) cursor: number;
  @Column({ type: 'json', nullable: true, select: false }) payload:
    ImportRow[] | null;
  @Column({ type: 'json' }) issues: Problem[];
}
