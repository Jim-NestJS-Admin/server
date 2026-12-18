import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsIn,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
  Min,
  IsObject,
  IsArray,
  ArrayMaxSize,
  ArrayUnique,
  Max,
} from 'class-validator';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import { WorkflowInstance } from '../entity/workflow-runtime.entity.js';
import { FormFieldDto } from '../../form/dto/form.dto.js';

export class StartWorkflowBody {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
    description: '自选节点标识到成员编号数组',
  })
  @IsOptional()
  @IsObject()
  selections?: Record<string, string[]>;
  @ApiProperty({ description: '已发布的固定流程版本编号' })
  @Matches(ID_PATTERN)
  definitionId!: string;
  @ApiProperty({
    description: '本人已保存的正式表单提交记录，不重复创建填写数据',
  })
  @Matches(ID_PATTERN)
  submissionId!: string;
}
export class QueueQuery {
  @ApiPropertyOptional() @IsOptional() @Matches(ID_PATTERN) after?: string;
  @ApiPropertyOptional({ enum: ['claim', 'exceptions', 'handover'] })
  @IsOptional()
  @IsIn(['claim', 'exceptions', 'handover'])
  kind?: 'claim' | 'exceptions' | 'handover';
}
export class QueueTask {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() version!: number;
  @ApiProperty() createdAt!: string;
  @ApiPropertyOptional() assignee?: string;
  @ApiProperty({ enum: ['open', 'vacant', 'inactive', 'assigned', 'moved'] })
  state!: 'open' | 'vacant' | 'inactive' | 'assigned' | 'moved';
}
export class QueuePage {
  @ApiProperty({ type: [QueueTask] }) rows!: QueueTask[];
  @ApiPropertyOptional() after?: string;
  @ApiProperty() administrator!: boolean;
}
export class ClaimBody {
  @ApiProperty() @Matches(ID_PATTERN) id!: string;
  @ApiProperty() @IsInt() @Min(1) version!: number;
}
export class HandoverBody extends ClaimBody {
  @ApiProperty() @Matches(ID_PATTERN) targetId!: string;
  @ApiProperty() @IsString() @MaxLength(400) comment!: string;
}
export class QueueResult {
  @ApiProperty() taskId!: string;
}
export class ApplicationInput {
  @ApiProperty() @Matches(ID_PATTERN) definitionId!: string;
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  values!: Record<string, unknown>;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  })
  @IsOptional()
  @IsObject()
  selections?: Record<string, string[]>;
  @ApiPropertyOptional() @IsOptional() @Matches(ID_PATTERN) draftId?: string;
  @ApiPropertyOptional() @IsOptional() @IsInt() @Min(1) version?: number;
}
export class ApplicationDraftRow {
  @ApiProperty() id!: string;
  @ApiProperty() version!: number;
  @ApiProperty() definitionId!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: 'object', additionalProperties: true }) values!: Record<
    string,
    unknown
  >;
  @ApiProperty({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  })
  selections!: Record<string, string[]>;
}
export class ApplicationDraftPageBody {
  @ApiPropertyOptional({ default: 1 })
  @IsInt()
  @Min(1)
  @Max(10000)
  page: number = 1;
}
export class ApplicationDraftChoice {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty() updatedAt!: Date;
}
export class ApplicationDraftPage {
  @ApiProperty({ type: [ApplicationDraftChoice] })
  list!: ApplicationDraftChoice[];
  @ApiProperty() total!: number;
}
export class ApproveWorkflowBody {
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: '当前待办的独立办理表单，同意时提交',
  })
  @IsOptional()
  @IsObject()
  taskValues?: Record<string, unknown>;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: true,
    description: '仅当前节点可编辑的表单字段',
  })
  @IsOptional()
  @IsObject()
  values?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @Matches(ID_PATTERN, { each: true })
  attachmentIds?: string[];
  @ApiProperty() @Matches(ID_PATTERN) id!: string;
  @ApiProperty({ description: '待办的乐观锁版本号' })
  @IsInt()
  @Min(1)
  version!: number;
  @ApiPropertyOptional({ maxLength: 1000, description: '审批意见（纯文本）' })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}
export class TransferWorkflowBody extends ApproveWorkflowBody {
  @ApiPropertyOptional({ enum: ['sign', 'consult'] })
  @IsOptional()
  @IsIn(['sign', 'consult'])
  collaboration?: 'sign' | 'consult';
  @ApiProperty() @Matches(ID_PATTERN) targetUserId!: string;
}
export class WorkflowInstanceActionBody {
  @ApiProperty() @Matches(ID_PATTERN) id!: string;
  @ApiProperty() @IsInt() @Min(1) version!: number;
  @ApiPropertyOptional({ maxLength: 1000 })
  @IsOptional()
  @IsString()
  @MaxLength(1000)
  comment?: string;
}
export class RewindWorkflowBody extends WorkflowInstanceActionBody {
  @ApiProperty({
    description: '打开详情时的实例版本，id 和 version 对应本人任务',
  })
  @IsInt()
  @Min(1)
  instanceVersion!: number;
  @ApiPropertyOptional({ type: [String], maxItems: 10 })
  @IsOptional()
  @IsArray()
  @ArrayMaxSize(10)
  @ArrayUnique()
  @Matches(ID_PATTERN, { each: true })
  attachmentIds?: string[];
}
export class ResubmitWorkflowBody extends WorkflowInstanceActionBody {
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  values?: Record<string, unknown>;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  })
  @IsOptional()
  @IsObject()
  selections?: Record<string, string[]>;
}
export class SubmissionHistoryBody {
  @ApiProperty({ description: '已获授权的流程实例编号' })
  @Matches(ID_PATTERN)
  id!: string;
  @ApiPropertyOptional({ description: '上一页末尾的实例编号' })
  @IsOptional()
  @Matches(ID_PATTERN)
  before?: string;
}
export class SubmissionSummary {
  @ApiProperty() id!: string;
  @ApiProperty() status!: string;
  @ApiProperty() createdAt!: Date;
}
export class SubmissionHistory {
  @ApiProperty({ type: [SubmissionSummary] }) list!: SubmissionSummary[];
  @ApiProperty() more!: boolean;
}
export class WorkflowDocumentBody {
  @ApiPropertyOptional({
    description: '从本人待办打开时指定，编辑权限只按此待办计算；不传则只读查看',
  })
  @IsOptional()
  @Matches(ID_PATTERN)
  taskId?: string;
  @ApiProperty() @Matches(ID_PATTERN) id!: string;
}
export class FormAttachmentBody extends WorkflowDocumentBody {
  @ApiPropertyOptional({ description: '办理表单记录编号，省略时查看主单' })
  @IsOptional()
  @Matches(ID_PATTERN)
  entryId?: string;
  @ApiProperty() @Matches(/^[a-z][a-zA-Z0-9_]{0,63}$/) field!: string;
  @ApiProperty() @Matches(ID_PATTERN) fileId!: string;
}
export class WorkflowAttachmentBody extends WorkflowDocumentBody {
  @ApiProperty() @Matches(ID_PATTERN) recordId!: string;
  @ApiProperty() @Matches(ID_PATTERN) fileId!: string;
}
export class WorkflowPreviewBody extends WorkflowDocumentBody {
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  @IsOptional()
  @IsObject()
  taskValues?: Record<string, unknown>;
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  values!: Record<string, unknown>;
}
export class WorkflowFormView {
  @ApiPropertyOptional({
    description: '当前办理人无权填写必填项，仍可驳回或转交',
  })
  blocked?: boolean;
  @ApiProperty() id!: string;
  @ApiProperty() definitionId!: string;
  @ApiProperty() name!: string;
  @ApiProperty() code!: string;
  @ApiProperty() revision!: number;
  @ApiProperty({ type: [FormFieldDto] }) fields!: FormFieldDto[];
  @ApiProperty({ type: 'object', additionalProperties: true }) values!: Record<
    string,
    unknown
  >;
  @ApiProperty({
    type: 'object',
    additionalProperties: {
      type: 'string',
      enum: ['editable', 'readonly', 'masked', 'hidden'],
    },
  })
  fieldStates!: Record<string, string>;
}
export class WorkflowProgressBranch {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ type: () => [WorkflowProgressNode] })
  nodes!: WorkflowProgressNode[];
}
export class WorkflowGraphMember {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional() avatar?: string;
}
export class WorkflowProgressNode {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['approve', 'copy', 'condition', 'parallel'] })
  type!: 'approve' | 'copy' | 'condition' | 'parallel';
  @ApiProperty({
    enum: [
      'waiting',
      'pending',
      'approved',
      'cancelled',
      'returned',
      'copied',
      'taken',
    ],
  })
  status!:
    | 'waiting'
    | 'pending'
    | 'approved'
    | 'cancelled'
    | 'returned'
    | 'copied'
    | 'taken';
  @ApiPropertyOptional({
    enum: [
      'users',
      'roles',
      'department_leader',
      'supervisor',
      'self_select',
      'applicant',
    ],
  })
  actorType?: string;
  @ApiPropertyOptional() actorLevel?: number;
  @ApiPropertyOptional({ enum: ['all', 'any', 'sequential'] }) mode?: string;
  @ApiPropertyOptional({ type: [WorkflowGraphMember] })
  members?: WorkflowGraphMember[];
  @ApiPropertyOptional() chosenBranch?: string;
  @ApiPropertyOptional({ type: () => [WorkflowProgressBranch] })
  branches?: WorkflowProgressBranch[];
}
export class TaskFormRecord {
  @ApiProperty() taskId!: string;
  @ApiProperty() round!: number;
  @ApiProperty() nodeName!: string;
  @ApiProperty() actorName!: string;
  @ApiProperty() submittedAt!: string;
  @ApiProperty({ type: WorkflowFormView }) form!: WorkflowFormView;
}
export class WorkflowDocumentResult {
  @ApiPropertyOptional({ description: '本人已办允许收回的截止时间' })
  recallUntil?: Date;
  @ApiPropertyOptional({
    description: '跨并行退回时将重新办理的节点或并行组名称',
  })
  reworkTarget?: string;
  @ApiPropertyOptional() allowCollaboration?: boolean;
  @ApiPropertyOptional({ enum: ['sign', 'consult'] }) collaboration?:
    'sign' | 'consult';
  @ApiPropertyOptional() smartReview?: boolean;
  @ApiPropertyOptional() resumeRejected?: boolean;
  @ApiPropertyOptional({ enum: ['pending', 'recorded'] }) attendanceStatus?:
    'pending' | 'recorded';
  @ApiPropertyOptional() allowTransfer?: boolean;
  @ApiPropertyOptional() requireApproveComment?: boolean;
  @ApiPropertyOptional() requireRejectComment?: boolean;
  @ApiPropertyOptional({ type: WorkflowFormView }) taskForm?: WorkflowFormView;
  @ApiPropertyOptional({ type: [TaskFormRecord] }) taskForms?: TaskFormRecord[];
  @ApiProperty({ type: WorkflowInstance }) instance!: WorkflowInstance;
  @ApiPropertyOptional({ type: WorkflowFormView }) form?: WorkflowFormView;
  @ApiPropertyOptional() businessVersionId?: string;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'string' },
  })
  businessSnapshot?: Record<string, string>;
  @ApiProperty({ type: [WorkflowProgressNode] })
  progress!: WorkflowProgressNode[];
}
