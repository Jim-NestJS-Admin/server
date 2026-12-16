import { Injectable, HttpException } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { SystemOperationRecorder } from '../../system-log/service/system-audit.service.js';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { WorkflowDelegation } from '../entity/workflow-delegation.entity.js';
import type {
  DelegationBody,
  DelegationView,
} from '../dto/workflow-delegation.dto.js';
@Injectable()
export class WorkflowDelegationService {
  constructor(
    private readonly repos: TenantRepositoryFactory,
    private readonly context: RequestContext,
    private readonly permissions: PermissionService,
    private readonly directory: SystemDirectory,
    private readonly audit: SystemOperationRecorder,
    private readonly db: DataSource,
  ) {}
  private find(owner: string, orgId: string | null, m: EntityManager) {
    return this.repos
      .for(WorkflowDelegation)
      .query('d', m)
      .andWhere('d.ownerId=:owner AND d.orgKey=:org', {
        owner,
        org: orgId ?? '0',
      });
  }
  private view(row: WorkflowDelegation | null): DelegationView {
    return {
      version: row?.version ?? 0,
      delegateId: row?.delegateId ?? undefined,
      startsAt: row?.startsAt?.getTime(),
      endsAt: row?.endsAt?.getTime(),
    };
  }
  private self() {
    const ctx = this.context.current();
    if (!ctx.userId || ctx.ignoreTenant) throw crudErrors.notFound();
    return { owner: ctx.userId, org: ctx.orgId };
  }
  async mine() {
    const { owner, org } = this.self();
    return this.view(await this.find(owner, org, this.db.manager).getOne());
  }
  private async eligible(
    owner: string,
    target: string,
    orgId: string | null,
    m: EntityManager,
  ) {
    if (
      owner === target ||
      (await this.directory.workflowEnabledUsers([owner, target], m)).length !==
        2
    )
      return false;
    const { tenantId } = this.context.current();
    const allowed = (userId: string) =>
      this.context.runFresh({ userId, orgId, tenantId }, () =>
        this.permissions.permissions(),
      );
    try {
      if (!(await allowed(owner)).codes.includes('workflow:task:transfer'))
        return false;
      const { codes } = await allowed(target);
      return [
        'workflow:task:page',
        'workflow:instance:info',
        'workflow:task:approve',
        'workflow:task:reject',
      ].every((code) => codes.includes(code));
    } catch (e) {
      if (e instanceof HttpException && [401, 403].includes(e.getStatus()))
        return false;
      throw e;
    }
  }
  async save(body: DelegationBody, m: EntityManager) {
    const { owner, org } = this.self();
    const current = await this.find(owner, org, m)
      .setLock('pessimistic_write')
      .getOne();
    if ((current?.version ?? 0) !== body.version)
      throw crudErrors.versionConflict();
    const { delegateId, startsAt, endsAt } = body;
    const now = Date.now();
    if (body.enabled) {
      if (
        !delegateId ||
        !startsAt ||
        !endsAt ||
        startsAt < now - 300000 ||
        endsAt <= now ||
        startsAt >= endsAt ||
        endsAt > now + 90 * 86400000
      )
        throw crudErrors.badRequest('请在未来90天内设置有效的委托时间');
      if (!(await this.eligible(owner, delegateId, org, m)))
        throw crudErrors.badRequest('请选择当前组织下有审批权限的其他成员');
    } else if (!current) return { version: 0 };
    const patch = body.enabled
      ? {
          delegateId: delegateId!,
          startsAt: new Date(startsAt!),
          endsAt: new Date(endsAt!),
        }
      : { delegateId: null, startsAt: null, endsAt: null };
    const repo = this.repos.for(WorkflowDelegation);
    if (current) await repo.update([current.id], patch, m);
    else await repo.insert({ ownerId: owner, orgKey: org ?? '0', ...patch }, m);
    const next = this.view(await this.find(owner, org, m).getOneOrFail());
    await this.audit.configuration(
      m,
      'workflow.delegation.change',
      'workflow/task',
      this.view(current),
      next,
    );
    return next;
  }
  async resolve(
    owner: string,
    orgId: string | null,
    applicant: string,
    m: EntityManager,
  ) {
    const row = await this.find(owner, orgId, m)
      .setLock('pessimistic_read')
      .getOne();
    const now = Date.now();
    if (
      !row?.delegateId ||
      !row.startsAt ||
      !row.endsAt ||
      row.startsAt.getTime() > now ||
      row.endsAt.getTime() <= now ||
      row.delegateId === applicant
    )
      return;
    if (await this.eligible(owner, row.delegateId, orgId, m))
      return row.delegateId;
  }
}
