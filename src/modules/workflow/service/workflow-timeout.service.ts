import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { WorkflowTimer } from '../entity/workflow-timer.entity.js';
import { WorkflowTask } from '../entity/workflow-runtime.entity.js';
import { WorkflowAssignmentService } from './workflow-assignment.service.js';
import { WorkflowRuntimeStore } from './workflow-runtime.store.js';
import { WorkflowInstanceService } from './workflow-runtime-views.service.js';
import { nextReminder } from './workflow-deadline.js';
import { WorkflowPlanner, runtimeNodes } from './workflow-plan.js';

/** 调用方校验系统身份并开启事务，按待办、实例、计时器的顺序加锁。 */
@Injectable()
export class WorkflowTimeoutService {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly store: WorkflowRuntimeStore,
    private readonly instances: WorkflowInstanceService,
    private readonly directory: SystemDirectory,
    private readonly planner: WorkflowPlanner,
    private readonly assignment: WorkflowAssignmentService,
  ) {}
  async apply(timerId: string, claimToken: string, manager: EntityManager) {
    const candidate = await this.repos
      .for(WorkflowTimer)
      .query('r', manager)
      .andWhere('r.id = :timerId', { timerId })
      .getOne();
    if (!candidate) return;
    const task = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.id = :id', { id: candidate.taskId })
      .setLock('pessimistic_write')
      .getOne();
    if (!task) {
      await this.store.cancelOrphanTimer(timerId, claimToken, manager);
      return;
    }
    const instance = await this.instances.lockedIfPresent(
      task.instanceId,
      manager,
    );
    if (!instance) {
      await this.store.cancelOrphanTimer(timerId, claimToken, manager);
      return;
    }
    const timer = await this.repos
      .for(WorkflowTimer)
      .query('r', manager)
      .andWhere('r.id = :timerId', { timerId })
      .setLock('pessimistic_write')
      .getOne();
    if (
      !timer ||
      timer.status !== 'claimed' ||
      timer.claimToken !== claimToken ||
      !timer.claimedUntil ||
      timer.claimedUntil.getTime() <= Date.now()
    )
      return;
    let next: Date | null = null;
    if (
      task.status === 'pending' &&
      instance.status === 'running' &&
      task.round === instance.round
    ) {
      const now = Date.now();
      const deadline = task.deadline?.getTime() ?? timer.dueAt.getTime();
      const node = runtimeNodes(instance.designer).find(
        (n) => n.id === task.nodeId,
      );
      let outcome = '超时提醒';
      if (now < deadline) {
        outcome = '截止前提醒';
        next = new Date(deadline);
        await this.store.event(
          instance,
          'task.reminder',
          task.id,
          task.assigneeId,
          manager,
          'advance:' + timer.id,
        );
      } else if (timer.action === 'supervisor') {
        const supervisors = await this.directory.workflowActors(
          'supervisor',
          task.assigneeId,
          instance.applicantOrgId,
          [],
          1,
          manager,
        );
        // 先按当前候选范围筛选，避免把无法派单的上级当成临时故障无限重试。
        const candidates =
          node && supervisors.length
            ? await this.planner.candidates(
                node,
                instance.applicantId,
                instance.applicantOrgId,
                manager,
              )
            : undefined;
        const target =
          node &&
          supervisors.find(
            (id) =>
              id !== task.assigneeId &&
              !instance.actors[task.nodeId]?.includes(id) &&
              (!candidates || candidates.includes(id)),
          );
        outcome = target ? '超时转交上级' : '无符合条件的上级，已提醒原办理人';
        if (target)
          await this.assignment.reassign(
            instance,
            task,
            target,
            null,
            '超时自动转交上级',
            [],
            manager,
          );
        else
          await this.store.event(
            instance,
            'task.reminder',
            task.id,
            task.assigneeId,
            manager,
            `timer:${timer.id}`,
          );
      } else {
        if (node?.timeout) next = nextReminder(node.timeout, deadline, now);
        await this.store.event(
          instance,
          'task.reminder',
          task.id,
          task.assigneeId,
          manager,
          'timer:' + timer.id + ':' + timer.dueAt.getTime(),
        );
      }
      await this.store.record(
        instance,
        'timeout',
        null,
        task,
        outcome,
        [],
        manager,
      );
      await this.store.save(instance, manager);
    }
    await this.repos.for(WorkflowTimer).update(
      [timer.id],
      {
        status: next ? 'pending' : 'done',
        ...(next ? { dueAt: next, attempts: 0 } : {}),
        claimToken: null,
        claimedUntil: null,
        lastError: null,
      },
      manager,
    );
  }
}
