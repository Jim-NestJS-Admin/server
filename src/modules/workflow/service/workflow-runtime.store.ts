import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { WorkflowDefinitionService } from './workflow-definition.service.js';
import { WorkflowInstanceService } from './workflow-runtime-views.service.js';
import {
  WorkflowInstance,
  WorkflowTask,
  WorkflowRecord,
  WorkflowOutbox,
} from '../entity/workflow-runtime.entity.js';
import { WorkflowTimer } from '../entity/workflow-timer.entity.js';

/** 实例、待办、记录与发件箱共用调用方事务。只按既定顺序加锁，不开启独立事务。 */
@Injectable()
export class WorkflowRuntimeStore {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly instances: WorkflowInstanceService,
    private readonly definitions: WorkflowDefinitionService,
  ) {}
  pending(instanceId: string, manager: EntityManager) {
    return this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :instanceId AND t.status = :status', {
        instanceId,
        status: 'pending',
      })
      .orderBy('t.id', 'ASC')
      .setLock('pessimistic_write')
      .getMany();
  }
  async cancelPending(instance: WorkflowInstance, manager: EntityManager) {
    for (const task of await this.pending(instance.id, manager)) {
      await this.finishTask(task, 'cancelled', manager);
      await this.event(
        instance,
        'task.cancelled',
        task.id,
        task.assigneeId,
        manager,
      );
    }
  }
  async finishTask(
    task: WorkflowTask,
    status: WorkflowTask['status'],
    manager: EntityManager,
  ) {
    await this.repos
      .for(WorkflowTask)
      .update([task.id], { status, completedAt: new Date() }, manager);
    const timers = await this.repos
      .for(WorkflowTimer)
      .query('r', manager)
      .andWhere('r.taskId = :id AND r.status IN (:...states)', {
        id: task.id,
        states: ['pending', 'claimed'],
      })
      .setLock('pessimistic_write')
      .getMany();
    for (const timer of timers)
      await this.repos
        .for(WorkflowTimer)
        .update(
          [timer.id],
          { status: 'cancelled', claimToken: null, claimedUntil: null },
          manager,
        );
  }
  async record(
    instance: WorkflowInstance,
    action: WorkflowRecord['action'],
    actorId: string | null,
    task: WorkflowTask | null,
    comment: string,
    attachmentIds: string[],
    manager: EntityManager,
    nodeId?: string,
    targetUserId: string | null = null,
    formPatch: Record<string, unknown> = {},
  ) {
    return this.repos.for(WorkflowRecord).insert(
      {
        instanceId: instance.id,
        round: instance.round,
        taskId: task?.id ?? null,
        nodeId: nodeId ?? task?.nodeId ?? null,
        action,
        targetUserId,
        formPatch,
        actorId,
        comment,
        attachmentIds,
        submissionId: instance.submissionId,
        viewerIds: [...instance.viewerIds],
      },
      manager,
    );
  }
  event(
    instance: WorkflowInstance,
    event: WorkflowOutbox['event'],
    taskId: string | null,
    recipientId: string | null,
    manager: EntityManager,
    suffix = '',
    attendance: WorkflowOutbox['attendance'] = null,
  ) {
    if (recipientId === '0') return;
    return this.repos.for(WorkflowOutbox).insert(
      {
        attendance,
        eventKey: `${event}:${taskId ?? instance.id}:r${instance.round}:${suffix}`,
        event,
        instanceId: instance.id,
        taskId,
        recipientId,
        status: 'pending',
      },
      manager,
    );
  }
  async updateViewers(instance: WorkflowInstance, manager: EntityManager) {
    const tasks = await this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere('t.instanceId = :id AND t.status IN (:...states)', {
        id: instance.id,
        states: ['pending', 'approved', 'rejected', 'transferred', 'copied'],
      })
      .getMany();
    instance.viewerIds = [
      ...new Set([
        instance.applicantId,
        ...tasks.map((t) => t.assigneeId).filter((id) => id !== '0'),
      ]),
    ];
    const records = await this.repos
      .for(WorkflowRecord)
      .query('r', manager)
      .andWhere('r.instanceId = :id', { id: instance.id })
      .getMany();
    if (records.length)
      await this.repos.for(WorkflowRecord).update(
        records.map((r) => r.id),
        { viewerIds: [...instance.viewerIds] },
        manager,
      );
  }
  async save(instance: WorkflowInstance, manager: EntityManager) {
    if (
      instance.version !== undefined &&
      (await this.instances.locked(instance.id, manager)).version !==
        instance.version
    )
      throw crudErrors.versionConflict();
    await this.definitions.sources.writeBack(instance, manager);
    await this.updateViewers(instance, manager);
    return this.repos.for(WorkflowInstance).update(
      [instance.id],
      {
        status: instance.status,
        endedAt: instance.endedAt,
        engineState: instance.engineState,
        actors: instance.actors,
        decisions: instance.decisions,
        formChanges: instance.formChanges,
        viewerIds: instance.viewerIds,
        submissionId: instance.submissionId,
        round: instance.round,
        applicantRoles: instance.applicantRoles,
        selections: instance.selections,
      },
      manager,
    );
  }
  async cancelOrphanTimer(
    id: string,
    claimToken: string,
    manager: EntityManager,
  ) {
    const row = await this.repos
      .for(WorkflowTimer)
      .query('r', manager)
      .andWhere('r.id = :id', { id })
      .setLock('pessimistic_write')
      .getOne();
    if (row?.status === 'claimed' && row.claimToken === claimToken)
      await this.repos.for(WorkflowTimer).update(
        [id],
        {
          status: 'cancelled',
          claimToken: null,
          claimedUntil: null,
          lastError: '关联实例或待办已不存在，计时器已取消',
        },
        manager,
      );
  }
}
