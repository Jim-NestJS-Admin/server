import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { BaseService } from '../../../core/crud/base.service.js';
import type { CrudAction } from '../../../core/crud/crud.types.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import {
  WorkflowInstance,
  WorkflowTask,
  WorkflowRecord,
} from '../entity/workflow-runtime.entity.js';

@Injectable()
export class WorkflowInstanceService extends BaseService<WorkflowInstance> {
  /** 参与范围与单据详情一致。子查询沿用租户仓储，外层沿用实例数据范围。 */
  forParticipant(
    manager: EntityManager,
    userId: string,
    tasks: import('typeorm').SelectQueryBuilder<WorkflowTask>,
  ) {
    return this.select(manager, 'info')
      .andWhere(
        `(e.applicantId = :historyViewer OR e.id IN (${tasks.getQuery()}))`,
        { historyViewer: userId },
      )
      .setParameters(tasks.getParameters());
  }
  async shared(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id', { id })
      .setLock('pessimistic_read')
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async available(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async locked(id: string, manager: EntityManager) {
    const row = await this.lockedIfPresent(id, manager);
    if (!row) throw crudErrors.notFound();
    return row;
  }
  async lockedIfPresent(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id', { id })
      .setLock('pessimistic_write')
      .getOne();
    return row;
  }
  async result(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    const result = this.toRow(row);
    await this.withDisplay([result]);
    return result;
  }
}

@Injectable()
export class WorkflowTaskService extends BaseService<WorkflowTask> {
  /** 待办和已办接口只能看本人任务；额外收窄条件不代替框架数据范围。 */
  protected override select(manager: EntityManager, action: CrudAction) {
    return super
      .select(manager, action)
      .andWhere('e.assigneeId = :__assignee', {
        __assignee: this.crud.context.current().userId,
      });
  }
  /** 仅分析本人的可见审批任务，按节点标识和名称归并，不返回人员或单据。 */
  async bottlenecks(days: number) {
    const required = [
      'deadline',
      'createdAt',
      'completedAt',
      'nodeId',
      'name',
      'kind',
      'status',
    ];
    if (
      this.crud.authz.get()?.permission !== 'workflow:task:page' ||
      !required.every(this.queryableByAll())
    )
      throw crudErrors.notFound();
    const asOf = new Date();
    const since = new Date(asOf.getTime() - days * 86400000);
    const nodes = await this.select(this.crud.dataSource.manager, 'page')
      .andWhere('e.kind = :kind', { kind: 'approve' })
      .andWhere(
        "(e.status='pending' OR (e.status IN ('approved','rejected') AND e.completedAt >= :since AND e.completedAt <= :asOf))",
        { since, asOf },
      )
      .select('e.nodeId', 'nodeId')
      .addSelect('e.name', 'name')
      .addSelect("COUNT(IF(e.status='pending',1,NULL))", 'pending')
      .addSelect(
        "COUNT(IF(e.status='pending' AND e.deadline < :asOf,1,NULL))",
        'overdue',
      )
      .addSelect("COUNT(IF(e.status!='pending',1,NULL))", 'handled')
      .addSelect(
        "ROUND(AVG(IF(e.status!='pending',TIMESTAMPDIFF(SECOND, e.createdAt, e.completedAt),NULL)))",
        'avgSeconds',
      )
      .addSelect(
        "MAX(IF(e.status='pending',TIMESTAMPDIFF(SECOND, e.createdAt, :asOf),NULL))",
        'longestWaitSeconds',
      )
      .groupBy('e.nodeId')
      .addGroupBy('e.name')
      .orderBy('overdue', 'DESC')
      .addOrderBy('pending', 'DESC')
      .addOrderBy('avgSeconds', 'DESC')
      .addOrderBy('e.nodeId', 'ASC')
      .addOrderBy('e.name', 'ASC')
      .limit(51)
      .getRawMany<{
        nodeId: string;
        name: string;
        pending: string;
        overdue: string;
        handled: string;
        avgSeconds: string | null;
        longestWaitSeconds: string | null;
      }>();
    return {
      scope: 'mine',
      asOf: asOf.toISOString(),
      completedSince: since.toISOString(),
      truncated: nodes.length > 50,
      nodes: nodes.slice(0, 50).map((r) => ({
        ...r,
        pending: Number(r.pending),
        overdue: Number(r.overdue),
        handled: Number(r.handled),
        avgSeconds: r.avgSeconds === null ? null : Number(r.avgSeconds),
        longestWaitSeconds:
          r.longestWaitSeconds === null ? null : Number(r.longestWaitSeconds),
      })),
    };
  }

  /** 先按本人范围定位实例，不持有单条待办锁等待同组其他待办。 */
  async instanceForAction(id: string) {
    const row = await this.select(this.crud.dataSource.manager, 'info')
      .select(['e.id', 'e.instanceId'])
      .andWhere('e.id = :id', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row.instanceId;
  }
  async locked(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id', { id })
      .setLock('pessimistic_write')
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
}

@Injectable()
export class WorkflowRecordService extends BaseService<WorkflowRecord> {
  async attachment(
    id: string,
    instanceId: string,
    fileId: string,
    manager: EntityManager,
  ) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id AND e.instanceId = :instanceId', { id, instanceId })
      .getOne();
    const visible = row ? this.toRow(row) : null;
    if (
      !visible ||
      !Array.isArray(visible.attachmentIds) ||
      !visible.attachmentIds.includes(fileId)
    )
      throw crudErrors.notFound();
  }
}
