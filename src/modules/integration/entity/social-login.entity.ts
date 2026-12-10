import { Column, Entity, Index } from 'typeorm';
import { BaseEntity } from '../../../core/crud/base.entity.js';

export const socialPlatforms = ['wecom', 'dingtalk', 'feishu'] as const;
export type SocialPlatform = (typeof socialPlatforms)[number];

@Entity('sys_social_login_app')
@Index('uk_social_login_platform', ['tenantId', 'platform', 'activeGuard'], {
  unique: true,
})
export class SocialLoginApp extends BaseEntity {
  @Column({ type: 'varchar', length: 16 }) platform!: SocialPlatform;
  @Column({ type: 'varchar', length: 100 }) companyId!: string;
  @Column({ type: 'varchar', length: 100 }) clientId!: string;
  @Column({ type: 'varchar', length: 255 }) origin!: string;
  @Column({ type: 'boolean', default: false }) enabled!: boolean;
  @Column({ type: 'text', select: false }) secretCipher!: string;
}

@Entity('sys_social_login_link')
@Index(
  'uk_social_login_identity',
  ['tenantId', 'appId', 'externalId', 'activeGuard'],
  { unique: true },
)
@Index(
  'uk_social_login_employee',
  ['tenantId', 'appId', 'userId', 'activeGuard'],
  { unique: true },
)
export class SocialLoginLink extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) appId!: string;
  @Column({ type: 'bigint', unsigned: true }) userId!: string;
  @Column({ type: 'varchar', length: 150, collation: 'utf8mb4_bin' })
  externalId!: string;
}
