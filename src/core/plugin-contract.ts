import { z } from 'zod';
import { resolveModules } from './module-catalog.js';

const segment = '[a-z][a-z0-9_-]*';
export const pair = z
  .string()
  .max(100)
  .regex(new RegExp('^' + segment + '/' + segment + '$'))
  .refine(
    (x) =>
      !x
        .split('/')
        .some((k) => ['constructor', 'prototype', 'then'].includes(k)),
  );
const text = z.string().trim().min(1).max(100);
const code = z
  .string()
  .regex(/^[a-z][a-z0-9-]*:[a-z][a-z0-9-]*:[a-z][a-z0-9-]*$/);
const list = z.array(pair).max(64);
const dictionary = z
  .object({
    code: z
      .string()
      .max(64)
      .regex(/^sys\.plugin\.[a-z0-9-]+\.[a-z0-9-]+\.[a-z][a-z0-9_-]*$/),
    name: text,
    items: z
      .array(z.object({ value: text, label: text }).strict())
      .min(1)
      .max(200),
  })
  .strict();
const gate = z.object({ permission: code, needs: pair }).strict();
export const descriptor = z
  .object({
    version: z.literal(1),
    requires: list.optional(),
    optional: list.optional(),
    dictionaries: z.array(dictionary).max(32).optional(),
    gates: z.array(gate).max(64).optional(),
  })
  .strict();
const resources = z
  .object({
    path: z.string().regex(/^\/[a-z][a-z0-9_-]*\/[a-z][a-z0-9_-]*$/),
    permissions: z.array(code).min(1),
    dictionaries: z.array(dictionary),
    gates: z.array(gate),
  })
  .strict();
const labels = z.record(
  z.string().regex(/^[a-zA-Z]\w*$/),
  z.string().min(1).max(256),
);
/** 迁移文件以时间戳开头，TypeORM 的类名以同一时间戳结尾。 */
export function migrationClass(file: string) {
  return (
    file.slice(14).replace(/\.ts$/, '').replace('-', '') + file.slice(0, 13)
  );
}
export const entry = z
  .object({
    id: pair,
    source: pair,
    name: z.string().regex(/^[A-Z]\w*Module$/),
    requires: list,
    optional: list.optional(),
    enabled: z.boolean(),
    archived: z.literal(true).optional(),
    migrations: z
      .array(z.string().regex(/^\d{13}-(?:Create\w+|Update\w+-[a-f0-9]{10})$/))
      .min(1),
    lines: labels.optional(),
    labels,
    resources: resources.optional(),
  })
  .strict();
export type Entry = z.infer<typeof entry>;
/** 只用于比对已执行的历史。停用模块的迁移不能加入待执行列表。 */
export function inactiveMigrationNames(entries: readonly Entry[]) {
  return entries.flatMap((item) =>
    item.enabled ? [] : item.migrations.map(migrationClass),
  );
}
export const menuSchema = z.object({
  page: z.object({
    title: text,
    path: resources.shape.path,
    component: pair,
    permission: code,
  }),
  buttons: z.array(z.object({ title: text, permission: code })),
});
export function unique(values: string[]) {
  if (new Set(values).size !== values.length)
    throw Error('模块、资源、依赖或迁移重复');
}
export function validateResources(
  m: Pick<Entry, 'id' | 'requires' | 'optional' | 'resources'>,
) {
  const { id, resources: r } = m;
  unique([id, ...m.requires, ...(m.optional ?? [])]);
  if (!r) return;
  const prefix = id.replace('/', ':') + ':';
  unique(r.permissions);
  if (
    r.permissions[0] !== prefix + 'page' ||
    r.permissions.some((p) => !p.startsWith(prefix))
  )
    throw Error('菜单与模块权限不匹配 ' + id);
  unique(r.gates.map((g) => g.permission));
  for (const g of r.gates)
    if (
      !m.optional?.includes(g.needs) ||
      !r.permissions.slice(1).includes(g.permission)
    )
      throw Error('降级规则只能绑定本模块按钮及声明的可选依赖 ' + id);
  unique(r.dictionaries.map((d) => d.code));
  for (const d of r.dictionaries) {
    if (!d.code.startsWith('sys.plugin.' + id.replace('/', '.') + '.'))
      throw Error('字典必须属于本模块 ' + id);
    unique(d.items.map((i) => i.value));
  }
}
export function resolvePlugins(input: unknown) {
  const entries = z.array(entry).parse(input);
  unique(entries.map((m) => m.id));
  unique(entries.map((m) => m.source));
  unique(entries.flatMap((m) => m.migrations.map((x) => x.slice(0, 13))));
  unique(entries.flatMap((m) => (m.resources ? [m.resources.path] : [])));
  for (const e of entries)
    if (e.archived && e.enabled) throw Error('归档模块不能启用');
  const active = new Set(entries.filter((m) => m.enabled).map((m) => m.id));
  const optionalDependencies = entries
    .filter((m) => m.enabled)
    .flatMap((m) =>
      (m.optional ?? []).map((id) => ({
        module: m.id,
        id,
        available: active.has(id),
      })),
    );
  const graph = entries.map((m) => ({ ...m, description: m.name }));
  resolveModules(
    entries.map((m) => m.id),
    graph,
  );
  const order = resolveModules(
    [...active],
    graph.map((m) => ({
      ...m,
      requires: [
        ...m.requires,
        ...(m.optional ?? []).filter((id) => active.has(id)),
      ],
    })),
  );
  if (order.added.length)
    throw Error('请先启用依赖或先停用依赖方 ' + order.added.join(','));
  const disabled = new Set<string>(),
    blocked = new Set<string>();
  const dictionaries = new Map<string, z.infer<typeof dictionary>>();
  for (const m of entries) {
    validateResources(m);
    if (!m.enabled) {
      disabled.add(m.id.replace('/', ':') + ':');
      continue;
    }
    for (const gate of m.resources?.gates ?? [])
      if (!active.has(gate.needs)) blocked.add(gate.permission);
    for (const d of m.resources?.dictionaries ?? [])
      dictionaries.set(d.code, d);
  }
  const allows = (permission: string) =>
    !blocked.has(permission) &&
    !disabled.has(permission.slice(0, permission.lastIndexOf(':') + 1));
  return {
    entries,
    active: order.order.map((id) => entries.find((e) => e.id === id)!),
    optionalDependencies,
    allows,
    dictionaries,
    blocked,
  };
}
