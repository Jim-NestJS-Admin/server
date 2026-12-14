import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/index.js';
export type Edition = {
  title: string;
  summary: string;
  body: string;
  seo: Record<string, string>;
  extra: Record<string, unknown>;
  mediaIds: string[];
  translateStatus: string;
};

@Entity('cms_content_type')
@Index('uk_cms_content_type_code', ['tenantId', 'code', 'activeGuard'], {
  unique: true,
})
export class CmsContentType extends BaseEntity {
  @Column({ type: 'varchar', length: 48 }) code!: string;
  @Column({ type: 'varchar', length: 96 }) name!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) formId!:
    string | null;
  @Column({ type: 'varchar', length: 12, default: 'collection' }) mode!:
    'collection' | 'single' | 'menu';
  @Column({ type: 'boolean' }) enabled!: boolean;
}

@Entity('cms_content')
@Index(
  'uk_cms_content_site_id',
  ['tenantId', 'siteId', 'slug', 'activeGuard'],
  { unique: true },
)
@Index('idx_cms_content_channel_id', ['tenantId', 'channelId'])
@Index('idx_cms_content_type_id', ['tenantId', 'typeId'])
export class CmsContent extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) siteId!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) channelId!:
    string | null;
  @Column({ type: 'bigint', unsigned: true }) typeId!: string;
  @Column({ type: 'varchar', length: 120 }) slug!: string;
  @Column({ type: 'int' }) sort!: number;
}

@Entity('cms_content_i18n')
@Index(
  'uk_cms_content_i18n_content_id',
  ['tenantId', 'contentId', 'locale', 'activeGuard'],
  { unique: true },
)
@Index('idx_cms_content_i18n_site_id', ['tenantId', 'siteId', 'locale'])
@Index('idx_cms_content_i18n_status', ['tenantId', 'status', 'publishAt'])
export class CmsContentI18n extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) contentId!: string;
  @Column({ type: 'bigint', unsigned: true }) siteId!: string;
  @Column({ type: 'varchar', length: 64 }) locale!: string;
  @Column({ type: 'varchar', length: 180 }) title!: string;
  @Column({ type: 'varchar', length: 600 }) summary!: string;
  @Column({ type: 'longtext' }) body!: string;
  @Column({ type: 'json' }) seo!: Record<string, string>;
  @Column({ type: 'json' }) extra!: Record<string, unknown>;
  @Column({ type: 'json' }) mediaIds!: string[];
  @Column({ type: 'varchar', length: 20 }) translateStatus!: string;
  @Column({ type: 'boolean', default: false }) fallbackBlocked!: boolean;
  @Column({ type: 'varchar', length: 16 }) status!: string;
  @Column({ type: 'datetime', precision: 3, nullable: true })
  publishAt!: Date | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) reviewId!:
    string | null;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) liveId!:
    string | null;
  @Column({ type: 'bigint', unsigned: true }) draftId!: string;
}

@Entity('cms_content_version')
@Index('idx_cms_content_version_content_id', [
  'tenantId',
  'contentId',
  'locale',
])
export class CmsContentVersion extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) contentId!: string;
  @Column({ type: 'varchar', length: 64 }) locale!: string;
  @Column({ type: 'json' }) snapshot!: Edition;
}

@Entity('cms_media')
@Index(
  'uk_cms_media_site_id',
  ['tenantId', 'siteId', 'fileId', 'activeGuard'],
  { unique: true },
)
export class CmsMedia extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) siteId!: string;
  @Column({ type: 'bigint', unsigned: true }) fileId!: string;
  @Column({ type: 'varchar', length: 160 }) name!: string;
  @Column({ type: 'varchar', length: 64 }) mime!: string;
  @Column({ type: 'int' }) bytes!: number;
  @Column({ type: 'varchar', length: 100 }) folder!: string;
  @Column({ type: 'json' }) alt!: Record<string, string>;
}

@Entity('cms_delivery')
@Index('uk_cms_delivery_site_id', ['tenantId', 'siteId', 'activeGuard'], {
  unique: true,
})
export class CmsDelivery extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) siteId!: string;
  @Column({ type: 'bigint', unsigned: true, nullable: true }) workflowId!:
    string | null;
  @Column({ type: 'varchar', length: 64 }) keyHash!: string;
  @Column({ type: 'varchar', length: 512 }) webhook!: string;
}

@Entity('cms_event')
@Index('idx_cms_event_next_at', ['tenantId', 'nextAt'])
export class CmsEvent extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) siteId!: string;
  @Column({ type: 'varchar', length: 120 }) slug!: string;
  @Column({ type: 'varchar', length: 64 }) locale!: string;
  @Column({ type: 'varchar', length: 16 }) action!: string;
  @Column({ type: 'datetime', precision: 3, nullable: true })
  nextAt!: Date | null;
  @Column({ type: 'int' }) attempts!: number;
}
