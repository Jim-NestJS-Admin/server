import { Module, Logger, Injectable } from '@nestjs/common';
import { ConditionalModule } from '@nestjs/config';
import { ScheduleModule, Interval } from '@nestjs/schedule';
import { BullModule, Processor, InjectQueue, WorkerHost } from '@nestjs/bullmq';
import { Queue, type Job } from 'bullmq';
import { OnWorkerEvent } from '@nestjs/bullmq';
import {
  heartbeatKey,
  heartbeatSeconds,
  failureKey,
} from '../../core/config/worker-metrics.js';
import { TypeOrmModule } from '@nestjs/typeorm';
import { AppConfigService } from '../../core/config/app-config.service.js';
import { RedisService } from '../../core/redis/redis.service.js';
import { TaskPlan, TaskRun } from './entity/task.entity.js';
import {
  TaskController,
  TaskRunController,
} from './controller/admin/task.controller.js';
import { IntegrationModule } from '../integration/integration.module.js';
import { NotifyModule } from '../notify/notify.module.js';
import {
  TaskService,
  TaskCatalog,
  PlanList,
  RunList,
} from './service/task.service.js';
import { DispatchService } from './service/dispatch.service.js';

import { ImportController } from './controller/admin/import.controller.js';
import { ImportService } from './service/import.service.js';
import { ImportJob } from './entity/import-job.js';
@Module({
  imports: [
    TypeOrmModule.forFeature([TaskPlan, TaskRun, ImportJob]),
    IntegrationModule,
    NotifyModule,
  ],
  providers: [
    ImportService,
    TaskService,
    TaskCatalog,
    DispatchService,
    PlanList,
    RunList,
  ],
  exports: [ImportService, TaskService, DispatchService, PlanList, RunList],
})
export class TaskCoreModule {}

const queueName = 'scheduled-tasks';
// 缩短异常退出后的停滞扫描等待，保留 BullMQ 续锁和业务执行租约。
@Processor(queueName, { concurrency: 5, stalledInterval: 10_000 })
export class TaskWorker extends WorkerHost {
  constructor(
    private dispatch: DispatchService,
    private imports: ImportService,
    private redis: RedisService,
    @InjectQueue(queueName) private queue: Queue,
  ) {
    super();
  }
  private sampling = false;
  @OnWorkerEvent('failed')
  async recordFailure() {
    await this.redis.client.incr(failureKey).catch(() => undefined);
  }
  @Interval(5000)
  async heartbeat() {
    if (this.sampling || !this.worker.isRunning() || this.worker.isPaused())
      return;
    this.sampling = true;
    try {
      const [counts, first] = await Promise.all([
        this.queue.getJobCounts('waiting', 'active'),
        this.queue.getWaiting(0, 0),
      ]);
      if (!this.worker.isRunning() || this.worker.isPaused()) return;
      const oldestMs = first.length
        ? Math.max(0, Date.now() - first[0]!.timestamp)
        : 0;
      await this.redis.client.set(
        heartbeatKey,
        JSON.stringify({
          waiting: counts.waiting,
          active: counts.active,
          oldestMs,
        }),
        'EX',
        heartbeatSeconds,
      );
    } catch {
      // 采样失败时允许心跳自然过期，不能把上次的结果续期。
    } finally {
      this.sampling = false;
    }
  }
  async process(job: Job<{ tenantId: string; id: string }>) {
    if (job.name === 'import') {
      await this.imports.execute(
        job.data.tenantId,
        job.data.id,
        job.attemptsMade + 1 >= (job.opts.attempts ?? 1),
      );
      return;
    }
    if (job.name === 'tick') {
      await this.dispatch.eachTenant(async (tenantId) => {
        const runs = await this.dispatch.due();
        if (runs.length)
          await this.queue.addBulk(
            runs.map((r) => ({
              name: 'execute',
              data: { tenantId, id: r.id },
              opts: { jobId: 't-' + tenantId + '-' + r.id },
            })),
          );
        for (const id of await this.imports.pending()) {
          await this.queue.add(
            'import',
            { tenantId, id },
            {
              jobId: 'i-' + tenantId + '-' + id,
              attempts: 3,
              backoff: { type: 'exponential', delay: 3000 },
              removeOnComplete: true,
              removeOnFail: true,
            },
          );
        }
      });
    } else if (job.name === 'execute')
      await this.dispatch.execute(job.data.tenantId, job.data.id);
  }
}
@Injectable()
class ScheduleRecovery {
  private busy = false;
  constructor(
    @InjectQueue(queueName) private queue: Queue,
    private dispatch: DispatchService,
    private tasks: TaskService,
    private imports: ImportService,
  ) {}
  onApplicationBootstrap() {
    return this.reconcile();
  }
  @Interval(60000)
  async reconcile() {
    if (this.busy) return;
    this.busy = true;
    try {
      // 共享固定数量的消费者。调度器只唤醒到期扫描，时区、补偿与执行次数均由同一计划计算器处理。
      if (!(await this.queue.getJobScheduler('clock')))
        await this.queue.upsertJobScheduler(
          'clock',
          { every: 3000 },
          {
            name: 'tick',
            opts: { removeOnComplete: true, removeOnFail: true },
          },
        );
      await this.dispatch.eachTenant(() => this.tasks.catalog.ensureDefault());
      await this.dispatch.eachTenant(() => this.imports.purgeExpired());
    } catch {
      Logger.error('任务调度器初始化失败，将自动重试', 'TaskScheduler');
    } finally {
      this.busy = false;
    }
  }
}
@Module({
  imports: [
    TaskCoreModule,
    BullModule.registerQueueAsync({
      name: queueName,
      inject: [AppConfigService, RedisService],
      useFactory: (config: AppConfigService, redis: RedisService) => {
        const { keyPrefix, ...connection } = config.redis;
        return {
          connection: { ...connection, maxRetriesPerRequest: null },
          prefix: keyPrefix + redis.tenantKey('0', 'scheduler'),
          defaultJobOptions: { removeOnComplete: true, removeOnFail: true },
        };
      },
    }),
  ],
  providers: [TaskWorker, ScheduleRecovery],
})
export class TaskQueueModule {}
@Module({
  imports: [
    ScheduleModule.forRoot(),
    TaskCoreModule,
    ConditionalModule.registerWhen(
      TaskQueueModule,
      (env) =>
        env.APP_ROLE !== 'api' &&
        env.NODE_ENV !== 'test' &&
        env.OPENAPI_EXPORT !== 'true',
    ),
  ],
  controllers: [TaskController, TaskRunController, ImportController],
})
export class TaskModule {}
