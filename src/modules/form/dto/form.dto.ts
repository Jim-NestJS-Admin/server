import { ReferenceConfig } from './business-reference.dto.js';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
  IsBoolean,
  IsInt,
  IsObject,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateNested,
} from 'class-validator';

export const FORM_TYPES = [
  'input',
  'inputNumber',
  'switch',
  'select',
  'radio',
  'checkbox',
  'datePicker',
  'attachments',
  'detailTable',
  'duration',
] as const;
export const VALUE_TYPES = [
  'string',
  'number',
  'boolean',
  'array',
  'date',
  'duration',
] as const;
export class FormOptionDto {
  @ApiProperty() label!: string;
  @ApiProperty({
    oneOf: [{ type: 'string' }, { type: 'number' }, { type: 'boolean' }],
  })
  value!: string | number | boolean;
}
export class FormValidationDto {
  @ApiPropertyOptional() precision?: number;
  @ApiPropertyOptional() min?: number;
  @ApiPropertyOptional() max?: number;
  @ApiPropertyOptional({ enum: ['email', 'url'] }) format?: 'email' | 'url';
}
export class DetailColumnDto {
  @ApiProperty() field!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: ['text', 'number', 'quantity', 'price'] }) kind!:
    'text' | 'number' | 'quantity' | 'price';
  @ApiProperty() required!: boolean;
}
export class DurationRule {
  @ApiProperty({ enum: ['calendar', 'weekdays', 'hours'] }) mode!:
    'calendar' | 'weekdays' | 'hours';
  @ApiProperty() adjustable!: boolean;
}
export class FormFieldDto {
  @ApiPropertyOptional({ type: DurationRule }) duration?: DurationRule;
  @ApiPropertyOptional({ type: ReferenceConfig }) business?: ReferenceConfig;
  @ApiPropertyOptional({ type: [DetailColumnDto] }) columns?: DetailColumnDto[];

  @ApiPropertyOptional({ enum: ['cms/content'], description: '关联的业务资源' })
  reference?: 'cms/content';
  @ApiPropertyOptional({ description: '保存时由编码规则生成，不接受用户填写' })
  generated?: boolean;
  @ApiPropertyOptional({
    enum: ['upper_alnum', 'lower_slug', 'digits', 'unrestricted'],
  })
  codeCharset?: 'upper_alnum' | 'lower_slug' | 'digits' | 'unrestricted';
  @ApiProperty() field!: string;
  @ApiProperty() title!: string;
  @ApiProperty({ enum: FORM_TYPES }) component!: (typeof FORM_TYPES)[number];
  @ApiProperty({ enum: VALUE_TYPES }) type!: (typeof VALUE_TYPES)[number];
  @ApiProperty() required!: boolean;
  @ApiProperty() visible!: boolean;
  @ApiProperty() multiple!: boolean;
  @ApiProperty() multilingual!: boolean;
  @ApiProperty() queryable!: boolean;
  @ApiProperty({ type: [FormOptionDto] }) options!: FormOptionDto[];
  @ApiProperty({ type: FormValidationDto }) validation!: FormValidationDto;
}
export class FormLinkageDto {
  @ApiProperty() source!: string;
  @ApiProperty({ enum: ['eq', 'ne', 'in'] }) operator!: 'eq' | 'ne' | 'in';
  @ApiProperty({
    description: '与来源字段比较的标量，in 使用标量数组',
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
  value!: unknown;
  @ApiProperty() target!: string;
  @ApiProperty({ enum: ['visible', 'required', 'options'] }) action!:
    'visible' | 'required' | 'options';
  @ApiProperty({
    description: '匹配时应用的布尔值或静态选项数组',
    oneOf: [
      { type: 'boolean' },
      {
        type: 'array',
        items: {
          type: 'object',
          required: ['label', 'value'],
          properties: {
            label: { type: 'string' },
            value: {
              oneOf: [
                { type: 'string' },
                { type: 'number' },
                { type: 'boolean' },
              ],
            },
          },
        },
      },
    ],
  })
  whenTrue!: unknown;
  @ApiProperty({
    description: '不匹配时应用的布尔值或静态选项数组',
    oneOf: [
      { type: 'boolean' },
      {
        type: 'array',
        items: {
          type: 'object',
          required: ['label', 'value'],
          properties: {
            label: { type: 'string' },
            value: {
              oneOf: [
                { type: 'string' },
                { type: 'number' },
                { type: 'boolean' },
              ],
            },
          },
        },
      },
    ],
  })
  whenFalse!: unknown;
}
export class FormDesignerDto {
  @ApiProperty({ enum: [1], description: '安全表单契约版本' })
  schemaVersion!: number;
  @ApiProperty({
    type: 'array',
    items: { type: 'object', additionalProperties: true },
    description: 'FormCreate 规则安全子集，详见 docs/contracts/form.md',
  })
  rule!: Record<string, unknown>[];
  @ApiPropertyOptional({ type: 'object', additionalProperties: true })
  option?: Record<string, unknown>;
  @ApiPropertyOptional({ type: [FormLinkageDto] }) linkages?: FormLinkageDto[];
}
export class FormDefinitionInput {
  @ApiProperty() @IsString() @MaxLength(100) @Matches(/\S/) name!: string;
  @ApiProperty({ type: FormDesignerDto })
  @IsObject()
  designer!: FormDesignerDto;
}
export class CreateFormBody {
  @ApiProperty({ type: FormDefinitionInput })
  @Type(() => FormDefinitionInput)
  @ValidateNested()
  @IsObject()
  data!: FormDefinitionInput;
}
export class ReviseFormBody extends CreateFormBody {
  @ApiProperty({ description: '作为修订来源的固定表单版本编号' })
  @Matches(/^[1-9]\d{0,19}$/)
  definitionId!: string;
  @ApiProperty({ description: '当前最新业务修订号，修订后加1' })
  @IsInt()
  @Min(1)
  @Max(1000000)
  baseRevision!: number;
}
export class ValidateFormBody {
  @ApiProperty({ description: '固定表单版本记录编号' })
  @Matches(/^[1-9]\d{0,19}$/)
  definitionId!: string;
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  data!: Record<string, unknown>;
}
export class FormValidationResult {
  @ApiProperty() definitionId!: string;
  @ApiProperty() revision!: number;
  @ApiProperty({ enum: [true] }) valid!: boolean;
}

export class SetFormVersionArchivedBody {
  @ApiProperty() @Matches(/^[1-9]\d{0,19}$/) id!: string;
  @ApiProperty() @IsInt() @Min(1) version!: number;
  @ApiProperty() @IsBoolean() archived!: boolean;
  @ApiPropertyOptional({
    description: '明确归档唯一可用的最新版，不回退到旧版本',
  })
  @IsOptional()
  @IsBoolean()
  retireCurrent?: boolean;
}
