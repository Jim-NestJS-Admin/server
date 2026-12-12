import { RealtimeService } from '../../realtime/service/realtime.service.js';
import { Injectable, Logger } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { TenantSource } from '../../../core/tenant/tenant-source.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { NotifySecurityService } from '../../notify/service/notify-security.service.js';
import { TaskPlan, TaskRun } from '../entity/task.entity.js';
import { TaskService } from './task.service.js';
import { schedule } from './schedule.js';

@Injectable()
export class DispatchService {
  private readonly logger = new Logger('TaskDispatch');
  constructor(
    private realtime: RealtimeService,
    private tasks: TaskService,
    private db: DataSource,
    private repos: TenantRepositoryFactory,
    private tenants: TenantSource,
    private context: RequestContext,
    private notify: NotifySecurityService,
  ) {}
  async eachTenant(fn: (tenantId: string) => Promise<void>) {
    for (const tenantId of new Set([
      '0',
      ...(await this.tenants.activeTenantIds()),
    ])) {
      try {
        if ((await this.tenants.byId(tenantId))?.enabled)
          await this.context.runFresh({ tenantId }, () => fn(tenantId));
      } catch {
        this.logger.error({ event: 'task.dispatch.failed', tenantId });
      }
    }
  }
  async due(now = new Date()) {
    const plans = this.repos.for(TaskPlan);
    // 同一事务中推进计划和写入执行记录，队列仅传记录引用。进程中断后可继续派发。
    await this.db.transaction(async (m) => {
      const due = await plans
        .query('p', m)
        .andWhere('p.enabled = 1 AND p.nextAt <= :now', { now })
        .orderBy('p.nextAt', 'ASC')
        .limit(50)
        .setLock('pessimistic_write')
        .setOnLocked('skip_locked')
        .getMany();
      for (const p of due) {
        const at = p.nextAt!,
          rule = p.options.rule,
          clock = schedule(rule);
        const late = now.getTime() - at.getTime() > 30000;
        const skip =
          (late && p.options.missed === 'skip') ||
          now.getTime() > clock.end + 30000 ||
          (p.options.overlap === 'skip' &&
            !!(await this.tasks.active(p.id, m)));
        await this.tasks.enqueue(
          p,
          at,
          late ? 'catchup' : 'scheduled',
          m,
          skip,
        );
        const fired = p.fired + (skip ? 0 : 1);
        const wait = rule.afterFinish && !skip;
        const nextAt =
          wait || fired >= (rule.limit ?? Infinity)
            ? null
            : clock.next(now.getTime());
        await plans.update(
          [p.id],
          {
            nextAt,
            fired,
            enabled: wait || !!nextAt,
            lastState: skip ? 'skipped' : 'queued',
          },
          m,
        );
      }
    });
    const runs = this.repos.for(TaskRun);
    return runs
      .query('r')
      .andWhere('r.status IN (:...states) AND r.readyAt <= :now', {
        states: ['queued', 'running'],
        now,
      })
      .orderBy('r.readyAt', 'ASC')
      .limit(100)
      .getMany();
  }
  private async locked(id: string, m: EntityManager) {
    const run = await this.repos
      .for(TaskRun)
      .query('r', m)
      .andWhere('r.id=:id', { id })
      .getOne();
    if (!run) return;
    const p = await this.repos
      .for(TaskPlan)
      .query('p', m)
      .andWhere('p.id=:id', { id: run.planId })
      .setLock('pessimistic_write')
      .getOne();
    const r = await this.repos
      .for(TaskRun)
      .query('r', m)
      .andWhere('r.id=:id', { id })
      .setLock('pessimistic_write')
      .getOne();
    if (r && p) return { p, r };
  }
  async execute(tenantId: string, id: string) {
    if (!(await this.tenants.byId(tenantId))?.enabled) return;
    await this.context.runFresh({ tenantId }, async () => {
      const runs = this.repos.for(TaskRun),
        plans = this.repos.for(TaskPlan);
      const claim = await this.db.transaction(async (m) => {
        const pair = await this.locked(id, m);
        if (!pair) return;
        const { p, r } = pair;
        if (
          !['running', 'queued'].includes(r.status) ||
          r.readyAt.getTime() > Date.now()
        )
          return;
        if (p.revision !== r.revision) {
          await runs.update(
            [id],
            {
              status: 'skipped',
              finishedAt: new Date(),
              detail: '原计划已变更',
            },
            m,
          );
          return;
        }
        if (r.status === 'running' && r.attempts > p.options.retries) {
          await this.finish(p, r, m, false, '执行租约已过期');
          return;
        }
        r.attempts++;
        await runs.update(
          [id],
          {
            status: 'running',
            attempts: r.attempts,
            readyAt: new Date(Date.now() + p.options.timeout * 1000 + 30000),
          },
          m,
        );
        await plans.update([p.id], { lastState: 'running' }, m);
        return pair;
      });
      if (!claim) return;
      const { p, r } = claim;
      if (p.owner) await this.realtime.publish(tenantId, p.owner, 'tasks');
      const signal = AbortSignal.timeout(p.options.timeout * 1000);
      let ok = false;
      try {
        await this.tasks.catalog.execute(p.kind, signal);
        ok = !signal.aborted;
      } catch {
        ok = false;
      }
      const detail = ok
        ? '已完成'
        : signal.aborted
          ? '执行超时'
          : '执行失败，请检查服务及业务配置';
      await this.db.transaction(async (m) => {
        const pair = await this.locked(id, m);
        if (
          !pair ||
          pair.r.status !== 'running' ||
          pair.r.attempts !== r.attempts
        )
          return;
        await this.finish(pair.p, pair.r, m, ok, detail);
      });
      if (p.owner) {
        await this.realtime.publish(tenantId, p.owner, 'tasks');
        if (!ok && p.options.notify)
          await this.realtime.publish(tenantId, p.owner, 'counts');
      }
    });
  }
  private async finish(
    p: TaskPlan,
    r: TaskRun,
    m: EntityManager,
    ok: boolean,
    detail: string,
  ) {
    const now = new Date(),
      same = p.revision === r.revision;
    const retry = same && !ok && r.attempts <= p.options.retries;
    const status = ok ? 'succeeded' : retry ? 'queued' : 'failed';
    await this.repos.for(TaskRun).update(
      [r.id],
      {
        status,
        detail: retry ? '等待重试' : detail,
        readyAt: new Date(now.getTime() + p.options.retryDelay * 1000),
        finishedAt: retry ? null : now,
      },
      m,
    );
    if (!same) return;
    const change: Partial<TaskPlan> = { lastState: status };
    if (!retry && r.trigger !== 'manual' && p.options.rule.afterFinish) {
      change.nextAt =
        p.fired >= (p.options.rule.limit ?? Infinity)
          ? null
          : schedule(p.options.rule).next(now.getTime(), true);
      change.enabled = !!change.nextAt;
    }
    await this.repos.for(TaskPlan).update([p.id], change, m);
    if (status === 'failed' && p.options.notify && p.owner)
      await this.notify.taskFailed(r.id, p.owner, m);
  }
}
