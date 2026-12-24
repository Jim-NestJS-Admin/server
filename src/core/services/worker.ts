import { z } from 'zod';
import { TENANT_ID_PATTERN } from '../tenant/tenant.constants.js';
import {
  release,
  runPure,
  serviceName,
  type ServiceDefinition,
} from './definition.js';
import type { ServiceEntry } from './config.js';
import { signedCall, signedServer, WireBusy, wireConcurrency } from './wire.js';

const identity = {
  name: serviceName,
  version: release,
  contract: z.string(),
  fingerprint: z.string(),
};
const call = z.strictObject({
  ...identity,
  nonce: z.uuid(),
  sent: z.int(),
  version: z.literal(1),
  release,
  probe: z.boolean(),
  tenantId: z.string().regex(TENANT_ID_PATTERN).optional(),
  method: z.string().optional(),
  input: z.unknown().optional(),
});
const status = z.strictObject({
  ...identity,
  methods: z.array(z.string()),
  calls: z.int().nonnegative(),
  inFlight: z.int().nonnegative(),
  pid: z.int(),
});
export type ServiceStatus = z.infer<typeof status>;
function description(
  def: ServiceDefinition,
  calls = 0,
  inFlight = 0,
): ServiceStatus {
  return {
    name: def.name,
    version: def.version,
    contract: def.contract,
    fingerprint: def.fingerprint,
    methods: [...def.methods.keys()].sort(),
    calls,
    inFlight,
    pid: process.pid,
  };
}
async function exercise(def: ServiceDefinition) {
  // 探针只使用构建内的固定样本，不能由网络指定额外的测试输入。
  for (const method of def.methods.values())
    await runPure(method, method.sample, '1');
}

export function createServiceWorker(
  def: ServiceDefinition,
  secret: string,
  onCall?: (method: string) => void,
) {
  let calls = 0,
    inFlight = 0;
  return signedServer('jim-service', secret, async (body) => {
    const request = call.parse(body);
    if (
      request.name !== def.name ||
      request.release !== def.version ||
      request.contract !== def.contract ||
      request.fingerprint !== def.fingerprint
    )
      throw Error('服务不匹配');
    if (inFlight >= wireConcurrency) throw new WireBusy();
    if (request.probe) {
      if (request.method || request.tenantId || request.input !== undefined)
        throw Error('探针参数无效');
      inFlight++;
      try {
        await exercise(def);
      } finally {
        inFlight--;
      }
      return description(def, calls, inFlight);
    }
    const operation = def.methods.get(request.method ?? '');
    if (!operation || !request.method || !request.tenantId)
      throw Error('方法未声明或缺少租户');
    inFlight++;
    try {
      const output = await runPure(operation, request.input, request.tenantId);
      calls++;
      onCall?.(request.method);
      return output;
    } finally {
      inFlight--;
    }
  });
}

function endpoint(def: ServiceDefinition, entry: ServiceEntry, target: string) {
  if (!Object.hasOwn(entry.targets, target)) throw Error('未声明的服务目标');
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
export async function probeService(
  def: ServiceDefinition,
  entry: ServiceEntry,
  target: string,
): Promise<ServiceStatus> {
  if (target === 'local') {
    await exercise(def);
    return description(def);
  }
  const { address, request } = endpoint(def, entry, target);
  const info = status.parse(
    await signedCall('jim-service', address, { ...request, probe: true }),
  );
  if (
    info.name !== def.name ||
    info.version !== request.release ||
    info.contract !== def.contract ||
    info.fingerprint !== def.fingerprint ||
    info.methods.join(',') !== [...def.methods.keys()].sort().join(',')
  )
    throw Error('服务清单与实际契约不一致');
  return info;
}
export async function callService(
  def: ServiceDefinition,
  entry: ServiceEntry,
  method: string,
  tenantId: string,
  input: unknown,
) {
  const op = def.methods.get(method);
  if (!op) throw Error('未授权的计算方法');
  const { address, request } = endpoint(def, entry, entry.active);
  const output = await signedCall('jim-service', address, {
    ...request,
    probe: false,
    tenantId,
    method,
    input: op.input.parse(input),
  });
  return op.output.parse(output);
}
