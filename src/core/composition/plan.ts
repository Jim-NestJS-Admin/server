import { z } from 'zod';

const field = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
  .refine((x) => !['constructor', 'prototype', 'then'].includes(x));
const action = z
  .string()
  .max(96)
  .regex(/^[a-z][a-z0-9_-]*\.[a-z][a-z0-9_-]*$/);
const scalar = z.union([
  z.string().max(2048),
  z.boolean(),
  z.number().finite(),
  z.null(),
]);
export const payload = z
  .record(field, scalar)
  .refine((x) => Object.keys(x).length <= 48);
export const composition = z
  .object({
    name: field,
    module: z
      .string()
      .regex(/^[a-z][a-z0-9_-]{0,47}$/)
      .optional(),
    mode: z.enum(['atomic', 'saga']),
    steps: z
      .array(
        z
          .object({
            action,
            after: z.array(action).max(16).optional(),
            compensate: action.optional(),
            when: z.object({ field, equals: scalar }).strict().optional(),
            retries: z.number().int().min(0).max(3).default(0),
            timeoutMs: z.number().int().min(10).max(30000).default(5000),
          })
          .strict(),
      )
      .min(1)
      .max(16),
  })
  .strict()
  .superRefine(({ steps, mode, module }, ctx) => {
    const actions = new Set(steps.map((s) => s.action));
    if (actions.size !== steps.length)
      ctx.addIssue({ code: 'custom', message: '步骤不可重复' });
    if (steps.some((s) => s.after !== undefined) && mode !== 'saga')
      ctx.addIssue({ code: 'custom', message: '仅分步事务允许声明依赖' });
    if (!schedule(steps))
      ctx.addIssue({ code: 'custom', message: '步骤依赖重复、不存在或有环' });
    for (const [i, s] of steps.entries()) {
      if (
        module &&
        [s.action, s.compensate].some(
          (name) => name && !name.startsWith(module + '.'),
        )
      )
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i],
          message: '模块步骤及补偿必须属于声明的模块',
        });
      if (
        (mode === 'saga' && !s.compensate) ||
        (mode === 'atomic' && s.compensate) ||
        (s.compensate && actions.has(s.compensate))
      )
        ctx.addIssue({
          code: 'custom',
          path: ['steps', i],
          message: '分步事务须指定独立补偿，同库事务统一回滚',
        });
    }
  });
// 未指定依赖时保留原来的串行语义。每批最多占用四条独立事务连接。
type NodeSpec = { action: string; after?: string[] };
export function schedule<T extends NodeSpec>(steps: T[]): T[][] | null {
  const rest = steps.map((step, i) => ({
    step,
    deps: step.after ?? (i ? [steps[i - 1].action] : []),
  }));
  if (rest.some(({ deps }) => new Set(deps).size !== deps.length)) return null;
  const done = new Set<string>(),
    waves: T[][] = [];
  while (done.size < rest.length) {
    const ready = rest
      .filter(
        ({ step, deps }) =>
          !done.has(step.action) && deps.every((d) => done.has(d)),
      )
      .slice(0, 4)
      .map((x) => x.step);
    if (!ready.length) return null;
    waves.push(ready);
    for (const s of ready) done.add(s.action);
  }
  return waves;
}
export type Composition = z.infer<typeof composition>;
/** 宿主固定模块和必经步骤，配置只决定可选步骤和调度策略。 */
export function modulePlan(
  scope: string,
  required: readonly string[],
  config: unknown,
) {
  const plan = composition.parse(config);
  if (plan.module !== scope) throw Error('模块标识不匹配');
  const ancestors = new Map<string, Set<string>>();
  for (const step of schedule(plan.steps)!.flat()) {
    const index = plan.steps.indexOf(step);
    const deps = step.after ?? (index ? [plan.steps[index - 1].action] : []);
    ancestors.set(
      step.action,
      new Set(deps.flatMap((d) => [d, ...ancestors.get(d)!])),
    );
  }
  required.forEach((name, i) => {
    if (
      !plan.steps.some((s) => s.action === name && !s.when) ||
      (i > 0 && !ancestors.get(name)?.has(required[i - 1]))
    )
      throw Error('必经步骤不得缺失、附加条件或改变前后依赖');
  });
  return plan;
}
export const modulePolicy = z
  .object({
    scope: z.string().regex(/^[a-z][a-z0-9_-]{0,47}$/),
    required: z.array(action).max(16),
  })
  .strict();
export function planComposition(
  input: unknown,
  policy?: z.infer<typeof modulePolicy>,
) {
  const plan = policy
    ? modulePlan(policy.scope, policy.required, input)
    : composition.parse(input);
  const waves = schedule(plan.steps)!;
  return {
    ...plan,
    modules: [
      ...new Set(
        plan.steps
          .flatMap((s) => [s.action, ...(s.compensate ? [s.compensate] : [])])
          .map((a) => a.split('.')[0]),
      ),
    ],
    conditional: plan.steps.filter((s) => s.when).map((s) => s.action),
    waves: waves.map((batch) => batch.map((s) => s.action)),
    readOnly: true,
    execution: 'trusted-host',
    rollback:
      plan.mode === 'atomic'
        ? ['transaction']
        : waves
            .flat()
            .reverse()
            .map((s) => s.compensate!),
  };
}
