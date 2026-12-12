import { Column, Entity, Index } from 'typeorm';
import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsBoolean, IsDate, IsString, IsInt } from 'class-validator';
import { BaseEntity } from '../../../core/crud/base.entity.js';
import { CrudField } from '../../../core/crud/crud-field.decorator.js';
import type { PlanInput } from '../dto/schedule.dto.js';
const states = [
  { value: 'queued', label: '等待执行', tagType: 'info' as const },
  { value: 'running', label: '执行中', tagType: 'primary' as const },
  { value: 'succeeded', label: '成功', tagType: 'success' as const },
  { value: 'failed', label: '失败', tagType: 'danger' as const },
  { value: 'skipped', label: '已跳过', tagType: 'warning' as const },
];
export type RunState =
  'queued' | 'running' | 'failed' | 'succeeded' | 'skipped';

@Entity('task_plan')
@Index('uk_task_kind', ['tenantId', 'singleton', 'activeGuard'], {
  unique: true,
})
@Index('idx_task_due', ['tenantId', 'enabled', 'nextAt'])
export class TaskPlan extends BaseEntity {
  @CrudField({ label: '任务名称', list: { width: 150 }, edit: 'none' })
  @IsString()
  @Column({ length: 64 })
  name!: string;
  @CrudField({
    label: '任务类型',
    list: { width: 135 },
    edit: 'none',
    dict: [
      { value: 'wecom', label: '企微通讯录同步' },
      { value: 'health', label: '服务健康检查' },
    ],
  })
  @IsString()
  @Column({ length: 48 })
  kind!: string;
  @CrudField({ label: '执行周期', list: { width: 195 }, edit: 'none' })
  @Column({ length: 400 })
  summary!: string;
  @CrudField({ label: '时区', list: { width: 135 }, edit: 'none' })
  @Column({ length: 70 })
  zone!: string;
  @CrudField({
    label: '下次执行',
    list: { width: 175 },
    edit: 'none',
    nullable: true,
  })
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  @Type(() => Date)
  @IsDate()
  @Column({ type: 'datetime', precision: 3, nullable: true })
  nextAt!: Date | null;
  @CrudField({ label: '上次状态', edit: 'none', dict: states, nullable: true })
  @IsString()
  @Column({ type: 'varchar', length: 16, nullable: true })
  lastState!: RunState | null;
  @CrudField({
    label: '启用',
    edit: 'none',
    dict: [
      { value: true, label: '已启用', tagType: 'success' },
      { value: false, label: '已停用', tagType: 'info' },
    ],
  })
  @IsBoolean()
  @Column({ type: 'boolean' })
  enabled!: boolean;
  @Column({ type: 'varchar', length: 48, nullable: true }) singleton!:
    string | null;
  @Column({ type: 'json' }) options!: PlanInput;
  @Column({ type: 'int', default: 0 }) fired!: number;
  @Column({ type: 'int', default: 1 }) revision!: number;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) owner!:
    string | null;
}
@Entity('task_run')
@Index('idx_run_queue', ['tenantId', 'status', 'readyAt'])
@Index('idx_run_plan', ['tenantId', 'planId', 'status'])
export class TaskRun extends BaseEntity {
  @CrudField({ label: '任务名称', list: { width: 150 }, edit: 'none' })
  @IsString()
  @Column({ length: 64 })
  name!: string;
  @CrudField({ label: '任务编号', edit: 'none', list: false })
  @IsString()
  @Column({ type: 'bigint', unsigned: true })
  planId!: string;
  @CrudField({
    label: '触发方式',
    edit: 'none',
    dict: [
      { value: 'manual', label: '手动' },
      { value: 'scheduled', label: '定时' },
      { value: 'catchup', label: '补偿' },
    ],
  })
  @Column({ length: 16 })
  trigger!: string;
  @CrudField({ label: '计划时间', edit: 'none' })
  @Type(() => Date)
  @IsDate()
  @Column({ type: 'datetime', precision: 3 })
  scheduledAt!: Date;
  @CrudField({
    label: '完成时间',
    list: { width: 175 },
    edit: 'none',
    nullable: true,
  })
  @ApiProperty({ type: String, format: 'date-time', nullable: true })
  @Type(() => Date)
  @IsDate()
  @Column({ type: 'datetime', precision: 3, nullable: true })
  finishedAt!: Date | null;
  @CrudField({ label: '状态', edit: 'none', dict: states })
  @IsString()
  @Column({ type: 'varchar', length: 16 })
  status!: RunState;
  @CrudField({ label: '执行次数', edit: 'none' })
  @IsInt()
  @Column({ type: 'int', default: 0 })
  attempts!: number;
  @CrudField({ label: '结果说明', list: { width: 155 }, edit: 'none' })
  @Column({ length: 160, default: '' })
  detail!: string;
  @Column({ type: 'datetime', precision: 3 }) readyAt!: Date;
  @Column({ type: 'int' }) revision!: number;
}
