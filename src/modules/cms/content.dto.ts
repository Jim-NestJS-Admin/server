import { Type } from 'class-transformer';

import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
  ValidateNested,
  ArrayMaxSize,
  ArrayUnique,
  IsBoolean,
  IsIn,
  IsInt,
  IsObject,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
  ValidateIf,
  IsArray,
  IsISO8601,
} from 'class-validator';
import { ID_PATTERN } from '../../core/crud/crud.dto.js';
import { FormDesignerDto, FormFieldDto } from '../form/dto/form.dto.js';
export class CmsSiteQuery {
  @ApiProperty({}) @Matches(ID_PATTERN) siteId!: string;
}
export class CmsContentQuery extends CmsSiteQuery {
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsInt()
  @Min(1)
  @Max(100)
  size?: number;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  typeId?: string;
  @ApiPropertyOptional({ enum: ['missing', 'stale', 'published'] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsIn(['missing', 'stale', 'published'])
  filter?: 'missing' | 'stale' | 'published';
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  page?: number;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @MaxLength(100)
  keyword?: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  channelId?: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsString()
  @MaxLength(64)
  locale?: string;
}
export class CmsTypeSave {
  @ApiPropertyOptional({ enum: ['collection', 'single'] })
  @ValidateIf((_o, v) => v !== undefined)
  @IsIn(['collection', 'single'])
  mode?: 'collection' | 'single';
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  id?: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  version?: number;
  @ApiProperty({}) @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/) code!: string;
  @ApiProperty({}) @IsString() @MaxLength(96) name!: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  formId?: string;
  @ApiProperty({}) @IsBoolean() enabled!: boolean;
}
export class CmsMediaSave extends CmsSiteQuery {
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  id?: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsInt()
  @Min(0)
  @Max(2147483647)
  version?: number;
  @ApiProperty({}) @Matches(ID_PATTERN) fileId!: string;
  @ApiProperty({}) @IsString() @MaxLength(160) name!: string;
  @ApiProperty({}) @IsString() @MaxLength(100) folder!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  @IsObject()
  alt!: Record<string, string>;
}
export class CmsDeliverySave extends CmsSiteQuery {
  @ApiProperty({}) @IsInt() @Min(0) @Max(2147483647) version!: number;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  workflowId?: string;
  @ApiProperty({}) @IsString() @MaxLength(512) webhook!: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(/^(?:[a-f0-9]{64})?$/)
  keyHash?: string;
}
export class CmsDraftSave extends CmsSiteQuery {
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  contentId?: string;
  @ApiProperty({}) @IsInt() @Min(0) @Max(2147483647) version!: number;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  channelId?: string;
  @ApiProperty({}) @Matches(ID_PATTERN) typeId!: string;
  @ApiProperty({}) @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/) slug!: string;
  @ApiProperty({}) @IsInt() @Min(0) @Max(2147483647) sort!: number;
  @ApiProperty({}) @IsString() @MaxLength(64) locale!: string;
  @ApiProperty({}) @IsString() @MaxLength(180) title!: string;
  @ApiProperty({}) @IsString() @MaxLength(600) summary!: string;
  @ApiProperty({}) @IsString() @MaxLength(100000) body!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  @IsObject()
  seo!: Record<string, string>;
  @ApiProperty({ type: 'object', additionalProperties: true })
  @IsObject()
  extra!: Record<string, unknown>;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(24)
  @Matches(ID_PATTERN, { each: true })
  mediaIds!: string[];
  @ApiProperty({ enum: ['pending', 'reviewed'] })
  @IsIn(['pending', 'reviewed'])
  translateStatus!: 'pending' | 'reviewed';
}
export class CmsEditionQuery extends CmsSiteQuery {
  @ApiProperty({}) @Matches(ID_PATTERN) contentId!: string;
  @ApiProperty({}) @IsString() @MaxLength(64) locale!: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  versionId?: string;
}
export class CmsAction extends CmsSiteQuery {
  @ApiProperty({}) @Matches(ID_PATTERN) contentId!: string;
  @ApiProperty({}) @IsString() @MaxLength(64) locale!: string;
  @ApiProperty({}) @IsInt() @Min(0) @Max(2147483647) version!: number;
  @ApiProperty({ enum: ['publish', 'offline', 'restore'] })
  @IsIn(['publish', 'offline', 'restore'])
  action!: 'publish' | 'offline' | 'restore';
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @IsISO8601({ strict: true })
  @Matches(/Z$/)
  publishAt?: string;
  @ApiPropertyOptional({})
  @ValidateIf((_o, v) => v !== undefined)
  @Matches(ID_PATTERN)
  versionId?: string;
}
export class CmsResult {
  @ApiProperty({}) id!: string;
}
export class CmsTypeItem {
  @ApiProperty({ enum: ['collection', 'single'] }) mode!:
    'collection' | 'single';
  @ApiProperty({}) id!: string;
  @ApiProperty({}) version!: number;
  @ApiProperty({}) code!: string;
  @ApiProperty({}) name!: string;
  @ApiPropertyOptional({}) formId?: string;
  @ApiProperty({}) enabled!: boolean;
}
export class CmsMediaItem {
  @ApiProperty({}) id!: string;
  @ApiProperty({}) version!: number;
  @ApiProperty({}) fileId!: string;
  @ApiProperty({}) name!: string;
  @ApiProperty({}) mime!: string;
  @ApiProperty({}) bytes!: number;
  @ApiProperty({}) folder!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  alt!: Record<string, string>;
}
export class CmsConfig {
  @ApiProperty({}) version!: number;
  @ApiPropertyOptional({}) workflowId?: string;
  @ApiProperty({}) webhook!: string;
  @ApiProperty({}) hasKey!: boolean;
  @ApiProperty({}) tenantId!: string;
}
export class CmsLibrary {
  @ApiProperty({ type: [CmsTypeItem] }) types!: CmsTypeItem[];
  @ApiProperty({ type: [CmsMediaItem] }) media!: CmsMediaItem[];
  @ApiProperty({}) mediaTotal!: number;
}
export class CmsVersionQuery {
  @ApiProperty() @Matches(ID_PATTERN) versionId!: string;
}
export class CmsTranslation {
  @ApiPropertyOptional() draftId?: string;
  @ApiProperty({}) locale!: string;
  @ApiProperty({}) title!: string;
  @ApiProperty({}) status!: string;
  @ApiProperty({}) translateStatus!: string;
  @ApiProperty({}) version!: number;
  @ApiProperty({}) online!: boolean;
  @ApiPropertyOptional({}) publishAt?: string;
  @ApiPropertyOptional({}) reviewId?: string;
}
export class CmsEntry {
  @ApiProperty({}) id!: string;
  @ApiPropertyOptional({}) channelId?: string;
  @ApiProperty({}) typeId!: string;
  @ApiProperty({}) slug!: string;
  @ApiProperty({}) sort!: number;
  @ApiProperty({ type: [CmsTranslation] }) editions!: CmsTranslation[];
}
export class CmsPage {
  @ApiProperty({ type: [CmsEntry] }) list!: CmsEntry[];
  @ApiProperty({}) total!: number;
}
export class CmsRevision {
  @ApiProperty({}) id!: string;
  @ApiProperty({}) createdAt!: string;
  @ApiPropertyOptional({}) createdBy?: string;
}
export class CmsEdition {
  @ApiProperty({}) title!: string;
  @ApiProperty({}) summary!: string;
  @ApiProperty({}) body!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  seo!: Record<string, string>;
  @ApiProperty({ type: 'object', additionalProperties: true }) extra!: Record<
    string,
    unknown
  >;
  @ApiProperty({ type: [String] }) mediaIds!: string[];
  @ApiProperty({}) translateStatus!: string;
}
export class CmsDetail extends CmsEdition {
  @ApiProperty({ type: [CmsRevision] }) history!: CmsRevision[];
  @ApiProperty({}) version!: number;
  @ApiPropertyOptional({}) draftId?: string;
  @ApiProperty({ type: [CmsMediaItem] }) media!: CmsMediaItem[];
}
export class CmsReference extends CmsEdition {
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  extraLabels!: Record<string, string>;
  @ApiProperty() versionId!: string;
  @ApiProperty() siteId!: string;
  @ApiProperty() siteName!: string;
  @ApiProperty() contentId!: string;
  @ApiProperty() slug!: string;
  @ApiProperty() locale!: string;
  @ApiProperty() current!: boolean;
  @ApiProperty() createdAt!: string;
  @ApiProperty({ type: [CmsMediaItem] }) media!: CmsMediaItem[];
}
export class CmsSchema {
  @ApiProperty({ type: [FormFieldDto] }) fields!: FormFieldDto[];
  @ApiPropertyOptional({ type: FormDesignerDto }) designer?: FormDesignerDto;
}
export class CmsMenuNode {
  @ApiProperty({}) @Matches(/^[\w-]{1,48}$/) id!: string;
  @ApiProperty({}) @Matches(/^[\w-]{0,48}$/) parent!: string;
  @ApiProperty({ enum: ['group', 'path', 'external', 'content'] })
  @IsIn(['group', 'path', 'external', 'content'])
  kind!: 'group' | 'path' | 'external' | 'content';
  @ApiProperty({}) @IsString() @MaxLength(1024) target!: string;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  @IsObject()
  labels!: Record<string, string>;
  @ApiProperty({ type: 'object', additionalProperties: { type: 'string' } })
  @IsObject()
  links!: Record<string, string>;
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayUnique()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  hidden!: string[];
}
export class CmsMenuQuery extends CmsSiteQuery {
  @ApiProperty({ enum: ['header', 'footer'] })
  @IsIn(['header', 'footer'])
  slot!: 'header' | 'footer';
}
export class CmsMenuSave extends CmsMenuQuery {
  @ApiProperty({}) @IsInt() @Min(0) version!: number;
  @ApiProperty({ type: [CmsMenuNode] })
  @IsArray()
  @ArrayMaxSize(100)
  @ValidateNested({ each: true })
  @Type(() => CmsMenuNode)
  items!: CmsMenuNode[];
}
export class CmsMenuView extends CmsMenuSave {
  @ApiPropertyOptional({}) contentId?: string;
  @ApiProperty({}) locale!: string;
  @ApiPropertyOptional({ type: CmsTranslation }) translation?: CmsTranslation;
}
