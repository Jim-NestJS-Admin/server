import { createHmac } from 'node:crypto';
import { z } from 'zod';
import type { RedisService } from '../core/redis/redis.service.js';

const field = z
  .string()
  .regex(/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/)
  .refine((v) => !['constructor', 'prototype', 'then'].includes(v));
const id = z.string().regex(/^[1-9]\d{0,19}$/);
const scalar = z.union([z.string().max(4096), z.number(), z.boolean()]);
const reference = z.object({ from: field, field }).strict();
const step = z
  .object({
    name: field,
    resource: z.string().regex(/^[a-z][a-z0-9.-]{0,99}$/),
    id: z.union([id, reference]),
    fields: z.array(field).min(1).max(24),
    when: reference.extend({ equals: scalar }).strict().optional(),
    pause: z.boolean().default(false),
  })
  .strict();
export const pipeline = z
  .object({ steps: z.array(step).min(1).max(16) })
  .strict()
  .superRefine(({ steps }, ctx) => {
    const seen = new Map<string, string[]>();
    steps.forEach((s, i) => {
      const invalid = (message: string) =>
        ctx.addIssue({ code: 'custom', message, path: ['steps', i] });
      if (seen.has(s.name) || new Set(s.fields).size !== s.fields.length)
        invalid('步骤名和投影字段必须唯一');
      for (const ref of [s.id, s.when]) {
        if (
          ref &&
          typeof ref !== 'string' &&
          !seen.get(ref.from)?.includes(ref.field)
        )
          invalid('只能引用前序已声明字段');
      }
      seen.set(s.name, s.fields);
    });
  });
export function planPipeline(input: unknown) {
  const plan = pipeline.parse(input);
  return {
    plan,
    tool: 'get',
    readOnly: true,
    host: 'dist/scripts/mcp-pipeline.js',
    checkpoints: 'redis',
    automaticConfirmation: false,
  };
}

type Identity = {
  tenantId: string;
  userId: string;
  orgId: string;
  clientId: string;
};
type Row = Record<string, z.infer<typeof scalar>>;
type Invoke = (
  name: 'get',
  args: { resource: string; input: { id: string } },
) => Promise<unknown>;
const response = z.object({
  isError: z.literal(false).optional(),
  structuredContent: z.object({ data: z.record(z.string(), z.unknown()) }),
});
const checkpoint = z
  .object({
    plan: z.string(),
    digests: z.array(z.string()).max(16),
    state: z.enum(['running', 'paused', 'completed']),
    version: z.string().uuid(),
  })
  .strict();
type Progress = z.infer<typeof checkpoint>;

/** 仅供可信宿主使用。身份从已验证的会话取得，调用器绑定同一会话，配置不得提供凭据。 */
export class McpPipeline {
  constructor(
    private readonly redis: RedisService,
    private readonly key: Buffer,
  ) {
    if (key.length < 32) throw Error('请配置宿主独立的检查点签名密钥');
  }
  private digest(value: unknown) {
    return createHmac('sha256', this.key)
      .update(JSON.stringify(value))
      .digest('hex');
  }
  private location(identity: Identity, runId: string) {
    const { tenantId, userId, orgId, clientId } = identity;
    return this.redis.tenantKey(
      id.parse(tenantId),
      'mcp',
      'pipeline',
      this.digest([
        id.parse(userId),
        id.parse(orgId),
        z.string().min(1).parse(clientId),
        z.string().uuid().parse(runId),
      ]),
    );
  }
  async status(identity: Identity, runId: string) {
    const raw = await this.redis.call((r) =>
      r.get(this.location(identity, runId)),
    );
    if (!raw) return null;
    const { state, version, digests } = checkpoint.parse(JSON.parse(raw));
    return { state, version, processed: digests.length };
  }
  async run(
    identity: Identity,
    runId: string,
    input: unknown,
    invoke: Invoke,
    resumeVersion?: string,
  ) {
    const plan = pipeline.parse(input);
    const location = this.location(identity, runId);
    let raw = await this.redis.call((r) => r.get(location));
    const fingerprint = this.digest([location, plan]);
    let progress: Progress = raw
      ? checkpoint.parse(JSON.parse(raw))
      : {
          state: 'running',
          plan: fingerprint,
          digests: [],
          version: crypto.randomUUID(),
        };
    if (
      progress.plan !== fingerprint ||
      (raw ? progress.version : undefined) !== resumeVersion ||
      progress.state === 'completed'
    )
      throw Error('任务已完成、已过期或版本不匹配');
    const save = async (state: Progress['state']) => {
      const next = { ...progress, state, version: crypto.randomUUID() };
      const serialized = JSON.stringify(next);
      const ok = await this.redis.call((r) =>
        r.eval(
          "if (redis.call('GET',KEYS[1]) or '') ~= ARGV[1] then return 0 end redis.call('SET',KEYS[1],ARGV[2],'EX',86400) return 1",
          1,
          location,
          raw ?? '',
          serialized,
        ),
      );
      if (ok !== 1) throw Error('任务进度冲突');
      progress = next;
      raw = serialized;
    };
    if (!raw) await save('running');
    const rows = new Map<string, Row>();
    const read = (ref: z.infer<typeof reference>) => {
      const row = rows.get(ref.from);
      if (!row || !Object.hasOwn(row, ref.field)) throw Error('前序字段不可用');
      return row[ref.field];
    };
    // 恢复前重读已完成步骤，权限收回、数据变化或隐藏字段均禁止继续。只存摘要。
    for (const [index, s] of plan.steps.entries()) {
      const skip = s.when && read(s.when) !== s.when.equals;
      if (!skip) {
        const recordId = typeof s.id === 'string' ? s.id : id.parse(read(s.id));
        const result = await invoke('get', {
          resource: s.resource,
          input: { id: recordId },
        });
        const parsed = response.safeParse(result);
        if (!parsed.success) throw Error('读取失败或无权访问');
        const data = parsed.data.structuredContent.data;
        if (data.id !== recordId) throw Error('记录不匹配');
        const states = data._fieldState as Record<string, unknown> | undefined;
        const projected: Row = {};
        for (const f of s.fields) {
          if (
            !Object.hasOwn(data, f) ||
            ['hidden', 'masked'].includes(String(states?.[f]))
          )
            throw Error('字段不可用');
          projected[f] = scalar.parse(data[f]);
        }
        rows.set(s.name, projected);
      }
      const digest = this.digest([
        fingerprint,
        index,
        rows.get(s.name) ?? null,
      ]);
      if (index < progress.digests.length) {
        if (progress.digests[index] !== digest)
          throw Error('数据已变化，请重新开始');
        if (
          index + 1 === progress.digests.length &&
          progress.state === 'paused'
        )
          await save('running');
        continue;
      }
      progress.digests.push(digest);
      if (s.pause && !skip) {
        await save('paused');
        break;
      }
      await save('running');
    }
    if (progress.state !== 'paused') await save('completed');
    return {
      state: progress.state,
      version: progress.version,
      rows: Object.fromEntries(rows),
    };
  }
}
