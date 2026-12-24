import { JimMethod, JimService } from '../../../core/services/index.js';
import { z } from 'zod';
import {
  maximum,
  periodKey,
  renderCode,
  type RuleConfig,
  validateConfig,
} from './rule-config.js';
// 无状态纯计算。服务不访问数据库、Redis、租户上下文或序号分配器。
export type PreviewInput = RuleConfig & { timestamp: number };
const previewInput = z.strictObject({
  timezone: z.string().min(1).max(128),
  resetPeriod: z.string(),
  start: z.string(),
  timestamp: z.int().min(0).max(253402300799999),
  segments: z
    .array(
      z.discriminatedUnion('type', [
        z.strictObject({ type: z.literal('literal'), value: z.string() }),
        z.strictObject({ type: z.literal('date'), format: z.string() }),
        z.strictObject({
          type: z.literal('timestamp'),
          unit: z.enum(['seconds', 'milliseconds']),
        }),
        z.strictObject({ type: z.literal('sequence'), width: z.int() }),
      ]),
    )
    .min(1)
    .max(4),
});
const previewOutput = z.strictObject({
  codes: z
    .array(z.string().regex(/^[A-Za-z0-9_-]{1,64}$/))
    .min(1)
    .max(3),
  periodKey: z.string().regex(/^(all|\d{4}(-\d{2}){0,2})$/),
  consumes: z.literal(false),
});

export function localPreview(input: PreviewInput) {
  const now = new Date(input.timestamp);
  const start = BigInt(input.start);
  const max = maximum(input);
  return {
    codes: [0n, 1n, 2n]
      .map((n) => start + n)
      .filter((n) => n <= max)
      .map((n) => renderCode(input, n, now)),
    periodKey: periodKey(input, now),
    consumes: false,
  };
}

@JimService({
  name: 'code-preview',
  version: '1.0.0',
  contract: '1',
})
export class CodePreviewService {
  @JimMethod({
    pure: true,
    input: previewInput,
    output: previewOutput,
    sample: {
      timestamp: Date.UTC(2026, 11, 31, 18),
      timezone: 'Asia/Shanghai',
      resetPeriod: 'month',
      start: '98',
      segments: [
        { type: 'date', format: 'yyyyMMdd' },
        { type: 'sequence', width: 2 },
      ],
    },
  })
  async render(input: PreviewInput) {
    validateConfig(input);
    return localPreview(input);
  }
}
