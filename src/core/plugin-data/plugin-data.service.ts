import {
  ForbiddenException,
  Inject,
  Injectable,
  type Type,
} from '@nestjs/common';
import type { EntityManager } from 'typeorm';
import type { BaseEntity } from '../crud/base.entity.js';
import { CrudRuntime } from '../crud/crud.runtime.js';
import { crudErrors } from '../crud/crud.errors.js';
import type { MenuNode } from '../permission/permission-source.js';
import { PermissionService } from '../permission/permission.service.js';
import { PermissionRegistry } from '../permission/permission-registry.js';
import { pluginManifest, type PluginManifest } from '../plugins/format.js';
import { RequestContext } from '../tenant/request-context.js';
import { PLATFORM_TENANT_ID } from '../tenant/tenant.constants.js';
import { TenantRepositoryFactory } from '../tenant/tenant-repository.js';
import { TenantSource } from '../tenant/tenant-source.js';
import {
  bindResource,
  executeResource,
  migrateResources,
  pluginPermissions,
  validateResources,
  type BoundResource,
  type PluginAction,
} from './resource.js';

export { pluginPermissions };
export const PLUGIN_MENU_ENTITY = Symbol('PLUGIN_MENU_ENTITY');
type Menu = BaseEntity & MenuNode & { moduleArchived: boolean };
type Deployment = {
  manifest: PluginManifest;
  resources: Map<string, BoundResource>;
  users: number;
};
const titles = { info: '详情', add: '新增', update: '修改', delete: '删除' };
type MenuPhase = 'prepare' | 'enable' | 'disable';

@Injectable()
export class PluginDataService {
  private readonly prepared = new Map<string, Deployment>();
  private readonly active = new Map<string, Deployment>();
  constructor(
    private readonly runtime: CrudRuntime,
    private readonly context: RequestContext,
    private readonly permissions: PermissionService,
    private readonly tenants: TenantSource,
    private readonly repos: TenantRepositoryFactory,
    @Inject(PLUGIN_MENU_ENTITY) private readonly menu: Type<Menu>,
    private readonly registry: PermissionRegistry,
  ) {}
  private assertPlatform() {
    const actor = this.context.peek();
    if (actor && (actor.tenantId !== PLATFORM_TENANT_ID || actor.ignoreTenant))
      throw new ForbiddenException();
  }
  async install(input: PluginManifest) {
    this.assertPlatform();
    const manifest = pluginManifest.parse(input);
    validateResources(manifest);
    const definitions = await Promise.all(
      manifest.resources.map((resource) =>
        bindResource(this.runtime, manifest.id, resource),
      ),
    );
    await migrateResources(this.runtime.dataSource, definitions);
    await this.syncMenus(manifest, 'prepare');
    this.prepared.set(manifest.id, {
      manifest,
      users: 0,
      resources: new Map(definitions.map((def) => [def.resource.key, def])),
    });
  }
  async setEnabled(
    input: PluginManifest,
    enabled: boolean,
    alive?: () => boolean,
  ) {
    this.assertPlatform();
    const manifest = pluginManifest.parse(input);
    const id = manifest.id;
    const next = this.prepared.get(id);
    if (
      enabled &&
      (!next || JSON.stringify(next.manifest) !== JSON.stringify(manifest))
    )
      throw Error('请先完成对应版本的插件资源安装');
    await this.syncMenus(manifest, enabled ? 'enable' : 'disable', alive);
    const before = this.active.get(id);
    if (enabled && next) {
      // TypeORM 以实体构造器为键查元数据；每次安装都是独立的类，不重建宿主连接或改动静态实体。
      for (const { metadata } of next.resources.values())
        this.runtime.dataSource.entityMetadatasMap.set(
          metadata.target,
          metadata,
        );
      this.active.set(id, next);
    } else this.active.delete(id);
    if (before) this.release(before);
  }
  async uninstall(manifest: PluginManifest) {
    await this.setEnabled(manifest, false);
    this.prepared.delete(manifest.id);
  }
  private release(deployment: Deployment) {
    // 旧版本的查询、事务和幂等提交完成前，仍需要该版的实体映射。
    if (
      deployment.users ||
      this.active.get(deployment.manifest.id) === deployment
    )
      return;
    for (const { metadata } of deployment.resources.values())
      this.runtime.dataSource.entityMetadatasMap.delete(metadata.target);
  }
  async execute(
    manifest: PluginManifest,
    resourceKey: string,
    action: string,
    body: Record<string, unknown>,
  ) {
    const deployment = this.active.get(manifest.id);
    const resource = deployment?.resources.get(resourceKey);
    if (
      !deployment ||
      !resource ||
      deployment.manifest.version !== manifest.version
    )
      throw crudErrors.notFound();
    const codes = pluginPermissions(manifest.id, resourceKey);
    if (!Object.hasOwn(codes, action)) throw crudErrors.notFound();
    const code = codes[action as PluginAction];
    const actor = this.context.current();
    if (
      actor.endpoint !== 'admin' ||
      actor.ignoreTenant ||
      !actor.userId ||
      this.runtime.authz.get()?.permission !== code ||
      !this.registry.get(code)
    )
      throw new ForbiddenException();
    deployment.users++;
    try {
      // 平台动态菜单可被停用或移出套餐；不能依赖旧角色缓存中仍然存在的权限码。
      const menus = await this.permissions.menusFor(actor.tenantId);
      const page = menus.find(
        (m) =>
          m.type === 'page' &&
          m.path === '/plugin/' + manifest.id + '/' + resourceKey &&
          m.component === 'plugin/resource' &&
          m.permission === codes.page,
      );
      if (
        !page ||
        (action !== 'page' &&
          !menus.some(
            (m) =>
              m.type === 'button' &&
              m.parentId === page.id &&
              m.permission === code,
          ))
      )
        throw new ForbiddenException();
      return await executeResource(resource, action as PluginAction, body);
    } finally {
      deployment.users--;
      this.release(deployment);
    }
  }

  private async syncMenus(
    manifest: PluginManifest,
    phase: MenuPhase,
    alive?: () => boolean,
  ) {
    const actor = this.context.peek();
    await this.context.runFresh(
      { tenantId: PLATFORM_TENANT_ID, userId: actor?.userId ?? null },
      () =>
        this.runtime.dataSource.transaction((manager) =>
          this.writeMenus(manifest, phase, manager),
        ),
    );
    if (phase === 'prepare') return;
    this.registry.setPluginPermissions(
      manifest.id,
      phase === 'enable'
        ? manifest.resources.flatMap((r) =>
            Object.values(pluginPermissions(manifest.id, r.key)),
          )
        : [],
      alive,
    );
    // 平台维护一份菜单，按租户刷新权限缓存。保留套餐和角色原有授权，绝不自动追加授权。
    const tenants = new Set([
      PLATFORM_TENANT_ID,
      ...(await this.tenants.activeTenantIds()),
    ]);
    for (const id of tenants) await this.permissions.bumpVersion(id);
  }

  private async writeMenus(
    manifest: PluginManifest,
    phase: MenuPhase,
    manager: EntityManager,
  ) {
    const repo = this.repos.for(this.menu);
    const root = '/plugin/' + manifest.id;
    const prefix = 'plugin-' + manifest.id + ':';
    const rows = await repo
      .query('m', manager)
      .andWhere(
        '(m.path = :root OR m.path LIKE :pages OR m.permission LIKE :codes)',
        { root, pages: root + '/%', codes: prefix + '%' },
      )
      .setLock('pessimistic_write')
      .getMany();
    const used = new Set<string>();
    const node = async (
      type: MenuNode['type'],
      path: string,
      title: string,
      parentId: string | null,
      permission: string | null,
      rank: number,
    ) => {
      const component = type === 'page' ? 'plugin/resource' : null;
      const matches = rows.filter(
        (row) =>
          (path && row.path === path) ||
          (permission && row.permission === permission),
      );
      const old = matches[0];
      if (old) {
        if (
          matches.length !== 1 ||
          old.type !== type ||
          old.scope !== 'tenant' ||
          old.parentId !== parentId ||
          old.path !== path ||
          old.permission !== permission ||
          old.component !== component
        )
          throw Error('插件菜单与已有配置冲突');
        used.add(old.id);
        if (phase === 'enable' && old.moduleArchived)
          await repo.update([old.id], { moduleArchived: false }, manager);
        return old.id;
      }
      return repo.insert(
        {
          parentId,
          scope: 'tenant',
          type,
          path,
          title,
          rank,
          component,
          permission,
          icon: null,
          keepAlive: false,
          hidden: false,
          moduleArchived: phase !== 'enable',
        },
        manager,
      );
    };
    if (phase !== 'disable') {
      const directory = await node(
        'directory',
        root,
        manifest.title,
        null,
        null,
        9000,
      );
      for (const [rank, resource] of manifest.resources.entries()) {
        const codes = pluginPermissions(manifest.id, resource.key);
        const page = await node(
          'page',
          root + '/' + resource.key,
          resource.title,
          directory,
          codes.page,
          rank,
        );
        for (const [i, key] of (
          Object.keys(titles) as Array<keyof typeof titles>
        ).entries())
          await node('button', '', titles[key], page, codes[key], i);
      }
    }
    if (phase === 'prepare') return;
    const archived = rows
      .filter(
        (row) =>
          !used.has(row.id) &&
          !row.moduleArchived &&
          row.scope === 'tenant' &&
          ((row.path === root && row.type === 'directory' && !row.permission) ||
            (row.permission?.startsWith(prefix) &&
              ((row.type === 'page' && row.component === 'plugin/resource') ||
                row.type === 'button'))),
      )
      .map((row) => row.id);
    if (archived.length)
      await repo.update(archived, { moduleArchived: true }, manager);
  }
}
