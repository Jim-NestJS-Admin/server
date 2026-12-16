import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { BaseService } from '../../../core/crud/base.service.js';
import type { CrudTx } from '../../../core/crud/crud.types.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { fieldUsageKey } from '../../../core/crud/crud-code.js';
import { FormSubmission } from '../entity/form-submission.entity.js';
import { FormReferences } from './form-references.js';
import { FormDefinitionService } from './form-definition.service.js';
import { linkedFormField, validateFormValues } from './form-rules.js';
import { CodeRuleService } from '../../code-rule/service/code-rule.service.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { documentAccess } from '../../../core/permission/document-access.js';
import { fieldVerdict } from '../../../core/field-perm/field-policy.js';
import {
  STATE_RANK,
  type FieldState,
} from '../../../core/field-perm/field-perm.decorator.js';
import { mask } from '../../../core/field-perm/masks.js';
import { Inject } from '@nestjs/common';
import { SystemFieldCatalog } from '../../system/service/system-field.catalog.js';
import { dynamicFieldResource } from '../../../core/field-perm/dynamic-fields.js';
@Injectable()
export class FormSubmissionService extends BaseService<FormSubmission> {
  async mineForWorkflow(body: {
    definitionId: string;
    page: number;
    size: number;
    keyword: string;
  }) {
    return this.crud.dataSource.transaction(async (manager) => {
      const query = this.select(manager, 'page').andWhere(
        'e.definitionId = :definitionId AND e.createdBy = :owner',
        {
          definitionId: body.definitionId,
          owner: this.request.current().userId,
        },
      );
      if (body.keyword)
        query.andWhere('(e.name LIKE :keyword OR e.code LIKE :keyword)', {
          keyword: `%${body.keyword}%`,
        });
      const [rows, total] = await query
        .orderBy('e.id', 'DESC')
        .skip((body.page - 1) * body.size)
        .take(body.size)
        .getManyAndCount();
      const list = rows.map((row) => this.toRow(row));
      await this.withDisplay(list);
      return { list, total };
    });
  }
  @Inject(FormReferences) private readonly references!: FormReferences;
  @Inject(SystemFieldCatalog)
  private readonly fieldsCatalog!: SystemFieldCatalog;
  @Inject(RequestContext) private readonly request!: RequestContext;
  constructor(
    private readonly definitions: FormDefinitionService,
    private readonly codesService: CodeRuleService,
  ) {
    super();
  }
  private valueAccess(row: FormSubmission, field: string) {
    const ctx = this.crud.context.current();
    if (ctx.endpoint === 'system')
      return { state: 'editable' as const, mask: null };
    const auth = this.crud.authz.get();
    if (!auth) return { state: 'hidden' as const, mask: null };
    const aggregate = fieldVerdict(
      auth,
      ctx.userId,
      'form:submission',
      FormSubmission,
      'values',
      true,
      row,
    );
    const specific = fieldVerdict(
      auth,
      ctx.userId,
      dynamicFieldResource('form', row.code),
      FormSubmission,
      field,
      true,
      row,
    );
    return STATE_RANK[aggregate.state] < STATE_RANK[specific.state]
      ? aggregate
      : specific;
  }
  protected override toRow(row: FormSubmission) {
    const out = super.toRow(row);
    if (out.values && typeof out.values === 'object')
      out.values = Object.fromEntries(
        Object.entries(out.values).flatMap(([field, value]) => {
          const policy = this.valueAccess(row, field);
          return policy.state === 'hidden'
            ? []
            : [
                [
                  field,
                  policy.state === 'masked'
                    ? mask(value, policy.mask ?? 'all')
                    : value,
                ],
              ];
        }),
      );
    if (out.fieldTitles)
      out.fieldTitles = Object.fromEntries(
        Object.entries(out.fieldTitles).filter(
          ([field]) => this.valueAccess(row, field).state !== 'hidden',
        ),
      );
    if (out.codes)
      out.codes = Object.fromEntries(
        Object.entries(out.codes).flatMap(([field, value]) => {
          const policy = this.valueAccess(row, field);
          return policy.state === 'hidden'
            ? []
            : [
                [
                  field,
                  policy.state === 'masked'
                    ? String(mask(value, policy.mask ?? 'all'))
                    : value,
                ],
              ];
        }),
      );
    return out;
  }
  protected override async toDetail(
    manager: EntityManager,
    row: FormSubmission,
    tenantId: string,
  ) {
    const out = await super.toDetail(manager, row, tenantId);
    if (!out.values || typeof out.values !== 'object') return out;
    const definition = await this.definitions.submissionDefinition(
      row.definitionId,
      manager,
    );
    if (!definition) return out;
    const remaining = new Map(Object.entries(out.values));
    const ordered = new Map<string, unknown>();
    const labels: Record<string, string> = {};
    for (const base of definition.fields) {
      if (!remaining.has(base.field)) continue;
      ordered.set(base.field, remaining.get(base.field));
      remaining.delete(base.field);
      if (!base.options.length && !base.business) continue;
      const { state } = this.valueAccess(row, base.field);
      if (state !== 'editable' && state !== 'readonly') continue;
      if (base.business) {
        const value = row.values[base.field];
        if (typeof value === 'string' && value)
          labels['values.' + base.field] = await this.references.display(
            base.business,
            value,
          );
        continue;
      }
      const field = linkedFormField(
        base,
        definition.designer.linkages ?? [],
        row.values,
      );
      const value = row.values[field.field];
      const selected = Array.isArray(value) ? (value as unknown[]) : [value];
      const names = selected.map(
        (item) => field.options.find((option) => option.value === item)?.label,
      );
      if (names.length && names.every((name) => name !== undefined))
        labels[`values.${field.field}`] = names.join('、');
    }
    out.values = Object.fromEntries([...ordered, ...remaining]);
    return Object.keys(labels).length ? { ...out, _display: labels } : out;
  }
  /** 发起审批仅能引用本人且仍在本次数据范围内的提交，不向workflow复制填写内容。 */
  async createForWorkflow(
    definitionId: string,
    values: Record<string, unknown>,
    manager: EntityManager,
  ) {
    return this.addWithTransaction(
      { definitionId, values: structuredClone(values) },
      undefined,
      manager,
    );
  }

  async forWorkflow(id: string, applicantId: string, manager: EntityManager) {
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id AND e.createdBy = :applicantId', {
        id,
        applicantId,
      })
      .setLock('pessimistic_write')
      .getOne();
    if (!row || this.toRow(row).definitionId !== row.definitionId)
      throw crudErrors.notFound();
    const definition = await this.definitions.forSubmission(
      row.definitionId,
      manager,
    );
    await this.references.validate(definition.fields, row.values, manager);
    return { id: row.id, definitionId: row.definitionId };
  }

  /** 仅允许workflow已核实的单据授权；不向普通表单接口扩大可见范围。 */
  async workflowSnapshot(id: string, manager: EntityManager) {
    if (documentAccess(this.request.current(), 'form:submission') !== id)
      throw crudErrors.notFound();
    const row = await this.select(manager, 'info')
      .andWhere('e.id = :id', { id })
      .setLock('pessimistic_read')
      .getOne();
    if (!row) throw crudErrors.notFound();
    const definition = await this.definitions.forSubmission(
      row.definitionId,
      manager,
    );
    return {
      row,
      definition,
      fieldResource: dynamicFieldResource('form', row.code),
    };
  }

  async workflowView(
    id: string,
    access: {
      fields: Record<string, FieldState>;
      requiredFields?: readonly string[];
      cap: FieldState;
      applicant: boolean;
      editable: boolean;
      changes: Record<string, unknown>;
    },
    manager: EntityManager,
  ) {
    const { row, definition, fieldResource } = await this.workflowSnapshot(
      id,
      manager,
    );
    const policies = await this.fieldsCatalog.delegationMatrix(
      fieldResource,
      manager,
    );
    const values: Record<string, unknown> = {};
    const current = { ...row.values, ...access.changes };
    const states: Record<string, FieldState> = {};
    const fields: typeof definition.fields = [];
    const effective: Record<string, unknown> = {};
    const required = new Set(access.requiredFields);
    let blocked = false;
    const auth = this.crud.authz.get();
    const aggregate = auth
      ? fieldVerdict(
          auth,
          this.request.current().userId,
          'form:submission',
          FormSubmission,
          'values',
          !access.applicant,
          row,
        ).state
      : 'hidden';
    for (const base of definition.fields) {
      const field = linkedFormField(
        base,
        definition.designer.linkages ?? [],
        effective,
      );
      if (field.visible) effective[field.field] = current[field.field];
      const delegated = Object.hasOwn(access.fields, field.field);
      const own = auth
        ? fieldVerdict(
            auth,
            this.request.current().userId,
            fieldResource,
            FormSubmission,
            field.field,
            !access.applicant,
            row,
          )
        : { state: 'hidden' as const, mask: null };
      const normal =
        STATE_RANK[own.state] < STATE_RANK[aggregate] ? own.state : aggregate;
      const fieldCap = policies[field.field]?.cap ?? 'hidden';
      const cap =
        STATE_RANK[fieldCap] < STATE_RANK[access.cap] ? fieldCap : access.cap;
      let state: FieldState = access.applicant
        ? normal
        : delegated
          ? access.fields[field.field]!
          : normal === 'editable'
            ? 'readonly'
            : normal;
      if (!access.applicant && delegated && STATE_RANK[state] > STATE_RANK[cap])
        state = cap;
      if ((!access.editable || field.generated) && state === 'editable')
        state = 'readonly';
      if (!field.visible) state = 'hidden';
      // 联动隐藏时不要求填写。权限收回时只提示受限，不泄露字段名称或值。
      if (field.visible && required.has(field.field)) {
        if (state === 'editable') field.required = true;
        else blocked = true;
      }
      if (state !== 'hidden') fields.push(field);
      states[field.field] = state;
      if (state !== 'hidden' && Object.hasOwn(current, field.field))
        values[field.field] =
          state === 'masked'
            ? mask(
                current[field.field],
                policies[field.field]?.mask ?? own.mask ?? 'all',
              )
            : current[field.field];
    }
    return {
      id: row.id,
      definitionId: row.definitionId,
      name: row.name,
      code: row.code,
      revision: row.revision,
      fields,
      ...(blocked ? { blocked } : {}),
      values,
      fieldStates: states,
    };
  }

  /** 只返回经过字段授权与完整表单校验的差量，写入由workflow同事务完成；不复制或覆盖原提交。 */
  async workflowPatch(
    id: string,
    patch: Record<string, unknown>,
    access: Parameters<FormSubmissionService['workflowView']>[1],
    manager: EntityManager,
    validateComplete = true,
  ): Promise<Record<string, unknown>> {
    const hasPatch = !!Object.keys(patch).length;
    if (!hasPatch && !access.requiredFields?.length) return access.changes;
    if (Buffer.byteLength(JSON.stringify(patch)) > 65536)
      throw crudErrors.badRequest('填写内容最多64KiB');
    const before = hasPatch
      ? await this.workflowView(id, access, manager)
      : undefined;
    const view = await this.workflowView(
      id,
      { ...access, changes: { ...access.changes, ...patch } },
      manager,
    );
    for (const key of Object.keys(patch))
      if (
        view.fieldStates[key] !== 'editable' &&
        !(
          view.fieldStates[key] === 'hidden' &&
          before?.fieldStates[key] === 'editable' &&
          (patch[key] === null ||
            patch[key] === '' ||
            (Array.isArray(patch[key]) && patch[key].length === 0))
        )
      )
        throw crudErrors.badRequest('只能修改当前节点允许编辑的字段', [
          { field: `values.${key}`, messages: ['该字段不可编辑'] },
        ]);
    const { row, definition } = await this.workflowSnapshot(id, manager);
    const values = { ...row.values, ...access.changes, ...patch };
    if (validateComplete) {
      if (view.blocked)
        throw crudErrors.badRequest(
          '当前权限无法填写必填字段，请联系管理员或转交',
        );
      validateFormValues(
        definition,
        values,
        true,
        'data',
        new Set(access.requiredFields),
      );
      await this.references.validate(definition.fields, patch, manager, {
        ...row.values,
        ...access.changes,
      });
      Object.assign(values, patch);
    }
    return Object.fromEntries(
      Object.entries(values).filter(
        ([key, value]) =>
          JSON.stringify(value) !== JSON.stringify(row.values[key]),
      ),
    );
  }
  async generateCodes(
    definition: Awaited<ReturnType<FormDefinitionService['forSubmission']>>,
    values: Record<string, unknown>,
    manager: EntityManager,
  ) {
    const fields = definition.fields.filter((f) => f.generated);
    const results = fields.length
      ? await this.codesService.nextManyInTx(
          manager,
          fields.map((f) => ({
            usageKey: fieldUsageKey('form', definition.code, f.field),
            count: 1,
          })),
        )
      : [];
    const codes: Record<string, string> = {};
    fields.forEach((field, i) => {
      const value = results[i]!.codes[0]!;
      values[field.field] = value;
      codes[field.field] = value;
    });
    validateFormValues(definition, values, true);
    return codes;
  }
  protected override async beforeAdd(
    data: Partial<FormSubmission>,
    tx: CrudTx,
  ) {
    if (!data.definitionId || !data.values)
      throw crudErrors.badRequest('请选择表单，并填写有权编辑的内容');
    if (Buffer.byteLength(JSON.stringify(data.values)) > 65536)
      throw crudErrors.badRequest('填写内容最多64KiB');
    const definition = await this.definitions.forSubmission(
      data.definitionId,
      tx.manager,
    );
    validateFormValues(definition, data.values);
    await this.references.validate(definition.fields, data.values, tx.manager);
    const auth = this.crud.authz.get();
    if (tx.ctx.endpoint !== 'system' && auth)
      for (const key of Object.keys(data.values)) {
        if (
          definition.fields.some(
            (field) => field.field === key && field.generated,
          )
        )
          continue;
        const policy = fieldVerdict(
          auth,
          tx.ctx.userId,
          dynamicFieldResource('form', definition.code),
          FormSubmission,
          key,
          false,
          null,
        );
        if (policy.state !== 'editable')
          throw crudErrors.badRequest('存在没有填写权限的字段', [
            { field: `data.values.${key}`, messages: ['该字段当前不可填写'] },
          ]);
      }
    data.codes = await this.generateCodes(definition, data.values, tx.manager);
    data.fieldTitles = Object.fromEntries(
      definition.fields.map((f) => [f.field, f.title]),
    );
    data.name = definition.name;
    data.code = definition.code;
    data.revision = definition.revision;
  }
}
