import { createHash } from 'node:crypto';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import {
  STATE_RANK,
  type FieldState,
} from '../../../core/field-perm/field-perm.decorator.js';
import type { FormFieldDto } from '../../form/dto/form.dto.js';
import type {
  WorkflowActor,
  WorkflowCondition,
  WorkflowDesignerDto,
  WorkflowNode,
} from '../dto/workflow.dto.js';

type Obj = Record<string, unknown>;
const ID = /^[A-Za-z][A-Za-z0-9_]{0,47}$/;
const DB_ID = /^[1-9]\d{0,19}$/;
const STATES = ['hidden', 'masked', 'readonly', 'editable'] as const;
export function workflowInvalid(path: string, message: string): never {
  throw crudErrors.badRequest('流程配置不合法', [
    { field: path, messages: [message] },
  ]);
}
function object(value: unknown, path: string, allowed: string[]): Obj {
  if (
    !value ||
    typeof value !== 'object' ||
    Array.isArray(value) ||
    ![Object.prototype, null].includes(
      Object.getPrototypeOf(value) as object | null,
    )
  )
    workflowInvalid(path, '必须是普通JSON对象');
  for (const key of Object.keys(value))
    if (!allowed.includes(key))
      workflowInvalid(
        `${path}.${key}`,
        '不支持此配置，禁止脚本、表达式、远程调用或自定义BPMN',
      );
  return value as Obj;
}
function text(value: unknown, path: string, max = 100): string {
  if (
    typeof value !== 'string' ||
    !value.trim() ||
    value.length > max ||
    /[<>]|\$\{|\$FN:|=>|\bfunction\s*\(/i.test(value) ||
    hasControl(value)
  )
    workflowInvalid(path, `请填写1–${max}位纯文本，禁止HTML或脚本`);
  return value;
}
function hasControl(value: string) {
  for (let i = 0; i < value.length; i++)
    if (value.charCodeAt(i) < 32) return true;
  return false;
}
function identifier(value: unknown, path: string): string {
  if (typeof value !== 'string' || !ID.test(value))
    workflowInvalid(path, '标识须以字母开头，最多48位字母、数字及下划线');
  return value;
}
function ids(value: unknown, path: string): string[] {
  if (
    !Array.isArray(value) ||
    !value.length ||
    value.length > 50 ||
    value.some((v) => typeof v !== 'string' || !DB_ID.test(v)) ||
    new Set(value).size !== value.length
  )
    workflowInvalid(path, '请选择1–50个有效且不重复的编号');
  return value as string[];
}
export interface WorkflowReferences {
  users: string[];
  roles: string[];
  orgs: string[];
}
export interface ParsedWorkflow {
  designer: WorkflowDesignerDto;
  nodeCount: number;
  references: WorkflowReferences;
}

/** 固定树结构保证无任意连线/环；所有条件均为结构化白名单，不保存客户端表达式。 */
export function parseWorkflow(
  input: unknown,
  fields: FormFieldDto[],
  delegable: FieldState,
  fieldLimits?: Record<string, FieldState>,
): ParsedWorkflow {
  const seenObjects = new Set<object>();
  const checkJson = (v: unknown, depth: number) => {
    if (depth > 32)
      workflowInvalid('data.designer', '流程JSON嵌套不能超过32层');
    if (v && typeof v === 'object') {
      if (seenObjects.has(v))
        workflowInvalid('data.designer', '流程不能循环引用');
      seenObjects.add(v);
      for (const item of Object.values(v)) checkJson(item, depth + 1);
      seenObjects.delete(v);
    } else if (
      !['string', 'number', 'boolean'].includes(typeof v) &&
      v !== null
    )
      workflowInvalid('data.designer', '流程只能包含JSON数据');
  };
  checkJson(input, 0);
  if (Buffer.byteLength(JSON.stringify(input)) > 65536)
    workflowInvalid('data.designer', '流程配置不能超过64KiB');
  const root = object(structuredClone(input), 'data.designer', [
    'schemaVersion',
    'attendanceDateField',
    'attendanceEndDateField',
    'resumeRejected',
    'smartReview',
    'subprocessId',
    'nodes',
  ]);
  if (root.schemaVersion !== 1)
    workflowInvalid('data.designer.schemaVersion', '不支持的流程契约版本');
  const fieldMap = new Map(fields.map((f) => [f.field, f]));
  const nodeIds = new Set<string>();
  const refs = {
    users: new Set<string>(),
    roles: new Set<string>(),
    orgs: new Set<string>(),
  };
  let requiresManualInput = false;
  let nodeCount = 0,
    approvals = 0;
  const routingFields = new Set<string>();
  function actor(value: unknown, path: string): WorkflowActor {
    const a = object(value, path, [
      'type',
      'ids',
      'level',
      'candidateType',
      'field',
    ]);
    if (
      ![
        'users',
        'roles',
        'department_leader',
        'supervisor',
        'self_select',
        'applicant',
      ].includes(String(a.type))
    )
      workflowInvalid(`${path}.type`, '请选择有效的审批人或抄送人来源');
    if (a.field !== undefined) {
      const field =
        typeof a.field === 'string' ? fieldMap.get(a.field) : undefined;
      if (
        !field ||
        !a.candidateType ||
        field.component !== 'input' ||
        field.type !== 'string' ||
        !field.required ||
        !field.visible ||
        field.multilingual ||
        field.multiple ||
        field.generated ||
        field.business ||
        field.reference ||
        routingFields.has(field.field) ||
        STATE_RANK[delegable] < STATE_RANK.readonly ||
        STATE_RANK[fieldLimits?.[field.field] ?? 'editable'] <
          STATE_RANK.readonly
      )
        workflowInvalid(
          path + '.field',
          '请选择未被占用的主单必填单行文本字段，并限制候选范围',
        );
      routingFields.add(field.field);
    }
    if (a.candidateType !== undefined) {
      if (
        a.type !== 'self_select' ||
        (a.candidateType !== 'users' &&
          a.candidateType !== 'roles' &&
          !(a.candidateType === 'orgs' && a.field)) ||
        a.level !== undefined
      )
        workflowInvalid(path, '仅发起人自选可限制候选成员或角色');
      for (const id of ids(a.ids, path + '.ids')) refs[a.candidateType].add(id);
    } else if (a.type === 'users' || a.type === 'roles') {
      if (a.level !== undefined)
        workflowInvalid(path, '指定成员或角色不能配置上级层数');
      for (const id of ids(a.ids, `${path}.ids`)) refs[a.type].add(id);
    } else {
      if (a.ids !== undefined)
        workflowInvalid(path, '当前来源不能直接指定成员或角色');
      if (a.type === 'department_leader' || a.type === 'supervisor') {
        if (
          !Number.isInteger(a.level) ||
          Number(a.level) < 1 ||
          Number(a.level) > 10
        )
          workflowInvalid(`${path}.level`, '上级层数须为1–10');
      } else if (a.level !== undefined)
        workflowInvalid(path, '当前来源不能配置上级层数');
    }
    return a as unknown as WorkflowActor;
  }
  function condition(
    value: unknown,
    path: string,
    budget: { count: number },
    depth = 0,
  ): WorkflowCondition {
    if (++budget.count > 20 || depth > 3)
      workflowInvalid(path, '每个分支最多20个条件，分组深度最多3层');
    const c = object(value, path, [
      'logic',
      'conditions',
      'source',
      'field',
      'operator',
      'value',
    ]);
    if (c.logic !== undefined) {
      object(c, path, ['logic', 'conditions']);
      if (
        typeof c.logic !== 'string' ||
        !['all', 'any'].includes(c.logic) ||
        !Array.isArray(c.conditions) ||
        !c.conditions.length
      )
        workflowInvalid(path, '条件组须选择且/或，并包含条件');
      return {
        logic: c.logic as 'all' | 'any',
        conditions: c.conditions.map((v, i) =>
          condition(v, `${path}.conditions[${i}]`, budget, depth + 1),
        ),
      };
    }
    object(c, path, ['source', 'field', 'operator', 'value']);
    if (
      !['field', 'applicant_org', 'applicant_role'].includes(String(c.source))
    )
      workflowInvalid(path, '不支持的条件来源');
    const isSet = ['in', 'not_in'].includes(String(c.operator));
    const values = isSet ? c.value : [c.value];
    if (!Array.isArray(values) || !values.length || values.length > 100)
      workflowInvalid(`${path}.value`, '条件值须为1–100项');
    let type: 'string' | 'number' | 'boolean' = 'string';
    let ordered = false;
    if (c.source === 'field') {
      const f = typeof c.field === 'string' ? fieldMap.get(c.field) : undefined;
      if (!f || !f.visible || !f.queryable || f.multiple)
        workflowInvalid(
          `${path}.field`,
          '请选择当前表单版本中可查询、可见的标量字段',
        );
      type =
        f.type === 'number' || f.type === 'duration'
          ? 'number'
          : f.type === 'boolean'
            ? 'boolean'
            : 'string';
      ordered =
        f.type === 'number' ||
        f.type === 'duration' ||
        f.component === 'datePicker';
      for (const value of values) {
        if (f.component === 'datePicker') {
          const date =
            typeof value === 'string'
              ? new Date(`${value}T00:00:00Z`)
              : new Date(NaN);
          if (
            typeof value !== 'string' ||
            !/^\d{4}-\d{2}-\d{2}$/.test(value) ||
            !Number.isFinite(date.getTime()) ||
            date.toISOString().slice(0, 10) !== value
          )
            workflowInvalid(
              `${path}.value`,
              '日期条件必须为有效的YYYY-MM-DD日期',
            );
        }
        if (f.options.length && !f.options.some((o) => o.value === value))
          workflowInvalid(`${path}.value`, '条件值不在表单选项中');
      }
    } else {
      if (c.field !== undefined)
        workflowInvalid(path, '组织/角色条件不能配置表单字段');
      for (const id of ids(values, `${path}.value`))
        refs[c.source === 'applicant_org' ? 'orgs' : 'roles'].add(id);
    }
    if (
      ![
        'eq',
        'ne',
        'in',
        'not_in',
        ...(ordered ? ['gt', 'gte', 'lt', 'lte'] : []),
      ].includes(String(c.operator))
    )
      workflowInvalid(`${path}.operator`, '运算符不适用于此字段');
    for (const value of values) {
      if (
        typeof value !== type ||
        (typeof value === 'number' && !Number.isFinite(value))
      )
        workflowInvalid(
          `${path}.value`,
          '条件值类型必须与字段一致，不自动转换',
        );
      if (typeof value === 'string') text(value, `${path}.value`, 200);
    }
    return c as unknown as WorkflowCondition;
  }
  function nodes(value: unknown, path: string, depth: number): WorkflowNode[] {
    if (!Array.isArray(value) || depth > 12)
      workflowInvalid(path, '节点须为数组，节点嵌套最多12层');
    return value.map((raw, i) => {
      const p = `${path}[${i}]`;
      const n = object(raw, p, [
        'id',
        'name',
        'type',
        'actor',
        'minApprovals',
        'mode',
        'empty',
        'allowDelegation',
        'allowCollaboration',
        'allowTransfer',
        'requireRejectComment',
        'skipRepeated',
        'claimPool',
        'notification',
        'rejectTo',
        'timeout',
        'fieldPermissions',
        'hooks',
        'requiredFields',
        'taskFormId',
        'reviewForms',
        'branches',
      ]);
      const id = identifier(n.id, `${p}.id`);
      if (nodeIds.has(id) || ++nodeCount > 200)
        workflowInvalid(`${p}.id`, '节点标识不能重复，整个流程最多200个节点');
      nodeIds.add(id);
      text(n.name, `${p}.name`);
      if (
        n.notification !== undefined &&
        (!['approve', 'copy'].includes(String(n.type)) ||
          (n.notification !== 'inbox' && n.notification !== 'configured'))
      )
        workflowInvalid(
          p + '.notification',
          '审批和抄送节点可选择站内信或跟随已配置渠道',
        );
      if (
        n.claimPool !== undefined &&
        (typeof n.claimPool !== 'boolean' ||
          n.type !== 'approve' ||
          (n.claimPool &&
            (!['roles', 'users'].includes((n.actor as WorkflowActor)?.type) ||
              n.mode !== 'any' ||
              n.empty !== 'stop' ||
              n.timeout ||
              n.minApprovals ||
              n.skipRepeated ||
              n.allowTransfer ||
              n.allowCollaboration ||
              n.allowDelegation)))
      )
        workflowInvalid(
          p + '.claimPool',
          '认领池限指定成员或角色或签，空人停止，关闭超时、会签、跳过、转交、协作和委托',
        );
      if (
        n.type !== 'approve' &&
        (n.taskFormId !== undefined || n.reviewForms !== undefined)
      )
        workflowInvalid(p, '仅审批节点可设置办理表单或查看办理记录');
      if (n.hooks !== undefined) {
        if (
          n.type !== 'approve' ||
          n.empty !== 'stop' ||
          n.skipRepeated ||
          !Array.isArray(n.hooks) ||
          n.hooks.length < 1 ||
          n.hooks.length > 8 ||
          new Set(n.hooks).size !== n.hooks.length ||
          n.hooks.some(
            (k) => typeof k !== 'string' || !/^[a-z][a-z0-9.-]{1,63}$/.test(k),
          )
        )
          workflowInvalid(
            p + '.hooks',
            '钩子仅支持不可自动跳过的人工审批节点，最多选择八个且不能重复',
          );
        requiresManualInput = true;
      }
      if (n.reviewForms !== undefined && typeof n.reviewForms !== 'boolean')
        workflowInvalid(p + '.reviewForms', '办理记录可见性须为布尔值');
      if (n.taskFormId !== undefined) {
        requiresManualInput = true;
        if (typeof n.taskFormId !== 'string' || !DB_ID.test(n.taskFormId))
          workflowInvalid(p + '.taskFormId', '请选择办理表单版本');
        if (n.empty === 'pass' || n.skipRepeated)
          workflowInvalid(
            p + '.taskFormId',
            '绑定办理表单的节点不能自动通过或跳过重复审批人',
          );
      }
      if (n.type === 'approve' || n.type === 'copy') {
        if (n.branches !== undefined)
          workflowInvalid(p, '审批/抄送节点不能包含分支');
        if (!n.actor)
          workflowInvalid(
            `${p}.actor`,
            `请配置节点「${String(n.name)}」的办理人员`,
          );
        const source = actor(n.actor, p + '.actor');
        if (
          source.field &&
          (n.type !== 'approve' ||
            n.empty !== 'stop' ||
            n.skipRepeated ||
            n.minApprovals !== undefined ||
            n.allowTransfer !== false ||
            n.allowCollaboration ||
            n.allowDelegation ||
            (n.timeout as { action?: string } | undefined)?.action ===
              'supervisor')
        )
          workflowInvalid(
            p + '.actor.field',
            '主单选人须单人审批，空人停止，不允许自动跳过、转交或协作',
          );
        if (n.type === 'approve') {
          approvals++;
          if (n.minApprovals !== undefined) {
            const who = n.actor as WorkflowActor;
            if (
              n.mode !== 'all' ||
              n.skipRepeated ||
              n.empty !== 'stop' ||
              !Number.isInteger(n.minApprovals) ||
              Number(n.minApprovals) < 2 ||
              Number(n.minApprovals) > 50 ||
              ['applicant', 'department_leader', 'supervisor'].includes(
                who.type,
              ) ||
              ((who.type === 'users' || who.candidateType === 'users') &&
                who.ids!.length < Number(n.minApprovals))
            )
              workflowInvalid(
                p + '.minApprovals',
                '人数会签须有 2–50 名可用审批人，空人停止且不能跳过重复审批',
              );
          }
          if (!['sequential', 'all', 'any'].includes(String(n.mode)))
            workflowInvalid(`${p}.mode`, '请选择依次审批、会签或或签');
          if (!['pass', 'administrator', 'stop'].includes(String(n.empty)))
            workflowInvalid(`${p}.empty`, '请选择审批人为空时的处理方式');
          if (typeof n.skipRepeated !== 'boolean' || n.rejectTo !== 'applicant')
            workflowInvalid(p, '须明确相邻重复审批策略，驳回仅支持回到申请人');
          if (n.allowDelegation !== undefined) {
            const who = n.actor as WorkflowActor;
            if (
              typeof n.allowDelegation !== 'boolean' ||
              (n.allowDelegation &&
                (depth > 0 ||
                  who.type !== 'users' ||
                  who.ids?.length !== 1 ||
                  n.skipRepeated ||
                  n.allowTransfer === false ||
                  n.allowCollaboration ||
                  n.empty !== 'stop' ||
                  n.taskFormId ||
                  n.reviewForms ||
                  n.requiredFields !== undefined ||
                  Object.values((n.fieldPermissions ?? {}) as object).includes(
                    'editable',
                  )))
            )
              workflowInvalid(
                p + '.allowDelegation',
                '自动委托仅适用于顶层允许转交且无人时停止的单人指定节点，不能跳过、协作、编辑或绑定办理表单',
              );
          }
          if (n.allowCollaboration !== undefined) {
            const who = n.actor as WorkflowActor;
            if (
              typeof n.allowCollaboration !== 'boolean' ||
              (n.allowCollaboration &&
                (who.type !== 'users' ||
                  who.ids?.length !== 1 ||
                  n.allowTransfer === false ||
                  n.skipRepeated ||
                  n.taskFormId ||
                  n.reviewForms ||
                  n.requiredFields !== undefined ||
                  Object.values((n.fieldPermissions ?? {}) as object).includes(
                    'editable',
                  ) ||
                  (n.timeout as { action?: string } | undefined)?.action ===
                    'supervisor'))
            )
              workflowInvalid(
                p + '.allowCollaboration',
                '加签和征询限一位指定成员，须允许转交，不能配置可编辑字段、办理表单、复核表单、跳过或超时转上级',
              );
          }
          for (const flag of ['allowTransfer', 'requireRejectComment'])
            if (n[flag] !== undefined && typeof n[flag] !== 'boolean')
              workflowInvalid(p + '.' + flag, '审批操作开关须为布尔值');
          if (n.timeout !== undefined) {
            const timeout = object(n.timeout, `${p}.timeout`, [
              'advanceMinutes',
              'repeatMinutes',
              'repeatCount',
              'minutes',
              'action',
            ]);
            const { advanceMinutes, repeatMinutes, repeatCount } = timeout;
            if (
              advanceMinutes !== undefined &&
              (!Number.isInteger(advanceMinutes) ||
                Number(advanceMinutes) < 1 ||
                Number(advanceMinutes) >= Number(timeout.minutes))
            )
              workflowInvalid(
                p + '.timeout.advanceMinutes',
                '提前提醒应早于截止时间，且不少于一分钟',
              );
            if (
              (repeatCount !== undefined || repeatMinutes !== undefined) &&
              (timeout.action !== 'remind' ||
                !Number.isInteger(repeatCount) ||
                Number(repeatCount) < 1 ||
                Number(repeatCount) > 5 ||
                !Number.isInteger(repeatMinutes) ||
                Number(repeatMinutes) < 1 ||
                Number(repeatMinutes) > 525600)
            )
              workflowInvalid(
                p + '.timeout.repeatCount',
                '仅提醒模式允许重复1至5次，并须填写有效间隔',
              );
            if (
              !Number.isInteger(timeout.minutes) ||
              Number(timeout.minutes) < 1 ||
              Number(timeout.minutes) > 525600 ||
              !['remind', 'supervisor'].includes(String(timeout.action))
            )
              workflowInvalid(
                `${p}.timeout`,
                '超时须为1–525600分钟，动作仅提醒或转上级',
              );
          }
        } else if (
          [
            'minApprovals',
            'mode',
            'empty',
            'skipRepeated',
            'allowDelegation',
            'allowCollaboration',
            'allowTransfer',
            'requireRejectComment',
            'rejectTo',
            'timeout',
          ].some((k) => n[k] !== undefined)
        )
          workflowInvalid(p, '抄送节点不能配置审批行为');
        if (n.fieldPermissions !== undefined) {
          const permissions = object(
            n.fieldPermissions,
            `${p}.fieldPermissions`,
            [...fieldMap.keys()],
          );
          if (
            n.type === 'copy' &&
            Object.values(permissions).includes('editable')
          )
            workflowInvalid(p, '抄送字段不可编辑');
          for (const [key, state] of Object.entries(permissions)) {
            if (!STATES.includes(state as FieldState))
              workflowInvalid(
                `${p}.fieldPermissions.${key}`,
                '请选择有效字段权限',
              );
            const field = fieldMap.get(key)!;
            let cap = !field.visible
              ? 'hidden'
              : field.generated && delegable === 'editable'
                ? 'readonly'
                : delegable;
            if (
              fieldLimits?.[key] &&
              STATE_RANK[fieldLimits[key]!] < STATE_RANK[cap]
            )
              cap = fieldLimits[key]!;
            if (STATE_RANK[state as FieldState] > STATE_RANK[cap])
              workflowInvalid(
                `${p}.fieldPermissions.${key}`,
                '节点权限超过字段可委派上限',
              );
          }
        }
        if (n.requiredFields !== undefined) {
          const names = n.requiredFields;
          const path = p + '.requiredFields';
          if (
            n.type !== 'approve' ||
            !Array.isArray(names) ||
            names.length > fieldMap.size ||
            new Set(names).size !== names.length
          )
            workflowInvalid(
              path,
              '本节点必填须为审批节点上不重复的主单字段列表',
            );
          const permissions = n.fieldPermissions as
            Record<string, unknown> | undefined;
          for (const key of names) {
            if (
              typeof key !== 'string' ||
              !fieldMap.has(key) ||
              permissions?.[key] !== 'editable'
            )
              workflowInvalid(path, '仅允许将本节点可编辑的主单字段设为必填');
          }
          if (names.length) {
            requiresManualInput = true;
            if (n.empty === 'pass' || n.skipRepeated)
              workflowInvalid(
                path,
                '有必填字段的节点不能自动通过或跳过重复审批人',
              );
          }
        }
      } else if (n.type === 'condition' || n.type === 'parallel') {
        if (
          [
            'actor',
            'minApprovals',
            'mode',
            'empty',
            'allowDelegation',
            'allowCollaboration',
            'allowTransfer',
            'requireRejectComment',
            'skipRepeated',
            'rejectTo',
            'timeout',
            'fieldPermissions',
            'requiredFields',
          ].some((k) => n[k] !== undefined)
        )
          workflowInvalid(p, '分支节点不能配置审批人或字段权限');
        if (
          !Array.isArray(n.branches) ||
          n.branches.length < 2 ||
          n.branches.length > 10
        )
          workflowInvalid(`${p}.branches`, '分支数量须为2–10');
        const branchIds = new Set<string>();
        let defaults = 0;
        n.branches = n.branches.map((rawBranch, j, branches) => {
          const bp = `${p}.branches[${j}]`;
          const b = object(rawBranch, bp, [
            'id',
            'name',
            'nodes',
            'condition',
            'default',
          ]);
          const bid = identifier(b.id, `${bp}.id`);
          if (branchIds.has(bid))
            workflowInvalid(`${bp}.id`, '分支标识不能重复');
          branchIds.add(bid);
          text(b.name, `${bp}.name`);
          if (n.type === 'condition') {
            if (b.default === true) {
              defaults++;
              if (j !== branches.length - 1 || b.condition !== undefined)
                workflowInvalid(bp, '默认分支必须在最后，且不能有条件');
            } else {
              if (b.default !== undefined && b.default !== false)
                workflowInvalid(bp, '默认分支标记须为布尔值');
              b.condition = condition(b.condition, `${bp}.condition`, {
                count: 0,
              });
            }
          } else if (b.condition !== undefined || b.default !== undefined)
            workflowInvalid(bp, '并行分支不能设置条件或默认分支');
          b.nodes = nodes(b.nodes, `${bp}.nodes`, depth + 1);
          if (n.type === 'parallel' && !(b.nodes as WorkflowNode[]).length)
            workflowInvalid(bp, '并行分支至少包含一个节点');
          return b;
        });
        if (n.type === 'condition' && defaults !== 1)
          workflowInvalid(p, '条件分支必须恰有一个默认分支');
        if (n.type === 'parallel') {
          const owners = new Map<string, string>();
          const approvers = (items: WorkflowNode[]): string[] =>
            items.flatMap((item) => [
              ...(item.type === 'approve' && item.actor?.type === 'users'
                ? (item.actor.ids ?? [])
                : []),
              ...approvers(
                item.branches?.flatMap((branch) => branch.nodes) ?? [],
              ),
            ]);
          for (const branch of n.branches as NonNullable<
            WorkflowNode['branches']
          >) {
            for (const id of new Set(approvers(branch.nodes))) {
              const owner = owners.get(id);
              if (owner)
                workflowInvalid(
                  p,
                  `并行分支「${owner}」和「${branch.name}」指定了同一审批人`,
                );
              owners.set(id, branch.name);
            }
          }
        }
      } else
        workflowInvalid(`${p}.type`, '只支持审批、抄送、条件分支和并行分支');
      return n as unknown as WorkflowNode;
    });
  }
  const designer: WorkflowDesignerDto = {
    schemaVersion: 1,
    nodes: nodes(root.nodes, 'data.designer.nodes', 0),
  };
  if (root.subprocessId !== undefined) {
    if (
      typeof root.subprocessId !== 'string' ||
      !DB_ID.test(root.subprocessId) ||
      root.resumeRejected ||
      root.smartReview
    )
      workflowInvalid(
        'data.designer.subprocessId',
        '请选择有效的子流程版本，子流程退回后须从头审批',
      );
    designer.subprocessId = root.subprocessId;
  }
  if (root.smartReview !== undefined) {
    if (
      typeof root.smartReview !== 'boolean' ||
      (root.smartReview &&
        (root.resumeRejected ||
          designer.nodes.some(
            (n) =>
              n.type !== 'approve' ||
              n.actor?.type !== 'users' ||
              n.actor.ids?.length !== 1 ||
              n.taskFormId ||
              n.skipRepeated ||
              n.empty !== 'stop' ||
              n.claimPool ||
              n.hooks ||
              n.allowCollaboration ||
              n.allowDelegation ||
              n.allowTransfer ||
              n.timeout,
          )))
    )
      workflowInvalid(
        'data.designer.smartReview',
        '按字段重审仅适用于单人直线审批，不能与返回驳回节点、自动跳过、转交、委托、协作、钩子、超时或办理表单混用',
      );
    designer.smartReview = root.smartReview;
  }
  if (root.resumeRejected !== undefined) {
    if (
      typeof root.resumeRejected !== 'boolean' ||
      (root.resumeRejected &&
        designer.nodes.some(
          (n) =>
            n.type !== 'approve' ||
            n.actor?.type !== 'users' ||
            n.actor.ids?.length !== 1 ||
            n.taskFormId ||
            n.claimPool ||
            n.skipRepeated ||
            n.empty !== 'stop',
        ))
    )
      workflowInvalid(
        'data.designer.resumeRejected',
        '返回驳回节点仅适用于每步一位指定成员、无办理表单、不跳过审批且无人时停止的直线流程',
      );
    designer.resumeRejected = root.resumeRejected;
  }
  if (
    root.attendanceEndDateField !== undefined &&
    (root.attendanceDateField === undefined ||
      root.attendanceDateField === root.attendanceEndDateField)
  )
    workflowInvalid(
      'data.designer.attendanceEndDateField',
      '请先选择请假开始日期，再选择不同的结束日期字段',
    );
  for (const prop of [
    'attendanceDateField',
    'attendanceEndDateField',
  ] as const) {
    const key = root[prop];
    if (key === undefined) continue;
    const field = typeof key === 'string' ? fieldMap.get(key) : undefined;
    if (
      !field ||
      (field.type !== 'date' &&
        !(
          prop === 'attendanceDateField' &&
          field.duration &&
          root.attendanceEndDateField === undefined
        )) ||
      STATE_RANK[delegable] < STATE_RANK.readonly ||
      STATE_RANK[fieldLimits?.[field.field] ?? 'editable'] <
        STATE_RANK.readonly ||
      !field.visible ||
      !field.required ||
      field.generated
    )
      workflowInvalid(
        'data.designer.' + prop,
        '请为请假考勤选择主表单的必填日期字段',
      );
    designer[prop] = field.field;
  }
  // 独立办理表各写一份，共享主表的同一字段不能由并发任务覆盖。
  function writes(items: WorkflowNode[]): Set<string> {
    const result = new Set<string>();
    for (const node of items) {
      for (const [field, state] of Object.entries(
        node.fieldPermissions ?? {},
      )) {
        if (state !== 'editable') continue;
        if (
          node.mode === 'all' &&
          (node.empty === 'administrator' ||
            node.actor?.type === 'supervisor' ||
            node.actor?.type === 'roles' ||
            node.actor?.type === 'self_select' ||
            (node.actor?.type === 'users' && node.actor.ids?.length !== 1))
        )
          workflowInvalid(
            'data.designer.nodes',
            '会签节点「' +
              node.name +
              '」请使用独立办理表单，不能多人修改同一主表字段',
          );
        result.add(field);
      }
      const siblings = new Set<string>();
      for (const branch of node.branches ?? []) {
        for (const field of writes(branch.nodes)) {
          if (node.type === 'parallel' && siblings.has(field))
            workflowInvalid(
              'data.designer.nodes',
              '并行分支不能同时修改主表字段 ' + field,
            );
          siblings.add(field);
          result.add(field);
        }
      }
    }
    return result;
  }
  if (requiresManualInput || routingFields.size) {
    const writable = writes(designer.nodes);
    for (const key of routingFields)
      if (writable.has(key))
        workflowInvalid(
          'data.designer.nodes',
          '选人字段不能在审批节点修改：' + key,
        );
  }
  if (!approvals)
    workflowInvalid('data.designer.nodes', '流程至少包含一个审批节点');
  return {
    designer: structuredClone(designer),
    nodeCount,
    references: {
      users: [...refs.users],
      roles: [...refs.roles],
      orgs: [...refs.orgs],
    },
  };
}

/** 只把已校验的树编译为固定BPMN标签；服务名/表达式模板不接受用户输入。 */
export const WORKFLOW_COMPILER_VERSION = 2;

/** MySQL JSON会重排对象键；数组顺序仍是流程执行语义，必须保留。 */
function canonicalJson(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalJson);
  if (value && typeof value === 'object')
    return Object.fromEntries(
      Object.entries(value)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, item]) => [key, canonicalJson(item)]),
    );
  return value;
}

export function compileWorkflow(
  designer: WorkflowDesignerDto,
  processId: string,
  compilerVersion = WORKFLOW_COMPILER_VERSION,
) {
  if (!/^[A-Za-z][A-Za-z0-9_]{0,95}$/.test(processId))
    throw new Error('内部流程标识无效');
  const xml = (value: string) =>
    value.replace(
      /[&<>"']/g,
      (c) =>
        ({
          '&': '&amp;',
          '<': '&lt;',
          '>': '&gt;',
          '"': '&quot;',
          "'": '&apos;',
        })[c]!,
    );
  const elements = ['<startEvent id="wf_start"/>', '<endEvent id="wf_end"/>'];
  let counter = 0;
  function flow(
    from: string,
    to: string,
    expression?: string,
    identity?: string,
  ) {
    const id = identity ?? `flow_${++counter}`;
    elements.push(
      `<sequenceFlow id="${id}" sourceRef="${from}" targetRef="${to}">${expression ? `<conditionExpression xsi:type="tFormalExpression">${xml(expression)}</conditionExpression>` : ''}</sequenceFlow>`,
    );
  }
  function sequence(nodes: WorkflowNode[], from: string, to: string) {
    let last = from;
    for (const n of nodes) {
      const id = `node_${n.id}`;
      flow(last, id);
      if (n.type === 'approve') {
        const count = `\${environment.services.workflowApproverCount("${n.id}")}`;
        const completion = `\${environment.services.workflowAnyApproved("${n.id}", content)}`;
        elements.push(
          `<userTask id="${id}" name="${xml(n.name)}"><multiInstanceLoopCharacteristics isSequential="${n.mode === 'sequential'}"><loopCardinality xsi:type="tFormalExpression">${xml(count)}</loopCardinality>${n.mode === 'any' || n.minApprovals ? `<completionCondition xsi:type="tFormalExpression">${xml(completion)}</completionCondition>` : ''}</multiInstanceLoopCharacteristics></userTask>`,
        );
        last = id;
      } else if (n.type === 'copy') {
        elements.push(
          `<serviceTask id="${id}" name="${xml(n.name)}" implementation="\${environment.services.workflowCopy}"/>`,
        );
        last = id;
      } else {
        const join = `merge_${n.id}`;
        const gateway =
          n.type === 'condition' ? 'exclusiveGateway' : 'parallelGateway';
        const defaultId = `default_${n.id}`;
        elements.push(
          `<${gateway} id="${id}" name="${xml(n.name)}"${n.type === 'condition' ? ` default="${defaultId}"` : ''}/>`,
          `<${gateway} id="${join}"/>`,
        );
        for (const [i, branch] of n.branches!.entries()) {
          const entry = `branch_${n.id}_${i}`;
          elements.push(`<exclusiveGateway id="${entry}"/>`);
          const expression =
            n.type === 'condition' && !branch.default
              ? `\${environment.services.workflowBranch("${n.id}","${branch.id}")}`
              : undefined;
          flow(id, entry, expression, branch.default ? defaultId : undefined);
          sequence(branch.nodes, entry, join);
        }
        last = join;
      }
    }
    flow(last, to);
  }
  sequence(designer.nodes, 'wf_start', 'wf_end');
  const bpmn = `<?xml version="1.0" encoding="UTF-8"?><definitions xmlns="http://www.omg.org/spec/BPMN/20100524/MODEL" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" targetNamespace="urn:jim:workflow:v1"><process id="${processId}" isExecutable="true">${elements.join('')}</process></definitions>`;
  return {
    bpmn,
    digest: createHash('sha256')
      .update(
        JSON.stringify(
          compilerVersion === 1 ? designer : canonicalJson(designer),
        ),
      )
      .update('\n')
      .update(bpmn)
      .digest('hex'),
  };
}
