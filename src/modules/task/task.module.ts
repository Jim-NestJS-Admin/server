import { Module, Logger, Injectable } from '@nestjs/common';
import { ConditionalModule } from '@nestjs/config';
import { ScheduleModule, Interval } from '@nestjs/schedule';
import { BullModule, Processor, InjectQueue, WorkerHost } from '@nestjs/bullmq';
import { Queue, type Job } from 'bullmq';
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

@Module({
  imports: [
    TypeOrmModule.forFeature([TaskPlan, TaskRun]),
    IntegrationModule,
    NotifyModule,
  ],
  providers: [TaskService, TaskCatalog, DispatchService, PlanList, RunList],
  exports: [TaskService, DispatchService, PlanList, RunList],
})
export class TaskCoreModule {}

const queueName = 'scheduled-tasks';
@Processor(queueName, { concurrency: 5 })
export class TaskWorker extends WorkerHost {
  constructor(
    private dispatch: DispatchService,
    @InjectQueue(queueName) private queue: Queue,
  ) {
    super();
  }
  async process(job: Job<{ tenantId: string; id: string }>) {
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
      (env) => env.NODE_ENV !== 'test' && env.OPENAPI_EXPORT !== 'true',
    ),
  ],
  controllers: [TaskController, TaskRunController],
})
export class TaskModule {}
