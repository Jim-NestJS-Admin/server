import { isDeepStrictEqual } from 'node:util';
import type {
  WorkflowInstance,
  WorkflowTask,
} from '../entity/workflow-runtime.entity.js';

// 只复用连续且已由指定成员通过的前缀。明确隐藏才视为与修改无关，默认可见。
export function reviewPrefix(
  instance: Pick<WorkflowInstance, 'designer' | 'round' | 'actors'>,
  tasks: Pick<WorkflowTask, 'nodeId' | 'status' | 'round' | 'assigneeId'>[],
  before: Record<string, unknown>,
  after: Record<string, unknown>,
) {
  const changed = [
    ...new Set([...Object.keys(before), ...Object.keys(after)]),
  ].filter((key) => !isDeepStrictEqual(before[key], after[key]));
  const prefix: string[] = [];
  const rejected = tasks.find(
    (t) => t.round === instance.round && t.status === 'rejected',
  );
  if (!rejected || !instance.designer.smartReview) return prefix;
  const end = instance.designer.nodes.findIndex(
    (n) => n.id === rejected.nodeId,
  );
  for (const node of instance.designer.nodes.slice(0, Math.max(0, end))) {
    const approver = node.actor?.ids?.[0];
    const prior = tasks.findLast((t) => t.nodeId === node.id);
    if (
      !approver ||
      prior?.status !== 'approved' ||
      prior.assigneeId !== approver ||
      instance.actors[node.id]?.[0] !== approver ||
      changed.some((k) => node.fieldPermissions?.[k] !== 'hidden')
    )
      break;
    prefix.push(node.id);
  }
  return prefix;
}
