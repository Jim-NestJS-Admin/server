import type { WorkflowNode } from '../dto/workflow.dto.js';
import type {
  WorkflowInstance,
  WorkflowTask,
} from '../entity/workflow-runtime.entity.js';

const recallWindow = 10 * 60_000;

/** 只能沿着已经走过的、无副作用的直线段恢复。客户端不指定目标节点。 */
function manual(node: WorkflowNode | undefined): node is WorkflowNode {
  return (
    node?.type === 'approve' &&
    node.empty === 'stop' &&
    !node.skipRepeated &&
    !node.allowDelegation &&
    !node.allowCollaboration &&
    !node.taskFormId &&
    !node.reviewForms
  );
}

function single(node: WorkflowNode | undefined): node is WorkflowNode {
  return (
    manual(node) &&
    (node.actor?.type === 'applicant' ||
      (node.actor?.type === 'users' && node.actor.ids?.length === 1))
  );
}

export function rewindPlan(
  instance: Pick<
    WorkflowInstance,
    | 'id'
    | 'round'
    | 'status'
    | 'businessType'
    | 'submissionId'
    | 'actors'
    | 'designer'
  >,
  task: WorkflowTask,
  tasks: WorkflowTask[],
  now = Date.now(),
) {
  if (
    instance.status !== 'running' ||
    instance.round >= 1000 ||
    instance.businessType !== 'form/submission' ||
    !instance.submissionId ||
    instance.designer.subprocessId ||
    task.kind !== 'approve' ||
    task.round !== instance.round ||
    task.instanceId !== instance.id ||
    instance.actors[task.nodeId]?.[task.actorIndex] !== task.assigneeId
  )
    return;
  const nodes = instance.designer.nodes;
  const active = tasks.filter((t) => t.status === 'pending');
  if (!active.length) return;
  const index = nodes.findIndex((n) => n.id === task.nodeId);
  const target = (at: number) => {
    if (at < 0) return;
    const prefix = nodes.slice(0, at);
    if (!prefix.every((n) => single(n) && instance.actors[n.id]?.length === 1))
      return;
    return { prefix: prefix.map((n) => n.id), target: nodes[at]! };
  };

  if (task.status === 'approved') {
    const completed = task.completedAt?.getTime();
    const next = nodes[index + 1];
    if (
      !completed ||
      now < completed ||
      now >= completed + recallWindow ||
      index < 0 ||
      !single(nodes[index]) ||
      !single(next) ||
      active.length !== 1 ||
      active[0]!.nodeId !== next.id ||
      tasks.some(
        (t) =>
          (t.nodeId === next.id || t.nodeId === task.nodeId) &&
          t.id !== task.id &&
          t.id !== active[0]!.id,
      )
    )
      return;
    const plan = target(index);
    if (plan)
      return {
        ...plan,
        action: 'recall' as const,
        until: new Date(completed + recallWindow),
      };
    return;
  }
  if (task.status !== 'pending') return;
  // 分支内退至分叉前的审批人。汇合后首个审批人可要求整组重审。
  const groupIndex =
    index < 0
      ? nodes.findIndex(
          (n) =>
            n.type === 'parallel' &&
            n.branches?.some((b) =>
              b.nodes.some((step) => step.id === task.nodeId),
            ),
        )
      : index - 1;
  const group = nodes[groupIndex];
  if (
    group?.type !== 'parallel' ||
    !group.branches?.length ||
    !group.branches.every((b) => b.nodes.length && b.nodes.every(manual))
  )
    return;
  const inside = index < 0;
  if (inside ? !single(nodes[groupIndex - 1]) : !single(nodes[index])) return;
  const branchIds = new Set(
    group.branches.flatMap((b) => b.nodes.map((n) => n.id)),
  );
  if (
    !active.every((t) => (inside ? branchIds.has(t.nodeId) : t.id === task.id))
  )
    return;
  const plan = target(inside ? groupIndex - 1 : groupIndex);
  if (plan) return { ...plan, action: 'rework' as const };
}
