import { planComposition } from './plan.js';
it('只接受有界条件、静态动作和明确补偿，不接受脚本', () => {
  const plan = {
    mode: 'saga',
    name: 'demo',
    steps: [
      { action: 'one.add', compensate: 'one.undo' },
      { action: 'two.add', compensate: 'two.undo' },
    ],
  };
  expect(planComposition(plan).rollback).toEqual(['two.undo', 'one.undo']);
  for (const step of [
    { action: 'x.add' },
    { ...plan.steps[0], retries: 4 },
    { ...plan.steps[0], script: 'x' },
    { ...plan.steps[0], timeoutMs: 0 },
    { ...plan.steps[0], compensate: 'one.add' },
  ]) {
    expect(() => planComposition({ ...plan, steps: [step] })).toThrow();
  }
  expect(() =>
    planComposition({ ...plan, steps: [plan.steps[0], plan.steps[0]] }),
  ).toThrow();
  expect(() => planComposition({ ...plan, mode: 'atomic' })).toThrow();
});

it('依赖预览按拓扑排序，拒绝循环、重复依赖、未知步骤和原子模式并行', () => {
  const plan = {
    name: 'move',
    mode: 'saga',
    steps: [
      { action: 'c.join', compensate: 'c.undo', after: ['a.run', 'b.run'] },
      { action: 'a.run', compensate: 'a.undo', after: [] },
      { action: 'b.run', compensate: 'b.undo', after: [] },
    ],
  };
  expect(planComposition(plan)).toMatchObject({
    waves: [['a.run', 'b.run'], ['c.join']],
    rollback: ['c.undo', 'b.undo', 'a.undo'],
  });
  for (const after of [['c.join'], ['x.run'], ['a.run', 'a.run']])
    expect(() =>
      planComposition({
        ...plan,
        steps: [{ ...plan.steps[0], after }, ...plan.steps.slice(1)],
      }),
    ).toThrow();
  expect(() =>
    planComposition({
      ...plan,
      mode: 'atomic',
      steps: [{ action: 'a.run', after: [] }],
    }),
  ).toThrow();
});
