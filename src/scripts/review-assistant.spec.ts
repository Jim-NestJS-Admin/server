import { reviewWorkflow } from './review-workflow.js';
import { vi } from 'vitest';
import { reviewAssistant } from './review-assistant.js';
const target = { resource: 'order.test', id: '1' };
const plan = {
  ...target,
  version: 2,
  definitionId: '3',
  revision: 1,
  previewDigest: 'b'.repeat(64),
  requiresConfirmation: true,
  fields: { qty: 2, internal: 'do not share' },
};
const envelope = (data: unknown) => ({ structuredContent: { data } });
const decision = { reviewedDigest: plan.previewDigest, requestId: 'review-it' };
const advice = async () => ({ summary: 'Check quantity', questions: [] });
it('仅筛选授权字段，模型不可调用工具，人工核对后仅创建待确认，重试沿用同一个键', async () => {
  const call = vi.fn(async (name: string, _args: object) =>
    envelope(
      name === 'workflow.preview_submission'
        ? plan
        : { status: 'pending', operationId: '8' },
    ),
  );
  const model = vi.fn(advice);
  const result = await reviewAssistant(call, model, target, ['qty']);
  expect(model).toHaveBeenCalledWith({
    instruction: expect.any(String),
    data: { qty: 2 },
  });
  expect(call).toHaveBeenCalledTimes(1);
  await expect(
    result.requestConfirmation({ ...decision, reviewedDigest: 'bad' }),
  ).rejects.toThrow();
  const receipt = await result.requestConfirmation(decision);
  expect(receipt.status).toBe('pending');
  await receipt.statusCheck();
  await result.requestConfirmation(decision);
  await expect(
    result.requestConfirmation({ ...decision, requestId: 'different' }),
  ).rejects.toThrow();
  expect(call.mock.calls.map((c) => c[0])).toEqual([
    'workflow.preview_submission',
    'workflow.preview_submission',
    'workflow.request_submission',
    'operation_status',
    'workflow.request_submission',
  ]);
  expect(call.mock.calls[2]).toEqual(call.mock.calls[4]);
  expect(JSON.stringify(result.history)).not.toContain('qty');
});
it('宿主按授权和条件暂停，传输重试保持幂等，疑点不自动送审', async () => {
  const policy = { fields: ['qty'], when: { field: 'qty', equals: 2 } };
  const requests: object[] = [];
  const call = async (name: string, args: object) => {
    if (name === 'permission.explain') return envelope({ allowed: true });
    if (name === 'workflow.preview_submission') return envelope(plan);
    requests.push(args);
    if (requests.length === 1)
      throw Object.assign(Error(), { code: 'ETIMEDOUT' });
    return envelope({ operationId: '9', status: 'pending' });
  };
  await expect(
    reviewWorkflow(call, advice, target, { ...policy, fields: ['other'] }),
  ).rejects.toThrow();
  await expect(
    reviewWorkflow(
      async () => envelope({ allowed: false }),
      advice,
      target,
      policy,
    ),
  ).rejects.toThrow();
  const paused = await reviewWorkflow(call, advice, target, {
    ...policy,
    when: { field: 'qty', equals: 9 },
  });
  expect(paused.state).toBe('paused');
  expect(paused).not.toHaveProperty('requestConfirmation');
  expect(
    await reviewWorkflow(
      call,
      async () => ({ summary: '?', questions: ['币种？'] }),
      target,
      policy,
    ),
  ).toMatchObject({ reason: 'questions' });
  expect(requests).toHaveLength(0);
  const result = await reviewWorkflow(call, advice, target, policy);
  if (result.state !== 'human_review') throw Error();
  await result.requestConfirmation(decision);
  expect(requests).toHaveLength(2);
  expect(requests[0]).toEqual(requests[1]);
});
it('越权、预览变化或模型返回动作时停止', async () => {
  const call = vi.fn(async () => envelope(plan));
  await expect(
    reviewAssistant(call, advice, target, ['missing']),
  ).rejects.toThrow();
  await expect(
    reviewAssistant(
      call,
      async () => ({ ...(await advice()), action: 'confirm' }),
      target,
      ['qty'],
    ),
  ).rejects.toThrow();
  const result = await reviewAssistant(call, advice, target, ['qty']);
  call.mockResolvedValueOnce(
    envelope({ ...plan, previewDigest: 'a'.repeat(64) }),
  );
  await expect(result.requestConfirmation(decision)).rejects.toThrow('expired');
  await expect(
    reviewAssistant(async () => ({ isError: true }), advice, target, ['qty']),
  ).rejects.toThrow();
});
