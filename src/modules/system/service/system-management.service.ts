import { Inject, Injectable, Optional } from '@nestjs/common';
import { TenantQuotaService } from '../../tenant/service/tenant-quota.service.js';
import { TenantDirectorySource } from '../../tenant/service/tenant-directory.source.js';
import type { Type } from '@nestjs/common';
import type { BaseEntity } from '../../../core/crud/base.entity.js';
import { BaseService, type CrudRow } from '../../../core/crud/base.service.js';
import type { CrudTx } from '../../../core/crud/crud.types.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { PermissionRegistry } from '../../../core/permission/permission-registry.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { buttonTitle } from '../../../database/seeds/menus.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { SessionService } from '../../../core/auth/session.service.js';
import {
  PasswordHasher,
  checkPasswordPolicy,
  normalizeUsername,
} from '../../../core/auth/password.js';
import {
  SystemUser,
  SystemOrg,
  SystemRole,
  SystemUserRole,
  SystemMenu,
  SystemUserSupervisor,
} from '../entity/system.entity.js';
import {
  MAX_AVATAR_BYTES,
  SELF_AVATAR_PATH,
  type CreateSystemUser,
  type SystemSelfAccount,
  type UpdateSystemProfile,
} from '../dto/system.dto.js';
import { inspectFile } from '../../file/file.policy.js';
import { validOrganizations } from './organization-policy.js';

const SELF_PROFILE_COLUMNS = ['u.fullName', 'u.email', 'u.phone', 'u.bio'];

/** 公共管理资源的写入仍走BaseService，提交后才失效权限缓存。 */
export abstract class SystemCrudService<
  T extends BaseEntity,
> extends BaseService<T> {
  @Inject(TenantRepositoryFactory)
  protected readonly repos: TenantRepositoryFactory;
  @Inject(PermissionService) protected readonly permissions: PermissionService;
  @Inject(RequestContext) protected readonly context: RequestContext;
  protected override async transaction<R>(
    fn: (tx: CrudTx) => Promise<R>,
  ): Promise<R> {
    const result = await super.transaction(fn);
    await this.permissions.bumpVersion(this.context.current().tenantId);
    return result;
  }
  protected async reference<E extends BaseEntity>(
    entity: Type<E>,
    id: string,
    tx: CrudTx,
  ): Promise<E> {
    const row = await this.repos
      .for(entity)
      .query('r', tx.manager)
      .where('r.id = :id', { id })
      .getOne();
    if (!row) throw crudErrors.badRequest('关联数据不存在或不可使用');
    return row;
  }
  protected async org(id: string, tx: CrudTx): Promise<SystemOrg> {
    const rows = await this.repos
      .for(SystemOrg)
      .query('o', tx.manager)
      .getMany();
    const row = validOrganizations(rows).find((org) => org.id === id);
    if (!row) throw crudErrors.badRequest('组织不存在、已停用或上级组织无效');
    return row;
  }
}

@Injectable()
export class SystemUserService extends BaseService<SystemUser> {
  @Optional()
  @Inject(TenantQuotaService)
  private readonly quota?: TenantQuotaService;
  async selfAccount(): Promise<SystemSelfAccount> {
    return this.accountView(
      await this.getSelf(undefined, SELF_PROFILE_COLUMNS),
    );
  }

  async selfAvatar() {
    const row = await this.getSelf(undefined, ['u.avatarData']);
    if (!row.avatarData || !row.avatarMime) throw crudErrors.notFound();
    return { data: row.avatarData, mime: row.avatarMime };
  }

  async uploadAvatar(version: number, avatarData: Buffer) {
    const { mime: avatarMime } = await inspectFile(avatarData, {
      maxBytes: MAX_AVATAR_BYTES,
      mimeTypes: ['image/jpeg', 'image/png', 'image/webp'],
    });
    return this.updateSelf(version, { avatar: null, avatarData, avatarMime });
  }

  changeAvatar(version: number, avatar: string | null) {
    return this.updateSelf(version, {
      avatar,
      avatarData: null,
      avatarMime: null,
    });
  }

  updateProfile({ version, fullName, ...profile }: UpdateSystemProfile) {
    return this.updateSelf(version, {
      ...profile,
      ...(fullName === undefined ? {} : { fullName }),
    });
  }

  private async getSelf(manager?: CrudTx['manager'], extra: string[] = []) {
    const id = this.context.current().userId;
    const query = this.repos
      .for(SystemUser)
      .query('u', manager)
      .addSelect(['u.accountType', ...extra])
      .where('u.id = :id', { id });
    if (manager) query.setLock('pessimistic_write');
    const row = await query.getOne();
    if (!row?.enabled || row.accountType === 'service')
      throw crudErrors.notFound();
    return row;
  }

  private updateSelf(
    version: number,
    values: Partial<
      Pick<
        SystemUser,
        | 'nickname'
        | 'fullName'
        | 'email'
        | 'phone'
        | 'bio'
        | 'avatar'
        | 'avatarData'
        | 'avatarMime'
      >
    >,
  ) {
    return this.transaction(async (tx) => {
      const row = await this.getSelf(tx.manager, SELF_PROFILE_COLUMNS);
      if (row.version !== version) throw crudErrors.versionConflict();
      const unchanged = Object.entries(values).every(([key, value]) =>
        key === 'avatarData'
          ? value === null && !row.avatarMime
          : Reflect.get(row, key) === value,
      );
      if (unchanged) return this.accountView(row);
      await this.repos.for(SystemUser).update([row.id], values, tx.manager);
      Object.assign(row, values);
      row.version += 1;
      return this.accountView(row);
    });
  }

  private accountView(row: SystemUser): SystemSelfAccount {
    return {
      id: row.id,
      username: row.username,
      nickname: row.nickname,
      fullName: row.fullName ?? null,
      email: row.email ?? null,
      phone: row.phone ?? null,
      bio: row.bio ?? null,
      avatar: row.avatarMime ? SELF_AVATAR_PATH : row.avatar,
      version: row.version,
    };
  }
  @Inject(TenantRepositoryFactory)
  private readonly repos: TenantRepositoryFactory;
  @Inject(SessionService) private readonly sessions: SessionService;
  @Inject(PermissionService) private readonly permissions: PermissionService;
  @Inject(RequestContext) private readonly context: RequestContext;

  private password(password: string, username: string): void {
    const errors = checkPasswordPolicy(password, username);
    if (errors.length)
      throw crudErrors.badRequest('密码不符合要求', [
        { field: 'password', messages: errors },
      ]);
  }
  private async defaultOrg(
    id: string | null | undefined,
    tx: CrudTx,
  ): Promise<void> {
    if (!id) return;
    const orgs = await this.repos
      .for(SystemOrg)
      .query('o', tx.manager)
      .getMany();
    if (!validOrganizations(orgs).some((org) => org.id === id))
      throw crudErrors.badRequest('默认组织不存在或已停用');
  }
  async create(input: CreateSystemUser): Promise<{ id: string }> {
    const username = normalizeUsername(input.username);
    this.password(input.password, username);
    const passwordHash = await PasswordHasher.hash(input.password);
    return this.transaction(async (tx) => {
      await this.quota?.assertCanAddUser(tx.ctx.tenantId, tx.manager);
      await this.defaultOrg(input.defaultOrgId, tx);
      const id = await this.insertRow(tx, {
        username,
        passwordHash,
        nickname: input.nickname,
        enabled: input.enabled ?? true,
        defaultOrgId: input.defaultOrgId ?? null,
        avatar: null,
        locale: 'zh-CN',
      });
      return { id };
    });
  }
  protected override async beforeUpdate(
    changes: Partial<SystemUser>,
    existing: SystemUser,
    tx: CrudTx,
  ): Promise<void> {
    if (existing.id === tx.ctx.userId && changes.enabled === false)
      throw crudErrors.badRequest('不能停用当前登录账号');
    if (
      existing.integrationSource &&
      ['nickname', 'defaultOrgId', 'enabled'].some((key) =>
        Object.hasOwn(changes, key),
      )
    )
      throw crudErrors.badRequest(
        '同步成员的姓名、部门和启用状态请在企业微信维护',
      );
    await this.defaultOrg(changes.defaultOrgId, tx);
  }
  override async update(
    id: string,
    version: number,
    changes: Partial<SystemUser>,
    children?: unknown,
  ): Promise<CrudRow<SystemUser>> {
    const result = await super.update(id, version, changes, children);
    if (changes.enabled !== undefined)
      await Promise.all([
        this.sessions.revokeUser(this.context.current().tenantId, id),
        this.permissions.bumpVersion(this.context.current().tenantId),
      ]);
    return result;
  }
  protected override async beforeDelete(
    rows: SystemUser[],
    tx: CrudTx,
  ): Promise<void> {
    if (rows.some((row) => row.integrationSource))
      throw crudErrors.badRequest('同步员工请在企业微信删除');
    if (rows.some((row) => row.id === tx.ctx.userId))
      throw crudErrors.badRequest('不能删除当前登录账号');
    const ids = rows.map((row) => row.id);
    const assigned = await this.repos
      .for(SystemUserRole)
      .query('g', tx.manager)
      .where('g.userId IN (:...ids)', { ids })
      .getCount();
    const supervisors = await this.repos
      .for(SystemUserSupervisor)
      .query('s', tx.manager)
      .where('s.userId IN (:...ids) OR s.supervisorId IN (:...ids)', { ids })
      .getCount();
    if (assigned || supervisors)
      throw crudErrors.badRequest('请先解除用户的角色分配和上下级关系');
  }
  override async delete(ids: string[]): Promise<{ count: number }> {
    const result = await super.delete(ids);
    const tenantId = this.context.current().tenantId;
    await Promise.all([
      this.permissions.bumpVersion(tenantId),
      ...ids.map((id) => this.sessions.revokeUser(tenantId, id)),
    ]);
    return result;
  }
  async setPassword(
    id: string,
    version: number,
    password: string,
    oldPassword?: string,
  ): Promise<{ id: string }> {
    await this.transaction(async (tx) => {
      const user = await this.select(tx.manager, 'update')
        .addSelect('e.passwordHash')
        .addSelect('e.accountType')
        .andWhere('e.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!user) throw crudErrors.notFound();
      if (user.accountType === 'service')
        throw crudErrors.badRequest('服务账号禁止设置交互登录密码');
      if (user.version !== version) throw crudErrors.versionConflict();
      if (
        oldPassword !== undefined &&
        !(await PasswordHasher.verify(oldPassword, user.passwordHash))
      )
        throw crudErrors.badRequest('原密码不正确');
      this.password(password, user.username);
      await this.repos
        .for(SystemUser)
        .update(
          [id],
          { passwordHash: await PasswordHasher.hash(password) },
          tx.manager,
        );
    });
    await this.sessions.revokeUser(this.context.current().tenantId, id);
    return { id };
  }
}

@Injectable()
export class SystemRoleService extends SystemCrudService<SystemRole> {
  @Inject(PermissionRegistry) private readonly registry: PermissionRegistry;
  private async grantableCodes(tenantId: string) {
    const [current, packageCodes] = await Promise.all([
      this.permissions.permissions(),
      this.permissions.packageCodes(tenantId),
    ]);
    const allowed = new Set(packageCodes);
    return new Set(
      current.codes.filter(
        (code) => allowed.has(code) && this.registry.get(code),
      ),
    );
  }

  async grantablePermissions() {
    const { tenantId } = this.context.current();
    const [codes, menus] = await Promise.all([
      this.grantableCodes(tenantId),
      this.permissions.menusFor(tenantId),
    ]);
    const byId = new Map(
      menus.map((menu, position) => [menu.id, { menu, position }]),
    );
    type MenuPath = { groups: string[]; order: number[] };
    const labels = new Map<string, MenuPath & { label: string }>();
    const resourceGroups = new Map<string, MenuPath>();
    for (const [position, menu] of menus.entries()) {
      if (!menu.permission) continue;
      const groups = menu.type === 'button' ? [] : [menu.title];
      const order = menu.type === 'button' ? [] : [position];
      const visited = new Set([menu.id]);
      let parent = menu.parentId ? byId.get(menu.parentId) : undefined;
      while (parent && !visited.has(parent.menu.id)) {
        groups.unshift(parent.menu.title);
        order.unshift(parent.position);
        visited.add(parent.menu.id);
        parent = parent.menu.parentId
          ? byId.get(parent.menu.parentId)
          : undefined;
      }
      if (!groups.length) continue;
      const code = menu.permission;
      const resource = code.slice(0, code.lastIndexOf(':'));
      if (menu.type === 'page' || !resourceGroups.has(resource))
        resourceGroups.set(resource, { groups, order });
      if (menu.type === 'page' || !labels.has(code))
        labels.set(code, {
          label:
            menu.type === 'button' && menu.title !== code
              ? menu.title
              : buttonTitle(code),
          groups,
          order: [...order, menu.type === 'button' ? position : -1],
        });
    }
    return [...codes]
      .map((code) => {
        const known = labels.get(code);
        if (known) return { code, ...known };
        const resource = code.slice(0, code.lastIndexOf(':'));
        const path = resourceGroups.get(resource);
        return {
          code,
          label: buttonTitle(code),
          groups: path?.groups ?? ['其他权限', resource || code],
          order: [...(path?.order ?? []), Number.MAX_SAFE_INTEGER],
        };
      })
      .sort((a, b) => {
        // 菜单位置从根级逐层比较，与侧栏逐层按排序值遍历一致。
        for (let i = 0; i < Math.min(a.order.length, b.order.length); i++) {
          const difference = a.order[i]! - b.order[i]!;
          if (difference) return difference;
        }
        return a.order.length - b.order.length;
      })
      .map(({ code, label, groups }) => ({ code, label, groups }));
  }

  private async validateRole(
    data: Partial<SystemRole>,
    tx: CrudTx,
  ): Promise<void> {
    if (data.permissions) {
      const allowed = await this.grantableCodes(tx.ctx.tenantId);
      if (data.permissions.some((code) => !allowed.has(code)))
        throw crudErrors.badRequest('权限码不存在或超出当前可授予范围');
    }
    for (const id of data.customOrgIds ?? []) await this.org(id, tx);
    if (data.dataScope === 'custom' && !data.customOrgIds?.length)
      throw crudErrors.badRequest('自定义数据范围至少选择一个组织');
  }
  protected override async beforeAdd(
    data: Partial<SystemRole>,
    tx: CrudTx,
  ): Promise<void> {
    data.enabled ??= true;
    data.customOrgIds ??= [];
    await this.validateRole(data, tx);
  }
  protected override async beforeUpdate(
    data: Partial<SystemRole>,
    row: SystemRole,
    tx: CrudTx,
  ): Promise<void> {
    if (
      row.allPermissions &&
      (data.enabled === false ||
        (data.dataScope !== undefined && data.dataScope !== 'all'))
    )
      throw crudErrors.badRequest('内置超级管理员角色不能停用或缩减数据范围');
    await this.validateRole(Object.assign({}, row, data), tx);
  }
  protected override async beforeDelete(
    rows: SystemRole[],
    tx: CrudTx,
  ): Promise<void> {
    if (rows.some((row) => row.allPermissions))
      throw crudErrors.badRequest('内置超级管理员角色不能删除');
    if (
      await this.repos
        .for(SystemUserRole)
        .query('g', tx.manager)
        .where('g.roleId IN (:...ids)', { ids: rows.map((row) => row.id) })
        .getCount()
    )
      throw crudErrors.badRequest('角色仍在使用，请先解除分配');
  }
}

@Injectable()
export class SystemOrgService extends SystemCrudService<SystemOrg> {
  private async validateTree(
    data: Partial<SystemOrg>,
    row: SystemOrg | undefined,
    tx: CrudTx,
  ): Promise<void> {
    if (data.leaderId) {
      const leader = await this.reference(SystemUser, data.leaderId, tx);
      if (!leader.enabled) throw crudErrors.badRequest('部门负责人已停用');
    }
    // 同一租户的树变更先锁定现有节点，避免并发互相移动形成环。
    const rows = await this.repos
      .for(SystemOrg)
      .query('o', tx.manager)
      .orderBy('o.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
    const parentId =
      data.parentId === undefined ? row?.parentId : data.parentId;
    if (!parentId) return;
    const valid = validOrganizations(rows);
    if (!valid.some((org) => org.id === parentId))
      throw crudErrors.badRequest('上级组织不存在或已停用');
    const map = new Map(rows.map((org) => [org.id, org]));
    const seen = new Set(row ? [row.id] : []);
    let current: SystemOrg | undefined = map.get(parentId);
    while (current) {
      if (seen.has(current.id))
        throw crudErrors.badRequest('组织不能移动到自己或下级组织');
      seen.add(current.id);
      current = current.parentId ? map.get(current.parentId) : undefined;
    }
  }
  protected override async beforeAdd(
    data: Partial<SystemOrg>,
    tx: CrudTx,
  ): Promise<void> {
    await this.validateTree(data, undefined, tx);
  }
  protected override async beforeUpdate(
    data: Partial<SystemOrg>,
    row: SystemOrg,
    tx: CrudTx,
  ): Promise<void> {
    if (
      row.integrationSource &&
      ['name', 'parentId', 'enabled'].some((key) => Object.hasOwn(data, key))
    )
      throw crudErrors.badRequest(
        '同步部门的名称、上下级和启用状态请在企业微信维护',
      );
    await this.validateTree(data, row, tx);
  }
  protected override async beforeDelete(
    rows: SystemOrg[],
    tx: CrudTx,
  ): Promise<void> {
    if (rows.some((row) => row.integrationSource))
      throw crudErrors.badRequest('同步部门请在企业微信删除');
    const ids = rows.map((row) => row.id);
    if (
      await this.repos
        .for(SystemOrg)
        .query('o', tx.manager)
        .where('o.parentId IN (:...ids)', { ids })
        .getCount()
    )
      throw crudErrors.badRequest('组织仍有下级，不能删除');
    if (
      await this.repos
        .for(SystemUserRole)
        .query('g', tx.manager)
        .where('g.scopeOrgId IN (:...ids)', { ids })
        .getCount()
    )
      throw crudErrors.badRequest('组织仍有角色成员，不能删除');
    if (
      await this.repos
        .for(SystemUser)
        .query('u', tx.manager)
        .where('u.defaultOrgId IN (:...ids)', { ids })
        .getCount()
    )
      throw crudErrors.badRequest('组织仍是用户默认组织，不能删除');
  }
}

@Injectable()
export class SystemUserRoleService extends SystemCrudService<SystemUserRole> {
  /** OAuth自动服务身份复用正常角色委派校验；调用方传入应用事务。 */
  async replaceServiceRoles(
    userId: string,
    orgId: string,
    roleIds: string[],
    manager: import('typeorm').EntityManager,
  ) {
    const user = await this.repos
      .for(SystemUser)
      .query('u', manager)
      .addSelect('u.accountType')
      .andWhere('u.id=:id', { id: userId })
      .setLock('pessimistic_write')
      .getOne();
    if (!user?.enabled || user.accountType !== 'service')
      throw crudErrors.badRequest('只能配置有效服务身份');
    const tx: CrudTx = {
      manager,
      ctx: this.crud.context.current(),
      meta: this.meta,
    };
    const old = await this.repos
      .for(SystemUserRole)
      .query('g', manager)
      .andWhere('g.userId=:userId', { userId })
      .setLock('pessimistic_write')
      .getMany();
    await this.repos.for(SystemUserRole).remove(
      old.map((row) => row.id),
      manager,
    );
    const permissions = new Set<string>();
    for (const roleId of [...roleIds].sort()) {
      const value = { userId, roleId, scopeOrgId: orgId };
      await this.validateGrant(value, tx);
      const role = await this.reference(SystemRole, roleId, tx);
      for (const permission of role.permissions) permissions.add(permission);
      await this.repos.for(SystemUserRole).insert(value, manager);
    }
    return [...permissions];
  }
  private async validateGrant(
    data: Partial<SystemUserRole>,
    tx: CrudTx,
  ): Promise<void> {
    const user = await this.reference(SystemUser, data.userId!, tx);
    const role = await this.reference(SystemRole, data.roleId!, tx);
    if (!user.enabled || !role.enabled)
      throw crudErrors.badRequest('用户或角色已停用');
    if (role.allPermissions)
      throw crudErrors.badRequest('内置超级管理员分配只能通过初始化维护');
    if (data.scopeOrgId) await this.org(data.scopeOrgId, tx);
    const current = new Set((await this.permissions.permissions()).codes);
    if (role.permissions.some((code) => !current.has(code)))
      throw crudErrors.badRequest('角色超出当前可授予的权限范围');
    const query = this.repos
      .for(SystemUserRole)
      .query('g', tx.manager)
      .where('g.userId = :user AND g.roleId = :role', {
        user: data.userId,
        role: data.roleId,
      });
    if (data.scopeOrgId)
      query.andWhere('g.scopeOrgId = :scope', { scope: data.scopeOrgId });
    else query.andWhere('g.scopeOrgId IS NULL');
    if (data.id) query.andWhere('g.id <> :id', { id: data.id });
    if (await query.getCount())
      throw crudErrors.badRequest('此组织作用范围内已分配该角色');
  }
  protected override async beforeAdd(
    data: Partial<SystemUserRole>,
    tx: CrudTx,
  ): Promise<void> {
    await this.validateGrant(data, tx);
  }
  protected override async beforeUpdate(
    data: Partial<SystemUserRole>,
    row: SystemUserRole,
    tx: CrudTx,
  ): Promise<void> {
    const role = await this.reference(SystemRole, row.roleId, tx);
    if (role.allPermissions)
      throw crudErrors.badRequest('不能修改内置超级管理员分配');
    await this.validateGrant(Object.assign({}, row, data), tx);
  }
  protected override async beforeDelete(
    rows: SystemUserRole[],
    tx: CrudTx,
  ): Promise<void> {
    for (const row of rows)
      if ((await this.reference(SystemRole, row.roleId, tx)).allPermissions)
        throw crudErrors.badRequest('不能删除内置超级管理员分配');
  }
}

function menuScopeFits(
  parent: Partial<SystemMenu>,
  child: Partial<SystemMenu>,
) {
  return (
    parent.scope === child.scope ||
    (parent.type === 'directory' &&
      parent.path === '/system' &&
      parent.scope === 'tenant' &&
      child.type === 'page' &&
      child.path === '/system/menu' &&
      child.component === 'system/menu' &&
      child.permission === 'system:menu:page' &&
      child.scope === 'platform')
  );
}

@Injectable()
export class SystemMenuService extends SystemCrudService<SystemMenu> {
  @Inject(TenantDirectorySource)
  private readonly directory!: TenantDirectorySource;
  protected override async transaction<R>(
    fn: (tx: CrudTx) => Promise<R>,
  ): Promise<R> {
    const result = await super.transaction(fn);
    await Promise.all(
      (await this.directory.activeTenantIds()).map((id) =>
        this.permissions.bumpVersion(id),
      ),
    );
    return result;
  }
  @Inject(PermissionRegistry) private readonly registry: PermissionRegistry;
  private async validateMenu(
    data: Partial<SystemMenu>,
    tx: CrudTx,
  ): Promise<void> {
    const rows = await this.repos
      .for(SystemMenu)
      .query('m', tx.manager)
      .orderBy('m.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
    const map = new Map(rows.map((row) => [row.id, row]));
    data.scope ??= 'tenant';
    if (
      (data.component === 'system/menu' ||
        data.permission?.startsWith('system:menu:') ||
        data.permission?.startsWith('platform:')) &&
      data.scope !== 'platform'
    )
      throw crudErrors.badRequest('平台接口菜单必须使用平台范围');
    if (data.permission && !this.registry.get(data.permission))
      throw crudErrors.badRequest('菜单权限码未由后端声明');
    if (data.type === 'page' && (!data.component || !data.path))
      throw crudErrors.badRequest('页面菜单必须填写组件和路径');
    if (data.type === 'button' && !data.permission)
      throw crudErrors.badRequest('按钮必须填写权限码');
    if (data.type !== 'button' && !data.path)
      throw crudErrors.badRequest('目录和页面必须填写路径');
    if (
      data.type !== 'button' &&
      rows.some(
        (row) =>
          row.id !== data.id && row.type !== 'button' && row.path === data.path,
      )
    )
      throw crudErrors.badRequest('菜单路径已存在');
    const seen = new Set(data.id ? [data.id] : []);
    let current = data.parentId ? map.get(data.parentId) : undefined;
    if (data.parentId && (!current || current.type === 'button'))
      throw crudErrors.badRequest('上级菜单不存在或为按钮');
    if (current && !menuScopeFits(current, data))
      throw crudErrors.badRequest('菜单范围必须与上级一致');
    if (
      rows.some((row) => row.parentId === data.id && !menuScopeFits(data, row))
    )
      throw crudErrors.badRequest(
        '菜单范围必须与现有下级一致，请先调整下级归属',
      );
    while (current) {
      if (seen.has(current.id))
        throw crudErrors.badRequest('菜单不能挂到自身或下级');
      seen.add(current.id);
      current = current.parentId ? map.get(current.parentId) : undefined;
    }
  }
  protected override async beforeAdd(
    data: Partial<SystemMenu>,
    tx: CrudTx,
  ): Promise<void> {
    await this.validateMenu(data, tx);
  }
  protected override async beforeUpdate(
    data: Partial<SystemMenu>,
    row: SystemMenu,
    tx: CrudTx,
  ): Promise<void> {
    await this.validateMenu(Object.assign({}, row, data), tx);
  }
  protected override async beforeDelete(
    rows: SystemMenu[],
    tx: CrudTx,
  ): Promise<void> {
    if (
      await this.repos
        .for(SystemMenu)
        .query('m', tx.manager)
        .where('m.parentId IN (:...ids)', { ids: rows.map((row) => row.id) })
        .getCount()
    )
      throw crudErrors.badRequest('请先删除下级菜单');
  }
}

@Injectable()
export class SystemSupervisorService extends SystemCrudService<SystemUserSupervisor> {
  private async validateLink(
    data: Partial<SystemUserSupervisor>,
    tx: CrudTx,
  ): Promise<void> {
    await this.reference(SystemUser, data.userId!, tx);
    await this.reference(SystemUser, data.supervisorId!, tx);
    const links = await this.repos
      .for(SystemUserSupervisor)
      .query('s', tx.manager)
      .orderBy('s.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
    if (
      links.some(
        (link) =>
          link.id !== data.id &&
          link.userId === data.userId &&
          link.supervisorId === data.supervisorId,
      )
    )
      throw crudErrors.badRequest('该上下级关系已存在');
    const graph = new Map<string, string[]>();
    for (const link of links.filter((link) => link.id !== data.id))
      graph.set(link.userId, [
        ...(graph.get(link.userId) ?? []),
        link.supervisorId,
      ]);
    const stack = [data.supervisorId!],
      seen = new Set<string>();
    while (stack.length) {
      const id = stack.pop()!;
      if (id === data.userId)
        throw crudErrors.badRequest('上下级关系不能形成环');
      if (seen.has(id)) continue;
      seen.add(id);
      stack.push(...(graph.get(id) ?? []));
    }
  }
  protected override async beforeAdd(
    data: Partial<SystemUserSupervisor>,
    tx: CrudTx,
  ): Promise<void> {
    await this.validateLink(data, tx);
  }
  protected override async beforeUpdate(
    data: Partial<SystemUserSupervisor>,
    row: SystemUserSupervisor,
    tx: CrudTx,
  ): Promise<void> {
    await this.validateLink(Object.assign({}, row, data), tx);
  }
}
