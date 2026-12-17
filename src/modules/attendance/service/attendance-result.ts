import { RequestContext } from '../../../core/tenant/request-context.js';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { type EntityManager } from 'typeorm';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import {
  NotificationBusinessRegistry,
  type WorkflowBusinessConsumer,
} from '../../notify/service/notify-ports.js';
import { AttendanceLeave } from '../entity/leave.entity.js';
@Injectable()
export class AttendanceResult
  implements OnModuleInit, WorkflowBusinessConsumer
{
  readonly type = 'attendance/leave';
  constructor(
    private readonly context: RequestContext,
    private readonly registry: NotificationBusinessRegistry,
    private readonly repos: TenantRepositoryFactory,
  ) {}
  onModuleInit() {
    this.registry.register(this);
  }
  async approved(
    { leave, eventKey }: Parameters<WorkflowBusinessConsumer['approved']>[0],
    manager: EntityManager,
  ) {
    if (!leave) throw new Error('缺失已核准的考勤数据');
    const repo = this.repos.for(AttendanceLeave);
    const found = await repo
      .query('r', manager)
      .andWhere('r.instanceId = :id', { id: leave.instanceId })
      .getOne();
    if (found) {
      if (
        found.eventKey !== eventKey ||
        found.date !== leave.date ||
        found.endDate !== (leave.endDate ?? null) ||
        found.applicantId !== leave.applicantId ||
        found.submissionId !== leave.submissionId ||
        found.orgId !== leave.orgId
      )
        throw new Error('同一审批实例的考勤结果不一致');
      return;
    }
    const { orgId, ...values } = leave;
    await this.context.run(
      { tenantId: this.context.current().tenantId, orgId: orgId ?? undefined },
      () => repo.insert({ ...values, eventKey }, manager),
    );
  }
}
