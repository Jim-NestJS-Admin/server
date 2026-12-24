import { rawVisibleToAll } from '../field-perm/field-policy.js';
import {
  EntitySchema,
  Table,
  getMetadataArgsStorage,
  type DataSource,
  type EntitySchemaColumnOptions,
  type EntityMetadata,
} from 'typeorm';
import { ConnectionMetadataBuilder } from 'typeorm/connection/ConnectionMetadataBuilder.js';
import { z } from 'zod';
import { BaseEntity, SYSTEM_FIELDS } from '../crud/base.entity.js';
import { BaseService } from '../crud/base.service.js';
import { crudErrors } from '../crud/crud.errors.js';
import type { CrudRuntime } from '../crud/crud.runtime.js';
import type { CrudResourceMeta } from '../crud/crud.types.js';
import type { PluginManifest, PluginResource } from '../plugins/format.js';

const actions = ['page', 'info', 'add', 'update', 'delete'] as const;
export type PluginAction = (typeof actions)[number];
export function pluginPermissions(id: string, resource: string) {
  return Object.fromEntries(
    actions.map((action) => [
      action,
      'plugin-' + id + ':' + resource + ':' + action,
    ]),
  ) as Record<PluginAction, string>;
}
const reserved = new Set(
  [
    ...SYSTEM_FIELDS,
    ...Object.getOwnPropertyNames(Object.prototype),
    'then',
    'prototype',
    'toJSON',
  ].map((k) => k.toLowerCase()),
);
const slug = /^[a-z][a-z0-9]{1,19}$/;
export function validateResources(manifest: PluginManifest) {
  const keys = new Set<string>();
  if (!slug.test(manifest.id) || !manifest.resources.length)
    throw Error('插件资源标识无效');
  for (const resource of manifest.resources) {
    if (
      !slug.test(resource.key) ||
      keys.has(resource.key) ||
      !resource.fields.length
    )
      throw Error('插件资源名无效或重复');
    keys.add(resource.key);
    const seen = new Set<string>();
    for (const f of resource.fields) {
      const name = f.key.toLowerCase();
      if (
        !/^[a-z][a-zA-Z0-9]{0,30}$/.test(f.key) ||
        reserved.has(name) ||
        seen.has(name) ||
        !['integer', 'string', 'boolean'].includes(f.type) ||
        typeof f.required !== 'boolean'
      )
        throw Error('插件字段不可用');
      seen.add(name);
    }
    if (
      resource.search.some(
        (key) =>
          !resource.fields.some((f) => f.key === key && f.type === 'string'),
      )
    )
      throw Error('搜索只能使用已声明的字符串字段');
  }
}

// EntitySchema 不继承装饰器列，直接复用 BaseEntity 的声明，避免另维护一套系统列规则。
function baseColumns() {
  const columns: Record<string, EntitySchemaColumnOptions> = {};
  for (const col of getMetadataArgsStorage().columns.filter(
    (c) => c.target === BaseEntity,
  )) {
    columns[col.propertyName] = {
      ...(col.options as EntitySchemaColumnOptions),
      ...(col.propertyName === 'id' ? { generated: 'increment' as const } : {}),
      ...(col.mode === 'regular' ? {} : { [col.mode]: true }),
    };
  }
  if (SYSTEM_FIELDS.some((key) => !columns[key]))
    throw Error('框架基础列不完整');
  return columns;
}

class WidgetService extends BaseService<BaseEntity> {
  async widget(resource: PluginResource, offset: number) {
    const config = resource.dashboard;
    if (!config) return { widget: null };
    const auth = this.crud.authz.get();
    const field = config.sum;
    if (
      field &&
      (!/^[a-z][a-zA-Z0-9]{0,30}$/.test(field) ||
        !resource.fields.some((f) => f.type === 'integer' && f.key === field))
    )
      throw crudErrors.badRequest('统计字段必须是已声明的整数列');
    if (
      !auth ||
      !['createdAt', ...(field ? [field] : [])].every((k) =>
        rawVisibleToAll(auth, this.meta.permPrefix, this.meta.entity, k),
      )
    )
      return { widget: null };
    // 只允许声明中经过校验的整数列；范围和租户来自与分页相同的查询。
    const expr = field ? 'COALESCE(SUM(e.' + field + '),0)' : 'COUNT(*)';
    const start =
      Math.floor((Date.now() + offset * 60000) / 86400000) * 86400000 -
      offset * 60000 -
      6 * 86400000;
    const base = () => this.select(this.crud.dataSource.manager, 'page');
    const total = await base()
      .select(expr, 'amount')
      .getRawOne<{ amount: string }>();
    const rows = await base()
      .andWhere('e.createdAt BETWEEN :start AND :end', {
        start: new Date(start),
        end: new Date(),
      })
      .select('FLOOR((UNIX_TIMESTAMP(e.createdAt) - :epoch)/86400)', 'bucket')
      .setParameter('epoch', start / 1000)
      .addSelect(expr, 'amount')
      .groupBy('bucket')
      .getRawMany<{ bucket: string; amount: string }>();
    const daily = Array<number>(7).fill(0);
    for (const row of rows) daily[Number(row.bucket)] = Number(row.amount);
    const value = Number(total?.amount);
    if (!Number.isSafeInteger(value) || !daily.every(Number.isSafeInteger))
      return { widget: null };
    return { widget: { title: config.title, value, daily } };
  }
}
export type BoundResource = {
  metadata: EntityMetadata;
  service: WidgetService;
  resource: PluginResource;
};
export async function bindResource(
  runtime: CrudRuntime,
  id: string,
  resource: PluginResource,
): Promise<BoundResource> {
  const table = 'jim_plugin_' + id + '_' + resource.key;
  class PluginRow extends BaseEntity {}
  Object.defineProperty(PluginRow, 'name', { value: table });
  const columns = baseColumns();
  const keys = resource.fields.map((f) => f.key);
  for (const f of resource.fields) {
    const name = 'f_' + f.key.replace(/[A-Z]/g, (c) => '_' + c.toLowerCase());
    columns[f.key] = {
      name,
      nullable: !f.required,
      ...(f.type === 'string'
        ? { type: 'varchar', length: 255 }
        : { type: f.type === 'integer' ? 'int' : Boolean }),
    };
  }
  const schema = new EntitySchema({
    name: table,
    target: PluginRow,
    tableName: table,
    columns,
    synchronize: false,
    indices: [
      { columns: ['tenantId', 'deletedAt', 'id'] },
      { columns: ['tenantId', 'orgId'] },
    ],
  });
  const [metadata] = await new ConnectionMetadataBuilder(
    runtime.dataSource,
  ).buildEntityMetadatas([schema]);
  if (
    !metadata ||
    metadata.target !== PluginRow ||
    metadata.tableName !== table
  )
    throw Error('插件资源元数据无效');
  const meta: CrudResourceMeta = {
    entity: PluginRow,
    prefix: 'plugin/' + id + '/' + resource.key,
    permPrefix: 'plugin-' + id + ':' + resource.key,
    label: resource.title,
    name: table,
    dataScope: true,
    api: [...actions],
    deleteMode: 'soft',
    fields: resource.fields.map((f) => ({
      property: f.key,
      label: f.title,
      nullable: !f.required,
      form: { required: f.required },
    })),
    readable: [
      'id',
      'version',
      'orgId',
      'createdBy',
      'updatedBy',
      'createdAt',
      'updatedAt',
      ...keys,
    ],
    updatable: keys,
    addable: keys,
    keyWords: [...resource.search],
    sortable: ['id'],
    fieldEq: [],
    defaultSort: [{ field: 'id', order: 'desc' }],
    maxSize: 100,
    children: [],
    tree: null,
    systemColumns: {},
  };
  const service = new WidgetService();
  service.bindCrud({
    meta,
    dataSource: runtime.dataSource,
    context: runtime.context,
    scope: runtime.scope,
    audit: runtime.audit,
    authz: runtime.authz,
    idempotency: runtime.idempotency,
    childOwner: (e) => runtime.childOwner(e),
    display: () => undefined,
  });
  return { metadata, service, resource };
}

// 不执行插件提供的 SQL，也不接收表名。对同名表先验证归属和系统列；回滚仅忽略新版可空列。
export function migrationPlan(
  source: DataSource,
  metadata: EntityMetadata,
  current?: Table,
) {
  const desired = Table.create(metadata, source.driver);
  desired.comment = 'jim.plugin.v1:' + metadata.tableName;
  if (!current) return { create: desired, add: [] };
  if (current.comment !== desired.comment || current.name !== desired.name)
    throw Error('同名数据表不属于此插件');
  const add = [];
  for (const column of desired.columns) {
    const old = current.findColumnByName(column.name);
    if (!old) {
      if (!column.name.startsWith('f_') || !column.isNullable)
        throw Error('只允许新增可空列');
      add.push(column);
      continue;
    }
    if (
      old.type !== column.type ||
      old.isNullable !== column.isNullable ||
      old.isPrimary !== column.isPrimary ||
      old.isGenerated !== column.isGenerated ||
      old.unsigned !== column.unsigned ||
      // TypeORM 在宿主尚未挂载动态实体时把 MySQL 默认 VARCHAR(255) 读为空长度。
      (['varchar', 'char'].includes(column.type) &&
        (old.length ||
          String(source.driver.dataTypeDefaults[column.type]?.length)) !==
          column.length)
    )
      throw Error('已有列的类型或约束发生变化');
  }
  if (
    current.columns.some(
      (c) =>
        !desired.findColumnByName(c.name) &&
        (!c.name.startsWith('f_') || !c.isNullable),
    )
  )
    throw Error('不允许隐藏必填列或未知列');
  return { create: undefined, add };
}

export async function migrateResources(
  source: DataSource,
  resources: BoundResource[],
) {
  const runner = source.createQueryRunner();
  try {
    const plans = [];
    for (const { metadata } of resources) {
      const current = await runner.getTable(metadata.tableName);
      plans.push({
        name: metadata.tableName,
        ...migrationPlan(source, metadata, current),
      });
    }
    // MySQL DDL 隐式提交，先完整预检，再逐表应用可重入的增量步骤。
    for (const plan of plans) {
      if (plan.create) await runner.createTable(plan.create);
      else if (plan.add.length) await runner.addColumns(plan.name, plan.add);
    }
  } finally {
    await runner.release();
  }
}

const id = z.string().regex(/^[1-9]\d{0,19}$/);
const page = z.strictObject({
  page: z.int().min(1).max(1000000).optional(),
  size: z.int().min(1).max(100).optional(),
  keyword: z.string().max(255).optional(),
});
function parse<T>(schema: z.ZodType<T>, body: unknown) {
  const value = schema.safeParse(body);
  if (!value.success)
    throw crudErrors.badRequest('插件请求字段、类型或取值不正确');
  return value.data;
}
function dataShape(resource: PluginResource, partial: boolean) {
  const fields: Record<string, z.ZodType> = {};
  for (const f of resource.fields) {
    let rule: z.ZodType =
      f.type === 'integer'
        ? z.int32()
        : f.type === 'boolean'
          ? z.boolean()
          : z
              .string()
              .max(255)
              .refine((s) => !f.required || !!s.trim());
    if (!f.required) rule = rule.nullable();
    fields[f.key] = !f.required || partial ? rule.optional() : rule;
  }
  return z.strictObject(fields);
}

export async function executeResource(
  { service, resource }: BoundResource,
  action: PluginAction,
  body: Record<string, unknown>,
) {
  switch (action) {
    case 'page': {
      if (body.dashboard === true) {
        const { offset } = parse(
          z.strictObject({
            dashboard: z.literal(true),
            offset: z.int().min(-720).max(840),
          }),
          body,
        );
        return service.widget(resource, offset);
      }
      const { list, ...pagination } = await service.page(parse(page, body));
      return { list, pagination };
    }
    case 'info':
      return service.info(parse(z.strictObject({ id }), body).id);
    case 'add': {
      const { data } = parse(
        z.strictObject({ data: dataShape(resource, false) }),
        body,
      );
      return service.add(data);
    }
    case 'update': {
      const input = parse(
        z.strictObject({
          id,
          version: z.uint32().min(1),
          data: dataShape(resource, true),
        }),
        body,
      );
      if (!Object.keys(input.data).length)
        throw crudErrors.badRequest('没有要更新的字段');
      return service.update(input.id, input.version, input.data);
    }
    case 'delete': {
      const { ids } = parse(
        z.strictObject({
          ids: z
            .array(id)
            .min(1)
            .max(100)
            .refine((v) => new Set(v).size === v.length),
        }),
        body,
      );
      return service.delete(ids);
    }
  }
}
