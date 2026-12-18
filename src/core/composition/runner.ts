import { createHash } from 'node:crypto';
import { Injectable, Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { PermissionService } from '../permission/permission.service.js';
import { PermissionRegistry } from '../permission/permission-registry.js';
import { RequestContext } from '../tenant/request-context.js';
import { TenantRepositoryFactory } from '../tenant/tenant-repository.js';
import { CompositionRun, type Phase } from './journal.js';
import { composition, payload, type Composition } from './plan.js';

type Step = Composition['steps'][number];
type Input = Readonly<ReturnType<typeof payload.parse>>;
export interface LocalAction {
  permission: string;
  execute(context: {
    manager: EntityManager;
    input: Input;
    signal: AbortSignal;
    key: string;
  }): Promise<void>;
}
export class RetryStep extends Error {}
const hash = (data: unknown) =>
  createHash('sha256').update(JSON.stringify(data)).digest('hex');
type Result = {
  phase: Phase;
  completed: string[];
  failedAction: string | null;
};

/** 只在可信宿主内组装。动作须使用同一事务的领域服务，禁止直接触发外部副作用。 */
@Injectable()
export class CompositionRunner {
  constructor(
    private readonly source: DataSource,
    private readonly repos: TenantRepositoryFactory,
    private readonly context: RequestContext,
    private readonly permissions: PermissionService,
    private readonly registry: PermissionRegistry,
  ) {}
  async run(
    config: unknown,
    key: string,
    data: unknown,
    actions: ReadonlyMap<string, LocalAction>,
    command: 'run' | 'resume' | 'cancel' = 'run',
  ): Promise<Result> {
    const actor = this.context.current();
    if (
      !actor.userId ||
      actor.member ||
      actor.ignoreTenant ||
      actor.endpoint !== 'system'
    )
      throw Error('只允许受信任的后台任务及明确的办理身份');
    if (!/^[a-zA-Z0-9:_-]{1,128}$/.test(key)) throw Error('无效业务幂等键');
    const plan = composition.parse(config);
    const input = Object.freeze(payload.parse(data));
    const steps = plan.steps.filter(
      (s) =>
        !s.when ||
        (Object.hasOwn(input, s.when.field) &&
          input[s.when.field] === s.when.equals),
    );
    const runKey = hash([plan.name, key]);
    const bindings = new Map<string, LocalAction>();
    for (const s of steps)
      for (const name of [s.action, s.compensate]) {
        if (!name) continue;
        const action = actions.get(name);
        if (!action || this.registry.get(action.permission)?.risk !== 'normal')
          throw Error('步骤未登记或需要单独高风险确认 ' + name);
        const permission = action.permission;
        await this.context.runFresh(actor, () =>
          this.permissions.authorize(permission),
        );
        bindings.set(name, {
          permission,
          execute: action.execute.bind(action),
        });
      }
    const fingerprint = hash([
      actor.userId,
      actor.orgId,
      plan,
      Object.entries(input).sort(([a], [b]) => a.localeCompare(b)),
      [...bindings].map(([k, v]) => [k, v.permission]),
    ]);
    const repo = this.repos.for(CompositionRun);
    if (command === 'run') {
      try {
        await repo.insert({
          runKey,
          fingerprint,
          phase: 'running',
          completed: [],
          failedAction: null,
        });
      } catch (e) {
        if (
          !(e instanceof QueryFailedError) ||
          e.driverError.code !== 'ER_DUP_ENTRY'
        )
          throw e;
      }
    }
    let first = true;
    // 同库模式一次事务，分步模式每步把写入和进度一起提交。崩溃后用同一键和原输入继续。
    for (let turn = 0; turn <= steps.length * 2 + 1; turn++) {
      const outcome = await this.source.transaction(async (manager) => {
        const row = await repo
          .query('r', manager)
          .andWhere('r.runKey = :runKey', { runKey })
          .setLock('pessimistic_write')
          .getOne();
        if (!row || row.fingerprint !== fingerprint)
          throw Error('任务不存在或幂等键与身份、配置或输入不一致');
        const result = (): Result => ({
          phase: row.phase,
          completed: [...row.completed],
          failedAction: row.failedAction,
        });
        if (['completed', 'compensated', 'failed'].includes(row.phase))
          return result();
        if (first && command === 'cancel' && row.phase !== 'compensating')
          row.phase = plan.mode === 'atomic' ? 'failed' : 'compensating';
        if (row.phase === 'paused') {
          if (!first || command !== 'resume') return result();
          row.phase = 'running';
        }
        first = false;
        const call = async (s: Step, undo = false) => {
          const name = undo ? s.compensate! : s.action;
          const action = bindings.get(name)!;
          const signal = AbortSignal.timeout(s.timeoutMs);
          const started = performance.now();
          await this.context.runFresh(actor, async () => {
            await this.permissions.authorize(action.permission);
            if (signal.aborted) throw new RetryStep('步骤超时');
            await action.execute({
              manager,
              input,
              signal,
              key: hash([actor.tenantId, runKey, s.action, name]),
            });
            // 等待动作真正结束再回滚，避免超时后的异步写入逃出事务。
            if (signal.aborted || performance.now() - started >= s.timeoutMs)
              throw new RetryStep('步骤超时');
          });
        };
        if (plan.mode === 'atomic') {
          let current: Step | undefined;
          const retries = new Map<string, number>();
          for (;;) {
            try {
              await manager.transaction(async () => {
                for (const s of steps) {
                  current = s;
                  await call(s);
                }
              });
              row.phase = 'completed';
              row.completed = steps.map((s) => s.action);
              row.failedAction = null;
              break;
            } catch (e) {
              if (!current || e instanceof QueryFailedError) throw e;
              const count = retries.get(current.action) ?? 0;
              if (e instanceof RetryStep && count < current.retries) {
                retries.set(current.action, count + 1);
                continue;
              }
              row.phase = e instanceof RetryStep ? 'paused' : 'failed';
              row.failedAction = current.action;
              break;
            }
          }
        } else if (row.phase === 'running' || row.phase === 'compensating') {
          const undo = row.phase === 'compensating';
          const step = steps[row.completed.length - (undo ? 1 : 0)];
          if (!step) row.phase = undo ? 'compensated' : 'completed';
          else {
            for (let attempt = 0; ; attempt++) {
              try {
                await manager.transaction(() => call(step, undo));
                if (undo) {
                  row.completed.pop();
                  if (!row.completed.length) row.phase = 'compensated';
                } else {
                  row.completed.push(step.action);
                  row.failedAction = null;
                  if (row.completed.length === steps.length)
                    row.phase = 'completed';
                }
                break;
              } catch (e) {
                if (e instanceof QueryFailedError) throw e;
                if (e instanceof RetryStep && attempt < step.retries) continue;
                row.failedAction = undo ? step.compensate! : step.action;
                if (undo) {
                  await repo.update([row.id], result(), manager);
                  return result();
                }
                row.phase = e instanceof RetryStep ? 'paused' : 'compensating';
                break;
              }
            }
          }
        }
        await repo.update([row.id], result(), manager);
        return row.phase === 'running' || row.phase === 'compensating'
          ? undefined
          : result();
      });
      if (outcome) return outcome;
    }
    throw Error('任务状态异常');
  }
}

@Module({
  imports: [TypeOrmModule.forFeature([CompositionRun])],
  providers: [CompositionRunner],
  exports: [CompositionRunner],
})
export class CompositionModule {}
