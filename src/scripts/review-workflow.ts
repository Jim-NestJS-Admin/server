import { z } from 'zod';
import { reviewAssistant, reviewSteps } from './review-assistant.js';

const field = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
  .refine((k) => !['constructor', 'prototype'].includes(k));
export const reviewPolicy = z
  .object({
    fields: z.array(field).min(1).max(32),
    when: z
      .object({
        field,
        equals: z.union([z.string().max(256), z.number(), z.boolean()]),
      })
      .strict()
      .optional(),
    retries: z.number().int().min(0).max(2).default(1),
    pauseOnQuestions: z.boolean().default(true),
  })
  .strict()
  .refine(
    (p) =>
      new Set(p.fields).size === p.fields.length &&
      (!p.when || p.fields.includes(p.when.field)),
    '条件必须使用获准字段，字段不可重复',
  );
export const workflowSteps = [
  'permission.explain',
  ...reviewSteps.slice(0, 2),
  'evaluate_policy',
  ...reviewSteps.slice(2),
];
type Review = Parameters<typeof reviewAssistant>;

/** 策略由宿主提供，模型只看标量。只重试明确的传输错误，业务拒绝或模型失败立即停止。 */
export async function reviewWorkflow(
  call: Review[0],
  model: Review[1],
  document: Review[2],
  input: unknown,
) {
  const policy = reviewPolicy.parse(input);
  const attempts: { tool: string; attempt: number }[] = [];
  const invoke: Review[0] = async (tool, args) => {
    for (let attempt = 1; ; attempt++) {
      attempts.push({ tool, attempt });
      try {
        return await call(tool, { ...args });
      } catch (e) {
        if (
          attempt > policy.retries ||
          !(e instanceof Error) ||
          !('code' in e) ||
          !['ETIMEDOUT', 'ECONNRESET', 'EAI_AGAIN'].includes(String(e.code))
        )
          throw e;
        await new Promise((resolve) => setTimeout(resolve, 100 * attempt));
      }
    }
  };
  const check = await invoke('permission.explain', {
    resource: document.resource,
    action: 'submit',
  });
  z.object({
    isError: z.literal(false).optional(),
    structuredContent: z.object({
      data: z.object({ allowed: z.literal(true) }),
    }),
  }).parse(check);
  const review = await reviewAssistant(invoke, model, document, policy.fields);
  const { when } = policy;
  const reason =
    when && review.preview.fields[when.field] !== when.equals
      ? 'condition'
      : policy.pauseOnQuestions && review.advice.questions.length
        ? 'questions'
        : undefined;
  const { requestConfirmation, ...summary } = review;
  if (reason) return { ...summary, attempts, state: 'paused' as const, reason };
  return {
    ...summary,
    attempts,
    state: 'human_review' as const,
    requestConfirmation,
  };
}
