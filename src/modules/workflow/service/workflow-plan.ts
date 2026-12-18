import { Injectable } from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import { SystemDirectory } from '../../system/service/system-directory.service.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import type {
  WorkflowDesignerDto,
  WorkflowNode,
  WorkflowCondition,
} from '../dto/workflow.dto.js';
import type { WorkflowProgressNode } from '../dto/workflow-runtime.dto.js';

export function runtimeNodes(designer: WorkflowDesignerDto): WorkflowNode[] {
  return designer.nodes.flatMap((n) => [
    n,
    ...(n.branches?.flatMap((b) =>
      runtimeNodes({ schemaVersion: 1, nodes: b.nodes }),
    ) ?? []),
  ]);
}

// 草稿和预览允许暂时不选人。成员可用性、候选范围与会签人数仍由正式发起和派单校验。
export function validateWorkflowSelections(
  nodes: WorkflowNode[],
  selections: Record<string, string[]>,
  mode: 'draft' | 'preview' | 'start',
) {
  const selectable = new Set(
    nodes
      .filter(
        (n) =>
          n.actor?.type === 'self_select' &&
          (!n.actor.field || mode === 'preview'),
      )
      .map((n) => n.id),
  );
  if (Object.keys(selections).some((key) => !selectable.has(key)))
    throw crudErrors.badRequest('自选审批人只能填写流程声明的自选节点');
  for (const ids of Object.values(selections))
    if (
      !Array.isArray(ids) ||
      (mode === 'start' && ids.length < 1) ||
      ids.length > 50 ||
      ids.some((id) => typeof id !== 'string' || !/^[1-9]\d{0,19}$/.test(id)) ||
      new Set(ids).size !== ids.length
    )
      throw crudErrors.badRequest('每个自选节点请选择1–50名不重复的有效成员');
}

export function workflowProgress(
  nodes: WorkflowNode[],
  describe: (
    node: WorkflowNode,
  ) => Pick<WorkflowProgressNode, 'status' | 'members' | 'chosenBranch'>,
): WorkflowProgressNode[] {
  return nodes.map((node) => ({
    id: node.id,
    name: node.name,
    type: node.type,
    actorType: node.actor?.type,
    actorLevel: node.actor?.level,
    mode: node.mode,
    ...describe(node),
    branches: node.branches?.map((branch) => ({
      id: branch.id,
      name: branch.name,
      nodes: workflowProgress(branch.nodes, describe),
    })),
  }));
}
export function matchesCondition(
  condition: WorkflowCondition,
  values: Record<string, unknown>,
  orgId: string | null,
  roleIds: string[],
): boolean {
  if ('logic' in condition)
    return condition.logic === 'all'
      ? condition.conditions.every((c) =>
          matchesCondition(c, values, orgId, roleIds),
        )
      : condition.conditions.some((c) =>
          matchesCondition(c, values, orgId, roleIds),
        );
  const raw =
    condition.source === 'field'
      ? values[condition.field!]
      : condition.source === 'applicant_org'
        ? orgId
        : roleIds;
  const left =
    raw && typeof raw === 'object' && 'automatic' in raw && 'total' in raw
      ? raw.total
      : raw;
  const right = condition.value;
  const equal = (value: unknown) =>
    Array.isArray(left) ? left.includes(value) : left === value;
  switch (condition.operator) {
    case 'eq':
      return equal(right);
    case 'ne':
      return !equal(right);
    case 'in':
      return Array.isArray(right) && right.some(equal);
    case 'not_in':
      return Array.isArray(right) && !right.some(equal);
    default: {
      if (
        (typeof left !== 'number' && typeof left !== 'string') ||
        typeof left !== typeof right ||
        Array.isArray(right)
      )
        return false;
      if (condition.operator === 'gt') return left > (right as typeof left);
      if (condition.operator === 'gte') return left >= (right as typeof left);
      if (condition.operator === 'lt') return left < (right as typeof left);
      return left <= (right as typeof left);
    }
  }
}
/** 沿实际条件路径解析相邻审批节点；并行汇合时要求全部前序都已由该成员同意。 */
export function previousApprovals(
  designer: WorkflowDesignerDto,
  decisions: Record<string, string>,
): Map<string, string[]> {
  const result = new Map<string, string[]>();
  function walk(nodes: WorkflowNode[], previous: string[]): string[] {
    for (const node of nodes) {
      if (node.type === 'approve') {
        result.set(node.id, previous);
        previous = [node.id];
      } else if (node.branches)
        previous = [
          ...new Set(
            node.branches
              .filter(
                (b) =>
                  node.type !== 'condition' ||
                  !Object.hasOwn(decisions, node.id) ||
                  b.id === decisions[node.id],
              )
              .flatMap((b) => walk(b.nodes, previous)),
          ),
        ];
    }
    return previous;
  }
  walk(designer.nodes, []);
  return result;
}

@Injectable()
export class WorkflowPlanner {
  constructor(private readonly directory: SystemDirectory) {}
  async candidates(
    node: WorkflowNode,
    applicantId: string,
    orgId: string | null,
    manager: EntityManager,
  ) {
    const actor = node.actor;
    if (actor?.type !== 'self_select' || !actor.candidateType) return;
    if (actor.candidateType === 'orgs') return;
    return actor.candidateType === 'roles'
      ? this.directory.workflowActors(
          'roles',
          applicantId,
          orgId,
          actor.ids!,
          1,
          manager,
        )
      : this.directory.workflowEnabledUsers(actor.ids!, manager);
  }
  async choices(
    nodes: WorkflowNode[],
    userId: string,
    orgId: string | null,
    manager: EntityManager,
  ) {
    const orgs = nodes.some((n) => n.actor?.candidateType === 'orgs')
      ? await this.directory.workflowOrganizations()
      : [];
    const ids = new Map<string, string[]>();
    for (const node of nodes) {
      const allowed = await this.candidates(node, userId, orgId, manager);
      if (allowed) ids.set(node.id, allowed);
    }
    const names = await this.directory.workflowMemberSummaries(
      [...new Set([...ids.values()].flat())],
      manager,
    );
    return new Map(
      nodes.map(
        ({ id, actor }) =>
          [
            id,
            actor?.candidateType === 'orgs'
              ? orgs
                  .filter((o) => actor.ids!.includes(o.id))
                  .map((o) => ({ id: o.id, name: o.label }))
              : ids.get(id)?.flatMap((key) => {
                  const user = names.get(key);
                  return user ? [{ id: key, name: user.name }] : [];
                }),
          ] as const,
      ),
    );
  }
  async plan(
    input: {
      designer: WorkflowDesignerDto;
      applicantId: string;
      applicantOrgId: string | null;
      selections: Record<string, string[]>;
      actors: Record<string, string[]>;
      mainValues?: Record<string, unknown>;
    },
    manager: EntityManager,
    mode: 'start' | 'preview' = 'start',
  ) {
    const nodes = runtimeNodes(input.designer);
    validateWorkflowSelections(nodes, input.selections, mode);
    const actors: Record<string, string[]> = structuredClone(input.actors);
    for (const node of nodes) {
      if (!node.actor || Object.hasOwn(actors, node.id)) continue;
      const actor = node.actor;
      // 0 是未认领的执行槽，不授予任何账号参与者权限。
      if (node.claimPool && mode === 'start') {
        actors[node.id] = ['0'];
        continue;
      }
      let ids: string[];
      if (
        actor.type === 'users' ||
        actor.type === 'applicant' ||
        actor.type === 'self_select'
      ) {
        const fieldValue = actor.field
          ? input.mainValues?.[actor.field]
          : undefined;
        const selected =
          actor.field && mode === 'start'
            ? typeof fieldValue === 'string'
              ? [fieldValue]
              : undefined
            : actor.type === 'users'
              ? actor.ids!
              : actor.type === 'applicant'
                ? [input.applicantId]
                : input.selections[node.id];
        if (mode === 'preview' && !selected?.length) continue;
        if (!selected)
          throw crudErrors.badRequest(`请为“${node.name}”选择办理人`);
        if (actor.field && selected.length !== 1)
          throw crudErrors.badRequest('主单选人仅支持单选');
        if (actor.candidateType === 'orgs') {
          const org = selected[0]!;
          const leaders = actor.ids!.includes(org)
            ? await this.directory.workflowActors(
                'department_leader',
                input.applicantId,
                org,
                [],
                1,
                manager,
              )
            : [];
          if (mode === 'start' && !leaders.length)
            throw crudErrors.badRequest('所选部门不在范围内或缺少有效负责人');
          actors[node.id] = leaders;
          continue;
        }
        const allowed = await this.candidates(
          node,
          input.applicantId,
          input.applicantOrgId,
          manager,
        );
        if (
          mode === 'start' &&
          allowed &&
          selected.some((id) => !allowed.includes(id))
        )
          throw crudErrors.badRequest('请选择当前节点允许的候选成员');
        ids = allowed
          ? selected.filter((id) => allowed.includes(id))
          : await this.directory.workflowEnabledUsers(selected, manager);
        if (
          mode === 'start' &&
          actor.type === 'self_select' &&
          ids.length !== selected.length
        )
          throw crudErrors.badRequest(
            `“${node.name}”选择了已停用或不存在的成员`,
          );
      } else
        ids = await this.directory.workflowActors(
          actor.type,
          input.applicantId,
          input.applicantOrgId,
          actor.ids ?? [],
          actor.level ?? 1,
          manager,
        );
      if (ids.length === 0 && node.empty === 'administrator')
        ids = await this.directory.workflowActors(
          'administrator',
          input.applicantId,
          input.applicantOrgId,
          [],
          1,
          manager,
        );
      actors[node.id] = ids;
    }
    if (Object.values(actors).reduce((n, ids) => n + ids.length, 0) > 2000)
      throw crudErrors.badRequest('单个流程的办理人最多2000人次');
    return actors;
  }
}
