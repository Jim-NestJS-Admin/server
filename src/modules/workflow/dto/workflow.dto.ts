import { FormFieldDto } from '../../form/dto/form.dto.js';
import {
  ApiExtraModels,
  ApiProperty,
  ApiPropertyOptional,
  getSchemaPath,
} from '@nestjs/swagger';
import {
  IsInt,
  IsOptional,
  IsIn,
  IsObject,
  IsString,
  Matches,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';

export class WorkflowActor {
  @ApiPropertyOptional({ enum: ['users', 'roles', 'orgs'] }) candidateType?:
    'users' | 'roles' | 'orgs';
  @ApiPropertyOptional({ description: '取主单指定字段的成员编号或组织编号' })
  field?: string;
  @ApiProperty({
    enum: [
      'users',
      'roles',
      'department_leader',
      'supervisor',
      'self_select',
      'applicant',
    ],
  })
  type!:
    | 'users'
    | 'roles'
    | 'department_leader'
    | 'supervisor'
    | 'self_select'
    | 'applicant';
  @ApiPropertyOptional({ type: [String] }) ids?: string[];
  @ApiPropertyOptional({ minimum: 1, maximum: 10 })
  level?: number;
}
export type WorkflowCondition =
  | { logic: 'all' | 'any'; conditions: WorkflowCondition[] }
  | {
      source: 'field' | 'applicant_org' | 'applicant_role';
      field?: string;
      operator: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in';
      value: string | number | boolean | (string | number | boolean)[];
    };
export class WorkflowConditionValue {
  @ApiProperty({ enum: ['field', 'applicant_org', 'applicant_role'] }) source!:
    'field' | 'applicant_org' | 'applicant_role';
  @ApiPropertyOptional() field?: string;
  @ApiProperty({ enum: ['eq', 'ne', 'gt', 'gte', 'lt', 'lte', 'in', 'not_in'] })
  operator!: 'eq' | 'ne' | 'gt' | 'gte' | 'lt' | 'lte' | 'in' | 'not_in';
  @ApiProperty({
    oneOf: [
      { type: 'string' },
      { type: 'number' },
      { type: 'boolean' },
      {
        type: 'array',
        items: {
          oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
        },
      },
    ],
  })
  value!: string | number | boolean | (string | number | boolean)[];
}
const conditionSchema = () => [
  { $ref: getSchemaPath('WorkflowConditionValue') },
  { $ref: getSchemaPath('WorkflowConditionGroup') },
];
export class WorkflowConditionGroup {
  @ApiProperty({ enum: ['all', 'any'] }) logic!: 'all' | 'any';
  @ApiProperty({ type: 'array', items: { oneOf: conditionSchema() } })
  conditions!: WorkflowCondition[];
}
export class WorkflowBranch {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiPropertyOptional({ oneOf: conditionSchema() })
  condition?: WorkflowCondition;
  @ApiPropertyOptional() default?: boolean;
  @ApiProperty({ type: () => [WorkflowNode] }) nodes!: WorkflowNode[];
}
export class WorkflowTimeout {
  @ApiPropertyOptional() advanceMinutes?: number;
  @ApiPropertyOptional() repeatMinutes?: number;
  @ApiPropertyOptional() repeatCount?: number;
  @ApiProperty() minutes!: number;
  @ApiProperty({ enum: ['remind', 'supervisor'] }) action!:
    'remind' | 'supervisor';
}
export class WorkflowNode {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
  @ApiProperty({ enum: ['approve', 'copy', 'condition', 'parallel'] }) type!:
    'approve' | 'copy' | 'condition' | 'parallel';
  @ApiPropertyOptional({ type: WorkflowActor }) actor?: WorkflowActor;
  @ApiPropertyOptional({ minimum: 2, maximum: 50 }) minApprovals?: number;
  @ApiPropertyOptional({ enum: ['sequential', 'all', 'any'] }) mode?:
    'sequential' | 'all' | 'any';
  @ApiPropertyOptional({ enum: ['pass', 'administrator', 'stop'] }) empty?:
    'pass' | 'administrator' | 'stop';
  @ApiPropertyOptional({ description: '办理表单固定版本编号' })
  taskFormId?: string;
  @ApiPropertyOptional({ description: '可查看本轮已提交且有权限的办理表单' })
  reviewForms?: boolean;
  @ApiPropertyOptional() allowTransfer?: boolean;
  @ApiPropertyOptional() allowCollaboration?: boolean;
  @ApiPropertyOptional() allowDelegation?: boolean;
  @ApiPropertyOptional() requireRejectComment?: boolean;
  @ApiPropertyOptional({ type: [String] }) hooks?: string[];
  @ApiPropertyOptional() skipRepeated?: boolean;
  @ApiPropertyOptional({ enum: ['applicant'] }) rejectTo?: 'applicant';
  @ApiPropertyOptional({ type: () => WorkflowTimeout })
  timeout?: WorkflowTimeout;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: {
      type: 'string',
      enum: ['editable', 'readonly', 'masked', 'hidden'],
    },
  })
  fieldPermissions?: Record<
    string,
    'editable' | 'readonly' | 'masked' | 'hidden'
  >;
  @ApiPropertyOptional({
    type: [String],
    uniqueItems: true,
    description: '同意时必须填写的主单可编辑字段',
  })
  requiredFields?: string[];
  @ApiPropertyOptional({ type: () => [WorkflowBranch] })
  branches?: WorkflowBranch[];
}
@ApiExtraModels(
  WorkflowActor,
  WorkflowNode,
  WorkflowBranch,
  WorkflowConditionGroup,
  WorkflowConditionValue,
  WorkflowTimeout,
)
export class WorkflowDesignerDto {
  @ApiPropertyOptional({ description: '末尾嵌入的已发布流程版本编号' })
  subprocessId?: string;
  @ApiPropertyOptional() resumeRejected?: boolean;
  @ApiPropertyOptional({ description: '请假考勤对应的主单日期字段' })
  attendanceDateField?: string;
  @ApiPropertyOptional({
    description: '请假结束日期字段，包含当日，省略时按单日登记',
  })
  attendanceEndDateField?: string;
  @ApiProperty({ enum: [1] }) schemaVersion!: 1;
  @ApiProperty({
    type: () => [WorkflowNode],
    description:
      '安全流程节点树，结构见docs/contracts/workflow.md；不接收BPMN或脚本',
  })
  nodes!: WorkflowNode[];
}
export class WorkflowSource {
  @ApiProperty({ enum: ['cms/content', 'order/test', 'purchasing/supplier'] })
  businessType!: 'cms/content' | 'order/test' | 'purchasing/supplier';
  @ApiProperty({ type: [FormFieldDto] }) fields!: FormFieldDto[];
}
export class WorkflowHookInfo {
  @ApiProperty() key!: string;
  @ApiProperty() title!: string;
  @ApiProperty() titleEn!: string;
  @ApiProperty({ enum: ['beforeApprove', 'afterDecision'] }) phase!:
    'beforeApprove' | 'afterDecision';
}
export class WorkflowHooks {
  @ApiProperty({ type: [WorkflowHookInfo] }) list!: WorkflowHookInfo[];
}
export class WorkflowSources {
  @ApiProperty({ type: [WorkflowSource] }) list!: WorkflowSource[];
}
export class WorkflowDefinitionInput {
  @ApiProperty() @IsString() @MaxLength(100) @Matches(/\S/) name!: string;
  @ApiPropertyOptional({ default: '' })
  @IsString()
  @MaxLength(50)
  category: string = '';
  @ApiPropertyOptional({ default: '' })
  @IsString()
  @MaxLength(500)
  description: string = '';
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ID_PATTERN)
  formDefinitionId?: string;
  @ApiPropertyOptional({
    enum: ['cms/content', 'order/test', 'purchasing/supplier'],
  })
  @IsOptional()
  @IsIn(['cms/content', 'order/test', 'purchasing/supplier'])
  businessType?: 'cms/content' | 'order/test' | 'purchasing/supplier';
  @ApiProperty({ type: WorkflowDesignerDto })
  @IsObject()
  designer!: WorkflowDesignerDto;
}
export class CreateWorkflowBody {
  @ApiProperty({ type: WorkflowDefinitionInput })
  @ValidateNested()
  @Type(() => WorkflowDefinitionInput)
  data!: WorkflowDefinitionInput;
}
export class ReviseWorkflowBody extends CreateWorkflowBody {
  @ApiProperty() @Matches(ID_PATTERN) definitionId!: string;
  @ApiProperty() @IsInt() @Min(1) baseRevision!: number;
}
export class PublishWorkflowBody {
  @ApiProperty() @Matches(ID_PATTERN) id!: string;
  @ApiProperty() @IsInt() @Min(1) version!: number;
}
export class InspectWorkflowBody {
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(ID_PATTERN)
  formDefinitionId?: string;
  @ApiPropertyOptional({
    enum: ['cms/content', 'order/test', 'purchasing/supplier'],
  })
  @IsOptional()
  @IsIn(['cms/content', 'order/test', 'purchasing/supplier'])
  businessType?: 'cms/content' | 'order/test' | 'purchasing/supplier';
  @ApiProperty({ type: WorkflowDesignerDto })
  @IsObject()
  designer!: WorkflowDesignerDto;
}
export class WorkflowInspection {
  @ApiProperty({ type: WorkflowDesignerDto }) designer!: WorkflowDesignerDto;
  @ApiProperty() nodeCount!: number;
  @ApiProperty({ description: '仅由服务端生成的BPMN模板，执行需T38运行时服务' })
  bpmn!: string;
  @ApiProperty() digest!: string;
}
