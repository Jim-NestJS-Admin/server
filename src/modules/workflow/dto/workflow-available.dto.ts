import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import { FormDefinition } from '../../form/entity/form-definition.entity.js';
import { WorkflowProgressNode } from './workflow-runtime.dto.js';
export class WorkflowAvailableBody {
  @ApiPropertyOptional() @IsOptional() @Matches(/^[1-9]\d{0,19}$/) id?: string;
  @ApiPropertyOptional({ default: '' })
  @IsString()
  @MaxLength(100)
  keyword: string = '';
  @ApiPropertyOptional({ default: 1 })
  @IsInt()
  @Min(1)
  @Max(10000)
  page: number = 1;
  @ApiPropertyOptional({ default: 20 }) @IsInt() @Min(1) @Max(50) size: number =
    20;
  @ApiPropertyOptional({
    type: 'object',
    additionalProperties: { type: 'array', items: { type: 'string' } },
  })
  @IsOptional()
  @IsObject()
  selections?: Record<string, string[]>;
}
export class WorkflowCandidate {
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}
export class WorkflowSelection {
  @ApiPropertyOptional() field?: string;
  @ApiPropertyOptional({ minimum: 2, maximum: 50 }) minApprovals?: number;
  @ApiPropertyOptional({ type: [WorkflowCandidate] })
  candidates?: WorkflowCandidate[];
  @ApiProperty() id!: string;
  @ApiProperty() name!: string;
}
export class WorkflowAvailableRow {
  @ApiProperty() id!: string;
  @ApiPropertyOptional() name?: string;
  @ApiPropertyOptional() category?: string;
  @ApiPropertyOptional() code?: string;
  @ApiPropertyOptional() revision?: number;
  @ApiProperty() formDefinitionId!: string;
  @ApiProperty({ type: [WorkflowSelection] }) selections!: WorkflowSelection[];
  @ApiPropertyOptional({ type: FormDefinition }) form?: FormDefinition;
  @ApiPropertyOptional({ type: [WorkflowProgressNode] })
  progress?: WorkflowProgressNode[];
}
export class WorkflowAvailableResult {
  @ApiProperty({ type: [WorkflowAvailableRow] }) list!: WorkflowAvailableRow[];
  @ApiProperty() total!: number;
}
