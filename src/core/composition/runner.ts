import { createHash, randomUUID } from 'node:crypto';
import { Injectable } from '@nestjs/common';
import { DataSource, QueryFailedError, type EntityManager } from 'typeorm';
import { PermissionService } from '../permission/permission.service.js';
import { PermissionRegistry } from '../permission/permission-registry.js';
import { RequestContext } from '../tenant/request-context.js';
import { TenantRepositoryFactory } from '../tenant/tenant-repository.js';
import { CompositionEvent, CompositionRun, type Phase } from './journal.js';
import { composition, schedule, payload, type Composition } from './plan.js';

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
class StepTimeout extends RetryStep {}
function failure(error: unknown) {
  return error instanceof StepTimeout
    ? 'timeout'
    : error instanceof QueryFailedError
      ? 'database'
      : error instanceof RetryStep
        ? 'retry_limit'
        : 'rejected';
}
export function liveLease(row: CompositionRun) {
  return (
    !!row.lease && !!row.leaseUntil && row.leaseUntil.getTime() > Date.now()
  );
}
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
    expected?: { id: string; version: number },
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
          name: plan.name,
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
    const call = async (manager: EntityManager, s: Step, undo = false) => {
      const name = undo ? s.compensate! : s.action;
      const action = bindings.get(name)!;
      const signal = AbortSignal.timeout(s.timeoutMs);
      const started = performance.now();
      await this.context.runFresh(actor, async () => {
        await this.permissions.authorize(action.permission);
        if (signal.aborted) throw new StepTimeout('步骤超时');
        await action.execute({
          manager,
          input,
          signal,
          key: hash([actor.tenantId, runKey, s.action, name]),
        });
        // 等待动作真正结束再回滚，避免超时后的异步写入逃出事务。
        if (signal.aborted || performance.now() - started >= s.timeoutMs)
          throw new StepTimeout('步骤超时');
      });
    };

    const record = (
      manager: EntityManager,
      row: CompositionRun,
      kind: CompositionEvent['kind'],
      action: string | null = null,
      failureCode: string | null = null,
    ) =>
      this.repos
        .for(CompositionEvent)
        .insert({ runId: row.id, kind, action, failureCode }, manager);
    const lock = async (manager: EntityManager) => {
      const row = await repo
        .query('r', manager)
        .andWhere('r.runKey = :runKey', { runKey })
        .setLock('pessimistic_write')
        .getOne();
      if (!row || row.fingerprint !== fingerprint)
        throw Error('任务不存在或幂等键与身份、配置或输入不一致');
      return row;
    };
    const waves = plan.steps.some((s) => s.after !== undefined)
      ? schedule(plan.steps)!.map((batch) =>
          batch.filter((s) => steps.includes(s)),
        )
      : null;
    let first = true;
    // 同库模式一次事务，分步模式每步把写入和进度一起提交。崩溃后用同一键和原输入继续。
    for (let turn = 0; turn <= steps.length * 2 + 1; turn++) {
      const outcome = await this.source.transaction(async (manager) => {
        const row = await lock(manager);
        const result = (): Result => ({
          phase: row.phase,
          completed: [...row.completed],
          failedAction: row.failedAction,
        });
        if (
          first &&
          expected &&
          (expected.id !== row.id || expected.version !== row.version)
        )
          throw Error('任务版本已变化');
        if (liveLease(row)) return result();
        if (['completed', 'compensated', 'failed'].includes(row.phase))
          return result();
        if (first && command !== 'run') {
          await record(manager, row, command);
          if (row.recoveryRequested)
            await repo.update([row.id], { recoveryRequested: false }, manager);
        }
        if (first && command === 'cancel' && row.phase !== 'compensating')
          row.phase = plan.mode === 'atomic' ? 'failed' : 'compensating';
        if (row.phase === 'paused') {
          if (!first || command !== 'resume') return result();
          row.phase = 'running';
        }
        first = false;
        if (waves && row.phase === 'running') {
          const batch = waves
            .map((b) => b.filter((s) => !row.completed.includes(s.action)))
            .find((b) => b.length);
          if (batch) {
            const token = randomUUID();
            await repo.update(
              [row.id],
              {
                lease: token,
                leaseUntil: new Date(Date.now() + 150000),
                phase: 'running',
                failedAction: null,
                failureCode: null,
              },
              manager,
            );
            return { batch, token };
          }
          row.phase = 'completed';
        }
        if (plan.mode === 'atomic' && row.phase === 'running') {
          let current: Step | undefined;
          const retries = new Map<string, number>();
          for (;;) {
            try {
              await manager.transaction(async () => {
                for (const s of steps) {
                  current = s;
                  await call(manager, s);
                  await record(manager, row, 'committed', s.action);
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
                await record(manager, row, 'retry', current.action, failure(e));
                retries.set(current.action, count + 1);
                continue;
              }
              row.phase = e instanceof RetryStep ? 'paused' : 'failed';
              await record(manager, row, 'failed', current.action, failure(e));
              row.failedAction = current.action;
              row.failureCode = failure(e);
              break;
            }
          }
        } else if (row.phase === 'running' || row.phase === 'compensating') {
          const undo = row.phase === 'compensating';
          const step = undo
            ? steps.find((s) => s.action === row.completed.at(-1))
            : steps[row.completed.length];
          if (!step) row.phase = undo ? 'compensated' : 'completed';
          else {
            for (let attempt = 0; ; attempt++) {
              try {
                await manager.transaction(() => call(manager, step, undo));
                await record(
                  manager,
                  row,
                  undo ? 'compensated' : 'committed',
                  undo ? step.compensate : step.action,
                );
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
                if (e instanceof RetryStep && attempt < step.retries) {
                  await record(
                    manager,
                    row,
                    'retry',
                    undo ? step.compensate : step.action,
                    failure(e),
                  );
                  continue;
                }
                row.failureCode = undo ? 'compensation' : failure(e);
                row.failedAction = undo ? step.compensate! : step.action;
                await record(
                  manager,
                  row,
                  'failed',
                  row.failedAction,
                  row.failureCode,
                );
                if (undo) {
                  await repo.update(
                    [row.id],
                    {
                      ...result(),
                      failureCode: row.failureCode,
                      lease: null,
                      leaseUntil: null,
                    },
                    manager,
                  );
                  return result();
                }
                row.phase = e instanceof RetryStep ? 'paused' : 'compensating';
                break;
              }
            }
          }
        }
        await repo.update(
          [row.id],
          {
            ...result(),
            recoveryRequested: false,
            failureCode: row.failedAction ? row.failureCode : null,
            lease: null,
            leaseUntil: null,
          },
          manager,
        );
        return row.phase === 'running' || row.phase === 'compensating'
          ? undefined
          : result();
      });
      if (!outcome) continue;
      if (!('batch' in outcome)) return outcome;
      // 锁只保护领取与检查点，不跨分支持有。租约换主后旧事务必须一并回滚。
      const { batch, token } = outcome;
      const settled = await Promise.allSettled(
        batch.map(async (step) => {
          for (let attempt = 0; ; attempt++) {
            try {
              await this.source.transaction(async (tx) => {
                await call(tx, step);
                const row = await lock(tx);
                if (row.lease !== token) throw Error('批次已换主');
                await repo.update(
                  [row.id],
                  { completed: [...row.completed, step.action] },
                  tx,
                );
                await record(tx, row, 'committed', step.action);
              });
              return;
            } catch (e) {
              if (!(e instanceof RetryStep) || attempt >= step.retries) throw e;
              await this.source.transaction(async (tx) => {
                const row = await lock(tx);
                if (row.lease !== token) throw Error('批次已换主');
                await record(tx, row, 'retry', step.action, failure(e));
              });
            }
          }
        }),
      );
      const stop = await this.source.transaction(async (tx) => {
        const row = await lock(tx);
        const snapshot = (): Result => ({
          phase: row.phase,
          completed: row.completed,
          failedAction: row.failedAction,
        });
        if (row.lease !== token) return snapshot();
        const failed = settled.flatMap((result, i) =>
          result.status === 'rejected'
            ? [{ step: batch[i], error: result.reason as unknown }]
            : [],
        );
        for (const f of failed)
          await record(tx, row, 'failed', f.step.action, failure(f.error));
        const fatal = failed.find(
          (f) =>
            !(f.error instanceof RetryStep) &&
            !(f.error instanceof QueryFailedError),
        );
        const issue = fatal ?? failed[0];
        row.completed = waves!
          .flat()
          .filter((s) => row.completed.includes(s.action))
          .map((s) => s.action);
        row.phase = fatal
          ? 'compensating'
          : issue
            ? 'paused'
            : row.completed.length === steps.length
              ? 'completed'
              : 'running';
        row.failedAction = issue?.step.action ?? null;
        await repo.update(
          [row.id],
          {
            ...snapshot(),
            recoveryRequested: false,
            lease: null,
            leaseUntil: null,
            failureCode: issue ? failure(issue.error) : null,
          },
          tx,
        );
        return row.phase === 'completed' || row.phase === 'paused'
          ? snapshot()
          : undefined;
      });
      if (stop) return stop;
    }
    throw Error('任务状态异常');
  }
}
