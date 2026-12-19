import { Injectable } from '@nestjs/common';
import { DataSource, type EntityManager } from 'typeorm';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { IdempotencyLedger } from '../../../core/security/idempotency.ledger.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { WorkflowDefinitionService } from './workflow-definition.service.js';
import { WorkflowApplicationDraft } from '../entity/workflow-application-draft.entity.js';
import type { ApplicationInput } from '../dto/workflow-runtime.dto.js';
import { runtimeNodes, validateWorkflowSelections } from './workflow-plan.js';
import { workflowFailure } from './workflow-failure.js';

@Injectable()
export class WorkflowDraftsService {
  constructor(
    private readonly context: RequestContext,
    private readonly ledger: IdempotencyLedger,
    private readonly repos: TenantRepositoryFactory,
    private readonly definitions: WorkflowDefinitionService,
    private readonly db: DataSource,
  ) {}
  private ownedDrafts(manager: EntityManager) {
    return this.repos
      .for(WorkflowApplicationDraft)
      .query('d', manager)
      .andWhere('d.createdBy = :owner AND d.orgId <=> :org', {
        owner: this.currentUser(),
        org: this.context.current().orgId,
      });
  }

  async applicationDrafts(page: number) {
    const [rows, total] = await this.ownedDrafts(this.db.manager)
      .select(['d.id', 'd.name', 'd.updatedAt'])
      .andWhere('d.instanceId IS NULL')
      .orderBy('d.updatedAt', 'DESC')
      .addOrderBy('d.id', 'DESC')
      .skip((page - 1) * 20)
      .take(20)
      .getManyAndCount();
    return {
      list: rows.map(({ id, name, updatedAt }) => ({ id, name, updatedAt })),
      total,
    };
  }

  async applicationDraft(id: string) {
    const row = await this.ownedDrafts(this.db.manager)
      .andWhere('d.id = :id AND d.instanceId IS NULL', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return this.draftView(row);
  }

  private draftView({
    id,
    version,
    definitionId,
    name,
    values,
    selections,
  }: WorkflowApplicationDraft) {
    return { id, version, definitionId, name, values, selections };
  }

  checkApplication(body: ApplicationInput) {
    if (Boolean(body.draftId) !== Boolean(body.version))
      throw crudErrors.badRequest('请提供草稿及其版本');
    if (
      Buffer.byteLength(JSON.stringify([body.values, body.selections])) > 65536
    )
      throw crudErrors.badRequest('填写内容最多64KiB');
  }

  async lockApplicationDraft(body: ApplicationInput, manager: EntityManager) {
    if (!body.draftId) return;
    const row = await this.ownedDrafts(manager)
      .andWhere('d.id = :id', { id: body.draftId })
      .setLock('pessimistic_write')
      .getOne();
    if (!row || row.definitionId !== body.definitionId)
      throw crudErrors.notFound();
    if (!row.instanceId && row.version !== body.version)
      throw crudErrors.versionConflict();
    return row;
  }

  saveApplicationDraft(body: ApplicationInput) {
    this.checkApplication(body);
    return this.ledger
      .transaction(async (manager) => {
        const existing = await this.lockApplicationDraft(body, manager);
        if (existing?.instanceId)
          throw new BusinessException(
            ErrorCode.Conflict,
            '草稿已经发起审批',
            409,
          );
        const definition = await this.definitions.publishedVersion(
          body.definitionId,
          manager,
        );
        if (definition.businessType)
          throw crudErrors.badRequest('请从业务单据发起审批');
        validateWorkflowSelections(
          runtimeNodes(definition.designer),
          body.selections ?? {},
          'draft',
        );
        const repo = this.repos.for(WorkflowApplicationDraft);
        const data = {
          definitionId: definition.id,
          name: definition.name,
          values: body.values,
          selections: body.selections ?? {},
        };
        const id = existing?.id ?? (await repo.insert(data, manager));
        if (existing) await repo.update([id], data, manager);
        const row = await this.ownedDrafts(manager)
          .andWhere('d.id = :id', { id })
          .getOneOrFail();
        return this.draftView(row);
      })
      .catch(workflowFailure);
  }
  private currentUser() {
    const ctx = this.context.current();
    if (!ctx.userId || ctx.ignoreTenant) throw crudErrors.notFound();
    return ctx.userId;
  }
}
