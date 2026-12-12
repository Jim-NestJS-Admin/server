import { Injectable } from '@nestjs/common';
import { type EntityManager } from 'typeorm';
import { BaseService } from '../../../core/crud/base.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { IntegrationAppService } from '../../integration/service/integration-app.service.js';
import { IntegrationSyncService } from '../../integration/service/integration-sync.service.js';
import { RedisService } from '../../../core/redis/redis.service.js';
import { TaskPlan, TaskRun } from '../entity/task.entity.js';
import type { PlanInput, PlanRef, JobOption } from '../dto/schedule.dto.js';
import { nightly, schedule, describe } from './schedule.js';

@Injectable()
export class RunList extends BaseService<TaskRun> {}
@Injectable()
export class PlanList extends BaseService<TaskPlan> {}

@Injectable()
export class TaskCatalog {
  constructor(
    private apps: IntegrationAppService,
    private syncer: IntegrationSyncService,
    private redis: RedisService,
    private permissions: PermissionService,
    private repos: TenantRepositoryFactory,
  ) {}
  readonly jobs: JobOption[] = [
    { kind: 'health', title: '服务健康检查', minSeconds: 10, parallel: true },
    {
      kind: 'wecom',
      title: '企业微信通讯录同步',
      minSeconds: 60,
      parallel: false,
    },
  ];
  async options() {
    const { codes } = await this.permissions.permissions();
    return {
      items: this.jobs.filter(
        (j) => j.kind !== 'wecom' || codes.includes('integration:app:sync'),
      ),
    };
  }
  async check(kind: string) {
    const item = (await this.options()).items.find((j) => j.kind === kind);
    if (!item) throw crudErrors.notFound();
    return item;
  }
  async checkEnabled(kind: string) {
    if (kind === 'wecom' && !(await this.apps.configured()))
      throw crudErrors.badRequest('请先启用企业微信应用');
  }
  async execute(kind: string, signal: AbortSignal) {
    switch (kind) {
      case 'health':
        await this.repos.for(TaskPlan).query().limit(1).getOne();
        signal.throwIfAborted();
        await this.redis.call((r) => r.ping());
        return;
      case 'wecom':
        await this.syncer.sync(signal);
        return;
      default:
        throw new Error('任务未注册');
    }
  }
  async ensureDefault() {
    if (!(await this.apps.configured())) return;
    const repo = this.repos.for(TaskPlan);
    if (
      await repo
        .query('p')
        .andWhere('p.singleton = :kind', { kind: 'wecom' })
        .getOne()
    )
      return;
    const rule = nightly();
    const config: PlanInput = {
      name: '企业微信通讯录同步',
      kind: 'wecom',
      rule,
      enabled: true,
      missed: 'once',
      overlap: 'skip',
      retries: 2,
      retryDelay: 60,
      timeout: 1800,
      notify: false,
    };
    await repo.insert({
      ...columns(config),
      nextAt: schedule(rule).next(Date.now() - 1),
    });
  }
}
function columns(input: PlanInput) {
  return {
    kind: input.kind,
    name: input.name.trim(),
    singleton: input.kind === 'wecom' ? 'wecom' : null,
    options: input,
    summary: describe(input.rule),
    zone: input.rule.zone,
    enabled: input.enabled,
  };
}
@Injectable()
export class TaskService {
  constructor(
    private repos: TenantRepositoryFactory,
    private ledger: IdempotencyLedger,
    private context: RequestContext,
    readonly catalog: TaskCatalog,
  ) {}
  private async find(ref: PlanRef, manager?: EntityManager) {
    const q = this.repos
      .for(TaskPlan)
      .query('p', manager)
      .andWhere('p.id=:id', { id: ref.id });
    if (manager) q.setLock('pessimistic_write');
    const plan = await q.getOne();
    if (!plan) throw crudErrors.notFound();
    // 运行状态会递增行版本。仅在用户编辑或启停时推进配置版本，避免执行频繁的计划无法保存。
    if (ref.version < plan.revision || ref.version > plan.version)
      throw crudErrors.versionConflict();
    await this.catalog.check(plan.kind);
    return plan;
  }
  async detail(ref: PlanRef) {
    const p = await this.find(ref);
    return Object.assign({}, p.options, {
      id: p.id,
      version: p.version,
      enabled: p.enabled,
    });
  }
  async save(body: PlanInput) {
    const type = await this.catalog.check(body.kind);
    if (body.enabled) await this.catalog.checkEnabled(body.kind);
    if (!type.parallel && body.overlap === 'parallel')
      throw crudErrors.badRequest('通讯录同步不允许并发');
    const { dates } = schedule(body.rule).preview(Date.now(), type.minSeconds);
    if (body.enabled && !dates.length)
      throw crudErrors.badRequest('计划内没有可执行时间');
    return this.ledger.transaction(async (m) => {
      const repo = this.repos.for(TaskPlan);
      const values = {
        ...columns(body),
        nextAt: body.enabled ? new Date(dates[0]) : null,
        owner: this.context.current().userId,
      };
      if (body.id) {
        const plan = await this.find(
          { id: body.id, version: body.version ?? 0 },
          m,
        );
        if (plan.kind !== body.kind)
          throw crudErrors.badRequest('不能更换任务类型');
        await repo.update(
          [body.id],
          { ...values, revision: plan.version + 1, fired: 0 },
          m,
        );
        return { id: body.id };
      }
      if (
        values.singleton &&
        (await repo
          .query('p', m)
          .andWhere('p.singleton=:kind', { kind: values.singleton })
          .getOne())
      )
        throw crudErrors.badRequest('该同步计划已存在，请直接编辑');
      return { id: await repo.insert(values, m) };
    });
  }
  async toggle(ref: PlanRef) {
    return this.ledger.transaction(async (m) => {
      const p = await this.find(ref, m);
      if (!p.enabled) await this.catalog.checkEnabled(p.kind);
      const nextAt = p.enabled
        ? null
        : schedule(p.options.rule).next(Date.now() - 1);
      if (
        !p.enabled &&
        (!nextAt || p.fired >= (p.options.rule.limit ?? Infinity))
      )
        throw crudErrors.badRequest('计划已结束，请重新设置时间');
      await this.repos
        .for(TaskPlan)
        .update(
          [p.id],
          { enabled: !p.enabled, nextAt, revision: p.version + 1 },
          m,
        );
      return { id: p.id };
    });
  }
  async manual(ref: PlanRef) {
    return this.ledger.transaction(async (m) => {
      const plan = await this.find(ref, m);
      await this.catalog.checkEnabled(plan.kind);
      if (plan.options.overlap === 'skip' && (await this.active(plan.id, m)))
        throw crudErrors.badRequest('该任务已在队列中');
      return { id: await this.enqueue(plan, new Date(), 'manual', m) };
    });
  }
  active(planId: string, m: EntityManager) {
    return this.repos
      .for(TaskRun)
      .query('r', m)
      .andWhere('r.planId=:planId AND r.status IN (:...states)', {
        planId,
        states: ['running', 'queued'],
      })
      .getCount();
  }
  async enqueue(
    p: TaskPlan,
    at: Date,
    trigger: string,
    m: EntityManager,
    skip = false,
  ) {
    const now = new Date();
    return this.repos.for(TaskRun).insert(
      {
        name: p.name,
        planId: p.id,
        revision: p.revision,
        trigger,
        scheduledAt: at,
        readyAt: now,
        status: skip ? 'skipped' : 'queued',
        finishedAt: skip ? now : null,
        detail: skip ? '错过计划或上次尚未完成' : '',
      },
      m,
    );
  }
  async stats() {
    const count = (state: string) =>
      this.repos
        .for(TaskRun)
        .query('r')
        .andWhere('r.status=:state', { state })
        .getCount();
    const [queued, running, failed, succeeded, skipped] = await Promise.all(
      ['queued', 'running', 'failed', 'succeeded', 'skipped'].map(count),
    );
    return { queued, running, failed, succeeded, skipped };
  }
}
