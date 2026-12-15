import { Column, Entity, Index } from 'typeorm';
import { BaseEntity, CrudField } from '../../../core/crud/index.js';
import { FieldPerm } from '../../../core/field-perm/field-perm.decorator.js';

@Entity('member_account')
@Index('idx_member_page', ['tenantId', 'deletedAt', 'createdAt', 'id'])
@Index('idx_member_source', ['tenantId', 'source', 'createdAt', 'id'])
@Index('idx_member_status', ['tenantId', 'enabled', 'createdAt', 'id'])
export class MemberAccount extends BaseEntity {
  @CrudField({ edit: 'none', label: '昵称' })
  @Column({ length: 64 })
  nickname!: string;
  @FieldPerm({ configurable: false })
  @CrudField({ edit: 'none', label: '手机号' })
  @Column({ length: 32 })
  phoneMask!: string;
  @CrudField({ edit: 'none', label: '注册入口' })
  @Column({ length: 40 })
  source!: string;
  @CrudField({ edit: 'none', label: '语言' })
  @Column({ length: 32 })
  locale!: string;
  @CrudField({ edit: 'none', label: '微信绑定' })
  @Column({ default: false })
  wechat!: boolean;
  @CrudField({ edit: 'none', label: '状态' })
  @Column({ default: true })
  enabled!: boolean;
  @CrudField({ edit: 'none', label: '最近登录' })
  @Column({ type: 'datetime', precision: 3 })
  lastLogin!: Date;
  @Column({ default: 1 }) epoch!: number;
}
@Entity('member_identity')
@Index('uk_member_identity', ['tenantId', 'issuer', 'digest', 'activeGuard'], {
  unique: true,
})
@Index(
  'uk_member_binding',
  ['tenantId', 'accountId', 'issuer', 'activeGuard'],
  { unique: true },
)
export class MemberIdentity extends BaseEntity {
  @Column({ type: 'bigint', unsigned: true }) accountId!: string;
  @Column({ length: 80 }) issuer!: string;
  @Column({ length: 64 }) digest!: string;
  @FieldPerm({ configurable: false })
  @Column({ type: 'text' })
  encrypted!: string;
}

@Entity('member_client')
@Index('uk_member_client', ['tenantId', 'code', 'activeGuard'], {
  unique: true,
})
export class MemberClient extends BaseEntity {
  @CrudField({ edit: 'none', label: '入口编码' })
  @Column({ length: 40 })
  code!: string;
  @CrudField({ edit: 'none', label: '入口名称' })
  @Column({ length: 64 })
  name!: string;
  @CrudField({ edit: 'none', label: '客户端' })
  @Column({ length: 12 })
  channel!: string;
  @CrudField({ edit: 'none', label: '站点' })
  @Column({ type: 'bigint', unsigned: true, nullable: true })
  siteId!: string | null;
  @CrudField({ edit: 'none', label: '网站来源' })
  @Column({ length: 260 })
  origin!: string;
  @CrudField({ edit: 'none', label: '允许注册' })
  @Column({ default: false })
  signup!: boolean;
  @CrudField({ edit: 'none', label: '微信应用' })
  @Column({ length: 64 })
  appId!: string;
  @CrudField({ edit: 'none', label: '状态' })
  @Column({ default: false })
  enabled!: boolean;
  @FieldPerm({ configurable: false })
  @Column({ type: 'text' })
  ciphertext!: string;
}
