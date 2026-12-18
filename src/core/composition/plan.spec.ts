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
