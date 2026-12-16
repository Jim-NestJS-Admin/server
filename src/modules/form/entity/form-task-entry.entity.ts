import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/index.js';

// 办理记录不挂通用表单提交接口。仅供审批模块按任务、参与人和轮次读取。
@Entity('form_task_entry')
@Index(
  'uk_form_task_entry',
  ['tenantId', 'instanceId', 'round', 'taskId', 'activeGuard'],
  { unique: true },
)
@Index('idx_form_task_version', ['tenantId', 'definitionId'])
export class FormTaskEntry extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) instanceId!: string;
  @Column({ type: 'int', unsigned: true }) round!: number;
  @Column({ type: 'bigint', unsigned: true }) taskId!: string;
  @Column({ type: 'varchar', length: 100 }) nodeId!: string;
  @Column({ type: 'int', unsigned: true }) actorIndex!: number;
  @Column({ type: 'bigint', unsigned: true }) definitionId!: string;
  @Column({ type: 'json' }) values!: Record<string, unknown>;
}
