import { Injectable, Logger } from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { createHash } from 'node:crypto';
import { DataSource, type EntityManager } from 'typeorm';
import { AppConfigService } from '../../../core/config/app-config.service.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { PLATFORM_TENANT_ID } from '../../../core/tenant/tenant.constants.js';
import { OAuthEvent, OAuthGrant } from '../entity/oauth.entity.js';
import { OAuthRuntimeService } from './oauth-runtime.service.js';

const fingerprint = (url: string) =>
  createHash('sha256').update(url).digest('hex');
const action = 'sso.delivery';
const delays = [30000, 120000, 480000];
@Injectable()
export class LogoutDelivery {
  private running = false;
  private readonly log = new Logger('LogoutDelivery');
  constructor(
    private readonly config: AppConfigService,
    private readonly repos: TenantRepositoryFactory,
    private readonly db: DataSource,
    private readonly context: RequestContext,
    private readonly tenants: TenantSource,
    private readonly runtime: OAuthRuntimeService,
  ) {}
  async enqueue(manager: EntityManager, clients: string[]) {
    const ids: string[] = [];
    const targets = this.config.logoutTargets;
    for (const clientId of new Set(clients)) {
      const url = targets.get(clientId);
      if (url)
        ids.push(
          await this.repos.for(OAuthEvent).insert(
            {
              action,
              clientId,
              targetHash: fingerprint(url),
              deliveryState: 'queued',
              dueAt: new Date(),
            },
            manager,
          ),
        );
    }
    return ids;
  }
  async mine() {
    const { userId } = this.context.current();
    if (!userId) return { list: [] };
    const rows = await this.repos
      .for(OAuthEvent)
      .query()
      .andWhere('e.action=:action AND e.createdBy=:userId', { action, userId })
      .orderBy('e.id', 'DESC')
      .take(50)
      .getMany();
    return {
      list: rows.map((r) => ({
        clientId: r.clientId,
        state: r.deliveryState!,
        attempts: r.attempts,
        createdAt: r.createdAt.toISOString(),
        nextAttemptAt:
          r.deliveryState === 'retry' ? (r.dueAt?.toISOString() ?? '') : '',
      })),
    };
  }
  // 事务内只认领和结算。进程退出后租约到期可重新认领，旧轮次不能覆盖新结果。
  private async deliver(id: string) {
    const repo = this.repos.for(OAuthEvent);
    const lock = (m: EntityManager) =>
      repo
        .query('e', m)
        .addSelect('e.targetHash')
        .andWhere('e.id=:id AND e.action=:action', { id, action })
        .setLock('pessimistic_write')
        .getOne();
    const job = await this.db.transaction(async (m) => {
      const row = await lock(m);
      if (!row?.dueAt || row.dueAt.getTime() > Date.now()) return;
      const url = this.config.logoutTargets.get(row.clientId);
      if (
        !row.createdBy ||
        !url ||
        fingerprint(url) !== row.targetHash ||
        row.attempts > delays.length
      ) {
        await repo.update([id], { deliveryState: 'failed', dueAt: null }, m);
        return;
      }
      // 用户已重新登录同一应用时，旧的按主体退出通知会误伤新会话。
      if (
        await this.repos
          .for(OAuthGrant)
          .query('g', m)
          .andWhere(
            'g.ownerId=:owner AND g.clientId=:client AND g.active=:active AND g.audience=:audience AND g.kind=:kind',
            {
              owner: row.createdBy,
              client: row.clientId,
              active: true,
              audience: this.config.oauth.issuer,
              kind: 'human',
            },
          )
          .andWhere('JSON_LENGTH(g.scopes)=0')
          .getOne()
      ) {
        await repo.update(
          [id],
          { deliveryState: 'superseded', dueAt: null },
          m,
        );
        return;
      }
      const attempts = row.attempts + 1;
      await repo.update(
        [id],
        {
          attempts,
          deliveryState: 'sending',
          dueAt: new Date(Date.now() + 60000),
        },
        m,
      );
      return { url, clientId: row.clientId, userId: row.createdBy, attempts };
    });
    if (!job) return;
    const success = await this.runtime
      .notifyLogout(job.clientId, job.userId, job.url)
      .then(
        () => true,
        () => false,
      );
    await this.db.transaction(async (m) => {
      const row = await lock(m);
      if (row?.deliveryState !== 'sending' || row.attempts !== job.attempts)
        return;
      const delay = delays[job.attempts - 1];
      const state = success ? 'delivered' : delay ? 'retry' : 'failed';
      await repo.update(
        [id],
        {
          deliveryState: state,
          dueAt: state === 'retry' ? new Date(Date.now() + delay) : null,
        },
        m,
      );
      if (!success)
        await repo.insert(
          { action: 'sso.logout.failed', clientId: job.clientId },
          m,
        );
    });
  }
  async dispatch(ids: string[]) {
    const queue = [...ids];
    const worker = async () => {
      for (let id = queue.shift(); id; id = queue.shift())
        await this.deliver(id).catch(() =>
          this.log.error('退出投递异常，等待租约恢复'),
        );
    };
    await Promise.all(
      Array.from({ length: Math.min(4, queue.length) }, worker),
    );
  }
  async tick() {
    const rows = await this.repos
      .for(OAuthEvent)
      .query()
      .select(['e.id'])
      .andWhere('e.action=:action AND e.dueAt <= :now', {
        action,
        now: new Date(),
      })
      .orderBy('e.dueAt', 'ASC')
      .take(32)
      .getMany();
    await this.dispatch(rows.map((r) => r.id));
  }
  @Interval(15000)
  async scan() {
    if (
      this.running ||
      this.config.role === 'api' ||
      this.config.openApiExport ||
      this.config.nodeEnv === 'test' ||
      !this.config.oauth.enabled
    )
      return;
    this.running = true;
    try {
      for (const tenantId of new Set([
        PLATFORM_TENANT_ID,
        ...(await this.tenants.activeTenantIds()),
      ])) {
        if (!(await this.tenants.byId(tenantId))?.enabled) continue;
        await this.context
          .run({ tenantId }, () => this.tick())
          .catch(() => this.log.error('退出通知扫描异常'));
      }
    } finally {
      this.running = false;
    }
  }
}
