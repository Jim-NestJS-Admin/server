import type { RegisteredAction } from '../../../core/endpoint/action-registry.js';

type Visible = Pick<RegisteredAction, 'resource' | 'action' | 'read'>;
const common = new Map([
  ['page', 'query'],
  ['info', 'get'],
  ['add', 'create'],
  ['update', 'update'],
  ['delete', 'delete'],
]);

/** 每次请求独立生成。发现过滤仅缩小入口，实际调用仍须走完整授权链。 */
export function toolset(actions: Visible[]) {
  const tools = new Set(['list_resources', 'operation_status']);
  if (actions.length) tools.add('describe_resource');
  for (const action of actions) {
    const name = common.get(action.action);
    if (name && action.read === (name === 'query' || name === 'get'))
      tools.add(name);
    if (!name && action.action !== 'schema') tools.add('invoke_action');
    if (
      action.resource === 'workflow.instance' &&
      action.action === 'document' &&
      action.read
    )
      tools.add('workflow.compare_submissions');
  }
  return { tools, canWrite: actions.some((a) => !a.read) };
}
const active = new WeakMap<object, ReturnType<typeof toolset>>();
export function expose(request: object, actions: Visible[]) {
  active.set(request, toolset(actions));
  return () => active.delete(request);
}
export function visibility(request: unknown) {
  return request && typeof request === 'object'
    ? active.get(request)
    : undefined;
}
