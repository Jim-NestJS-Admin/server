import { AsyncLocalStorage } from 'node:async_hooks';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { CodeUsageRegistry } from '../../code-rule/service/usage-registry.js';
import { fieldUsageKey } from '../../../core/crud/crud-code.js';
import type { EntityManager } from 'typeorm';
import { Injectable, Inject, type OnModuleInit } from '@nestjs/common';
import { CrudRuntime } from '../../../core/crud/crud.runtime.js';
import {
  dynamicFieldResource,
  type DynamicFieldResource,
} from '../../../core/field-perm/dynamic-fields.js';
import {
  BaseService,
  type PageQuery,
} from '../../../core/crud/base.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type { CrudTx } from '../../../core/crud/crud.types.js';
import type {
  FormDefinitionInput,
  SetFormVersionArchivedBody,
} from '../dto/form.dto.js';
import { FormDefinition } from '../entity/form-definition.entity.js';
import { FormSubmission } from '../entity/form-submission.entity.js';
import { parseFormDesigner, validateFormValues } from './form-rules.js';
import { CodeRuleService } from '../../code-rule/service/code-rule.service.js';

@Injectable()
export class FormDefinitionService
  extends BaseService<FormDefinition>
  implements OnModuleInit
{
  /** 发起审批用的表单结构仍走统一字段裁剪，不把内部实体直接返回前端。 */
  async forStartView(id: string, manager: EntityManager) {
    return this.toRow(await this.forSubmission(id, manager));
  }
  @Inject(CrudRuntime) private readonly runtime!: CrudRuntime;
  onModuleInit() {
    this.runtime.setDynamicFields('form', async (manager) => {
      const rows = await this.repos
        .for(FormDefinition)
        .query('f', manager)
        .select(['f.code', 'f.name', 'f.fields', 'f.revision'])
        .orderBy('f.revision', 'DESC')
        .getMany();
      const forms = new Map<string, DynamicFieldResource>();
      for (const row of rows) {
        const resource = dynamicFieldResource('form', row.code);
        if (!forms.has(resource))
          forms.set(resource, {
            resource,
            label: `表单 · ${row.name}（${row.code}）`,
            fields: [],
          });
        const fields = forms.get(resource)!.fields;
        for (const field of row.fields)
          if (!fields.some((f) => f.field === field.field))
            fields.push({
              field: field.field,
              label: field.title,
              default: field.generated ? 'readonly' : 'editable',
              mask: 'all',
              // 是否显示由固定表单版本判断，显示设置不能改写跨版本的安全配置上限。
              delegable: field.generated ? 'readonly' : 'editable',
              configurable: true,
            });
      }
      return [...forms.values()];
    });
  }
  private readonly saving = new AsyncLocalStorage<{
    expected: number;
    code?: string;
  }>();
  private workflowReferences?: (
    id: string,
    manager: EntityManager,
  ) => Promise<boolean>;

  private cmsReferences?: (
    id: string,
    manager: EntityManager,
  ) => Promise<boolean>;
  registerCmsReferences(
    check: (id: string, manager: EntityManager) => Promise<boolean>,
  ) {
    this.cmsReferences = check;
  }

  registerWorkflowReferences(
    check: (id: string, manager: EntityManager) => Promise<boolean>,
  ) {
    this.workflowReferences = check;
  }

  override page(query: PageQuery, exportLimit?: number) {
    return super.page(
      { ...query, eq: { ...query.eq, archived: query.eq?.archived ?? false } },
      exportLimit,
    );
  }

  currentPage(query: PageQuery) {
    const newer = this.repos
      .for(FormDefinition)
      .query('newer')
      .select('1')
      .where('newer.code = e.code')
      .andWhere('newer.revision > e.revision')
      .andWhere('newer.archived = false');
    return super.page(
      { ...query, eq: { ...query.eq, archived: false } },
      undefined,
      (qb) =>
        qb.andWhere(`NOT EXISTS (${newer.getQuery()})`, newer.getParameters()),
    );
  }

  setArchived(body: SetFormVersionArchivedBody) {
    return this.transaction(async ({ manager }) => {
      const candidate = await this.select(manager, 'update')
        .andWhere('e.id = :id', { id: body.id })
        .getOne();
      if (!candidate) throw crudErrors.notFound();
      // 与修订共用第一版行锁，归档后的第一版继续作为锁锚点。
      await this.select(manager, 'update')
        .andWhere('e.code = :code AND e.revision = 1', { code: candidate.code })
        .setLock('pessimistic_write')
        .getOne();
      const row = await this.select(manager, 'update')
        .andWhere('e.id = :id', { id: body.id })
        .setLock('pessimistic_write')
        .getOne();
      if (!row) throw crudErrors.notFound();
      if (row.version !== body.version) throw crudErrors.versionConflict();
      const result = {
        id: row.id,
        version: row.version,
        archived: body.archived,
      };
      if (row.archived === body.archived) return result;
      if (body.archived)
        await this.assertArchivable(row, manager, body.retireCurrent === true);
      else {
        // 完整归档的表单先恢复最新版，避免旧版意外成为当前版本。
        const latest = await this.repos
          .for(FormDefinition)
          .query('f', manager)
          .andWhere('f.code = :code', { code: row.code })
          .orderBy('f.revision', 'DESC')
          .setLock('pessimistic_read')
          .getOne();
        if (latest?.archived && row.id !== latest.id)
          throw crudErrors.badRequest('请先恢复此表单的最新版本');
      }
      const count = await this.repos
        .for(FormDefinition)
        .update([row.id], { archived: body.archived }, manager);
      if (count !== 1) throw crudErrors.versionConflict();
      return { ...result, version: row.version + 1 };
    });
  }

  private async assertArchivable(
    row: FormDefinition,
    manager: EntityManager,
    retireCurrent: boolean,
  ) {
    const newer = await this.select(manager, 'update')
      .andWhere(
        'e.code = :code AND e.revision > :revision AND e.archived = false',
        { code: row.code, revision: row.revision },
      )
      .setLock('pessimistic_read')
      .getOne();
    if (retireCurrent) {
      const other = await this.repos
        .for(FormDefinition)
        .query('f', manager)
        .andWhere(
          'f.code=:code AND f.id<>:id AND (f.archived=false OR f.revision>:revision)',
          { code: row.code, id: row.id, revision: row.revision },
        )
        .setLock('pessimistic_read')
        .getOne();
      if (other)
        throw crudErrors.badRequest(
          '请先从版本历史归档其他未使用版本，并刷新当前表单',
        );
    } else if (!newer) throw crudErrors.badRequest('只能归档有更新版本的表单');
    const submission = await this.repos
      .for(FormSubmission)
      .query('s', manager)
      .withDeleted()
      .andWhere('s.definitionId = :id', { id: row.id })
      .setLock('pessimistic_read')
      .getOne();
    if (!this.workflowReferences) throw new Error('表单归档缺少流程引用检查');
    if (await this.cmsReferences?.(row.id, manager))
      throw crudErrors.badRequest('此表单版本已被内容类型引用，不能归档');
    if (submission || (await this.workflowReferences(row.id, manager)))
      throw crudErrors.badRequest(
        '此表单版本已被提交记录或审批流程引用，不能归档',
      );
  }
  constructor(
    private readonly codes: CodeRuleService,
    private readonly repos: TenantRepositoryFactory,
    registry: CodeUsageRegistry,
  ) {
    super();
    registry.addSource('form-fields', async (manager) => {
      const rows = await this.repos
        .for(FormDefinition)
        .query('f', manager)
        .select(['f.code', 'f.name', 'f.fields', 'f.revision'])
        .orderBy('f.revision', 'DESC')
        .getMany();
      const usages = new Map<
        string,
        import('../../code-rule/service/rule-config.js').CodeUsage
      >();
      for (const row of rows)
        for (const field of row.fields.filter((f) => f.generated)) {
          const key = fieldUsageKey('form', row.code, field.field);
          if (!usages.has(key))
            usages.set(key, {
              key,
              name: `${row.name} / ${field.title}`,
              resource: `form/${row.code}`,
              field: field.field,
              maxLength: field.validation.max ?? 64,
              charset: field.codeCharset ?? 'lower_slug',
              uniqueScope: 'tenant',
              allowRuleSwitch: true,
            });
        }
      return [...usages.values()];
    });
  }

  createDefinition(data: FormDefinitionInput) {
    return this.saving.run({ expected: 0 }, () => super.add(data));
  }
  async reviseDefinition(
    data: FormDefinitionInput,
    baseRevision: number,
    definitionId: string,
  ) {
    const original = await this.loadVersion(definitionId);
    return this.saving.run(
      { expected: baseRevision, code: original.code },
      () => super.add(data),
    );
  }

  protected override async beforeAdd(
    data: Partial<FormDefinition>,
    tx: CrudTx,
  ) {
    this.codes.auditAfterCommit(tx.manager, '保存动态表单编码字段');
    const saving = this.saving.getStore();
    if (!saving) throw crudErrors.badRequest('请使用表单创建或修订接口');
    const expected = saving.expected;
    if (!data.name || !data.designer)
      throw crudErrors.badRequest('缺少可写的表单编码、名称或设计');
    const parsed = parseFormDesigner(data.designer);
    data.code =
      expected === 0
        ? (await this.codes.nextInTx(tx.manager, 'form_definition_code'))
            .codes[0]!
        : saving.code!;
    // 第一版是该编码永久存在的互斥行；所有修订按同一顺序加锁，旧版本不更新不删除。
    const first = await this.select(tx.manager, 'add')
      .andWhere('e.code = :code AND e.revision = 1', { code: data.code })
      .setLock('pessimistic_write')
      .getOne();
    if (!first && expected > 0) throw crudErrors.notFound();
    if (first && expected === 0)
      throw crudErrors.badRequest('表单编码已存在', [
        { field: 'data.code', messages: ['表单编码已存在，请创建新版本'] },
      ]);
    const latest = first
      ? await this.select(tx.manager, 'add')
          .andWhere('e.code = :code', { code: data.code })
          .orderBy('e.revision', 'DESC')
          .setLock('pessimistic_write')
          .getOne()
      : null;
    if (latest?.archived || (latest?.revision ?? 0) !== expected)
      throw crudErrors.versionConflict();
    if (latest) {
      // 同名字段共享用途；修订不能重新解释既有编号的约束。删除字段不影响历史提交及历史用途。
      const history = await this.repos
        .for(FormDefinition)
        .query('f', tx.manager)
        .andWhere('f.code = :code', { code: data.code })
        .getMany();
      for (const previous of history.flatMap((r) => r.fields)) {
        const next = parsed.fields.find((f) => f.field === previous.field);
        if (
          next &&
          (Boolean(next.generated) !== Boolean(previous.generated) ||
            (next.generated &&
              (next.codeCharset !== previous.codeCharset ||
                next.validation.max !== previous.validation.max)))
        )
          throw crudErrors.badRequest(
            `字段“${next.title}”已有历史版本，自动编号类型、字符集和长度不能改变，请使用新的字段标识`,
          );
      }
    }
    data.revision = expected + 1;
    data.designer = parsed.designer;
    data.fields = parsed.fields;
  }

  protected override async afterAdd(row: FormDefinition, tx: CrudTx) {
    this.codes.auditAfterCommit(
      tx.manager,
      `保存动态表单编码字段（definitionId=${row.id}，revision=${row.revision}）`,
    );
  }

  async fieldsFor(definitionId: string) {
    const row = await this.loadVersion(definitionId);
    return structuredClone(row.fields);
  }

  /** workflow只读取固定表单快照；仍经本服务的数据/字段范围，不跨模块查表。 */
  async forWorkflow(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id AND e.archived = false', { id })
      .setLock('pessimistic_read')
      .getOne();
    if (!row || !Array.isArray(this.toRow(row).fields))
      throw crudErrors.notFound();
    return {
      id: row.id,
      fieldResource: dynamicFieldResource('form', row.code),
      code: row.code,
      revision: row.revision,
      fields: structuredClone(row.fields),
      linkageTargets: row.designer.linkages?.map((l) => l.target) ?? [],
    };
  }

  async validateSubmission(definitionId: string, data: unknown) {
    const row = await this.loadVersion(definitionId);
    validateFormValues(row, data);
    return { definitionId: row.id, revision: row.revision, valid: true };
  }

  /** 提交模块调用本服务读取固定版本；与提交接口共用数据范围，绝不由调用方查询定义表。 */
  async forSubmission(id: string, manager: EntityManager) {
    const row = await this.select(manager, 'add')
      .andWhere('e.id = :id AND e.archived = false', { id })
      .setLock('pessimistic_read')
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }
  /** 已授权的提交详情从固定表单版本读取字段顺序和选项。 */
  submissionDefinition(id: string, manager: EntityManager) {
    return this.repos
      .for(FormDefinition)
      .query('f', manager)
      .select(['f.id', 'f.designer', 'f.fields'])
      .andWhere('f.id = :id', { id })
      .getOne();
  }
  private async loadVersion(id: string) {
    const row = await this.select(this.crud.dataSource.manager, 'info')
      .andWhere('e.id = :id AND e.archived = false', { id })
      .getOne();
    if (!row) throw crudErrors.notFound();
    return row;
  }

  protected override async beforeUpdate(): Promise<void> {
    throw crudErrors.badRequest('历史表单版本不可修改，请创建新版本');
  }
  protected override async beforeDelete(): Promise<void> {
    throw crudErrors.badRequest('历史表单版本不可删除');
  }
}
