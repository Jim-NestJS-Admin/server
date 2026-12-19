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
import { priceReviewLines, type ReviewLines } from './review-lines.js';
import type { CrudTx } from '../../../core/crud/crud.types.js';
interface ReviewRow extends BaseEntity {
  reviewTotal?: string;
  approvalStatus: 'draft' | 'running' | 'approved' | 'withdrawn' | 'returned';
  approvalId: string | null;
}
// 来源、条件和快照只由业务模块声明，列表权限不能替代详情权限。
@Injectable()
export abstract class DocumentReviewService<T extends ReviewRow>
  extends BaseService<T>
  implements OnModuleInit
{
  protected readonly lines?: ReviewLines;
  protected abstract readonly entity: Type<T>;
  protected abstract readonly source: string;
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
      preventSelfReview: !!this.lines,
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
        const visible = await this.readable(id, m);
        if (!visible) throw crudErrors.notFound();
        const { row, priced } = visible;
        const version = Number(reference.split(':')[1]);
        if (
          !this.isEnabled(row) ||
          row.version !== version + (row.approvalStatus === 'running' ? 1 : 0)
        )
          throw crudErrors.versionConflict();
        if (priced?.total !== undefined && row.reviewTotal !== priced.total)
          throw crudErrors.versionConflict();
        return {
          ...Object.fromEntries(
            this.fields.map(({ field }) => [field, row[field]]),
          ),
          ...(priced ? { _reviewLines: priced.snapshot } : {}),
        };
      },
      previewSubmission: async (id, manager) => {
        const plan = await this.plan();
        if (!plan.definitionId || plan.revision === null)
          throw crudErrors.badRequest('尚无已发布的流程');
        const visible = await this.readable(id, manager);
        if (!visible) throw crudErrors.notFound();
        const { row, priced } = visible;
        this.ensureEditable(row);
        if (!this.isEnabled(row))
          throw crudErrors.badRequest('仅启用的单据可送审');
        const writable = await this.select(manager, 'update')
          .andWhere('e.id=:id', { id })
          .getOne();
        if (!writable || writable.version !== row.version)
          throw crudErrors.versionConflict();
        return {
          id,
          version: row.version,
          definitionId: plan.definitionId,
          name: plan.name,
          revision: plan.revision,
          fields: Object.fromEntries(
            this.fields.map(({ field }) => [field, row[field]]),
          ),
          ...(priced?.total !== undefined
            ? { total: String(row.reviewTotal) }
            : {}),
        };
      },
      history: async (id, values, m) =>
        (await this.readable(id, m, true))
          ? this.projectHistory(values)
          : undefined,
      writeBack: (result, m) => this.applyResult(result, m),
    });
  }
  // 老快照同样按当前白名单重新投影，移除过的字段不得随旧稿返回。
  private projectHistory(values: Record<string, string>) {
    const history: Record<string, string> = {};
    for (const { field } of this.fields)
      if (Object.hasOwn(values, field)) history[field] = values[field]!;
    if (this.lines && values._reviewLines) {
      const rows: unknown = JSON.parse(values._reviewLines);
      if (!Array.isArray(rows)) return;
      history._reviewLines = JSON.stringify(
        rows.map((line: Record<string, string>) =>
          Object.fromEntries(
            [
              ...this.lines!.fields,
              ...(this.lines!.quantity ? ['lineAmount'] : []),
            ]
              .filter((k) => Object.hasOwn(line, k))
              .map((k) => [k, line[k]]),
          ),
        ),
      );
    }
    return history;
  }
  // 办理人的流程权限不能替代单据详情权限。任一关键字段受限都不能据此核价。
  private async readable(id: string, manager: EntityManager, history = false) {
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
      if (history && this.lines) {
        // 查看历史只核对当前可读性，不对当前明细重新核价或暴露旧值。
        const detail = (await this.toDetail(
          manager,
          row,
          row.tenantId,
        )) as Record<string, unknown>;
        const lines = (
          detail.children as Record<string, Record<string, unknown>[]>
        )[this.lines.resource];
        const fields = this.lines.fields;
        if (
          !lines?.length ||
          lines.some((line) =>
            fields.some(
              (key) =>
                !Object.hasOwn(line, key) ||
                ['hidden', 'masked'].includes(
                  (line._fieldState as Record<string, string> | undefined)?.[
                    key
                  ] ?? '',
                ),
            ),
          )
        )
          return;
        return { row, priced: undefined };
      }
      return {
        row,
        priced: this.lines ? await this.price(row, manager) : undefined,
      };
    });
  }
  private async price(row: T, manager: EntityManager) {
    const detail = (await this.toDetail(manager, row, row.tenantId)) as Record<
      string,
      unknown
    >;
    return priceReviewLines(this.lines!, detail.children);
  }
  private async syncTotal(row: T, { manager }: CrudTx) {
    if (!this.lines) return;
    const { total } = await this.price(row, manager);
    if (total === undefined || row.reviewTotal === total) return;
    // 主单本次写入已持锁，子表保存和核价共同提交，返回数据库实际版本。
    const repo = this.repos.for<ReviewRow>(this.entity);
    if ((await repo.update([row.id], { reviewTotal: total }, manager)) !== 1)
      throw crudErrors.versionConflict();
    const current = await repo
      .query('e', manager)
      .select(['e.version', 'e.reviewTotal'])
      .andWhere('e.id = :id', { id: row.id })
      .getOneOrFail();
    row.version = current.version;
    row.reviewTotal = current.reviewTotal;
  }
  protected override async afterAdd(row: T, tx: CrudTx) {
    await this.syncTotal(row, tx);
  }
  protected override async afterUpdate(row: T, tx: CrudTx) {
    await this.syncTotal(row, tx);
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
    { businessId, id, status, reviewedTotal }: DocumentResult,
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
    const patch: Partial<ReviewRow> = { approvalStatus: status };
    if (this.lines?.quantity && status === 'approved') {
      if (!reviewedTotal || row.reviewTotal !== reviewedTotal)
        throw crudErrors.versionConflict();
      patch.reviewTotal = reviewedTotal;
    }
    if ((await repo.update([row.id], patch, manager)) !== 1)
      throw crudErrors.versionConflict();
  }
}
