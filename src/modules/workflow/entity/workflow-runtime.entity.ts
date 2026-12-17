import { Column, Entity, Index } from 'typeorm';
import { ApiHideProperty, ApiProperty } from '@nestjs/swagger';
import {
  IsIn,
  IsInt,
  IsString,
  Matches,
  MaxLength,
  Min,
} from 'class-validator';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import type { BpmnEngineExecutionState } from 'bpmn-engine';
import { BaseEntity, CrudField } from '../../../core/crud/index.js';
import { FieldPerm } from '../../../core/field-perm/field-perm.decorator.js';
import { ParticipantResource } from '../../../core/permission/document-access.js';
import type { WorkflowDesignerDto } from '../dto/workflow.dto.js';

@Entity('wf_instance')
@Index(
  'uk_wf_instance_business',
  ['tenantId', 'businessType', 'businessId', 'activeGuard'],
  { unique: true },
)
@ParticipantResource('viewerIds')
@Index(
  'uk_wf_instance_submission',
  ['tenantId', 'originSubmissionId', 'activeGuard'],
  { unique: true },
)
export class WorkflowInstance extends BaseEntity {
  @ApiHideProperty() @Column({ type: 'json' }) formChanges!: Record<
    string,
    unknown
  >;
  @ApiHideProperty() @Column({ type: 'json' }) decisions!: Record<
    string,
    string
  >;
  @ApiHideProperty() @Column({ type: 'json' }) viewerIds!: string[];
  @CrudField({ label: '原始提交', edit: 'none' })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  originSubmissionId!: string | null;
  @CrudField({ label: '申请轮次', edit: 'none' })
  @Column({ type: 'int', unsigned: true, default: 1 })
  @IsInt({ message: '申请轮次必须是整数' })
  @Min(1, { message: '申请轮次至少为1' })
  round!: number;
  @CrudField({ label: '业务类型', edit: 'none' })
  @Column({ type: 'varchar', length: 64, default: 'form/submission' })
  @IsString({ message: '业务类型必须是文本' })
  @MaxLength(64, { message: '业务类型最多64个字符' })
  businessType!: string;
  @CrudField({ label: '业务编号', edit: 'none' })
  @Column({ type: 'varchar', length: 64 })
  @IsString({ message: '业务编号必须是文本' })
  @MaxLength(64, { message: '业务编号最多64个字符' })
  businessId!: string;
  /** 仅经单据来源重新授权后投影到审批详情，不进入通用列表和导出。 */
  @ApiHideProperty()
  @Column({ name: 'business_snapshot', type: 'json', nullable: true })
  businessSnapshot!: Record<string, string> | null;
  @ApiHideProperty() @Column({ type: 'json' }) selections!: Record<
    string,
    string[]
  >;
  @ApiHideProperty() @Column({ type: 'json' }) applicantRoles!: string[];
  @ApiHideProperty()
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  applicantOrgId!: string | null;
  @CrudField({ label: '流程定义', edit: 'none' })
  @Column({ type: 'bigint', unsigned: true })
  @Matches(ID_PATTERN, { message: '流程定义编号格式不正确' })
  definitionId!: string;
  @ApiProperty({ type: String, nullable: true })
  @CrudField({ label: '表单提交记录', edit: 'none', nullable: true })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  submissionId!: string | null;
  @ApiProperty({ type: String, nullable: true })
  @CrudField({ label: '固定表单版本', edit: 'none', nullable: true })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  formDefinitionId!: string | null;
  @CrudField({ label: '流程编码', edit: 'none' })
  @Column({ type: 'varchar', length: 64 })
  code!: string;
  @CrudField({ label: '流程名称', edit: 'none' })
  @Column({ type: 'varchar', length: 100 })
  name!: string;
  @CrudField({ label: '流程版本', edit: 'none' })
  @Column({ type: 'int', unsigned: true })
  revision!: number;
  @CrudField({ label: '申请人', edit: 'none', display: 'users' })
  @Column({ type: 'bigint', unsigned: true })
  @Matches(ID_PATTERN, { message: '申请人编号格式不正确' })
  applicantId!: string;
  @CrudField({
    label: '状态',
    edit: 'none',
    dict: [
      { value: 'running', label: '审批中', tagType: 'primary' },
      { value: 'approved', label: '已通过', tagType: 'success' },
      { value: 'returned', label: '退回申请人', tagType: 'warning' },
      { value: 'withdrawn', label: '已撤回', tagType: 'info' },
    ],
  })
  @Column({ type: 'varchar', length: 16 })
  @IsIn(['running', 'approved', 'returned', 'withdrawn'], {
    message: '请选择有效的申请状态',
  })
  status!: 'running' | 'approved' | 'returned' | 'withdrawn';
  @CrudField({ label: '结束时间', edit: 'none', nullable: true })
  @Column({ type: 'datetime', precision: 3, nullable: true })
  endedAt!: Date | null;

  // 内部运行信息不声明CrudField，不进入列表、详情或导出响应。
  @ApiHideProperty()
  @Column({ type: 'json' })
  designer!: WorkflowDesignerDto;
  @ApiHideProperty()
  @Column({ type: 'longtext' })
  bpmn!: string;
  @ApiHideProperty()
  @Column({ type: 'char', length: 64 })
  digest!: string;
  @Column({ type: 'int', unsigned: true }) compilerVersion!: number;
  @ApiHideProperty()
  @Column({ type: 'json' })
  actors!: Record<string, string[]>;
  @ApiHideProperty()
  @Column({ type: 'json' })
  engineState!: BpmnEngineExecutionState;
}

@Entity('wf_task')
@ParticipantResource('viewerIds')
@Index(
  'uk_wf_task_execution',
  ['tenantId', 'instanceId', 'executionId', 'activeGuard'],
  { unique: true },
)
@Index('idx_wf_task_inbox', ['tenantId', 'assigneeId', 'status'])
export class WorkflowTask extends BaseEntity {
  @ApiProperty({ type: Date, nullable: true })
  @CrudField({ label: '办理截止', edit: 'none', nullable: true })
  @Column({ type: 'datetime', precision: 3, nullable: true })
  deadline!: Date | null;
  @ApiHideProperty() @Column({ type: 'json' }) viewerIds!: string[];
  @CrudField({ label: '申请轮次', edit: 'none' })
  @Column({ type: 'int', unsigned: true, default: 1 })
  @IsInt({ message: '申请轮次必须是整数' })
  @Min(1, { message: '申请轮次至少为1' })
  round!: number;
  @CrudField({
    label: '种类',
    edit: 'none',
    dict: [
      { value: 'approve', label: '审批' },
      { value: 'copy', label: '抄送' },
    ],
  })
  @Column({ type: 'varchar', length: 16, default: 'approve' })
  @IsIn(['approve', 'copy'], { message: '请选择审批或抄送任务' })
  kind!: 'approve' | 'copy';
  @ApiHideProperty() @Column({ type: 'json' }) fieldPermissions!: Record<
    string,
    'editable' | 'readonly' | 'masked' | 'hidden'
  >;
  @Column({ type: 'datetime', precision: 3, nullable: true })
  lastUrgedAt!: Date | null;
  @CrudField({ label: '审批实例', edit: 'none' })
  @Column({ type: 'bigint', unsigned: true })
  @Matches(ID_PATTERN, { message: '审批实例编号格式不正确' })
  instanceId!: string;
  @CrudField({ label: '节点标识', edit: 'none' })
  @Column({ type: 'varchar', length: 48 })
  @Matches(/^[A-Za-z][A-Za-z0-9_]{0,47}$/, { message: '节点标识格式不正确' })
  nodeId!: string;
  @CrudField({ label: '节点名称', edit: 'none' })
  @Column({ type: 'varchar', length: 100 })
  name!: string;
  @CrudField({ label: '办理人', edit: 'none', display: 'users' })
  @Column({ type: 'bigint', unsigned: true })
  assigneeId!: string;
  @CrudField({
    label: '状态',
    edit: 'none',
    dict: [
      { value: 'pending', label: '待处理', tagType: 'warning' },
      { value: 'approved', label: '已同意', tagType: 'success' },
      { value: 'cancelled', label: '已取消', tagType: 'info' },
      { value: 'rejected', label: '已驳回', tagType: 'danger' },
      { value: 'transferred', label: '已转交', tagType: 'info' },
      { value: 'copied', label: '已抄送', tagType: 'info' },
    ],
  })
  @Column({ type: 'varchar', length: 16 })
  @IsIn(
    ['pending', 'approved', 'cancelled', 'rejected', 'transferred', 'copied'],
    { message: '请选择有效的任务状态' },
  )
  status!:
    | 'pending'
    | 'approved'
    | 'cancelled'
    | 'rejected'
    | 'transferred'
    | 'copied';
  @CrudField({ label: '办理时间', edit: 'none', nullable: true })
  @Column({ type: 'datetime', precision: 3, nullable: true })
  completedAt!: Date | null;
  @Column({ type: 'varchar', length: 200 }) executionId!: string;
  @Column({ type: 'int', unsigned: true }) actorIndex!: number;
}

@Entity('wf_record')
@ParticipantResource('viewerIds')
@Index('idx_wf_record_instance', ['tenantId', 'instanceId', 'id'])
export class WorkflowRecord extends BaseEntity {
  @CrudField({
    label: '转交接收人',
    edit: 'none',
    nullable: true,
    display: 'users',
  })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  targetUserId!: string | null;
  @ApiHideProperty() @Column({ type: 'json' }) formPatch!: Record<
    string,
    unknown
  >;
  @ApiHideProperty() @Column({ type: 'json' }) viewerIds!: string[];
  @CrudField({ label: '申请轮次', edit: 'none' })
  @Column({ type: 'int', unsigned: true, default: 1 })
  @IsInt({ message: '申请轮次必须是整数' })
  @Min(1, { message: '申请轮次至少为1' })
  round!: number;
  @ApiProperty({ type: String, nullable: true })
  @CrudField({ label: '表单提交记录', edit: 'none', nullable: true })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  submissionId!: string | null;
  @CrudField({ label: '附件', edit: 'none' })
  @Column({ type: 'json' })
  attachmentIds!: string[];
  @CrudField({ label: '审批实例', edit: 'none' })
  @Column({ type: 'bigint', unsigned: true })
  @Matches(ID_PATTERN, { message: '审批实例编号格式不正确' })
  instanceId!: string;
  @CrudField({ label: '待办', edit: 'none', nullable: true })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  @Matches(ID_PATTERN, { message: '待办编号格式不正确' })
  taskId!: string | null;
  @CrudField({
    label: '动作',
    edit: 'none',
    dict: [
      { value: 'start', label: '发起申请' },
      { value: 'approve', label: '同意' },
      { value: 'empty_pass', label: '无办理人自动通过' },
      { value: 'repeat_pass', label: '相邻重复自动通过' },
      { value: 'reject', label: '驳回申请人' },
      { value: 'recall', label: '收回已办' },
      { value: 'rework', label: '跨并行退回' },
      { value: 'transfer', label: '转交' },
      { value: 'delegate', label: '休假委托' },
      { value: 'pre_sign', label: '前置加签' },
      { value: 'consult', label: '征询意见' },
      { value: 'sign_ok', label: '加签同意' },
      { value: 'reply', label: '回复意见' },
      { value: 'withdraw', label: '撤回' },
      { value: 'resubmit', label: '重新提交' },
      { value: 'urge', label: '催办' },
      { value: 'timeout', label: '超时处理' },
    ],
  })
  @Column({ type: 'varchar', length: 16 })
  @IsIn(
    [
      'start',
      'approve',
      'empty_pass',
      'repeat_pass',
      'reject',
      'recall',
      'rework',
      'delegate',
      'transfer',
      'pre_sign',
      'consult',
      'sign_ok',
      'reply',
      'withdraw',
      'resubmit',
      'urge',
      'timeout',
    ],
    { message: '请选择有效的审批记录动作' },
  )
  action!:
    | 'start'
    | 'approve'
    | 'empty_pass'
    | 'repeat_pass'
    | 'reject'
    | 'recall'
    | 'rework'
    | 'delegate'
    | 'transfer'
    | 'pre_sign'
    | 'consult'
    | 'sign_ok'
    | 'reply'
    | 'withdraw'
    | 'resubmit'
    | 'urge'
    | 'timeout';
  @CrudField({ label: '节点', edit: 'none', nullable: true })
  @Column({ type: 'varchar', length: 48, nullable: true })
  nodeId!: string | null;
  @CrudField({
    label: '操作人',
    edit: 'none',
    nullable: true,
    display: 'users',
  })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  @Matches(ID_PATTERN, { message: '操作人编号格式不正确' })
  actorId!: string | null;
  @CrudField({ label: '意见', edit: 'none' })
  @FieldPerm({ label: '审批意见', default: 'readonly' })
  @Column({ type: 'varchar', length: 1000, default: '' })
  comment!: string;
}

/** 仅存事件路由编号，不保存填写内容/意见；T39投递时重新按接收人权限读取。 */
@Entity('wf_outbox')
@Index('uk_wf_outbox_event', ['tenantId', 'eventKey', 'activeGuard'], {
  unique: true,
})
@Index('idx_wf_outbox_pending', ['tenantId', 'status', 'createdAt'])
export class WorkflowOutbox extends BaseEntity {
  @Column({ type: 'json', nullable: true }) attendance!: {
    date: string;
    endDate?: string;
    applicantId: string;
    submissionId: string;
    orgId: string | null;
  } | null;
  @Column({ type: 'varchar', length: 120 }) eventKey!: string;
  @Column({ type: 'varchar', length: 32 }) event!:
    | 'task.created'
    | 'task.cancelled'
    | 'task.copied'
    | 'task.reminder'
    | 'instance.approved'
    | 'instance.returned'
    | 'instance.withdrawn';
  @Column({ type: 'bigint', unsigned: true }) instanceId!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) taskId!:
    string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) recipientId!:
    string | null;
  @Column({ type: 'varchar', length: 16, default: 'pending' }) status!:
    'pending' | 'sent';
}

export const WORKFLOW_RUNTIME_ENTITIES = [
  WorkflowInstance,
  WorkflowTask,
  WorkflowRecord,
  WorkflowOutbox,
];
