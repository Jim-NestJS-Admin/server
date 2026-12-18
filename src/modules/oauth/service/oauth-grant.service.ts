import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { BaseService } from '../../../core/crud/base.service.js';
import type { CrudAction } from '../../../core/crud/crud.types.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { OAuthGrant, OAuthEvent } from '../entity/oauth.entity.js';
import { LogoutDelivery } from './logout-delivery.js';
import { OAuthAdapterService } from './oauth-adapter.service.js';
@Injectable()
export class OAuthGrantService extends BaseService<OAuthGrant> {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly ledger: IdempotencyLedger,
    private readonly adapter: OAuthAdapterService,
    private readonly delivery: LogoutDelivery,
    private readonly db: DataSource,
    private readonly config: AppConfigService,
  ) {
    super();
  }
  protected override select(manager: EntityManager, action: CrudAction) {
    return super.select(manager, action).andWhere('e.ownerId=:owner', {
      owner: this.crud.context.current().userId,
    });
  }
  deliveries() {
    return this.delivery.mine();
  }
  async mine() {
    const rows = await this.select(this.db.manager, 'page')
      .orderBy('e.id', 'DESC')
      .take(200)
      .getMany();
    return {
      list: rows.map((row) => ({
        id: row.id,
        clientId: row.clientId,
        orgId: row.orgId ?? '',
        audience: row.audience,
        active: row.active,
        scopes: row.scopes,
      })),
    };
  }
  /** 全部设备上的本人身份授权。业务委托和后台会话保持独立。 */
  async signOutApps() {
    const { issuer, enabled } = this.config.oauth;
    if (!enabled || !issuer) return { revoked: 0 };
    const targets = await this.ledger.transaction(async (manager) => {
      const rows = await this.select(manager, 'info')
        .andWhere(
          'e.active = :active AND e.kind = :kind AND e.audience = :issuer',
          { active: true, kind: 'human', issuer },
        )
        .orderBy('e.id', 'ASC')
        .setLock('pessimistic_write')
        .getMany();
      const grants = rows.filter((row) => row.scopes.length === 0);
      if (grants.length)
        await this.repos.for(OAuthGrant).update(
          grants.map((row) => row.id),
          { active: false },
          manager,
        );
      for (const { grantId, clientId } of grants) {
        await this.repos
          .for(OAuthEvent)
          .insert({ action: 'sso.logout', grantId, clientId }, manager);
      }
      return {
        jobs: await this.delivery.enqueue(
          manager,
          grants.map((g) => g.clientId),
        ),
        grants: grants.map(({ grantId, clientId }) => ({ grantId, clientId })),
      };
    });
    for (const { grantId, clientId } of targets.grants)
      await this.adapter.revokeGrant(grantId, clientId);
    await this.delivery.dispatch(targets.jobs);
    return { revoked: targets.grants.length };
  }
  async revoke(id: string) {
    const result = await this.ledger.transaction(async (manager) => {
      const row = await this.select(manager, 'info')
        .andWhere('e.id=:id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      await this.repos.for(OAuthGrant).update([id], { active: false }, manager);
      await this.repos.for(OAuthEvent).insert(
        {
          action: 'grant.revoked',
          clientId: row.clientId,
          grantId: row.grantId,
        },
        manager,
      );
      return { id, grantId: row.grantId, clientId: row.clientId };
    });
    await this.adapter.revokeGrant(result.grantId, result.clientId);
    return { id };
  }
}
