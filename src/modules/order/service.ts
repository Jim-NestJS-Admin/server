import {
  ForbiddenException,
  Injectable,
  type OnModuleInit,
} from '@nestjs/common';
import { ClsService } from 'nestjs-cls';
import type { EntityManager } from 'typeorm';
import { BaseService } from '../../core/crud/base.service.js';
import { crudErrors } from '../../core/crud/crud.errors.js';
import { RequestContext } from '../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../core/tenant/tenant-repository.js';
import { PermissionService } from '../../core/permission/permission.service.js';
import {
  BusinessSources,
  type DocumentResult,
} from '../workflow/service/business-sources.js';
import { WorkflowRuntimeService } from '../workflow/service/workflow-runtime.service.js';
import { WorkflowDefinitionService } from '../workflow/service/workflow-definition.service.js';
import { TestEntity } from './entity/test.entity.js';
import type { OrderReviewBody, OrderReviewPlan } from './approval.dto.js';

const source = 'order/test';
const fields = ['orderNo', 'unitPrice', 'qty'] as const;

@Injectable()
export class OrderService
  extends BaseService<TestEntity>
  implements OnModuleInit
{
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
      businessType: source,
      permission: 'order:test:info',
      fields: fields.map((field, i) => ({
        field,
        title: ['订单编码', '单价', '数量'][i],
        type: field === 'qty' ? 'number' : 'string',
        component: field === 'qty' ? 'inputNumber' : 'input',
        visible: true,
        queryable: field !== 'unitPrice',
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
          row.state !== '1' ||
          row.version !== version + (row.approvalStatus === 'running' ? 1 : 0)
        )
          throw crudErrors.versionConflict();
        return { orderNo: row.orderNo, unitPrice: row.unitPrice, qty: row.qty };
      },
      history: async (id, values, m) =>
        (await this.readable(id, m)) ? values : undefined,
      writeBack: (result, m) => this.applyResult(result, m),
    });
  }
  // 办理人的流程权限不能替代订单详情权限。任一关键字段受限都不能据此核价。
  private async readable(id: string, manager: EntityManager) {
    const actor = this.context.current();
    return this.cls.runWith({}, async () => {
      this.context.establish('admin', actor);
      await this.permissions.authorize('order:test:info');
      const row = await this.select(manager, 'info')
        .andWhere('e.id=:id', { id })
        .getOne();
      if (!row) return;
      const projected = this.toRow(row) as Record<string, unknown>;
      const states = projected._fieldState as
        Record<string, string> | undefined;
      if (
        [...fields, 'state'].some(
          (k) => !Object.hasOwn(projected, k) || states?.[k] === 'masked',
        )
      )
        return;
      return row;
    });
  }
  private ensureEditable(row: TestEntity) {
    if (row.approvalStatus === 'running' || row.approvalStatus === 'approved')
      throw crudErrors.badRequest('审批中或已通过的订单不可修改或删除');
  }
  protected override async beforeUpdate(
    _data: Partial<TestEntity>,
    row: TestEntity,
  ) {
    this.ensureEditable(row);
  }
  protected override async beforeDelete(rows: TestEntity[]) {
    rows.forEach((row) => this.ensureEditable(row));
  }
  private async requireStart() {
    const { codes } = await this.permissions.permissions();
    if (
      !codes.includes('workflow:instance:add') ||
      !codes.includes('order:test:info')
    )
      throw new ForbiddenException();
  }
  async plan(): Promise<OrderReviewPlan> {
    await this.requireStart();
    const flow = await this.definitions.publishedDocument(
      source,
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
      if (row.state !== '1') throw crudErrors.badRequest('仅启用的订单可送审');
      const flow = await this.definitions.publishedDocument(
        source,
        manager,
        true,
      );
      if (!flow || flow.id !== body.definitionId)
        throw crudErrors.badRequest('审批流程已变化，请重新选择');
      const instanceId = await this.workflows.startDocument(
        source,
        flow.id,
        row.id,
        row.version,
        manager,
      );
      const changed = await this.repos
        .for(TestEntity)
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
    const [orderId, version] = businessId.split(':');
    const repo = this.repos.for(TestEntity);
    const row = await repo
      .query('e', manager)
      .andWhere('e.id=:orderId', { orderId })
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
