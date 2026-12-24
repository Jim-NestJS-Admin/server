import { z } from 'zod';
import { signedCall } from '../services/wire.js';
import { TENANT_ID_PATTERN } from '../tenant/tenant.constants.js';
import type { ModuleEntry } from './config.js';
import type { ModuleDefinition } from './definition.js';

export const keyPattern = /^[A-Za-z0-9_-]{8,64}$/;
export const moduleInput = z.strictObject({
  path: z.string().max(512),
  method: z.enum(['GET', 'POST']),
  query: z
    .string()
    .max(4096)
    .regex(/^[!-~]*$/)
    .refine((q) => !q.includes('#')),
  body: z.unknown().optional(),
  host: z
    .string()
    .max(300)
    .regex(/^[a-zA-Z0-9.[\]:_-]+$/),
  token: z
    .string()
    .max(8192)
    .regex(/^[a-zA-Z0-9._-]+$/),
  key: z.string().regex(keyPattern).optional(),
  requestId: z.string().regex(/^[a-zA-Z0-9._-]{8,64}$/),
  // 仅供验证认证结果是否一致，不用作认证数据。
  expected: z.strictObject({
    tenantId: z.string().regex(TENANT_ID_PATTERN),
    userId: z.string().min(1).max(128),
    orgId: z.string().max(128).nullable(),
  }),
});
export type ModuleInput = z.infer<typeof moduleInput>;
export const envelope = z.strictObject({
  nonce: z.uuid(),
  sent: z.int(),
  version: z.literal(1),
  name: z.string(),
  release: z.string(),
  contract: z.string(),
  fingerprint: z.string(),
  probe: z.boolean(),
  input: moduleInput.optional(),
});
export const reply = z.strictObject({
  status: z
    .int()
    .min(200)
    .max(599)
    .refine((s) => s < 300 || s >= 400),
  body: z.strictObject({
    code: z.int(),
    data: z.unknown(),
    message: z.string(),
  }),
});
const status = z.strictObject({
  name: z.string(),
  version: z.string(),
  contract: z.string(),
  fingerprint: z.string(),
  routes: z.array(z.string()),
  pid: z.int(),
  calls: z.int().nonnegative(),
  inFlight: z.int().nonnegative(),
});
export type ModuleStatus = z.infer<typeof status>;
export function describeModule(
  def: ModuleDefinition,
  calls = 0,
  inFlight = 0,
): ModuleStatus {
  return {
    name: def.name,
    version: def.version,
    contract: def.contract,
    fingerprint: def.fingerprint,
    routes: def.routes.map((r) => r.method + ' ' + r.path),
    pid: process.pid,
    calls,
    inFlight,
  };
}
function endpoint(def: ModuleDefinition, entry: ModuleEntry, target: string) {
  if (!Object.hasOwn(entry.targets, target)) throw Error('模块目标未登记');
  const { origin, version } = entry.targets[target];
  return {
    address: { origin, secret: entry.secret },
    request: {
      name: def.name,
      release: version,
      contract: def.contract,
      fingerprint: def.fingerprint,
    },
  };
}
export async function probeModule(
  def: ModuleDefinition,
  entry: ModuleEntry,
  target: string,
): Promise<ModuleStatus> {
  if (target === 'local') return describeModule(def);
  const { address, request } = endpoint(def, entry, target);
  const info = status.parse(
    await signedCall('jim-module', address, { ...request, probe: true }),
  );
  if (
    info.name !== def.name ||
    info.version !== request.release ||
    info.contract !== def.contract ||
    info.fingerprint !== def.fingerprint ||
    JSON.stringify(info.routes) !== JSON.stringify(describeModule(def).routes)
  )
    throw Error('模块路由契约不匹配');
  return info;
}
export async function callModule(
  def: ModuleDefinition,
  entry: ModuleEntry,
  input: ModuleInput,
) {
  const { address, request } = endpoint(def, entry, entry.active);
  return reply.parse(
    await signedCall('jim-module', address, {
      ...request,
      probe: false,
      input,
    }),
  );
}
