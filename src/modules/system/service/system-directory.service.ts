import { activeMenus } from './active-menus.js';
import { Injectable } from '@nestjs/common';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import {
  SystemMenu,
  SystemOrg,
  SystemRole,
  SystemUser,
  SystemUserRole,
  SystemUserSupervisor,
} from '../entity/system.entity.js';
import type { AuthOrg } from '../../../core/auth/auth-user.store.js';
import type { RoleGrant } from '../../../core/permission/permission-source.js';
import type { EntityManager } from 'typeorm';
import type { Type } from '@nestjs/common';
import type { BaseEntity } from '../../../core/crud/base.entity.js';
import { validOrganizations } from './organization-policy.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';

/** 认证和权限只读数据来源，不向外开放用户、角色写接口。 */
@Injectable()
export class SystemDirectory {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly context: RequestContext,
  ) {}

  private check(tenantId: string): void {
    if (this.context.current().tenantId !== tenantId)
      throw new Error('身份与租户上下文不一致');
  }

  /** 审批目录仅开放同租户启用对象的编号/显示名，分页搜索不泄露账号隐私。 */
  async workflowOrganizations() {
    return (await this.orgs(this.context.current().tenantId)).map((org) => ({
      id: org.id,
      label: org.name,
      parentId: org.parentId,
    }));
  }

  async workflowChoices(
    kind: 'users' | 'roles' | 'orgs',
    keyword: string,
    page: number,
    size: number,
    ids?: string[],
    orgId?: string,
    includeChildren = false,
  ) {
    if (kind === 'orgs') {
      const rows = (await this.orgs(this.context.current().tenantId)).filter(
        (row) =>
          (!ids || ids.includes(row.id)) &&
          row.name.toLowerCase().includes(keyword.toLowerCase()),
      );
      return {
        list: rows
          .slice((page - 1) * size, page * size)
          .map((row) => ({ id: row.id, label: row.name })),
        total: rows.length,
      };
    }
    if (kind === 'users') {
      const query = this.repos
        .for(SystemUser)
        .query('u')
        .select(['u.id', 'u.nickname', 'u.avatar'])
        .andWhere('u.enabled = :enabled', { enabled: true });
      if (keyword)
        query.andWhere('u.nickname LIKE :keyword', { keyword: `%${keyword}%` });
      if (orgId) {
        const orgs = await this.workflowOrganizations();
        if (!orgs.some((org) => org.id === orgId))
          return { list: [], total: 0 };
        const orgIds = new Set([orgId]);
        if (includeChildren) {
          const children = new Map<string, string[]>();
          for (const org of orgs) {
            if (org.parentId)
              children.set(org.parentId, [
                ...(children.get(org.parentId) ?? []),
                org.id,
              ]);
          }
          const pending = [orgId];
          while (pending.length) {
            for (const child of children.get(pending.pop()!) ?? []) {
              if (orgIds.has(child)) continue;
              orgIds.add(child);
              pending.push(child);
            }
          }
        }
        // 成员可按默认组织或有效的组织角色找到。全局角色不代表归属所有组织。
        const roles = this.repos
          .for(SystemRole)
          .query('member_role')
          .select('member_role.id')
          .where('member_role.enabled = :memberRoleEnabled', {
            memberRoleEnabled: true,
          });
        const memberships = this.repos
          .for(SystemUserRole)
          .query('member_grant')
          .select('member_grant.userId')
          .where('member_grant.scopeOrgId IN (:...memberOrgIds)', {
            memberOrgIds: [...orgIds],
          })
          .andWhere(`member_grant.roleId IN (${roles.getQuery()})`)
          .setParameters(roles.getParameters());
        query
          .andWhere(
            `(u.defaultOrgId IN (:...memberOrgIds) OR u.id IN (${memberships.getQuery()}))`,
          )
          .setParameters(memberships.getParameters());
      }
      if (ids) {
        if (!ids.length) return { list: [], total: 0 };
        query.andWhere('u.id IN (:...ids)', { ids });
      }
      const [rows, total] = await query
        .orderBy('u.id', 'ASC')
        .skip((page - 1) * size)
        .take(size)
        .getManyAndCount();
      return {
        list: rows.map((row) => ({
          id: row.id,
          label: row.nickname || `成员 ${row.id}`,
          ...(row.avatar ? { avatar: row.avatar } : {}),
        })),
        total,
      };
    }
    const query = this.repos
      .for(SystemRole)
      .query('r')
      .select(['r.id', 'r.name'])
      .andWhere('r.enabled = :enabled', { enabled: true });
    if (keyword)
      query.andWhere('r.name LIKE :keyword', { keyword: `%${keyword}%` });
    if (ids) {
      if (!ids.length) return { list: [], total: 0 };
      query.andWhere('r.id IN (:...ids)', { ids });
    }
    const [rows, total] = await query
      .orderBy('r.id', 'ASC')
      .skip((page - 1) * size)
      .take(size)
      .getManyAndCount();
    return {
      list: rows.map((row) => ({ id: row.id, label: row.name })),
      total,
    };
  }

  async assertIntegrationTargets(
    orgId: string,
    roleId: string | null,
    manager: EntityManager,
  ) {
    const org = await this.repos
      .for(SystemOrg)
      .query('o', manager)
      .andWhere('o.id = :id AND o.enabled = :enabled', {
        id: orgId,
        enabled: true,
      })
      .getOne();
    if (!org) throw crudErrors.badRequest('同步挂载组织无效');
    if (roleId) {
      const role = await this.repos
        .for(SystemRole)
        .query('r', manager)
        .andWhere(
          'r.id = :id AND r.enabled = :enabled AND r.allPermissions = :superAdmin',
          { id: roleId, enabled: true, superAdmin: false },
        )
        .getOne();
      if (!role) throw crudErrors.badRequest('默认角色无效或为超级管理员');
    }
  }

  async notificationIdentity(userId: string) {
    const user = await this.repos
      .for(SystemUser)
      .query('u')
      .andWhere('u.id = :userId AND u.enabled = :enabled', {
        userId,
        enabled: true,
      })
      .getOne();
    return user ? { userId: user.id, orgId: user.defaultOrgId } : null;
  }

  async workflowIdentity(
    userId: string,
    orgId: string | null,
    manager: EntityManager,
  ) {
    const user = await this.repos
      .for(SystemUser)
      .query('u', manager)
      .andWhere('u.id = :userId AND u.enabled = :enabled', {
        userId,
        enabled: true,
      })
      .setLock('pessimistic_read')
      .getOne();
    if (!user) return null;
    const orgs = validOrganizations(
      await this.repos
        .for(SystemOrg)
        .query('o', manager)
        .setLock('pessimistic_read')
        .getMany(),
    );
    if (orgId && !orgs.some((o) => o.id === orgId)) return null;
    const assignments = await this.repos
      .for(SystemUserRole)
      .query('g', manager)
      .andWhere(
        'g.userId = :userId AND (g.scopeOrgId IS NULL OR g.scopeOrgId = :orgId)',
        { userId, orgId },
      )
      .setLock('pessimistic_read')
      .getMany();
    const roleIds = assignments.map((g) => g.roleId);
    const roles = roleIds.length
      ? await this.repos
          .for(SystemRole)
          .query('r', manager)
          .andWhere('r.id IN (:...roleIds) AND r.enabled = :enabled', {
            roleIds,
            enabled: true,
          })
          .setLock('pessimistic_read')
          .getMany()
      : [];
    return {
      userId,
      orgId,
      roleIds: roles.map((r) => r.id),
      administrator: roles.some((r) => r.allPermissions),
    };
  }

  async workflowActors(
    type: 'roles' | 'supervisor' | 'department_leader' | 'administrator',
    applicantId: string,
    orgId: string | null,
    ids: string[],
    level: number,
    manager: EntityManager,
  ): Promise<string[]> {
    let candidates: string[] = [];
    if (type === 'department_leader') {
      // 默认组织只用于解析部门负责人，不改变当前组织或授权范围。
      const departmentId =
        orgId ??
        (
          await this.repos
            .for(SystemUser)
            .query('u', manager)
            .andWhere('u.id = :applicantId AND u.enabled = :enabled', {
              applicantId,
              enabled: true,
            })
            .setLock('pessimistic_read')
            .getOne()
        )?.defaultOrgId;
      const orgs = validOrganizations(
        await this.repos
          .for(SystemOrg)
          .query('o', manager)
          .setLock('pessimistic_read')
          .getMany(),
      );
      let org = orgs.find((o) => o.id === departmentId);
      for (let n = 1; n < level && org; n++)
        org = orgs.find((o) => o.id === org!.parentId);
      candidates = org?.leaderId ? [org.leaderId] : [];
    } else if (type === 'supervisor') {
      candidates = [applicantId];
      const visited = new Set(candidates);
      for (let n = 0; n < level && candidates.length; n++) {
        const rows = await this.repos
          .for(SystemUserSupervisor)
          .query('s', manager)
          .andWhere('s.userId IN (:...ids)', { ids: candidates })
          .orderBy('s.id', 'ASC')
          .setLock('pessimistic_read')
          .getMany();
        candidates = [...new Set(rows.map((r) => r.supervisorId))].filter(
          (id) => !visited.has(id),
        );
        if (candidates.length > 50)
          throw crudErrors.badRequest('上级关系超过50人限制，请联系管理员调整');
        for (const id of candidates) visited.add(id);
      }
    } else {
      const query = this.repos
        .for(SystemRole)
        .query('r', manager)
        .andWhere('r.enabled = :enabled', { enabled: true });
      if (type === 'roles') {
        if (!ids.length) return [];
        query.andWhere('r.id IN (:...ids)', { ids });
      } else query.andWhere('r.allPermissions = :all', { all: true });
      const roles = await query.setLock('pessimistic_read').getMany();
      if (!roles.length) return [];
      const grants = await this.repos
        .for(SystemUserRole)
        .query('g', manager)
        .andWhere(
          'g.roleId IN (:...ids) AND (g.scopeOrgId IS NULL OR g.scopeOrgId = :orgId)',
          { ids: roles.map((r) => r.id), orgId },
        )
        .orderBy('g.id', 'ASC')
        .setLock('pessimistic_read')
        .getMany();
      candidates = [...new Set(grants.map((g) => g.userId))];
      if (candidates.length > 50 && type === 'roles')
        throw crudErrors.badRequest('角色审批人超过50人限制，请拆分审批角色');
    }
    const enabled = await this.workflowEnabledUsers(candidates, manager);
    return type === 'administrator' ? enabled.slice(0, 1) : enabled;
  }

  /** 运行期只返回仍启用的同租户成员编号，不泄露账号资料。 */
  // 认领和交接不能把任务交给在申请组织已无办理权限的人。
  async workflowReviewers(
    ids: string[],
    orgId: string | null,
    manager: EntityManager,
  ) {
    const enabled = await this.workflowEnabledUsers(ids, manager);
    if (!enabled.length) return [];
    const grants = await this.repos
      .for(SystemUserRole)
      .query('g', manager)
      .andWhere(
        'g.userId IN (:...ids) AND (g.scopeOrgId IS NULL OR g.scopeOrgId = :orgId)',
        { ids: enabled, orgId },
      )
      .setLock('pessimistic_read')
      .getMany();
    if (!grants.length) return [];
    const roles = await this.repos
      .for(SystemRole)
      .query('r', manager)
      .andWhere('r.id IN (:...ids) AND r.enabled = :enabled', {
        ids: [...new Set(grants.map((g) => g.roleId))],
        enabled: true,
      })
      .setLock('pessimistic_read')
      .getMany();
    const allowed = new Set(
      roles
        .filter(
          (r) =>
            r.allPermissions || r.permissions.includes('workflow:task:approve'),
        )
        .map((r) => r.id),
    );
    return [
      ...new Set(
        grants.filter((g) => allowed.has(g.roleId)).map((g) => g.userId),
      ),
    ];
  }

  async workflowEnabledUsers(
    ids: string[],
    manager: EntityManager,
  ): Promise<string[]> {
    if (!ids.length) return [];
    const rows = await this.repos
      .for(SystemUser)
      .query('u', manager)
      .andWhere('u.id IN (:...ids) AND u.enabled = :enabled', {
        ids,
        enabled: true,
      })
      .setLock('pessimistic_read')
      .getMany();
    const enabled = new Set(rows.map((row) => row.id));
    return ids.filter((id) => enabled.has(id));
  }

  /** 仅解析由当前流程授权并计算出的成员编号，返回画布所需的显示资料。 */
  async workflowMemberSummaries(ids: string[], manager: EntityManager) {
    if (!ids.length)
      return new Map<string, { id: string; name: string; avatar?: string }>();
    const rows = await this.repos
      .for(SystemUser)
      .query('u', manager)
      .select(['u.id', 'u.nickname', 'u.avatar'])
      .andWhere('u.id IN (:...ids)', { ids })
      .getMany();
    return new Map(
      rows.map((row) => [
        row.id,
        {
          id: row.id,
          name: row.nickname || `成员 ${row.id}`,
          ...(row.avatar ? { avatar: row.avatar } : {}),
        },
      ]),
    );
  }

  /** 流程发布校验只返回引用是否有效，不向workflow泄露用户/角色原始数据。 */
  async workflowReferences(
    refs: { users: string[]; roles: string[]; orgs: string[] },
    manager: EntityManager,
  ): Promise<boolean> {
    const references: [Type<BaseEntity>, string[]][] = [
      [SystemUser, refs.users],
      [SystemRole, refs.roles],
    ];
    for (const [entity, values] of references) {
      if (!values.length) continue;
      const rows = await this.repos
        .for(entity)
        .query('r', manager)
        .andWhere('r.id IN (:...ids)', { ids: values })
        .andWhere('r.enabled = :enabled', { enabled: true })
        .setLock('pessimistic_read')
        .getMany();
      if (rows.length !== values.length) return false;
    }
    if (refs.orgs.length) {
      const rows = await this.repos
        .for(SystemOrg)
        .query('o', manager)
        .setLock('pessimistic_read')
        .getMany();
      const valid = new Set(validOrganizations(rows).map((row) => row.id));
      if (refs.orgs.some((id) => !valid.has(id))) return false;
    }
    return true;
  }

  async user(tenantId: string, username: string) {
    this.check(tenantId);
    return this.repos
      .for(SystemUser)
      .query('u')
      .addSelect('u.passwordHash')
      .addSelect('u.totpCipher')
      .addSelect('u.accountType')
      .where('u.username = :username', { username })
      .getOne();
  }

  async profile(tenantId: string, userId: string) {
    this.check(tenantId);
    return this.repos
      .for(SystemUser)
      .query('u')
      .addSelect('u.accountType')
      .where('u.id = :userId', { userId })
      .getOne();
  }

  async grants(
    tenantId: string,
    userId: string,
    manager?: EntityManager,
  ): Promise<RoleGrant[]> {
    this.check(tenantId);
    // 送审时使用当前读，锁与业务写入共用连接，普通查询仍沿用原路径。
    if (manager) {
      if (
        !(await this.workflowReferences(
          { users: [userId], roles: [], orgs: [] },
          manager,
        ))
      )
        return [];
    } else if (!(await this.profile(tenantId, userId))?.enabled) return [];
    const query = this.repos
      .for(SystemUserRole)
      .query('g', manager)
      .where('g.userId = :userId', { userId });
    if (manager) query.setLock('pessimistic_read');
    const assignments = await query.getMany();
    if (!assignments.length) return [];
    const roleQuery = this.repos
      .for(SystemRole)
      .query('r', manager)
      .where('r.id IN (:...ids)', { ids: assignments.map((g) => g.roleId) })
      .andWhere('r.enabled = :enabled', { enabled: true });
    if (manager) roleQuery.setLock('pessimistic_read');
    const roles = await roleQuery.getMany();
    const map = new Map(roles.map((role) => [role.id, role]));
    const validOrgIds = new Set(
      (await this.orgs(tenantId, manager)).map((org) => org.id),
    );
    const orgId = this.context.current().orgId;
    if (manager && orgId && !validOrgIds.has(orgId)) return [];
    return assignments.flatMap((grant) => {
      const role = map.get(grant.roleId);
      return role &&
        (grant.scopeOrgId === null || validOrgIds.has(grant.scopeOrgId))
        ? [
            {
              roleId: role.id,
              scopeOrgId: grant.scopeOrgId,
              permissions: role.permissions,
              allPermissions: role.allPermissions,
              dataScope: role.dataScope,
              customOrgIds: role.customOrgIds,
            },
          ]
        : [];
    });
  }

  async orgs(tenantId: string, manager?: EntityManager) {
    this.check(tenantId);
    const query = this.repos
      .for(SystemOrg)
      .query('o', manager)
      .where('o.enabled = :enabled', { enabled: true })
      .orderBy('o.rank', 'ASC')
      .addOrderBy('o.id', 'ASC');
    if (manager) query.setLock('pessimistic_read');
    return validOrganizations(await query.getMany());
  }

  async userOrgs(tenantId: string, userId: string): Promise<AuthOrg[]> {
    const grants = await this.grants(tenantId, userId);
    const ids = new Set(grants.map((grant) => grant.scopeOrgId));
    const orgs = await this.orgs(tenantId);
    const map = new Map(orgs.map((org) => [org.id, org]));
    return orgs
      .filter((org) => ids.has(org.id))
      .flatMap((org) => {
        const seen = new Set<string>();
        const path: string[] = [];
        let current: SystemOrg | undefined = org;
        while (current) {
          if (seen.has(current.id)) return [];
          seen.add(current.id);
          path.unshift(current.name);
          if (current.parentId && !map.has(current.parentId)) return [];
          current = current.parentId ? map.get(current.parentId) : undefined;
        }
        return [{ id: org.id, name: org.name, path }];
      });
  }

  async menus(tenantId: string) {
    // 菜单平台统一维护；参数保留以兼容PermissionSource，过滤由core按目标租户完成。
    void tenantId;
    return this.context.run({ tenantId: '0' }, () =>
      this.repos
        .for(SystemMenu)
        .query('m')
        .andWhere('m.moduleArchived = false')
        .orderBy('m.rank', 'ASC')
        .addOrderBy('m.id', 'ASC')
        .getMany()
        .then((rows) => activeMenus(rows)),
    );
  }
}
