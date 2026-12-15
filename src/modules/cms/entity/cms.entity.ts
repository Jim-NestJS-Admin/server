import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsBoolean,
  ValidateIf,
  IsIn,
  IsInt,
  Min,
  Max,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
import { ID_PATTERN } from '../../../core/crud/crud.dto.js';
import { Column, Entity, Index } from 'typeorm';
import { BaseEntity, CrudField } from '../../../core/crud/index.js';

@Entity('cms_locale')
@Index('uk_cms_locale_code', ['tenantId', 'code', 'activeGuard'], {
  unique: true,
})
export class CmsLocale extends BaseEntity {
  @CrudField({ label: '语言代码', edit: 'add', form: { required: true } })
  @IsString()
  @MaxLength(64)
  @Column({ type: 'varchar', length: 64 })
  code!: string;

  @CrudField({ label: '语言名称', form: { required: true } })
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @CrudField({ label: '回退语言', nullable: true })
  @ApiProperty({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(64)
  @Column({ type: 'varchar', length: 64, nullable: true })
  fallback!: string | null;
}

@Entity('cms_site')
@Index('uk_cms_site_code', ['tenantId', 'code', 'activeGuard'], {
  unique: true,
})
export class CmsSite extends BaseEntity {
  @CrudField({ label: '站点编码', edit: 'add', form: { required: true } })
  @IsString()
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,31}$/)
  @Column({ type: 'varchar', length: 32 })
  code!: string;

  @CrudField({ label: '站点名称', form: { required: true } })
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @CrudField({ label: '绑定域名', form: { required: true } })
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(253, { each: true })
  @Column({ type: 'json' })
  domains!: string[];

  @CrudField({ label: '支持语言', form: { required: true } })
  @ApiProperty({ type: [String] })
  @IsArray()
  @ArrayNotEmpty()
  @ArrayMaxSize(100)
  @IsString({ each: true })
  @MaxLength(64, { each: true })
  @Column({ type: 'json' })
  locales!: string[];

  @CrudField({ label: '默认语言', form: { required: true } })
  @IsString()
  @MaxLength(64)
  @Column({ type: 'varchar', length: 64 })
  defaultLocale!: string;

  @CrudField({ label: '缺译时显示默认语言', form: { component: 'switch' } })
  @ValidateIf((_o, v) => v !== undefined)
  @IsBoolean()
  @Column({ type: 'boolean', default: false })
  fallbackToDefault!: boolean;

  @CrudField({ label: '站点时区', form: { required: true } })
  @IsString()
  @MaxLength(64)
  @Column({ type: 'varchar', length: 64 })
  timezone!: string;
}

const types = ['list', 'page', 'external'] as const;

@Entity('cms_channel')
@Index('uk_cms_channel_slug', ['tenantId', 'siteId', 'slug', 'activeGuard'], {
  unique: true,
})
@Index('idx_cms_channel_tree', [
  'tenantId',
  'siteId',
  'deletedAt',
  'sort',
  'id',
])
@Index('idx_cms_channel_parent', ['tenantId', 'parentId', 'deletedAt'])
export class CmsChannel extends BaseEntity {
  @CrudField({ label: '栏目名称', form: { required: true } })
  @IsString()
  @Matches(/\S/)
  @MaxLength(100)
  @Column({ type: 'varchar', length: 100 })
  name!: string;

  @CrudField({
    label: '所属站点',
    edit: 'add',
    form: { required: true },
    list: false,
  })
  @Matches(ID_PATTERN)
  @Column({ type: 'bigint', unsigned: true })
  siteId!: string;

  @CrudField({ label: '上级栏目', nullable: true })
  @ApiProperty({ type: String, nullable: true })
  @IsOptional()
  @Matches(ID_PATTERN)
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  parentId!: string | null;

  @CrudField({ label: '栏目类型', form: { required: true } })
  @ApiProperty({ enum: types })
  @IsIn(types)
  @Column({ type: 'varchar', length: 16 })
  type!: (typeof types)[number];

  @CrudField({ label: '路径标识', form: { required: true } })
  @Matches(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,99}$/)
  @Column({ type: 'varchar', length: 100 })
  slug!: string;

  @CrudField({ label: '外链地址', nullable: true, list: false })
  @ApiProperty({ type: String, nullable: true })
  @IsOptional()
  @IsString()
  @MaxLength(2048)
  @Column({ type: 'varchar', length: 2048, nullable: true })
  linkUrl!: string | null;

  @CrudField({
    label: '排序',
    list: { sortable: true },
    form: { component: 'number' },
  })
  @IsInt()
  @Min(0)
  @Max(1000000)
  @Column({ type: 'int', default: 0 })
  sort!: number;
}
