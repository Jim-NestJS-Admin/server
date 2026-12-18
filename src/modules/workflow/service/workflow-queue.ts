import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import {
  WorkflowInstance,
  WorkflowTask,
} from '../entity/workflow-runtime.entity.js';
import type { QueueQuery, QueueTask } from '../dto/workflow-runtime.dto.js';
import { runtimeNodes } from './workflow-plan.js';

// 认领前尚不是参与者。只返回队列元数据，不能借此读取流程详情、字段或附件。
@Injectable()
export class WorkflowQueue {
  constructor(
    private readonly context: RequestContext,
    private readonly repos: TenantRepositoryFactory,
    private readonly directory: SystemDirectory,
  ) {}
  async operator(manager: EntityManager) {
    const { userId, orgId } = this.context.current();
    const operator =
      userId && (await this.directory.workflowIdentity(userId, orgId, manager));
    if (!operator) throw crudErrors.notFound();
    return operator;
  }
  async candidates(
    instance: WorkflowInstance,
    task: WorkflowTask,
    manager: EntityManager,
  ) {
    const node = runtimeNodes(instance.designer).find(
      (n) => n.id === task.nodeId,
    );
    if (!node?.claimPool || !node.actor) return [];
    const ids = node.actor.ids ?? [];
    const users =
      node.actor.type === 'roles'
        ? await this.directory.workflowActors(
            'roles',
            instance.applicantId,
            instance.applicantOrgId,
            ids,
            1,
            manager,
          )
        : ids;
    return this.directory.workflowReviewers(
      users.filter((id) => id !== instance.applicantId),
      instance.applicantOrgId,
      manager,
    );
  }
  async page(input: QueueQuery, manager: EntityManager) {
    const operator = await this.operator(manager);
    const kind = input.kind ?? 'claim';
    if (kind !== 'claim' && !operator.administrator)
      throw crudErrors.notFound();
    const q = this.repos
      .for(WorkflowTask)
      .query('t', manager)
      .andWhere("t.status='pending' AND t.kind='approve' AND t.id > :cursor", {
        cursor: input.after ?? '0',
      });
    if (kind === 'claim') q.andWhere('t.assigneeId = 0');
    if (kind === 'handover') q.andWhere('t.assigneeId <> 0');
    const batch = await q.orderBy('t.id', 'ASC').limit(51).getMany();
    const tasks = batch.slice(0, 50);
    const instances = tasks.length
      ? await this.repos
          .for(WorkflowInstance)
          .query('i', manager)
          .select([
            'i.id',
            'i.applicantId',
            'i.applicantOrgId',
            'i.designer',
            'i.round',
          ])
          .andWhere(
            "i.id IN (:...ids) AND i.status='running' AND i.applicantOrgId <=> :org",
            { ids: tasks.map((t) => t.instanceId), org: operator.orgId },
          )
          .getMany()
      : [];
    const index = new Map(instances.map((i) => [i.id, i]));
    const owners = tasks
      .filter((t) => t.assigneeId !== '0' && index.has(t.instanceId))
      .map((t) => t.assigneeId);
    const names = await this.directory.workflowMemberSummaries(owners, manager);
    const enabled = new Set(
      await this.directory.workflowEnabledUsers(owners, manager),
    );
    const reviewers = new Set(
      await this.directory.workflowReviewers(
        [...enabled],
        operator.orgId,
        manager,
      ),
    );
    const rows: QueueTask[] = [];
    for (const task of tasks) {
      const i = index.get(task.instanceId);
      if (!i || i.round !== task.round) continue;
      const owner = task.assigneeId;
      let state: QueueTask['state'] = enabled.has(owner)
        ? 'assigned'
        : 'inactive';
      if (owner === '0') {
        const candidates = await this.candidates(i, task, manager);
        if (kind === 'claim' && !candidates.includes(operator.userId)) continue;
        state = candidates.length ? 'open' : 'vacant';
      } else if (state === 'assigned' && !reviewers.has(owner)) state = 'moved';
      else if (state === 'assigned') {
        const node = runtimeNodes(i.designer).find((n) => n.id === task.nodeId);
        if (
          node?.actor?.type === 'roles' &&
          !(
            await this.directory.workflowActors(
              'roles',
              i.applicantId,
              i.applicantOrgId,
              node.actor.ids ?? [],
              1,
              manager,
            )
          ).includes(owner)
        )
          state = 'moved';
      }
      if (kind === 'exceptions' && (state === 'assigned' || state === 'open'))
        continue;
      rows.push({
        id: task.id,
        version: task.version,
        name: task.name,
        createdAt: task.createdAt.toISOString(),
        state,
        assignee: names.get(owner)?.name,
      });
    }
    return {
      rows,
      administrator: operator.administrator,
      ...(batch.length > 50 ? { after: tasks.at(-1)!.id } : {}),
    };
  }
}
