import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { dynamicFieldResource } from '../../../core/field-perm/dynamic-fields.js';
import {
  STATE_RANK,
  type FieldState,
} from '../../../core/field-perm/field-perm.decorator.js';
import { fieldVerdict } from '../../../core/field-perm/field-policy.js';
import { mask } from '../../../core/field-perm/masks.js';
import { AuthzContext } from '../../../core/permission/authz-context.js';
import { RequestContext } from '../../../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../../../core/tenant/tenant-repository.js';
import { SystemFieldCatalog } from '../../system/service/system-field.catalog.js';
import { FormSubmission } from '../entity/form-submission.entity.js';
import { FormTaskEntry } from '../entity/form-task-entry.entity.js';
import { FormDefinitionService } from './form-definition.service.js';
import { FormSubmissionService } from './form-submission.service.js';
import { FormReferences } from './form-references.js';
import { linkedFormField, validateFormValues } from './form-rules.js';

const least = (...states: FieldState[]) =>
  states.reduce((a, b) => (STATE_RANK[a] < STATE_RANK[b] ? a : b));
type Position = Pick<
  FormTaskEntry,
  'instanceId' | 'taskId' | 'round' | 'nodeId' | 'actorIndex' | 'definitionId'
>;

// 无独立 HTTP 入口。调用方先校验实例和待办归属，再按当前数据范围、字段权限和可委派上限裁剪。
@Injectable()
export class FormTaskService {
  constructor(
    private readonly definitions: FormDefinitionService,
    private readonly submissions: FormSubmissionService,
    private readonly references: FormReferences,
    private readonly catalog: SystemFieldCatalog,
    private readonly authz: AuthzContext,
    private readonly context: RequestContext,
    private readonly repos: TenantRepositoryFactory,
  ) {}
  private async snapshot(id: string, manager: EntityManager) {
    const definition = await this.definitions.forSubmission(id, manager);
    const resource = dynamicFieldResource('form', definition.code);
    const policies = await this.catalog.delegationMatrix(resource, manager);
    const cap = await this.catalog.delegationLimit(
      'form:submission',
      'values',
      manager,
    );
    return { definition, resource, policies, cap };
  }
  private project(
    snapshot: Awaited<ReturnType<FormTaskService['snapshot']>>,
    values: Record<string, unknown>,
    entry?: FormTaskEntry,
  ) {
    const { definition, resource, policies, cap } = snapshot;
    const auth = this.authz.get();
    if (!auth) throw crudErrors.notFound();
    const { userId, orgId } = this.context.current();
    const owner = entry ?? { createdBy: userId, orgId };
    const verdict = (key: string, field: string) =>
      fieldVerdict(auth, userId, key, FormSubmission, field, true, owner);
    const aggregate = verdict('form:submission', 'values');
    const view = {
      blocked: false,
      id: entry?.id ?? definition.id,
      definitionId: definition.id,
      name: definition.name,
      code: definition.code,
      revision: definition.revision,
      fields: [] as typeof definition.fields,
      values: {} as Record<string, unknown>,
      fieldStates: {} as Record<string, FieldState>,
    };
    const effective: Record<string, unknown> = {};
    for (const base of definition.fields) {
      const field = linkedFormField(
        base,
        definition.designer.linkages ?? [],
        effective,
      );
      const key = base.field;
      if (!field.visible) continue;
      const own = verdict(resource, key);
      const state = least(
        own.state,
        aggregate.state,
        cap,
        policies[key]?.cap ?? 'hidden',
        entry || field.generated ? 'readonly' : 'editable',
      );
      if (!entry && !field.generated && field.required && state !== 'editable')
        view.blocked = true;
      if (state === 'hidden') continue;
      view.fields.push(field);
      view.fieldStates[key] = state;
      if (Object.hasOwn(values, key)) {
        const value = values[key];
        view.values[key] =
          state === 'masked'
            ? mask(
                value,
                own.mask ?? aggregate.mask ?? policies[key]?.mask ?? 'all',
              )
            : value;
        if (state !== 'masked') effective[key] = value;
      }
    }
    return view;
  }
  async preview(
    id: string,
    values: Record<string, unknown>,
    manager: EntityManager,
  ) {
    return this.project(await this.snapshot(id, manager), values);
  }
  async submit(
    position: Position,
    input: Record<string, unknown>,
    manager: EntityManager,
  ) {
    if (Buffer.byteLength(JSON.stringify(input)) > 65536)
      throw crudErrors.badRequest('办理表单最多64KiB');
    const snapshot = await this.snapshot(position.definitionId, manager);
    const { definition } = snapshot;
    const values = { ...input };
    validateFormValues(definition, values, false, 'taskValues');
    const view = this.project(snapshot, values);
    if (
      view.blocked ||
      Object.keys(values).some((key) => view.fieldStates[key] !== 'editable')
    )
      throw crudErrors.badRequest('办理表单含不可填写字段');
    await this.references.validate(definition.fields, values, manager);
    await this.submissions.generateCodes(definition, values, manager);
    await this.repos
      .for(FormTaskEntry)
      .insert({ ...position, values }, manager);
  }
  async history(
    instanceId: string,
    reviewRound: number | undefined,
    manager: EntityManager,
  ) {
    const query = this.repos
      .for(FormTaskEntry)
      .query('entry', manager)
      .andWhere('entry.instanceId = :instanceId', { instanceId })
      .andWhere('(entry.createdBy = :userId OR entry.round = :reviewRound)', {
        userId: this.context.current().userId,
        reviewRound: reviewRound ?? -1,
      })
      .orderBy('entry.round', 'DESC')
      .addOrderBy('entry.nodeId', 'ASC')
      .addOrderBy('entry.actorIndex', 'ASC');
    const entries = await query.getMany();
    const snapshots = new Map<
      string,
      Awaited<ReturnType<FormTaskService['snapshot']>>
    >();
    const result = [];
    for (const entry of entries) {
      let snapshot = snapshots.get(entry.definitionId);
      if (!snapshot) {
        snapshot = await this.snapshot(entry.definitionId, manager);
        snapshots.set(entry.definitionId, snapshot);
      }
      const form = this.project(snapshot, entry.values, entry);
      if (form.fields.length)
        result.push({
          form,
          taskId: entry.taskId,
          nodeId: entry.nodeId,
          actorId: entry.createdBy!,
          round: entry.round,
          submittedAt: entry.createdAt.toISOString(),
        });
    }
    return result;
  }
}
