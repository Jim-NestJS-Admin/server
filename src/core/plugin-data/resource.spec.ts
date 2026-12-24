import { pluginManifest } from '../plugins/format.js';
import 'reflect-metadata';
import { DataSource, Table } from 'typeorm';
import { vi } from 'vitest';
import { SnakeNamingStrategy } from '../database/naming.strategy.js';
import { BaseEntity } from '../crud/base.entity.js';
import type { CrudRuntime } from '../crud/crud.runtime.js';
import type { PluginManifest, PluginResource } from '../plugins/format.js';
import {
  bindResource,
  executeResource,
  migrationPlan,
  validateResources,
  type PluginAction,
} from './resource.js';

const resource: PluginResource = {
  key: 'item',
  title: '物品',
  fields: [
    { key: 'itemName', title: '名称', type: 'string', required: true },
    { key: 'quantity', title: '库存', type: 'integer', required: false },
    { key: 'shown', title: '展示', type: 'boolean', required: false },
  ],
  search: ['itemName'],
};
const manifest: PluginManifest = {
  id: 'warehouse',
  version: '1.0.0',
  title: '仓库',
  resources: [resource],
};
// 离线构造 MySQL 元数据与查询计划，绝不调用 initialize。
const source = new DataSource({
  type: 'mysql',
  database: 'unit_test',
  namingStrategy: new SnakeNamingStrategy(),
});
const runtime = { dataSource: source } as CrudRuntime;

describe('插件资源数据映射', () => {
  it('工作台只能统计当前插件声明的整数列或条数', () => {
    const accepts = (sum?: string) =>
      pluginManifest.safeParse({
        ...manifest,
        resources: [{ ...resource, dashboard: { title: '库存', sum } }],
      }).success;
    expect(accepts()).toBe(true);
    expect(accepts('quantity')).toBe(true);
    for (const key of [
      'itemName',
      'id',
      'tenantId',
      'shown',
      'missing',
      'quantity + 1',
    ])
      expect(accepts(key)).toBe(false);
  });
  it('继承系统字段、租户和乐观锁，在主站连接上使用独立的 MySQL 表及字段映射', async () => {
    const { metadata, service } = await bindResource(
      runtime,
      manifest.id,
      resource,
    );
    expect(service.meta.dataScope).toBe(true);
    expect(service.meta.entity.prototype).toBeInstanceOf(BaseEntity);
    expect(metadata.tableName).toBe('jim_plugin_warehouse_item');
    expect(metadata.versionColumn?.databaseName).toBe('version');
    expect(metadata.deleteDateColumn?.databaseName).toBe('deleted_at');
    expect(
      metadata.primaryColumns.map((c) => [c.databaseName, c.isGenerated]),
    ).toEqual([['id', true]]);
    const table = migrationPlan(source, metadata).create!;
    expect(table.findColumnByName('tenant_id')?.unsigned).toBe(true);
    expect(table.findColumnByName('active_guard')?.generatedType).toBe(
      'STORED',
    );
    expect(table.findColumnByName('f_item_name')).toMatchObject({
      type: 'varchar',
      length: '255',
      isNullable: false,
    });
    expect(table.findColumnByName('f_quantity')).toMatchObject({
      type: 'int',
      isNullable: true,
    });
    expect(table.findColumnByName('f_shown')?.type).toBe('tinyint');
    expect(table.indices[0].columnNames).toEqual([
      'tenant_id',
      'deleted_at',
      'id',
    ]);
    table.findColumnByName('f_item_name')!.length = '';
    expect(migrationPlan(source, metadata, table)).toEqual({
      create: undefined,
      add: [],
    });
    expect(source.isInitialized).toBe(false);
  });
  it('新增可空列可重入，旧版回滚保留新列；拒绝抢用同名表、改类型与更改必填约束', async () => {
    const { metadata } = await bindResource(runtime, manifest.id, resource);
    const table = migrationPlan(source, metadata).create!;
    const extra = {
      key: 'note',
      title: '备注',
      type: 'string' as const,
      required: false,
    };
    const updated = await bindResource(runtime, manifest.id, {
      ...resource,
      fields: [...resource.fields, extra],
    });
    const plan = migrationPlan(source, updated.metadata, table);
    expect(plan.add.map((c) => c.name)).toEqual(['f_note']);
    for (const col of plan.add) table.addColumn(col);
    expect(migrationPlan(source, metadata, table).add).toEqual([]);
    expect(table.findColumnByName('f_note')).toBeDefined();
    expect(() =>
      migrationPlan(source, metadata, new Table({ name: table.name })),
    ).toThrow('不属于');
    for (const fields of [
      [...resource.fields, { ...extra, required: true }],
      [...resource.fields, { ...extra, type: 'integer' as const }],
      [...resource.fields, { ...extra, key: 'requiredField', required: true }],
      resource.fields.slice(1),
    ]) {
      const invalid = await bindResource(runtime, manifest.id, {
        ...resource,
        fields,
      });
      expect(() => migrationPlan(source, invalid.metadata, table)).toThrow();
    }
  });
  it('拒绝内部字段、重复名称、表名注入及搜索非字符串列', () => {
    for (const change of [
      { key: 'outside.table' },
      { search: ['quantity'] },
      { search: ['deletedAt'] },
      ...[
        'tenantId',
        'updatedBy',
        'version',
        'id',
        'constructor',
        'then',
        '_fieldState',
        'itemName',
      ].map((key) => ({
        fields: [...resource.fields, { ...resource.fields[0], key }],
      })),
    ])
      expect(() =>
        validateResources({
          ...manifest,
          resources: [{ ...resource, ...change }],
        }),
      ).toThrow();
  });
  it('五个动作复用通用服务，严拒系统字段、未声明字段、SQL 排序和类型转换', async () => {
    const bound = await bindResource(runtime, manifest.id, resource);
    const crud = bound.service;
    const page = vi
      .spyOn(crud, 'page')
      .mockResolvedValue({ list: [], total: 0, page: 1, size: 20 });
    const add = vi.spyOn(crud, 'add').mockResolvedValue({} as never);
    const update = vi.spyOn(crud, 'update').mockResolvedValue({} as never);
    const info = vi.spyOn(crud, 'info').mockResolvedValue({} as never);
    const del = vi.spyOn(crud, 'delete').mockResolvedValue({ count: 1 });
    const data = { itemName: '示例', quantity: 0, shown: false };
    const run = (action: PluginAction, body: Record<string, unknown>) =>
      executeResource(bound, action, body);
    expect(await run('page', { page: 1, size: 20 })).toEqual({
      list: [],
      pagination: { page: 1, size: 20, total: 0 },
    });
    await run('add', { data });
    await run('update', { id: '1', version: 2, data: { quantity: null } });
    await run('info', { id: '1' });
    await run('delete', { ids: ['1'] });
    expect(page).toHaveBeenCalledWith({ page: 1, size: 20 });
    expect(add).toHaveBeenCalledWith(data);
    expect(update).toHaveBeenCalledWith('1', 2, { quantity: null });
    expect(info).toHaveBeenCalledWith('1');
    expect(del).toHaveBeenCalledWith(['1']);
    for (const change of [
      { tenantId: '1' },
      { createdBy: '2' },
      { itemName: ' ' },
      { itemName: null },
      { quantity: '1' },
      { shown: 1 },
      { quantity: 2147483648 },
      { itemName: 'a'.repeat(256) },
    ])
      await expect(
        run('add', { data: { ...data, ...change } }),
      ).rejects.toThrow();
    await expect(run('add', { data: {} })).rejects.toThrow();
    await expect(
      run('update', { id: '1', version: 2, data: {} }),
    ).rejects.toThrow();
    await expect(run('delete', { ids: ['1', '1'] })).rejects.toThrow();
    await expect(run('info', { id: 1 })).rejects.toThrow();
    await expect(run('page', { sort: 'unknown' })).rejects.toThrow();
    expect(add).toHaveBeenCalledTimes(1);
  });
});
