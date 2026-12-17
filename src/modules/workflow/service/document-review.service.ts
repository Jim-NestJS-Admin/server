import {
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { EntityManager } from 'typeorm';
import { BaseService } from '../../../core/crud/base.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { PermissionService } from '../../../core/permission/permission.service.js';
import { BusinessSources, type DocumentResult } from './business-sources.js';
import { WorkflowRuntimeService } from './workflow-runtime.service.js';
import { WorkflowDefinitionService } from './workflow-definition.service.js';
import type { Type } from '@nestjs/common';
import type { BaseEntity } from '../../../core/crud/index.js';
import type {
  OrderReviewBody,
  OrderReviewPlan,
} from '../dto/document-review.dto.js';
interface ReviewRow extends BaseEntity {
  approvalStatus: 'draft' | 'running' | 'approved' | 'withdrawn' | 'returned';
  approvalId: string | null;
}
// 来源、条件和快照只由业务模块声明，列表权限不能替代详情权限。
@Injectable()
export abstract class DocumentReviewService<T extends ReviewRow>
  extends BaseService<T>
  implements OnModuleInit
{
  protected abstract readonly entity: Type<T>;
  protected abstract readonly source: 'order/test' | 'purchasing/supplier';
  protected abstract readonly fields: ReadonlyArray<{
    field: keyof T & string;
    title: string;
    numeric?: boolean;
    queryable?: boolean;
  }>;
  protected abstract readonly enabledField: keyof T & string;
  protected abstract isEnabled(row: T): boolean;
  private get infoPermission() {
    return this.source.replace('/', ':') + ':info';
  }
  constructor(
    private readonly workflows: WorkflowRuntimeService,
    private readonly definitions: WorkflowDefinitionService,
    private readonly sources: BusinessSources,
    private readonly permissions: PermissionService,
    private readonly repos: TenantRepositoryFactory,
    private readonly context: RequestContext,
    private readonly cls: ClsService,
  ) {
    super();
  }
  onModuleInit() {
    this.sources.register({
      businessType: this.source,
      permission: this.infoPermission,
      fields: this.fields.map(({ field, title, numeric, queryable }) => ({
        field,
        title,
        type: numeric ? 'number' : 'string',
        component: numeric ? 'inputNumber' : 'input',
        visible: true,
        queryable: queryable ?? true,
        multiple: false,
        required: false,
        multilingual: false,
        options: [],
        validation: {},
      })),
      read: async (id, m, reference) => {
        const row = await this.readable(id, m);
        if (!row) throw crudErrors.notFound();
        const version = Number(reference.split(':')[1]);
        if (
          !this.isEnabled(row) ||
          row.version !== version + (row.approvalStatus === 'running' ? 1 : 0)
        )
          throw crudErrors.versionConflict();
        return Object.fromEntries(
          this.fields.map(({ field }) => [field, row[field]]),
        );
      },
      history: async (id, values, m) =>
        (await this.readable(id, m)) ? values : undefined,
      writeBack: (result, m) => this.applyResult(result, m),
    });
  }
  // 办理人的流程权限不能替代单据详情权限。任一关键字段受限都不能据此核价。
  private async readable(id: string, manager: EntityManager) {
    const actor = this.context.current();
    return this.cls.runWith({}, async () => {
      this.context.establish('admin', actor);
      await this.permissions.authorize(this.infoPermission);
      const row = await this.select(manager, 'info')
        .andWhere('e.id=:id', { id })
        .getOne();
      if (!row) return;
      const projected = this.toRow(row) as Record<string, unknown>;
      const states = projected._fieldState as
        Record<string, string> | undefined;
      if (
        [...this.fields.map((f) => f.field), this.enabledField].some(
          (k) => !Object.hasOwn(projected, k) || states?.[k] === 'masked',
        )
      )
        return;
      return row;
    });
  }
  private ensureEditable(row: T) {
    if (row.approvalStatus === 'running' || row.approvalStatus === 'approved')
      throw crudErrors.badRequest('审批中或已通过的单据不可修改或删除');
  }
  protected override async beforeUpdate(_data: Partial<T>, row: T) {
    this.ensureEditable(row);
  }
  protected override async beforeDelete(rows: T[]) {
    rows.forEach((row) => this.ensureEditable(row));
  }
  private async requireStart() {
    const { codes } = await this.permissions.permissions();
    if (
      !codes.includes('workflow:instance:add') ||
      !codes.includes(this.infoPermission)
    )
      throw new ForbiddenException();
  }
  async plan(): Promise<OrderReviewPlan> {
    await this.requireStart();
    const flow = await this.definitions.publishedDocument(
      this.source,
      this.crud.dataSource.manager,
    );
    return {
      definitionId: flow?.id ?? null,
      name: flow?.name ?? null,
      revision: flow?.revision ?? null,
    };
  }
  async submit(body: OrderReviewBody) {
    await this.requireStart();
    return this.transaction(async ({ manager }) => {
      const row = await this.select(manager, 'update')
        .andWhere('e.id=:id', { id: body.id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      if (row.version !== body.version) throw crudErrors.versionConflict();
      this.ensureEditable(row);
      if (!this.isEnabled(row))
        throw crudErrors.badRequest('仅启用的单据可送审');
      const flow = await this.definitions.publishedDocument(
        this.source,
        manager,
        true,
      );
      if (!flow || flow.id !== body.definitionId)
        throw crudErrors.badRequest('审批流程已变化，请重新选择');
      const instanceId = await this.workflows.startDocument(
        this.source,
        flow.id,
        row.id,
        row.version,
        manager,
      );
      const changed = await this.repos
        .for<ReviewRow>(this.entity)
        .update(
          [row.id],
          { approvalStatus: 'running', approvalId: instanceId },
          manager,
        );
      if (changed !== 1) throw crudErrors.versionConflict();
      return { instanceId };
    });
  }
  // 只允许当前绑定的实例更新送审时锁定的版本。旧回调不得覆盖新一轮结果。
  private async applyResult(
    { businessId, id, status }: DocumentResult,
    manager: EntityManager,
  ) {
    const [recordId, version] = businessId.split(':');
    const repo = this.repos.for<ReviewRow>(this.entity);
    const row = await repo
      .query('e', manager)
      .andWhere('e.id=:recordId', { recordId })
      .setLock('pessimistic_write')
      .getOne();
    if (!row || row.approvalId !== id) throw crudErrors.versionConflict();
    if (row.approvalStatus === status) return;
    if (row.approvalStatus !== 'running' || row.version !== Number(version) + 1)
      throw crudErrors.versionConflict();
    if (
      (await repo.update([row.id], { approvalStatus: status }, manager)) !== 1
    )
      throw crudErrors.versionConflict();
  }
}
