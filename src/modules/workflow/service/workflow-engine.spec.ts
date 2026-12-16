import { advanceWorkflow } from './workflow-engine.js';
import { compileWorkflow } from './workflow-rules.js';
import type { WorkflowDesignerDto, WorkflowNode } from '../dto/workflow.dto.js';

it('真实引擎可持久化单人待办、恢复办理并返回结束结果', async () => {
  const designer = {
    schemaVersion: 1,
    nodes: [
      {
        id: 'one',
        name: '审批',
        type: 'approve',
        actor: { type: 'applicant' },
        mode: 'all',
        empty: 'stop',
        skipRepeated: false,
        rejectTo: 'applicant',
      },
    ],
  } as WorkflowDesignerDto;
  const compiled = compileWorkflow(designer, 'wf_test_v1');
  const input = {
    code: 'test',
    revision: 1,
    designer,
    ...compiled,
    compilerVersion: 2,
    actors: { one: ['1'] },
    values: {},
    applicantOrgId: null,
    applicantRoles: [],
    approvedBy: {},
    decisions: {},
  };
  const first = await advanceWorkflow(input);
  expect(first.ended).toBe(false);
  expect(first.waits).toHaveLength(1);
  const second = await advanceWorkflow({
    ...input,
    state: first.state,
    signal: first.waits[0],
  });
  expect(second.ended).toBe(true);
  expect(second.waits).toHaveLength(0);
}, 10000);

it('条件连线使用白名单表达式，按首个匹配选路并保留已选分支', async () => {
  const approve = (id: string): WorkflowNode => ({
    id,
    name: id,
    type: 'approve',
    actor: { type: 'applicant' },
    mode: 'all',
    empty: 'stop',
    skipRepeated: false,
    rejectTo: 'applicant',
  });
  const designer: WorkflowDesignerDto = {
    schemaVersion: 1,
    nodes: [
      {
        id: 'choice',
        name: '条件分支',
        type: 'condition',
        branches: [
          {
            id: 'first',
            name: '首个匹配',
            condition: {
              source: 'field',
              field: 'amount',
              operator: 'gte',
              value: 5,
            },
            nodes: [approve('matched')],
          },
          {
            id: 'second',
            name: '次个匹配',
            condition: {
              source: 'field',
              field: 'amount',
              operator: 'gte',
              value: 1,
            },
            nodes: [approve('alsoMatched')],
          },
          {
            id: 'fallback',
            name: '默认分支',
            default: true,
            nodes: [approve('defaultStep')],
          },
        ],
      },
      approve('joined'),
    ],
  };
  const input = {
    code: 'conditions',
    revision: 1,
    designer,
    ...compileWorkflow(designer, 'wf_conditions_v1'),
    compilerVersion: 2,
    actors: {
      matched: ['1'],
      alsoMatched: ['1'],
      defaultStep: ['1'],
      joined: ['1'],
    },
    values: { amount: 6 },
    applicantOrgId: null,
    applicantRoles: [],
    approvedBy: {},
    decisions: {},
  };
  const first = await advanceWorkflow(input);
  expect(first.decisions).toEqual({ choice: 'first' });
  expect(first.waits.map((wait) => wait.nodeId)).toEqual(['matched']);
  const resumed = await advanceWorkflow({
    ...input,
    values: { amount: 0 },
    decisions: first.decisions,
    state: first.state,
    signal: first.waits[0],
  });
  expect(resumed.decisions).toEqual({ choice: 'first' });
  expect(resumed.waits.map((wait) => wait.nodeId)).toEqual(['joined']);
  const fallback = await advanceWorkflow({
    ...input,
    values: { amount: 0 },
    decisions: {},
  });
  expect(fallback.waits.map((wait) => wait.nodeId)).toEqual(['defaultStep']);
});

it('T92 真实引擎三人会签两票通过，恢复后保留计票且余下待办失效', async () => {
  const designer: WorkflowDesignerDto = {
    schemaVersion: 1,
    nodes: [
      {
        id: 'one',
        name: '审批',
        type: 'approve',
        actor: { type: 'users', ids: ['1', '2', '3'] },
        mode: 'all',
        minApprovals: 2,
        empty: 'stop',
        skipRepeated: false,
        rejectTo: 'applicant',
      },
    ],
  };
  const input = {
    code: 'test',
    revision: 1,
    designer,
    ...compileWorkflow(designer, 'wf_test_v1'),
    compilerVersion: 2,
    actors: { one: ['1', '2', '3'] },
    values: {},
    applicantOrgId: null,
    applicantRoles: [],
    approvedBy: {},
    decisions: {},
  };
  await expect(
    advanceWorkflow({ ...input, actors: { one: ['1'] } }),
  ).rejects.toThrow();
  const first = await advanceWorkflow(input);
  expect(first.waits).toHaveLength(3);
  const second = await advanceWorkflow({
    ...input,
    state: first.state,
    signal: first.waits[0],
    approvedBy: { one: ['1', '1'] },
  });
  expect(second.waits).toHaveLength(2);
  const third = await advanceWorkflow({
    ...input,
    state: second.state,
    signal: second.waits[0],
    approvedBy: { one: ['1', '2'] },
  });
  expect(third.ended).toBe(true);
  expect(third.waits).toHaveLength(0);
}, 10000);
