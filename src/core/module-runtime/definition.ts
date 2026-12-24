import { RequestMethod, type Type } from '@nestjs/common';
import {
  METHOD_METADATA,
  MODULE_METADATA,
  PATH_METADATA,
  ROUTE_ARGS_METADATA,
} from '@nestjs/common/constants';
import { MetadataScanner } from '@nestjs/core';
import { createHash } from 'node:crypto';
import { lstat, realpath } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { z } from 'zod';
import { CRUD_RESOURCE } from '../crud/base.controller.js';
import { RAW_RESPONSE } from '../decorators/raw-response.decorator.js';
import {
  ANONYMOUS_KEY,
  ENDPOINT_KEY,
  IGNORE_TENANT_KEY,
  PUBLIC_KEY,
} from '../endpoint/endpoint.decorators.js';
import { PERMS_KEY, type PermMeta } from '../permission/perms.decorator.js';
import { release, serviceName, sourceName } from '../services/definition.js';

const metadata = z.strictObject({
  name: serviceName,
  version: release,
  contract: z.string().regex(/^[a-zA-Z0-9_.-]{1,32}$/),
});
type ModuleMeta = z.infer<typeof metadata>;
const declarations = new WeakMap<object, ModuleMeta>();
export type ModuleRoute = {
  path: string;
  method: 'GET' | 'POST';
  permission: string;
  read: boolean;
};
export type ModuleDefinition = ModuleMeta & {
  module: Type;
  fingerprint: string;
  routes: ModuleRoute[];
};
const bindings = new WeakMap<
  ModuleRoute,
  { controller: Type; handler: object }
>();
export function bindingOf(route: ModuleRoute) {
  return bindings.get(route)!;
}

/** 与普通 @Module 并用。仅收录模块自己声明的后台 JSON 控制器，绝不遍历 imports。 */
export function JimModule(options: ModuleMeta): ClassDecorator {
  return (target) => {
    declarations.set(target, metadata.parse(options));
  };
}

const crudReads = new Set(['page', 'info', 'tree', 'recyclePage', 'schema']);
const scanner = new MetadataScanner();
function inspect(controller: Type) {
  const routes: ModuleRoute[] = [];
  if (
    Reflect.getMetadata(ENDPOINT_KEY, controller) !== 'admin' ||
    [PUBLIC_KEY, ANONYMOUS_KEY, RAW_RESPONSE].some((key) =>
      Reflect.getMetadata(key, controller),
    )
  )
    return routes;
  const base = Reflect.getMetadata(PATH_METADATA, controller) as unknown;
  if (
    typeof base !== 'string' ||
    /^\/?admin\/(platform|dev|mcp)(\/|$)/i.test(base)
  )
    throw Error('独立模块只接受普通后台业务控制器');
  for (const key of scanner.getAllMethodNames(controller.prototype)) {
    const handler = controller.prototype[key] as object;
    const method = Reflect.getMetadata(METHOD_METADATA, handler) as
      RequestMethod | undefined;
    const perm = Reflect.getMetadata(PERMS_KEY, handler) as
      PermMeta | undefined;
    if (
      method === undefined ||
      !perm ||
      /^(platform|dev):/.test(perm.code) ||
      Reflect.getMetadata(IGNORE_TENANT_KEY, handler) ||
      Reflect.getMetadata(RAW_RESPONSE, handler)
    )
      continue;
    const suffix = Reflect.getMetadata(PATH_METADATA, handler) as unknown;
    const args = Reflect.getMetadata(ROUTE_ARGS_METADATA, controller, key) as
      Record<string, unknown> | undefined;
    if (
      typeof suffix !== 'string' ||
      ![RequestMethod.POST, RequestMethod.GET].includes(method) ||
      Object.keys(args ?? {}).some((k) => !['3', '4'].includes(k.split(':')[0]))
    )
      throw Error('独立模块只支持静态路径 GET/POST、Body 和 Query');
    const path = ('/' + base + '/' + suffix)
      .replace(/\/{2,}/g, '/')
      .replace(/\/$/, '');
    if (!/^\/admin(?:\/[a-zA-Z0-9_-]+)+$/.test(path))
      throw Error('独立模块路径无效');
    const effect = Reflect.getMetadata('jna:action-effect', handler) as
      string | undefined;
    const read =
      perm.risk !== 'high' &&
      (effect
        ? effect === 'read'
        : method === RequestMethod.GET ||
          (!!Reflect.getMetadata(CRUD_RESOURCE, controller) &&
            crudReads.has(key)));
    if (!read && method === RequestMethod.GET)
      throw Error('写接口必须使用 POST');
    const route: ModuleRoute = {
      path,
      method: method === RequestMethod.POST ? 'POST' : 'GET',
      permission: perm.code,
      read,
    };
    bindings.set(route, { controller, handler });
    routes.push(route);
  }
  return routes;
}
export function moduleDefinitionOf(
  type: unknown,
): ModuleDefinition | undefined {
  if (typeof type !== 'function') return;
  const meta = declarations.get(type);
  if (!meta) return;
  const controllers = Reflect.getOwnMetadata(
    MODULE_METADATA.CONTROLLERS,
    type,
  ) as Type[] | undefined;
  const routes = (controllers ?? [])
    .flatMap(inspect)
    .sort((a, b) => (a.method + a.path < b.method + b.path ? -1 : 1));
  if (
    !routes.length ||
    routes.length > 256 ||
    new Set(routes.map((r) => r.method + r.path.toLowerCase())).size !==
      routes.length
  )
    throw Error('独立模块需要 1 到 256 个唯一的后台业务路由');
  const fingerprint = createHash('sha256')
    .update(JSON.stringify(routes))
    .digest('hex');
  return { ...meta, module: type as Type, routes, fingerprint };
}

/** 只有 CLI 读取本机白名单；网络调用不可指定源码或编译文件。 */
export async function loadModule(
  name: string,
  source: string,
): Promise<ModuleDefinition> {
  serviceName.parse(name);
  const [area, file] = sourceName.parse(source).split('/');
  const root = fileURLToPath(new URL('../../modules/', import.meta.url));
  const path = resolve(root, area, file + '.module.js');
  const info = await lstat(path);
  if (!info.isFile() || info.nlink !== 1 || (await realpath(path)) !== path)
    throw Error('需要已构建的普通模块文件');
  const loaded = (await import(pathToFileURL(path).href)) as Record<
    string,
    unknown
  >;
  const matches = Object.values(loaded).filter(
    (v) => typeof v === 'function' && declarations.get(v)?.name === name,
  );
  if (matches.length !== 1) throw Error('独立模块名未声明或存在冲突');
  return moduleDefinitionOf(matches[0])!;
}
