import { Body, HttpCode, Injectable, Post } from '@nestjs/common';
import {
  ApiBody,
  ApiOperation,
  ApiProperty,
  ApiPropertyOptional,
} from '@nestjs/swagger';
import { DataSource, type EntityManager } from 'typeorm';
import { AuthzContext } from '../permission/authz-context.js';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  Matches,
  Max,
  Min,
} from 'class-validator';
import { AdminController } from '../endpoint/endpoint.decorators.js';
import { ApiResult } from '../swagger/api-result.js';
import { Perms } from '../permission/perms.decorator.js';
import { RequestContext } from '../tenant/request-context.js';
import { TenantRepositoryFactory } from '../tenant/tenant-repository.js';
import { crudErrors } from '../crud/crud.errors.js';
import { CompositionEvent, CompositionRun } from './journal.js';
import { CompositionRunner, liveLease, type LocalAction } from './runner.js';

const phases = [
  'running',
  'paused',
  'compensating',
  'compensated',
  'completed',
  'failed',
];
class HistoryQuery {
  @ApiProperty() @Matches(/^[1-9]\d{0,19}$/) id!: string;
  @ApiPropertyOptional()
  @IsOptional()
  @Matches(/^[1-9]\d{0,19}$/)
  before?: string;
}
class CompositionLog {
  @ApiProperty() id!: string;
  @ApiProperty() kind!: string;
  @ApiProperty({ type: String, nullable: true }) action!: string | null;
  @ApiProperty({ type: String, nullable: true }) failureCode!: string | null;
  @ApiProperty() createdAt!: Date;
}
class CompositionHistory {
  @ApiProperty({ type: [CompositionLog] }) list!: CompositionLog[];
  @ApiProperty() more!: boolean;
}
class CompositionFilter {
  @ApiPropertyOptional() @IsOptional() @IsBoolean() alertsOnly?: boolean;
  @ApiProperty() @IsInt() @Min(1) @Max(1000000) page!: number;
  @ApiPropertyOptional({ enum: phases })
  @IsOptional()
  @IsIn(phases)
  phase?: string;
}
class CompositionRef {
  @ApiProperty() @Matches(/^[1-9]\d{0,19}$/) id!: string;
  @ApiProperty() @IsInt() @Min(1) version!: number;
}
class CompositionItem extends CompositionRef {
  @ApiProperty() name!: string;
  @ApiProperty() phase!: string;
  @ApiProperty({ type: [String] }) completed!: string[];
  @ApiProperty({ type: String, nullable: true }) failedAction!: string | null;
  @ApiProperty({ type: String, nullable: true }) failureCode!: string | null;
  @ApiProperty() updatedAt!: Date;
  @ApiProperty() canResume!: boolean;
  @ApiProperty() canRequest!: boolean;
  @ApiProperty() recoveryRequested!: boolean;
  @ApiProperty() alert!: boolean;
}
class CompositionPage {
  @ApiProperty() alerts!: number;
  @ApiProperty({ type: [CompositionItem] }) list!: CompositionItem[];
  @ApiProperty() total!: number;
}
class CompositionStatus {
  @ApiProperty() phase!: string;
}

type Resolver = (ref: Readonly<{ id: string; runKey: string }>) => Promise<{
  plan: unknown;
  key: string;
  input: unknown;
  actions: ReadonlyMap<string, LocalAction>;
}>;
/** 由业务模块从授权范围内的原始单据还原输入，不存储正文，也不接收浏览器提供的动作。 */
@Injectable()
export class CompositionRegistry {
  private readonly handlers = new Map<string, Resolver>();
  register(name: string, resolve: Resolver) {
    if (this.handlers.has(name)) throw Error('编排恢复器重复登记');
    this.handlers.set(name, resolve);
  }
  find(name: string) {
    return this.handlers.get(name);
  }
}

@AdminController('task/composition')
export class CompositionController {
  constructor(
    private readonly source: DataSource,
    private readonly authz: AuthzContext,
    private readonly runner: CompositionRunner,
    private readonly registry: CompositionRegistry,
    private readonly ctx: RequestContext,
    private readonly repos: TenantRepositoryFactory,
  ) {}
  private scoped(operations = false, manager?: EntityManager) {
    const actor = this.ctx.current();
    if (!actor.userId || actor.ignoreTenant || actor.member)
      throw crudErrors.notFound();
    const query = this.repos.for(CompositionRun).query('r', manager);
    if (operations) {
      const scope = this.authz.get()?.dataScope;
      if (scope?.all) return query;
      const parts: string[] = [];
      if (scope?.self) parts.push('r.createdBy = :owner');
      if (scope?.orgIds.length) parts.push('r.orgId IN (:...orgs)');
      return query.andWhere(
        parts.length ? '(' + parts.join(' OR ') + ')' : '1=0',
        { owner: actor.userId, orgs: scope?.orgIds },
      );
    }
    return query.andWhere('r.createdBy = :owner AND r.orgId <=> :org', {
      owner: actor.userId,
      org: actor.orgId,
    });
  }
  private handler(row: CompositionRun) {
    if (
      !row.name ||
      liveLease(row) ||
      !['running', 'paused', 'compensating'].includes(row.phase)
    )
      return;
    return this.registry.find(row.name);
  }
  @Post('page')
  @HttpCode(200)
  @Perms('task:composition:page')
  @ApiOperation({
    operationId: 'taskCompositionPage',
    summary: '本人在当前组织的编排进度',
  })
  @ApiBody({ type: CompositionFilter })
  @ApiResult(CompositionPage)
  async page(@Body() filter: CompositionFilter): Promise<CompositionPage> {
    return this.list(filter, false);
  }
  @Post('operations')
  @HttpCode(200)
  @Perms('task:composition:monitor')
  @ApiOperation({
    operationId: 'taskCompositionOperations',
    summary: '按授权数据范围查看编排与告警',
  })
  @ApiBody({ type: CompositionFilter })
  @ApiResult(CompositionPage)
  operations(@Body() filter: CompositionFilter) {
    return this.list(filter, true);
  }
  private async list(filter: CompositionFilter, operations: boolean) {
    const cutoff = new Date(Date.now() - 300000);
    const query = this.scoped(operations);
    const where =
      "(r.recoveryRequested = 1 OR r.phase IN ('paused','failed') OR (r.phase='compensating' AND r.failureCode='compensation') OR (r.phase IN ('running','compensating') AND r.updatedAt < :cutoff))";
    const alerts = await this.scoped(operations)
      .andWhere(where, { cutoff })
      .getCount();
    if (filter.alertsOnly) query.andWhere(where, { cutoff });
    if (filter.phase)
      query.andWhere('r.phase = :phase', { phase: filter.phase });
    const [rows, total] = await query
      .orderBy('r.updatedAt', 'DESC')
      .addOrderBy('r.id', 'DESC')
      .skip((filter.page - 1) * 20)
      .take(20)
      .getManyAndCount();
    return {
      list: rows.map((r) => ({
        id: r.id,
        version: r.version,
        name: r.name ?? '—',
        phase: r.phase,
        completed: r.completed,
        failedAction: r.failedAction,
        failureCode: r.failureCode,
        updatedAt: r.updatedAt,
        canResume: !operations && !!this.handler(r),
        canRequest:
          operations &&
          !r.recoveryRequested &&
          !!this.handler(r) &&
          (r.phase === 'paused' ||
            r.phase === 'compensating' ||
            r.updatedAt < cutoff),
        recoveryRequested: r.recoveryRequested,
        alert:
          r.recoveryRequested ||
          ['paused', 'failed'].includes(r.phase) ||
          (r.phase === 'compensating' && r.failureCode === 'compensation') ||
          (['running', 'compensating'].includes(r.phase) &&
            r.updatedAt < cutoff),
      })),
      total,
      alerts,
    };
  }
  @Post('history')
  @HttpCode(200)
  @Perms('task:composition:page')
  @ApiOperation({
    operationId: 'taskCompositionHistory',
    summary: '本人编排的步骤与恢复历史',
  })
  @ApiBody({ type: HistoryQuery })
  @ApiResult(CompositionHistory)
  async history(@Body() ref: HistoryQuery): Promise<CompositionHistory> {
    return this.logs(ref, false);
  }
  @Post('operations-history')
  @HttpCode(200)
  @Perms('task:composition:monitor')
  @ApiOperation({
    operationId: 'taskCompositionOperationsHistory',
    summary: '按授权数据范围查看编排历史',
  })
  @ApiBody({ type: HistoryQuery })
  @ApiResult(CompositionHistory)
  operationsHistory(@Body() ref: HistoryQuery) {
    return this.logs(ref, true);
  }
  private async logs(ref: HistoryQuery, operations: boolean) {
    const row = await this.scoped(operations)
      .andWhere('r.id = :id', { id: ref.id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    const query = this.repos
      .for(CompositionEvent)
      .query('e')
      .andWhere('e.runId = :run', { run: row.id });
    if (ref.before) query.andWhere('e.id < :before', { before: ref.before });
    const events = await query.orderBy('e.id', 'DESC').take(21).getMany();
    return {
      list: events
        .slice(0, 20)
        .map(({ id, kind, action, failureCode, createdAt }) => ({
          id,
          kind,
          action,
          failureCode,
          createdAt,
        })),
      more: events.length > 20,
    };
  }
  @Post('request-recovery')
  @HttpCode(200)
  @Perms('task:composition:request', { risk: 'high' })
  @ApiOperation({
    operationId: 'taskCompositionRequest',
    summary: '请原执行人检查并恢复，不代替执行',
  })
  @ApiBody({ type: CompositionRef })
  @ApiResult(CompositionStatus)
  requestRecovery(@Body() ref: CompositionRef) {
    return this.source.transaction(async (manager) => {
      const row = await this.scoped(true, manager)
        .andWhere('r.id=:id', { id: ref.id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      if (
        !this.handler(row) ||
        row.version !== ref.version ||
        row.recoveryRequested ||
        (row.phase === 'running' &&
          row.updatedAt.getTime() >= Date.now() - 300000)
      )
        throw crudErrors.badRequest('当前状态不可申请恢复');
      await this.repos
        .for(CompositionRun)
        .update([row.id], { recoveryRequested: true }, manager);
      await this.repos
        .for(CompositionEvent)
        .insert({ runId: row.id, kind: 'requested' }, manager);
      return { phase: row.phase };
    });
  }
  @Post('resume')
  @HttpCode(200)
  @Perms('task:composition:resume', { risk: 'high' })
  @ApiOperation({
    operationId: 'taskCompositionResume',
    summary: '从已提交的检查点恢复本人编排',
  })
  @ApiBody({ type: CompositionRef })
  @ApiResult(CompositionStatus)
  async resume(@Body() ref: CompositionRef): Promise<CompositionStatus> {
    const row = await this.scoped()
      .andWhere('r.id = :id', { id: ref.id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    const resolve = this.handler(row);
    if (!resolve || row.version !== ref.version)
      throw crudErrors.badRequest('任务状态已变化或未登记恢复器');
    try {
      return await this.ctx.runFresh(this.ctx.current(), async () => {
        const { plan, key, input, actions } = await resolve({
          id: row.id,
          runKey: row.runKey,
        });
        const { phase } = await this.runner.run(
          plan,
          key,
          input,
          actions,
          'resume',
          ref,
        );
        return { phase };
      });
    } catch {
      throw crudErrors.badRequest(
        '无法恢复，请核对原始单据、步骤权限及当前版本',
      );
    }
  }
}
