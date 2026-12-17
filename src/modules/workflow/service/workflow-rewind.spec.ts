import { rewindPlan } from './workflow-rewind.js';
import type { WorkflowTask } from '../entity/workflow-runtime.entity.js';
import type { WorkflowNode } from '../dto/workflow.dto.js';

const step = (id: string): WorkflowNode => ({
  id,
  name: id,
  type: 'approve',
  empty: 'stop',
  actor: { type: 'users', ids: ['1'] },
});
function example() {
  const instance: Parameters<typeof rewindPlan>[0] = {
    id: '1',
    round: 1,
    status: 'running',
    businessType: 'form/submission',
    submissionId: '2',
    actors: { a: ['1'], b: ['1'] },
    designer: { schemaVersion: 1, nodes: [step('a'), step('b')] },
  };
  const task = {
    id: '10',
    instanceId: '1',
    round: 1,
    kind: 'approve',
    status: 'approved',
    actorIndex: 0,
    assigneeId: '1',
    nodeId: 'a',
    completedAt: new Date(1000),
  } as WorkflowTask;
  const next = { id: '11', nodeId: 'b', status: 'pending' } as WorkflowTask;
  return { instance, task, next };
}
it('收回只允许自己的当前审批轮次，截止时间不可收回，转交后不可收回', () => {
  const { instance, task, next } = example();
  const tasks = [task, next];
  expect(rewindPlan(instance, task, tasks, 600999)?.action).toBe('recall');
  expect(rewindPlan(instance, task, tasks, 601000)).toBeUndefined();
  tasks.push({ nodeId: 'b', status: 'transferred' } as WorkflowTask);
  expect(rewindPlan(instance, task, tasks, 1001)).toBeUndefined();
  tasks.pop();
  instance.round++;
  expect(rewindPlan(instance, task, tasks, 1001)).toBeUndefined();
});
it('不越过已抄送、自动通过、办理表单、协作、会签、子流程或业务单据', () => {
  const { instance, task, next } = example();
  const eligible = () => rewindPlan(instance, task, [task, next], 1001);
  for (const patch of [
    { type: 'copy' },
    { skipRepeated: true },
    { taskFormId: '2' },
    { allowCollaboration: true },
    { allowDelegation: true },
    { actor: { type: 'users', ids: ['1', '2'] } },
  ]) {
    instance.designer.nodes[0] = Object.assign(step('a'), patch);
    expect(eligible()).toBeUndefined();
  }
  instance.designer.nodes[0] = step('a');
  instance.designer.subprocessId = '3';
  expect(eligible()).toBeUndefined();
  delete instance.designer.subprocessId;
  instance.businessType = 'cms/content';
  expect(eligible()).toBeUndefined();
});
