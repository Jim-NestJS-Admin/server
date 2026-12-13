import { ApiProperty } from '@nestjs/swagger';
import {
  ArrayMaxSize,
  ArrayNotEmpty,
  IsArray,
  IsOptional,
  IsString,
  Matches,
  MaxLength,
} from 'class-validator';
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

  @CrudField({ label: '站点时区', form: { required: true } })
  @IsString()
  @MaxLength(64)
  @Column({ type: 'varchar', length: 64 })
  timezone!: string;
}
