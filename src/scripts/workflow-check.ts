import { z } from 'zod';
import { BusinessException } from '../core/exceptions/business.exception.js';
import { parseWorkflow } from '../modules/workflow/service/workflow-rules.js';
export const checkInput = z
  .object({
    designer: z.record(z.string(), z.unknown()),
    fields: z
      .array(z.object({ field: z.string().min(1) }).passthrough())
      .max(500)
      .default([]),
    delegable: z
      .enum(['editable', 'readonly', 'hidden', 'masked'])
      .default('editable'),
  })
  .strict();

export function checkWorkflow(input: unknown) {
  const data = checkInput.safeParse(input);
  if (!data.success)
    return {
      valid: false,
      errors: data.error.issues.map((i) => i.path.join('.')),
    };
  try {
    const { designer, nodeCount } = parseWorkflow(
      data.data.designer,
      data.data.fields.map((f) => ({
        title: f.field,
        component: 'input',
        type: 'string',
        required: false,
        visible: true,
        multiple: false,
        multilingual: false,
        queryable: false,
        options: [],
        validation: {},
        ...f,
      })),
      data.data.delegable,
    );
    const queues: string[] = [],
      inboxOnly: string[] = [];
    function walk(nodes: typeof designer.nodes) {
      for (const node of nodes) {
        if (node.claimPool) queues.push(node.id);
        if (node.notification === 'inbox') inboxOnly.push(node.id);
        for (const branch of node.branches ?? []) walk(branch.nodes);
      }
    }
    walk(designer.nodes);
    return {
      valid: true,
      nodeCount,
      queues,
      inboxOnly,
      restart: designer.smartReview
        ? 'fields'
        : designer.resumeRejected
          ? 'comment'
          : 'full',
      scope: 'offline-structure-only',
    };
  } catch (e) {
    return {
      valid: false,
      errors: e instanceof BusinessException ? e.details : ['Invalid designer'],
    };
  }
}
