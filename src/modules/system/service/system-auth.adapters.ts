import { DataSource } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { SystemUser } from '../entity/system.entity.js';
import { Injectable } from '@nestjs/common';
import {
  AuthUserStore,
  type AuthProfile,
  type RecoveryMutation,
  type AuthUser,
} from '../../../core/auth/auth-user.store.js';
import { PermissionSource } from '../../../core/permission/permission-source.js';
import { SELF_AVATAR_PATH } from '../dto/system.dto.js';
import { SystemDirectory } from './system-directory.service.js';

@Injectable()
export class SystemAuthUserStore extends AuthUserStore {
  constructor(
    private readonly directory: SystemDirectory,
    private readonly db: DataSource,
    private readonly repos: TenantRepositoryFactory,
  ) {
    super();
  }
  updateRecovery(
    userId: string,
    expected: string,
    passwordHash: string,
    recovery: RecoveryMutation,
  ) {
    return this.updateFactor(
      userId,
      expected,
      expected,
      passwordHash,
      recovery,
    );
  }
  swapAuthenticator(
    userId: string,
    expected: string | null,
    next: string | null,
    passwordHash: string,
  ) {
    return this.updateFactor(userId, expected, next, passwordHash);
  }
  private async updateFactor(
    userId: string,
    expected: string | null,
    next: string | null,
    passwordHash: string,
    recovery?: RecoveryMutation,
  ) {
    return this.db.transaction(async (manager) => {
      const repo = this.repos.for(SystemUser);
      const row = await repo
        .query('u', manager)
        .addSelect(['u.totpCipher', 'u.passwordHash', 'u.recoveryDigests'])
        .andWhere('u.id=:userId', { userId })
        .setLock('pessimistic_write')
        .getOne();
      if (
        !row?.enabled ||
        row.accountType === 'service' ||
        row.passwordHash !== passwordHash ||
        row.totpCipher !== expected
      )
        return false;
      // 换绑和解绑清空旧批次。消费和补发共用账号行锁，防止并发重复使用。
      let recoveryDigests: string[] | null = null;
      if (recovery) {
        if (!expected || next !== expected) return false;
        if ('issue' in recovery) recoveryDigests = recovery.issue;
        else {
          const batch = row.recoveryDigests ?? [];
          recoveryDigests = batch.filter(
            (digest) => digest !== recovery.consume,
          );
          if (recoveryDigests.length === batch.length) return false;
        }
      }
      await repo.update(
        [userId],
        { totpCipher: next, recoveryDigests },
        manager,
      );
      return true;
    });
  }
  async findForLogin(
    tenantId: string,
    username: string,
  ): Promise<AuthUser | null> {
    const user = await this.directory.user(tenantId, username);
    return user && user.accountType !== 'service'
      ? {
          id: user.id,
          passwordHash: user.passwordHash,
          totpCipher: user.totpCipher,
          enabled: user.enabled,
          defaultOrgId: user.defaultOrgId,
        }
      : null;
  }
  async findProfile(
    tenantId: string,
    userId: string,
  ): Promise<AuthProfile | null> {
    const user = await this.directory.profile(tenantId, userId);
    return user && user.accountType !== 'service'
      ? {
          id: user.id,
          username: user.username,
          nickname: user.nickname,
          avatar: user.avatarMime ? SELF_AVATAR_PATH : user.avatar,
          enabled: user.enabled,
          locale: user.locale,
        }
      : null;
  }
  listOrgs(tenantId: string, userId: string) {
    return this.directory.userOrgs(tenantId, userId);
  }
}

@Injectable()
export class SystemPermissionSource extends PermissionSource {
  constructor(private readonly directory: SystemDirectory) {
    super();
  }
  loadGrants(
    tenantId: string,
    userId: string,
    manager?: import('typeorm').EntityManager,
  ) {
    return this.directory.grants(tenantId, userId, manager);
  }
  async loadOrgs(tenantId: string, manager?: import('typeorm').EntityManager) {
    return (await this.directory.orgs(tenantId, manager)).map((org) => ({
      id: org.id,
      parentId: org.parentId,
    }));
  }
  async loadMenus(tenantId: string) {
    return (await this.directory.menus(tenantId)).map((menu) => ({
      id: menu.id,
      parentId: menu.parentId,
      type: menu.type,
      path: menu.path,
      title: menu.title,
      icon: menu.icon,
      rank: menu.rank,
      component: menu.component,
      permission: menu.permission,
      keepAlive: menu.keepAlive,
      hidden: menu.hidden,
      scope: menu.scope,
    }));
  }
}
