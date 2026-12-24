import { Injectable, type Type } from '@nestjs/common';
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';

export const serviceName = z
  .string()
  .regex(/^[a-z][a-z0-9_-]{0,99}$/)
  .refine((n) => !['constructor', 'prototype', 'then'].includes(n));
export const sourceName = z.string().refine((value) => {
  const parts = value.split('/');
  return (
    parts.length === 2 &&
    parts.every((part) => serviceName.safeParse(part).success)
  );
});
export const release = z
  .string()
  .regex(/^\d{1,8}\.\d{1,8}\.\d{1,8}(-[a-zA-Z0-9.-]{1,40})?$/);
const metadata = z.strictObject({
  name: serviceName,
  version: release,
  contract: z.string().regex(/^[a-zA-Z0-9_.-]{1,32}$/),
});
type ServiceMeta = z.infer<typeof metadata>;
type Method = {
  pure: true;
  input: z.ZodObject;
  output: z.ZodObject;
  sample: Record<string, unknown>;
};
type Operation = Method & { run: (input: unknown) => Promise<unknown> };
export type ServiceDefinition = ServiceMeta & {
  methods: ReadonlyMap<string, Operation>;
  fingerprint: string;
};
const declarations = new WeakMap<object, ServiceMeta>();
const operations = new WeakMap<object, Map<string, Operation>>();
const tenants = new AsyncLocalStorage<string>();
export function serviceTenant() {
  const tenant = tenants.getStore();
  if (!tenant) throw Error('缺少服务租户');
  return tenant;
}

// 仅允许无构造依赖的独立计算类。没有标注的方法不会进入远程白名单。
export function JimService(options: ServiceMeta): ClassDecorator {
  return (target) => {
    declarations.set(target, metadata.parse(options));
    Injectable()(target);
  };
}

export function JimMethod(options: Method): MethodDecorator {
  return (target, key, descriptor) => {
    const run = descriptor.value;
    if (
      options.pure !== true ||
      typeof key !== 'string' ||
      !/^[a-zA-Z][a-zA-Z0-9_]{0,63}$/.test(key) ||
      [
        'constructor',
        'then',
        'prototype',
        'onModuleInit',
        'onModuleDestroy',
        'onApplicationBootstrap',
        'onApplicationShutdown',
        'beforeApplicationShutdown',
      ].includes(key) ||
      typeof run !== 'function' ||
      run.length !== 1 ||
      run.constructor.name !== 'AsyncFunction'
    )
      throw Error('独立服务仅允许显式声明的单参数异步纯计算');
    const entries = operations.get(target) ?? new Map<string, Operation>();
    if (entries.has(key)) throw Error('重复声明计算方法');
    entries.set(key, { ...options, run: run as Operation['run'] });
    operations.set(target, entries);
  };
}

export function definitionOf(type: unknown): ServiceDefinition | undefined {
  if (typeof type !== 'function') return;
  const meta = declarations.get(type);
  if (!meta) return;
  const methods = operations.get(type.prototype);
  if (
    type.length ||
    Reflect.getMetadata('design:paramtypes', type)?.length ||
    Object.getPrototypeOf(type.prototype) !== Object.prototype ||
    !methods?.size ||
    methods.size > 16
  )
    throw Error('请注册独立、无依赖且含显式计算方法的服务 ' + meta.name);
  const schemas = [...methods.keys()].sort().map((key) => {
    const method = methods.get(key)!;
    method.input.parse(method.sample);
    return [key, z.toJSONSchema(method.input), z.toJSONSchema(method.output)];
  });
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(schemas))
    .digest('hex');
  return { ...meta, methods, fingerprint };
}

// 无宿主对象、数据库或服务代理可用，计算只能依赖已校验参数和当前租户。
export async function runPure(
  method: Operation,
  input: unknown,
  tenantId: string,
) {
  const args = method.input.parse(input);
  const output = await tenants.run(tenantId, () =>
    method.run.call(undefined, args),
  );
  return method.output.parse(output);
}

// 仅 CLI 根据本机清单调用。远端调用方不能传文件路径，也不扫描、执行其他模块。
export async function loadService(
  name: string,
  source: string,
): Promise<ServiceDefinition> {
  serviceName.parse(name);
  const [area, file] = sourceName.parse(source).split('/');
  const root = fileURLToPath(new URL('../../modules/', import.meta.url));
  const path = resolve(root, area, 'service', file + '.service.js');
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || (await realpath(path)) !== path)
    throw Error('仅支持已构建的普通服务文件');
  const mod = (await import(pathToFileURL(path).href)) as Record<
    string,
    unknown
  >;
  const matches = Object.values(mod).filter(
    (item): item is Type =>
      typeof item === 'function' && declarations.get(item)?.name === name,
  );
  if (matches.length !== 1) throw Error('服务名未声明或存在冲突');
  return definitionOf(matches[0])!;
}
