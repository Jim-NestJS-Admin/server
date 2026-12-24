import 'reflect-metadata';
import type { DiscoveryService } from '@nestjs/core';
import { ClsServiceManager } from 'nestjs-cls';
import {
  DataSource,
  type QueryRunner,
  type Table,
  type TableColumn,
} from 'typeorm';
import { vi } from 'vitest';
import { BaseEntity } from '../crud/base.entity.js';
import { CrudRuntime } from '../crud/crud.runtime.js';
import { CrudContextProvider } from '../crud/crud-scope.js';
import { SnakeNamingStrategy } from '../database/naming.strategy.js';
import { AuthzContext } from '../permission/authz-context.js';
import { DataScopeCrudScope } from '../permission/data-scope.scope.js';
import { PermissionRegistry } from '../permission/permission-registry.js';
import type { MenuNode } from '../permission/permission-source.js';
import type { PermissionService } from '../permission/permission.service.js';
import { Perms } from '../permission/perms.decorator.js';
import type { PluginManifest } from '../plugins/format.js';
import { RequestContext } from '../tenant/request-context.js';
import { ScopedSelectQueryBuilder } from '../tenant/scoped-query-builder.js';
import type { TenantRepositoryFactory } from '../tenant/tenant-repository.js';
import type { TenantSource } from '../tenant/tenant-source.js';
import { PluginDataService, pluginPermissions } from './plugin-data.service.js';

const plugin: PluginManifest = {
  id: 'warehouse',
  title: '仓库',
  version: '1.0.0',
  resources: [
    {
      key: 'item',
      title: '物品',
      search: ['name'],
      fields: [{ key: 'name', title: '名称', type: 'string', required: true }],
    },
  ],
};
const codes = pluginPermissions(plugin.id, 'item');
const v2: PluginManifest = {
  ...plugin,
  version: '1.1.0',
  resources: [
    {
      ...plugin.resources[0],
      fields: [
        ...plugin.resources[0].fields,
        { key: 'note', title: '说明', type: 'string', required: false },
      ],
    },
    { ...plugin.resources[0], key: 'area', title: '库区' },
  ],
};
type Menu = MenuNode & { moduleArchived: boolean };
class Existing {
  @Perms('plugin-existing:item:delete', { risk: 'high' })
  delete() {}
}
function setup() {
  const registry = new PermissionRegistry({
    getControllers: () => [{ metatype: Existing }],
  } as unknown as DiscoveryService);
  registry.onApplicationBootstrap();
  const cls = ClsServiceManager.getClsService();
  const context = new RequestContext(cls);
  const authz = new AuthzContext(cls);
  const rows: Menu[] = [];
  const tables = new Map<string, Table>();
  const db = new DataSource({
    type: 'mysql',
    database: 'unit_test',
    namingStrategy: new SnakeNamingStrategy(),
  });
  const runner = {
    getTable: async (name: string) => tables.get(name),
    createTable: async (table: Table) => {
      tables.set(table.name, table);
    },
    addColumns: async (name: string, columns: TableColumn[]) => {
      for (const c of columns) tables.get(name)!.addColumn(c);
    },
    release: vi.fn(),
  };
  vi.spyOn(db, 'createQueryRunner').mockReturnValue(
    runner as unknown as QueryRunner,
  );
  vi.spyOn(db, 'transaction').mockImplementation(async (...args: unknown[]) => {
    const callback = args.at(-1) as (manager: unknown) => Promise<unknown>;
    return callback({});
  });
  const ledger = {
    transaction: vi.fn(async () => {
      throw Error('到达幂等事务');
    }),
  };
  const runtime = new CrudRuntime(
    db,
    new DataScopeCrudScope(authz),
    new CrudContextProvider(context),
    { hardDeleted: vi.fn() },
    authz,
    ledger as never,
  );
  const repo = {
    query: () => ({
      andWhere: () => ({ setLock: () => ({ getMany: async () => [...rows] }) }),
    }),
    insert: async (row: Menu) => {
      expect(context.current().tenantId).toBe('0');
      const id = String(rows.length + 1);
      rows.push({ ...row, id });
      return id;
    },
    update: async (ids: string[], values: Partial<Menu>) => {
      for (const row of rows)
        if (ids.includes(row.id)) Object.assign(row, values);
    },
  };
  const excluded = new Set<string>();
  const bumpVersion = vi.fn();
  const permissions = {
    menusFor: async (tenant: string) =>
      rows.filter(
        (m) => !m.moduleArchived && (tenant === '0' || !excluded.has(m.id)),
      ),
    bumpVersion,
  };
  const service = new PluginDataService(
    runtime,
    context,
    permissions as unknown as PermissionService,
    { activeTenantIds: async () => ['1', '2'] } as TenantSource,
    { for: () => repo } as unknown as TenantRepositoryFactory,
    class MenuEntity {} as never,
    registry,
  );
  function run<T>(
    permission: string,
    callback: () => Promise<T>,
    tenantId = '2',
  ) {
    return cls.runWith({}, async () => {
      context.establish('admin', { tenantId, userId: '77', orgId: '6' });
      const scope = { self: true, orgIds: [], all: false };
      authz.set({
        permission,
        dataScope: scope,
        fields: { defaults: {}, roles: {} },
        roleIds: ['3'],
        roles: [{ roleId: '3', superAdmin: false, scope }],
      });
      return callback();
    });
  }
  return {
    service,
    rows,
    tables,
    registry,
    run,
    bumpVersion,
    excluded,
    db,
    ledger,
  };
}
afterEach(() => vi.restoreAllMocks());
describe('插件数据、菜单和权限', () => {
  it('只登记当前插件权限，删除保持高风险，旧授权不能覆盖另一个模块或内置权限', () => {
    const { registry } = setup();
    registry.setPluginPermissions(plugin.id, Object.values(codes));
    expect(registry.get(codes.delete)?.risk).toBe('high');
    for (const code of [
      'platform:users:add',
      'plugin-warehouse:item:admin',
      'plugin-another:item:add',
    ])
      expect(() => registry.setPluginPermissions(plugin.id, [code])).toThrow();
    expect(() =>
      registry.setPluginPermissions('existing', [
        'plugin-existing:item:delete',
      ]),
    ).toThrow();
    expect(registry.get(codes.page)?.risk).toBe('normal');
    registry.setPluginPermissions(plugin.id, []);
    expect(registry.get(codes.page)).toBeUndefined();
    expect(registry.get('plugin-existing:item:delete')?.risk).toBe('high');
  });
  it('安装不启用，升级预检期间保留旧菜单；回滚、停用及卸载保留数据与菜单 ID', async () => {
    const { service, rows, tables, registry, bumpVersion, db } = setup();
    await service.install(plugin);
    expect(rows).toHaveLength(6);
    expect(rows.every((m) => m.moduleArchived)).toBe(true);
    expect(db.entityMetadatasMap.size).toBe(0);
    await service.setEnabled(plugin, true);
    const original = rows.map((r) => r.id);
    expect(rows.find((m) => m.type === 'page')).toMatchObject({
      path: '/plugin/warehouse/item',
      component: 'plugin/resource',
      permission: codes.page,
    });
    expect(bumpVersion.mock.calls.map(([id]) => id)).toEqual(['0', '1', '2']);
    expect(db.entityMetadatasMap.size).toBe(1);
    await service.install(v2);
    expect(rows.filter((m) => !m.moduleArchived).map((m) => m.id)).toEqual(
      original,
    );
    await service.setEnabled(v2, true);
    expect(rows.filter((m) => !m.moduleArchived)).toHaveLength(11);
    expect(db.entityMetadatasMap.size).toBe(2);
    expect(registry.get('plugin-warehouse:area:page')).toBeDefined();
    await service.install(plugin);
    await service.setEnabled(plugin, true);
    expect(rows.filter((m) => !m.moduleArchived).map((m) => m.id)).toEqual(
      original,
    );
    expect(registry.get('plugin-warehouse:area:page')).toBeUndefined();
    await service.setEnabled(plugin, false);
    expect(registry.get(codes.add)).toBeUndefined();
    expect(db.entityMetadatasMap.size).toBe(0);
    await service.uninstall(plugin);
    expect(
      tables.get('jim_plugin_warehouse_item')?.findColumnByName('f_note'),
    ).toBeDefined();
    expect(tables.has('jim_plugin_warehouse_area')).toBe(true);
    expect(rows.every((m) => m.moduleArchived)).toBe(true);
    await service.install(plugin);
    await service.setEnabled(plugin, true);
    expect(rows.filter((m) => !m.moduleArchived).map((m) => m.id)).toEqual(
      original,
    );
  });
  it('阻止普通租户安装，要求当前有效角色、套餐页面和动作按钮均授权；离线立即禁止分配', async () => {
    const { service, run, excluded, rows, registry, ledger } = setup();
    await expect(
      run(codes.add, () => service.install(plugin)),
    ).rejects.toThrow();
    let alive = true;
    await service.install(plugin);
    await service.setEnabled(plugin, true, () => alive);
    const add = () =>
      service.execute(plugin, 'item', 'add', { data: { name: '测试' } });
    await expect(run(codes.page, add)).rejects.toThrow();
    for (const permission of [codes.page, codes.add]) {
      excluded.add(rows.find((r) => r.permission === permission)!.id);
      await expect(run(codes.add, add)).rejects.toThrow();
      excluded.clear();
    }
    expect(ledger.transaction).not.toHaveBeenCalled();
    await expect(run(codes.add, add)).rejects.toThrow('到达幂等事务');
    expect(ledger.transaction).toHaveBeenCalledOnce();
    alive = false;
    expect(registry.get(codes.add)).toBeUndefined();
    expect(registry.all().some((m) => m.code === codes.add)).toBe(false);
    await expect(run(codes.add, add)).rejects.toThrow();
    expect(ledger.transaction).toHaveBeenCalledOnce();
  });
  it('真实 TypeORM 分页查询包含租户、本人数据范围、软删除与转义搜索，不执行 SQL', async () => {
    const { service, run, db } = setup();
    await service.install(plugin);
    await service.setEnabled(plugin, true);
    let sql = '';
    let params: unknown[] = [];
    vi.spyOn(
      ScopedSelectQueryBuilder.prototype,
      'getManyAndCount',
    ).mockImplementation(async function (
      this: ScopedSelectQueryBuilder<BaseEntity>,
    ) {
      [sql, params] = this.getQueryAndParameters();
      return [[], 0];
    });
    const result = await run(codes.page, () =>
      service.execute(plugin, 'item', 'page', {
        keyword: '50%',
        page: 2,
        size: 10,
      }),
    );
    expect(result).toEqual({
      list: [],
      pagination: { total: 0, page: 2, size: 10 },
    });
    for (const fragment of [
      'jim_plugin_warehouse_item',
      'tenant_id',
      'deleted_at',
      'created_by',
      'f_name',
      'LIMIT 10 OFFSET 10',
    ])
      expect(sql).toContain(fragment);
    expect(params).toEqual(expect.arrayContaining(['2', '77', '%50\\%%']));
    expect(db.isInitialized).toBe(false);
  });
});
