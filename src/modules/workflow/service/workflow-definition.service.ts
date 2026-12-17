import { PermissionService } from '../../../core/permission/permission.service.js';
import { Injectable, type OnModuleInit } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import type { EntityManager } from 'typeorm';
import { BaseService } from '../../../core/crud/base.service.js';
import type { CrudTx } from '../../../core/crud/crud.types.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { FormDefinitionService } from '../../form/service/form-definition.service.js';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { SystemFieldCatalog } from '../../system/service/system-field.catalog.js';
import { CodeRuleService } from '../../code-rule/service/code-rule.service.js';
import { WorkflowDefinition } from '../entity/workflow-definition.entity.js';
import { WorkflowInstance } from '../entity/workflow-runtime.entity.js';
import type {
  WorkflowDefinitionInput,
  WorkflowNode,
} from '../dto/workflow.dto.js';
import type { WorkflowAvailableBody } from '../dto/workflow-available.dto.js';
import { WorkflowNodeHooks } from './node-hooks.js';
import { BusinessSources } from './business-sources.js';
import {
  WorkflowPlanner,
  workflowProgress,
  runtimeNodes,
} from './workflow-plan.js';
import {
  compileWorkflow,
  WORKFLOW_COMPILER_VERSION,
  parseWorkflow,
  workflowInvalid,
} from './workflow-rules.js';

// 串行路径必须经过至少一个审批节点。并行会执行所有分支，条件只会命中一个。
function requiresApproval(nodes: WorkflowNode[]): boolean {
  return nodes.some((node) => {
    if (node.type === 'approve') return true;
    if (!node.branches?.length) return false;
    const checks = node.branches.map((branch) =>
      requiresApproval(branch.nodes),
    );
    return node.type === 'parallel'
      ? checks.some(Boolean)
      : checks.every(Boolean);
  });
}

@Injectable()
export class WorkflowDefinitionService
  extends BaseService<WorkflowDefinition>
  implements OnModuleInit
{
  onModuleInit() {
    this.forms.registerWorkflowReferences(async (id, manager) => {
      for (const repository of [
        this.repos.for(WorkflowDefinition),
        this.repos.for(WorkflowInstance),
      ]) {
        const row = await repository
          .query('w', manager)
          .withDeleted()
          .andWhere(
            "(w.formDefinitionId = :id OR JSON_SEARCH(w.designer, 'one', :formKey, NULL, '$**.taskFormId') IS NOT NULL)",
            { id, formKey: id },
          )
          .setLock('pessimistic_read')
          .getOne();
        if (row) return true;
      }
      return false;
    });
  }
  /** 发起人仅取得已发布流程的选择摘要；不开放管理接口、BPMN或条件/人员配置。 */
  async availableForStart(body: WorkflowAvailableBody) {
    return this.crud.dataSource.transaction(async (manager) => {
      const query = this.select(manager, 'info').andWhere(
        'e.status = :status',
        { status: 'published' },
      );
      query.andWhere('e.businessType IS NULL');
      if (body.id) query.andWhere('e.id = :id', { id: body.id });
      else {
        const latest = this.select(manager, 'info')
          .select('MAX(e.id)')
          .andWhere('e.businessType IS NULL')
          .andWhere('e.status = :status')
          .groupBy('e.code');
        query.andWhere(`e.id IN (${latest.getQuery()})`);
      }
      if (body.keyword)
        query.andWhere(
          '(e.name LIKE :keyword OR e.category LIKE :keyword OR e.code LIKE :keyword)',
          {
            keyword: `%${body.keyword}%`,
          },
        );
      const [rows, total] = await query
        .orderBy('e.revision', 'DESC')
        .skip((body.page - 1) * body.size)
        .take(body.size)
        .getManyAndCount();
      const list = await Promise.all(
        rows.map(async (row) => {
          if (!row.formDefinitionId) throw crudErrors.notFound();
          const visible = this.toRow(row);
          const selections = runtimeNodes(row.designer).filter(
            (n) => n.actor?.type === 'self_select',
          );
          const { userId, orgId } = this.crud.context.current();
          const choices =
            body.id && userId
              ? await this.planner.choices(selections, userId, orgId, manager)
              : undefined;
          return {
            id: row.id,
            name: visible.name,
            category: visible.category,
            code: visible.code,
            revision: visible.revision,
            formDefinitionId: row.formDefinitionId,
            selections: selections.map(({ id, name, minApprovals, actor }) => ({
              field: actor?.field,
              minApprovals,
              id,
              name,
              candidates: choices?.get(id),
            })),
            ...(body.id
              ? {
                  form: await this.forms.forStartView(
                    row.formDefinitionId,
                    manager,
                  ),
                  progress: await this.previewForApplicant(
                    row,
                    body.selections ?? {},
                    manager,
                  ),
                }
              : {}),
          };
        }),
      );
      return { list, total };
    });
  }
  private async previewForApplicant(
    row: WorkflowDefinition,
    selections: Record<string, string[]>,
    manager: EntityManager,
  ) {
    const { userId, orgId } = this.crud.context.current();
    if (
      !userId ||
      !(await this.directory.workflowIdentity(userId, orgId, manager))
    )
      throw crudErrors.notFound();
    const actors = await this.planner.plan(
      {
        designer: row.designer,
        applicantId: userId,
        applicantOrgId: orgId,
        selections,
        actors: {},
      },
      manager,
      'preview',
    );
    const members = await this.directory.workflowMemberSummaries(
      [...new Set(Object.values(actors).flat())],
      manager,
    );
    return workflowProgress(row.designer.nodes, (node) => ({
      status: 'waiting',
      members: actors[node.id]?.map(
        (id) => members.get(id) ?? { id, name: '成员不可用' },
      ),
    }));
  }
  private readonly saving = new AsyncLocalStorage<{
    expected: number;
    code?: string;
  }>();
  constructor(
    private readonly permissionService: PermissionService,
    readonly sources: BusinessSources,
    readonly hooks: WorkflowNodeHooks,
    private readonly forms: FormDefinitionService,
    private readonly directory: SystemDirectory,
    private readonly fields: SystemFieldCatalog,
    private readonly codes: CodeRuleService,
    private readonly repos: TenantRepositoryFactory,
    private readonly planner: WorkflowPlanner,
  ) {
    super();
  }

  createDefinition(data: WorkflowDefinitionInput) {
    return this.saving.run({ expected: 0 }, () => super.add(data));
  }
  async reviseDefinition(
    id: string,
    expected: number,
    data: WorkflowDefinitionInput,
  ) {
    const original = await this.select(this.crud.dataSource.manager, 'info')
      .andWhere('e.id = :id', { id })
      .getOne();
    if (!original) throw crudErrors.notFound();
    return this.saving.run({ expected, code: original.code }, () =>
      super.add(data),
    );
  }
  private async prepare(
    binding: Partial<
      Pick<WorkflowDefinition, 'formDefinitionId' | 'businessType' | 'code'>
    >,
    designer: unknown,
    manager: EntityManager,
    recheck = false,
  ) {
    const { formDefinitionId, businessType } = binding;
    if (Boolean(formDefinitionId) === Boolean(businessType))
      throw crudErrors.badRequest('请选择且仅选择一个审批对象');
    let parsed = businessType
      ? parseWorkflow(
          designer,
          (await this.sources.require(businessType)).fields,
          'hidden',
        )
      : await this.parseForm(formDefinitionId!, designer, manager);
    const childId = parsed.designer.subprocessId;
    if (childId) {
      if (businessType || !formDefinitionId)
        workflowInvalid('data.designer.subprocessId', '子流程必须绑定表单');
      if (
        !(await this.permissionService.permissions()).codes.includes(
          'workflow:definition:info',
        )
      )
        throw crudErrors.notFound();
      const source = await this.select(manager, 'info')
        .andWhere(
          'e.id=:childId AND e.status=:published AND e.formDefinitionId IS NOT NULL',
          { childId, published: 'published' },
        )
        .setLock('pessimistic_read')
        .getOne();
      if (!source) throw crudErrors.notFound();
      // 子流程会复制进主流程快照，不能用被隐藏或脱敏的内容编译节点及版本标题。
      const visible = this.toRow(source);
      if (
        !Array.isArray(visible.designer?.nodes) ||
        !visible.name ||
        visible.name !== source.name ||
        visible.revision !== source.revision
      )
        throw crudErrors.notFound();
      const child = visible.designer;
      if (
        !visible.formDefinitionId ||
        visible.formDefinitionId !== source.formDefinitionId
      )
        throw crudErrors.notFound();
      const separate = visible.formDefinitionId !== formDefinitionId;
      if (separate) {
        const first = child.nodes[0];
        if (
          child.nodes.length !== 1 ||
          first?.type !== 'approve' ||
          first.taskFormId ||
          first.requiredFields?.length ||
          first.allowCollaboration ||
          first.allowDelegation ||
          first.empty !== 'stop' ||
          first.actor?.field ||
          !(
            first.actor?.type === 'applicant' ||
            (first.actor?.type === 'users' && first.actor.ids?.length === 1)
          )
        )
          workflowInvalid(
            'data.designer.subprocessId',
            '跨表单子流程请选择只有一个指定成员或发起人审批且未绑定办理表单、未设置主单节点必填的版本',
          );
      }
      const code = this.saving.getStore()?.code ?? binding.code;
      if (
        source.code === code ||
        source.businessType ||
        child.subprocessId ||
        child.attendanceDateField ||
        child.resumeRejected ||
        child.nodes.some((n) => n.branches || n.skipRepeated || n.reviewForms)
      )
        workflowInvalid(
          'data.designer.subprocessId',
          '请选择不含嵌套、分支、跳过、复核或独立结果处理的其他直线流程',
        );
      // 发布时重新取固定版本并校验编译摘要，不接受客户端覆盖子流程节点。
      const prefix = 'sub' + childId + '_';
      const main = parsed.designer.nodes.filter(
        (n) => !n.id.startsWith(prefix),
      );
      if (main.length !== parsed.designer.nodes.length && !recheck)
        workflowInvalid(
          'data.designer.nodes',
          '主流程节点编号与子流程保留前缀冲突',
        );
      if (!requiresApproval(main))
        workflowInvalid('data.designer.nodes', '主流程须包含审批节点');
      // 不配置字段会继承办理人对主单的普通读取权限，独立填表明确隐藏主单全部字段。
      const separatePermissions = separate
        ? Object.fromEntries(
            (
              await this.forms.forWorkflow(formDefinitionId, manager)
            ).fields.map((f) => [f.field, 'hidden' as const]),
          )
        : undefined;
      const appended = child.nodes.map((n, index) =>
        Object.assign(structuredClone(n), {
          ...(separate
            ? {
                taskFormId: visible.formDefinitionId,
                fieldPermissions: separatePermissions,
              }
            : {}),
          id: prefix + index,
          name: (
            '[' +
            visible.name.replace(/[<>$]/g, '').slice(0, 18) +
            ' v' +
            visible.revision +
            '] ' +
            n.name
          ).slice(0, 50),
        }),
      );
      // 跨表单只复用审批节点。主单同名字段不能继承第二张表的读写权限。
      if (separate) for (const item of appended) delete item.requiredFields;
      parsed = await this.parseForm(
        formDefinitionId,
        Object.assign(parsed.designer, { nodes: [...main, ...appended] }),
        manager,
      );
    }
    const nodes = runtimeNodes(parsed.designer);
    for (const node of nodes)
      for (const key of node.hooks ?? []) this.hooks.require(key);
    if (businessType && nodes.some((n) => n.allowDelegation))
      workflowInvalid('data.designer.nodes', '业务单据不支持自动委托');
    if (businessType && nodes.some((n) => n.allowCollaboration))
      workflowInvalid('data.designer.nodes', '业务单据不支持加签和征询');
    if (businessType && parsed.designer.resumeRejected)
      workflowInvalid('data.designer.resumeRejected', '业务单据须从原页面重提');
    if (
      parsed.designer.attendanceDateField &&
      (businessType ||
        !requiresApproval(parsed.designer.nodes) ||
        nodes.some(
          (n) => n.type === 'approve' && (n.empty === 'pass' || n.skipRepeated),
        ))
    )
      workflowInvalid(
        'data.designer.attendanceDateField',
        '请假考勤仅适用于每条路径均需人工审批的主表单流程',
      );
    const versions = new Set(
      nodes.flatMap((node) => (node.taskFormId ? [node.taskFormId] : [])),
    );
    if (versions.size) {
      const aggregate = await this.fields.delegationLimit(
        'form:submission',
        'values',
        manager,
      );
      for (const id of versions) {
        const form = await this.forms.forWorkflow(id, manager);
        const policies = await this.fields.delegationMatrix(
          form.fieldResource,
          manager,
        );
        if (
          aggregate !== 'editable' ||
          !form.fields.some((f) => f.visible && !f.generated) ||
          form.fields.some(
            (f) => !f.generated && policies[f.field]?.cap !== 'editable',
          )
        )
          workflowInvalid(
            'data.designer',
            '办理表单须有可填字段且字段不能超过可委派权限，请检查 ' + form.code,
          );
      }
    }
    if (businessType) {
      if (
        nodes.some(
          (node) =>
            node.actor?.type === 'self_select' ||
            Object.keys(node.fieldPermissions ?? {}).length,
        )
      )
        workflowInvalid(
          'data.designer',
          '业务单据沿用原始权限，不支持节点授权或自选办理人',
        );
      if (!requiresApproval(parsed.designer.nodes))
        workflowInvalid(
          'data.designer',
          '业务单据的每条执行路径都必须经过审批节点',
        );
    }
    if (!(await this.directory.workflowReferences(parsed.references, manager)))
      workflowInvalid(
        'data.designer',
        '审批/抄送成员、角色或条件组织不存在、已删除或已停用',
      );
    return parsed;
  }
  private async parseForm(
    formDefinitionId: string,
    designer: unknown,
    manager: EntityManager,
  ) {
    const form = await this.forms.forWorkflow(formDefinitionId, manager);
    const cap = await this.fields.delegationLimit(
      'form:submission',
      'values',
      manager,
    );
    const limits = await this.fields.delegationMatrix(
      form.fieldResource,
      manager,
    );
    const result = parseWorkflow(
      designer,
      form.fields,
      cap,
      Object.fromEntries(
        Object.entries(limits).map(([field, policy]) => [field, policy.cap]),
      ),
    );
    for (const item of runtimeNodes(result.designer))
      if (item.actor?.field && form.linkageTargets.includes(item.actor.field))
        workflowInvalid('data.designer.nodes', '选人字段不能是联动目标');
    for (const prop of [
      'attendanceDateField',
      'attendanceEndDateField',
    ] as const) {
      const date = result.designer[prop];
      if (date && form.linkageTargets.includes(date))
        workflowInvalid(
          'data.designer.' + prop,
          '考勤日期不能是联动规则的目标',
        );
    }
    return result;
  }
  protected override async beforeAdd(
    data: Partial<WorkflowDefinition>,
    tx: CrudTx,
  ) {
    const saving = this.saving.getStore();
    if (!saving) throw crudErrors.badRequest('请使用流程创建或修订接口');
    if (!data.name || !data.designer)
      throw crudErrors.badRequest('缺少可写的流程名称或流程设计');
    data.category = data.category?.trim() ?? '';
    const parsed = await this.prepare(data, data.designer, tx.manager);
    data.code =
      saving.expected === 0
        ? (await this.codes.nextInTx(tx.manager, 'workflow_definition_code'))
            .codes[0]!
        : saving.code!;
    const first = await this.select(tx.manager, 'add')
      .andWhere('e.code = :code AND e.revision = 1', { code: data.code })
      .setLock('pessimistic_write')
      .getOne();
    if (!first && saving.expected > 0) throw crudErrors.notFound();
    if (first && saving.expected === 0)
      workflowInvalid('data.code', '流程编码已存在，请创建新版本');
    const latest = first
      ? await this.select(tx.manager, 'add')
          .andWhere('e.code = :code', { code: data.code })
          .orderBy('e.revision', 'DESC')
          .setLock('pessimistic_write')
          .getOne()
      : null;
    if ((latest?.revision ?? 0) !== saving.expected)
      throw crudErrors.versionConflict();
    data.revision = saving.expected + 1;
    data.designer = parsed.designer;
    data.status = 'draft';
    Object.assign(
      data,
      compileWorkflow(data.designer, `wf_${data.code}_v${data.revision}`),
      {
        compilerVersion: WORKFLOW_COMPILER_VERSION,
        publishedAt: null,
        publishedBy: null,
      },
    );
  }
  async inspect(
    binding: Pick<
      WorkflowDefinitionInput,
      'businessType' | 'formDefinitionId' | 'designer'
    >,
  ) {
    // 只读校验使用普通事务承载跨模块锁定读，不建定义/幂等记录或分配编码。
    return this.crud.dataSource.transaction(async (manager) => {
      const parsed = await this.prepare(binding, binding.designer, manager);
      return {
        designer: parsed.designer,
        nodeCount: parsed.nodeCount,
        ...compileWorkflow(parsed.designer, 'wf_preview'),
      };
    });
  }
  async publish(id: string, version: number) {
    return this.transaction(async (tx) => {
      const candidate = await this.select(tx.manager, 'info')
        .andWhere('e.id = :id', { id })
        .getOne();
      if (!candidate) throw crudErrors.notFound();
      // 所有发布/修订先锁第一版，再锁目标；与修订遵守同一顺序。
      await this.select(tx.manager, 'info')
        .andWhere('e.code = :code AND e.revision = 1', { code: candidate.code })
        .setLock('pessimistic_write')
        .getOne();
      const row = await this.select(tx.manager, 'info')
        .andWhere('e.id = :id', { id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      if (row.version !== version || row.status !== 'draft')
        throw crudErrors.versionConflict();
      const newer = await this.select(tx.manager, 'info')
        .andWhere(
          'e.code = :code AND e.status = :status AND e.revision > :revision',
          { code: row.code, status: 'published', revision: row.revision },
        )
        .setLock('pessimistic_read')
        .getOne();
      if (newer)
        throw crudErrors.badRequest('已有更新的发布版本，不能发布旧草稿');
      const parsed = await this.prepare(row, row.designer, tx.manager, true);
      const compiled = compileWorkflow(
        parsed.designer,
        `wf_${row.code}_v${row.revision}`,
      );
      if (
        row.compilerVersion !== WORKFLOW_COMPILER_VERSION ||
        compiled.digest !== row.digest ||
        compiled.bpmn !== row.bpmn
      )
        throw crudErrors.badRequest('流程编译结果不一致，请创建新版本');
      const repo = this.repos.for(WorkflowDefinition);
      const changed = await repo.update(
        [row.id],
        {
          status: 'published',
          publishedAt: new Date(),
          publishedBy: tx.ctx.userId,
        },
        tx.manager,
      );
      if (changed !== 1) throw crudErrors.versionConflict();
      const updated = await this.select(tx.manager, 'info')
        .andWhere('e.id = :id', { id })
        .getOne();
      if (!updated) throw crudErrors.notFound();
      return this.toRow(updated);
    });
  }
  /** 提交时再次解析当前发布版本，避免调用方选择旧流程绕过新规则。 */
  async publishedDocument(
    type: NonNullable<WorkflowDefinition['businessType']>,
    manager: EntityManager,
    lock = false,
  ) {
    const q = this.select(manager, 'info')
      .andWhere('e.businessType=:type AND e.status=:published', {
        type,
        published: 'published',
      })
      .orderBy('e.publishedAt', 'DESC')
      .addOrderBy('e.id', 'DESC')
      .limit(1);
    if (lock) q.setLock('pessimistic_read');
    return q.getOne();
  }
  /** T38只可固定引用已发布快照，不能每次按编码重新读取最新版替换实例定义。 */
  async publishedVersion(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id AND e.status = :status', {
        id,
        status: 'published',
      })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return structuredClone(row);
  }
  protected override async beforeUpdate(): Promise<void> {
    throw crudErrors.badRequest('流程快照不可修改，请创建新版本');
  }
  protected override async beforeDelete(): Promise<void> {
    throw crudErrors.badRequest('流程历史版本不可删除');
  }
}
