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
    mode: z.enum(['atomic', 'saga']),
    steps: z
      .array(
        z
          .object({
            action,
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
  .superRefine(({ steps, mode }, ctx) => {
    const actions = new Set(steps.map((s) => s.action));
    if (actions.size !== steps.length)
      ctx.addIssue({ code: 'custom', message: '步骤不可重复' });
    for (const [i, s] of steps.entries()) {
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
export type Composition = z.infer<typeof composition>;
export function planComposition(input: unknown) {
  const plan = composition.parse(input);
  return {
    ...plan,
    readOnly: true,
    execution: 'trusted-host',
    rollback:
      plan.mode === 'atomic'
        ? ['transaction']
        : [...plan.steps].reverse().map((s) => s.compensate!),
  };
}
