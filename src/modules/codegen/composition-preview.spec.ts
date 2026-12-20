import 'reflect-metadata';
import { CodegenController } from './codegen.controller.js';

const preview = CodegenController.prototype.plan.bind(
  CodegenController.prototype,
);
const check = { action: 'issue.check' };
const post = { action: 'issue.post' };
const plan = {
  name: 'issueFlow',
  module: 'issue',
  mode: 'atomic',
  steps: [check, post],
};
const policy = { scope: 'issue', required: [check.action, post.action] };

it('设计器按宿主必经顺序校验，同库计划只返回预览', () => {
  expect(preview({ plan, policy })).toEqual({
    waves: ['issue.check', 'issue.post'],
    conditional: [],
    rollback: ['transaction'],
  });
  expect(() =>
    preview({ plan: { ...plan, steps: [post, check] }, policy }),
  ).toThrow();
  expect(() =>
    preview({
      plan: {
        ...plan,
        steps: [check, { ...post, when: { field: 'approved', equals: true } }],
      },
      policy,
    }),
  ).toThrow();
  expect(() =>
    preview({ plan: { ...plan, script: 'not-an-action' } }),
  ).toThrow();
});
it('设计器区分并行起点和汇合，拒绝循环依赖', () => {
  const parallel = {
    name: 'transfer',
    mode: 'saga',
    steps: [
      { ...check, compensate: 'issue.undo' },
      { action: 'stock.check', after: [], compensate: 'stock.undo' },
      {
        ...post,
        after: ['stock.check', 'issue.check'],
        compensate: 'issue.reverse',
      },
    ],
  };
  expect(preview({ plan: parallel })).toMatchObject({
    waves: ['issue.check + stock.check', 'issue.post'],
    rollback: ['issue.reverse', 'stock.undo', 'issue.undo'],
  });
  expect(() =>
    preview({
      plan: {
        ...parallel,
        steps: [
          { ...parallel.steps[0], after: [post.action] },
          ...parallel.steps.slice(1),
        ],
      },
    }),
  ).toThrow();
});
