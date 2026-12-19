import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { WorkflowRuntimeStore } from './workflow-runtime.store.js';
import { WorkflowDefinitionService } from './workflow-definition.service.js';
import { WorkflowDelegationService } from './workflow-delegation.service.js';
import type { WorkflowWait } from './workflow-engine.js';
import { WorkflowPlanner, runtimeNodes } from './workflow-plan.js';
import {
  WorkflowTask,
  type WorkflowInstance,
} from '../entity/workflow-runtime.entity.js';
import { WorkflowTimer } from '../entity/workflow-timer.entity.js';
import { checkReviewer, NO_SELF_REVIEW } from './node-hooks.js';

/** 派单、委托和转交共用候选人及自审检查。沿用调用方锁定的实例和事务。 */
@Injectable()
export class WorkflowAssignmentService {
  constructor(
    private readonly store: WorkflowRuntimeStore,
    private readonly directory: SystemDirectory,
    private readonly repos: TenantRepositoryFactory,
    private readonly planner: WorkflowPlanner,
    private readonly definitions: WorkflowDefinitionService,
    private readonly delegations: WorkflowDelegationService,
  ) {}
  async assign(
    instance: WorkflowInstance,
    wait: WorkflowWait,
    key: string,
    manager: EntityManager,
  ) {
    const owner = instance.actors[wait.nodeId]![wait.index]!;
    const delegate = instance.designer.nodes.find((n) => n.id === wait.nodeId)
      ?.allowDelegation
      ? await this.delegations.resolve(
          owner,
          instance.applicantOrgId,
          instance.applicantId,
          manager,
        )
      : undefined;
    if (delegate) instance.actors[wait.nodeId]![wait.index] = delegate;
    const assigned = await this.createTask(
      instance,
      wait.nodeId,
      delegate ?? owner,
      wait.index,
      key,
      'pending',
      manager,
    );
    if (delegate)
      await this.store.record(
        instance,
        'delegate',
        owner,
        assigned,
        '',
        [],
        manager,
        undefined,
        delegate,
      );
  }
  async createTask(
    instance: WorkflowInstance,
    nodeId: string,
    userId: string,
    actorIndex: number,
    executionId: string,
    status: 'pending' | 'approved' | 'copied',
    manager: EntityManager,
  ) {
    const node = runtimeNodes(instance.designer).find((n) => n.id === nodeId);
    if (
      !node ||
      !userId ||
      (!(node.claimPool && userId === '0') &&
        !(await this.directory.workflowEnabledUsers([userId], manager)).length)
    )
      throw crudErrors.badRequest('办理人已停用或删除，请联系管理员调整流程');
    if (
      status !== 'copied' &&
      (this.definitions.sources.preventsSelfReview(instance.businessType) ||
        node.hooks?.includes(NO_SELF_REVIEW))
    )
      checkReviewer(instance.applicantId, userId);
    const candidates = await this.planner.candidates(
      node,
      instance.applicantId,
      instance.applicantOrgId,
      manager,
    );
    if (candidates && !candidates.includes(userId))
      throw crudErrors.badRequest('办理人不在当前节点候选范围内');
    const deadline =
      status === 'pending' && node.timeout
        ? new Date(Date.now() + node.timeout.minutes * 60000)
        : null;
    const values: Partial<WorkflowTask> = {
      deadline,
      instanceId: instance.id,
      round: instance.round,
      nodeId,
      name: node.name,
      assigneeId: userId,
      actorIndex,
      executionId,
      status,
      kind: status === 'copied' ? 'copy' : 'approve',
      fieldPermissions: node.fieldPermissions ?? {},
      viewerIds: userId === '0' ? [] : [userId],
      completedAt: status === 'pending' ? null : new Date(),
      lastUrgedAt: null,
    };
    const id = await this.repos.for(WorkflowTask).insert(values, manager);
    const task = Object.assign(new WorkflowTask(), values, { id });
    if (userId === '0') return task;
    if (!instance.viewerIds.includes(userId)) instance.viewerIds.push(userId);
    if (status === 'pending') {
      await this.store.event(instance, 'task.created', id, userId, manager);
      if (node.timeout && deadline)
        await this.repos.for(WorkflowTimer).insert(
          {
            instanceId: instance.id,
            taskId: id,
            dueAt: new Date(
              deadline.getTime() - (node.timeout.advanceMinutes ?? 0) * 60000,
            ),
            action: node.timeout.action,
            status: 'pending',
            claimToken: null,
            claimedUntil: null,
            attempts: 0,
            lastError: null,
          },
          manager,
        );
    } else if (status === 'copied')
      await this.store.event(instance, 'task.copied', id, userId, manager);
    return task;
  }

  async reassign(
    instance: WorkflowInstance,
    task: WorkflowTask,
    target: string,
    actor: string | null,
    comment: string,
    ids: string[],
    manager: EntityManager,
    kind:
      'transfer' | 'pre_sign' | 'consult' | 'sign_ok' | 'reply' = 'transfer',
  ) {
    if (
      target === task.assigneeId ||
      instance.actors[task.nodeId]?.includes(target)
    )
      throw crudErrors.badRequest('不能转交给本人或当前节点已有的办理人');
    if (!(await this.directory.workflowEnabledUsers([target], manager)).length)
      throw crudErrors.badRequest('接收人不存在、已停用或不在当前租户');
    await this.store.finishTask(task, 'transferred', manager);
    // 旧任务保留历史，释放同一引擎执行编号给新待办；节点参与人顺序只替换这一项。
    await this.repos
      .for(WorkflowTask)
      .update(
        [task.id],
        { executionId: `${task.executionId}:old:${task.id}` },
        manager,
      );
    instance.actors[task.nodeId]![task.actorIndex] = target;
    await this.createTask(
      instance,
      task.nodeId,
      target,
      task.actorIndex,
      task.executionId,
      'pending',
      manager,
    );
    await this.store.record(
      instance,
      kind,
      actor,
      task,
      comment,
      ids,
      manager,
      undefined,
      target,
    );
    await this.store.event(
      instance,
      'task.cancelled',
      task.id,
      task.assigneeId,
      manager,
    );
  }
}
