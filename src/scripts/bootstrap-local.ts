import { assertDevelopmentTool } from './development-context.js';
import { ImportJob1814906215553 } from '../database/migrations/1814906215553-ImportJob.js';
import { FileOfficeMime1814906215554 } from '../database/migrations/1814906215554-FileOfficeMime.js';
import { FileUploadPolicy1814906215555 } from '../database/migrations/1814906215555-FileUploadPolicy.js';
import { RecoveryDelivery1814906215552 } from '../database/migrations/1814906215552-RecoveryDelivery.js';
import { Authenticator1814906215551 } from '../database/migrations/1814906215551-Authenticator.js';
import { CompositionOperations1814906215550 } from '../database/migrations/1814906215550-CompositionOperations.js';
import { CompositionEvents1814906215549 } from '../database/migrations/1814906215549-CompositionEvents.js';
import { CompositionMonitor1814906215548 } from '../database/migrations/1814906215548-CompositionMonitor.js';
import { CompositionRun1814906215547 } from '../database/migrations/1814906215547-CompositionRun.js';
import { ModuleArchive1814906215546 } from '../database/migrations/1814906215546-ModuleArchive.js';
import { plugins } from '../core/plugins.js';
import { inactiveMigrationNames } from '../core/plugin-contract.js';
import { installedMigrations } from '../installed.js';
import { migrationExamples as examples } from '../examples.js';
import { WorkflowSnapshot1814906215545 } from '../database/migrations/1814906215545-WorkflowSnapshot.js';
import { CreatePurchasingSupplier1814906215544 } from '../database/migrations/1814906215544-CreatePurchasingSupplier.js';
import { AttendancePeriod1814906215543 } from '../database/migrations/1814906215543-AttendancePeriod.js';
import { WorkflowDelegation1814906215542 } from '../database/migrations/1814906215542-WorkflowDelegation.js';
import { WorkflowDeadline1814906215540 } from '../database/migrations/1814906215540-WorkflowDeadline.js';
import { AttendanceLeave1814906215541 } from '../database/migrations/1814906215541-AttendanceLeave.js';
import { OrderApproval1814906215539 } from '../database/migrations/1814906215539-OrderApproval.js';
import { FormReference1814906215538 } from '../database/migrations/1814906215538-FormReference.js';
import { FormAttachment1814906215537 } from '../database/migrations/1814906215537-FormAttachment.js';
import { FormTaskEntry1814906215536 } from '../database/migrations/1814906215536-FormTaskEntry.js';
import { WorkflowBusiness1814906215535 } from '../database/migrations/1814906215535-WorkflowBusiness.js';
import { Members1814906215534 } from '../database/migrations/1814906215534-Members.js';
import { CmsSites1814906215533 } from '../database/migrations/1814906215533-CmsSites.js';
import { FileStorage1814906215530 } from '../database/migrations/1814906215530-FileStorage.js';
import { CmsChannels1814906215531 } from '../database/migrations/1814906215531-CmsChannels.js';
import { CmsContent1814906215532 } from '../database/migrations/1814906215532-CmsContent.js';
import { CmsSites1814906215529 } from '../database/migrations/1814906215529-CmsSites.js';
import { TaskCenter1814906215528 } from '../database/migrations/1814906215528-TaskCenter.js';
import { SocialLogin1814906215527 } from '../database/migrations/1814906215527-SocialLogin.js';
import { CreateOrderTest1814906215522 } from '../database/migrations/1814906215522-CreateOrderTest.js';
import { FormVersionArchive1814906215523 } from '../database/migrations/1814906215523-FormVersionArchive.js';
import { SystemUserFullName1814906215526 } from '../database/migrations/1814906215526-SystemUserFullName.js';
import { SystemSelfProfile1814906215525 } from '../database/migrations/1814906215525-SystemSelfProfile.js';
import { WorkflowApplication1814906215524 } from '../database/migrations/1814906215524-WorkflowApplication.js';
import { CodeRuleService } from '../modules/code-rule/service/code-rule.service.js';
import { FormSubmission1794621600000 } from '../database/migrations/1794621600000-FormSubmission.js';
import { WorkflowDefinition1794625200000 } from '../database/migrations/1794625200000-WorkflowDefinition.js';
import { WorkflowRuntime1794628800000 } from '../database/migrations/1794628800000-WorkflowRuntime.js';
import { WorkflowLifecycle1794632400000 } from '../database/migrations/1794632400000-WorkflowLifecycle.js';
import { CommonCodeRuleStatus1794618000000 } from '../database/migrations/1794618000000-CommonCodeRuleStatus.js';
import { DictionaryTags1794614400000 } from '../database/migrations/1794614400000-DictionaryTags.js';
import { CodegenModuleSpec1794312000000 } from '../database/migrations/1794312000000-CodegenModuleSpec.js';
import { TenantCatalog1794412800000 } from '../database/migrations/1794412800000-TenantCatalog.js';
import { PlatformMenus1794412800001 } from '../database/migrations/1794412800001-PlatformMenus.js';
import { FormDefinition1794470400000 } from '../database/migrations/1794470400000-FormDefinition.js';
import { NotifyIntegration1794715200000 } from '../database/migrations/1794715200000-NotifyIntegration.js';
import { OAuthFoundation1794729600000 } from '../database/migrations/1794729600000-OAuthFoundation.js';
import { OAuthScopes1794733200000 } from '../database/migrations/1794733200000-OAuthScopes.js';
import { OAuthTokens1794736800000 } from '../database/migrations/1794736800000-OAuthTokens.js';
import { McpFoundation1794740400000 } from '../database/migrations/1794740400000-McpFoundation.js';
import { TenantSeedService } from '../modules/tenant/service/tenant-seed.service.js';
import { SharedDictionaries1794279600000 } from '../database/migrations/1794279600000-SharedDictionaries.js';
import { PLATFORM_TENANT_ID } from '../core/tenant/tenant.constants.js';
import 'reflect-metadata';
import { CodeRules1794528000000 } from '../database/migrations/1794528000000-CodeRules.js';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { NestFactory } from '@nestjs/core';
import { DataSource, MigrationExecutor } from 'typeorm';
import { AppModule } from '../app.module.js';
import { validateEnv, NodeEnv } from '../core/config/env.validation.js';
import { SnakeNamingStrategy } from '../core/database/naming.strategy.js';
import { applyUtcSessions } from '../core/database/utc-session.js';
import { RequestContext } from '../core/tenant/request-context.js';
import { TenantRepositoryFactory } from '../core/tenant/tenant-repository.js';
import { DEFAULT_TENANT_ID } from '../core/tenant/tenant.constants.js';
import { PasswordHasher } from '../core/auth/password.js';
import { bootstrapCredentials } from './bootstrap-credentials.js';
import { PermissionService } from '../core/permission/permission.service.js';
import { InitialSystem1793926800000 } from '../database/migrations/1793926800000-InitialSystem.js';
import { SystemRelationships1793930400000 } from '../database/migrations/1793930400000-SystemRelationships.js';
import { SystemLogs1793937600000 } from '../database/migrations/1793937600000-SystemLogs.js';
import { SystemFields1793941200000 } from '../database/migrations/1793941200000-SystemFields.js';
import { CreateFileAsset1793923200000 } from '../database/migrations/1793923200000-CreateFileAsset.js';
import { FileAssetOrganization1793934000000 } from '../database/migrations/1793934000000-FileAssetOrganization.js';
import { CoreTables1793944800000 } from '../database/migrations/1793944800000-CoreTables.js';
import {
  SystemMenu,
  SystemOrg,
  SystemRole,
  SystemUser,
  SystemUserRole,
} from '../modules/system/entity/system.entity.js';
import {
  SystemDictItem,
  SystemDictType,
} from '../modules/system-log/entity/system-log.entity.js';
import { PermissionRegistry } from '../core/permission/permission-registry.js';
import type { EntityManager } from 'typeorm';
import {
  buttonTitle,
  DEFAULT_MENUS,
  loadGeneratedMenus,
  type GeneratedMenu,
} from '../database/seeds/menus.js';

/**
 * 本机开发库初始化（T10）：执行迁移 → 初始化菜单和按钮（可重复执行，只补缺的）→ 基础字典 →
 * 首次创建管理员时使用本机凭据，重复初始化不重置已有密码。
 * 参数：--migrate-only 只迁移；--menus-only 迁移后只补菜单（新生成了模块时用）。
 * --stage2-only 只执行租户目录与平台菜单两项迁移，可与上述参数组合。
 */
async function bootstrapLocal(): Promise<void> {
  assertDevelopmentTool(process.cwd(), true);
  process.loadEnvFile();
  const env = validateEnv(process.env);
  if (
    env.NODE_ENV !== NodeEnv.Development ||
    env.OPENAPI_EXPORT ||
    !['localhost', '127.0.0.1', '::1'].includes(env.DB_HOST) ||
    env.DB_NAME !== 'jim_admin_local'
  )
    throw new Error(
      '只允许在本机开发库 jim_admin_local 初始化，不能操作其他数据库',
    );
  await prepareDatabase(env);
}

// 部署任务与本机脚本共用迁移清单和同连接锁。部署不接收本机的部分迁移选项。
export async function prepareDatabase(
  env: ReturnType<typeof validateEnv>,
  deployment?: 'init' | 'upgrade',
) {
  const menuOnly = !deployment && process.argv.includes('--menus-only');
  const migrateOnly =
    deployment === 'upgrade' ||
    (!deployment && process.argv.includes('--migrate-only'));
  const credentials =
    menuOnly || migrateOnly ? null : bootstrapCredentials(process.env);
  const platform =
    deployment === 'init'
      ? bootstrapCredentials({
          BOOTSTRAP_USERNAME: 'admin',
          BOOTSTRAP_PASSWORD: process.env.PLATFORM_PASSWORD,
        })
      : null;
  if (
    platform &&
    (platform.password === credentials?.password ||
      platform.password.length < 16 ||
      (credentials?.password.length ?? 0) < 16)
  )
    throw new Error('首次部署需要两组不同且至少 16 位的随机密码');
  let provision = deployment === 'init';
  const migration = new DataSource({
    type: 'mysql',
    host: env.DB_HOST,
    port: env.DB_PORT,
    username: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
    timezone: 'Z',
    migrations: process.argv.includes('--stage2-only')
      ? [TenantCatalog1794412800000, PlatformMenus1794412800001]
      : [
          CreateFileAsset1793923200000,
          InitialSystem1793926800000,
          SystemRelationships1793930400000,
          FileAssetOrganization1793934000000,
          SystemLogs1793937600000,
          SystemFields1793941200000,
          CoreTables1793944800000,
          SharedDictionaries1794279600000,
          CodegenModuleSpec1794312000000,
          TenantCatalog1794412800000,
          PlatformMenus1794412800001,
          FormDefinition1794470400000,
          CodeRules1794528000000,
          DictionaryTags1794614400000,
          CommonCodeRuleStatus1794618000000,
          FormSubmission1794621600000,
          WorkflowDefinition1794625200000,
          WorkflowRuntime1794628800000,
          WorkflowLifecycle1794632400000,
          NotifyIntegration1794715200000,
          OAuthFoundation1794729600000,
          OAuthScopes1794733200000,
          OAuthTokens1794736800000,
          McpFoundation1794740400000,
          ...(examples.includes('order')
            ? [CreateOrderTest1814906215522, OrderApproval1814906215539]
            : []),
          ...(examples.includes('supplier')
            ? [CreatePurchasingSupplier1814906215544]
            : []),
          FormVersionArchive1814906215523,
          WorkflowApplication1814906215524,
          SystemSelfProfile1814906215525,
          SystemUserFullName1814906215526,
          SocialLogin1814906215527,
          TaskCenter1814906215528,
          ...(examples.includes('cms')
            ? [
                CmsSites1814906215529,
                CmsChannels1814906215531,
                CmsContent1814906215532,
                CmsSites1814906215533,
              ]
            : []),
          ...(examples.includes('member') ? [Members1814906215534] : []),
          WorkflowBusiness1814906215535,
          FormTaskEntry1814906215536,
          FormAttachment1814906215537,
          FormReference1814906215538,

          WorkflowDeadline1814906215540,
          AttendanceLeave1814906215541,
          WorkflowDelegation1814906215542,
          AttendancePeriod1814906215543,
          ...installedMigrations,
          WorkflowSnapshot1814906215545,
          ModuleArchive1814906215546,
          CompositionRun1814906215547,
          CompositionMonitor1814906215548,
          CompositionEvents1814906215549,
          CompositionOperations1814906215550,
          Authenticator1814906215551,
          RecoveryDelivery1814906215552,
          ImportJob1814906215553,
          FileOfficeMime1814906215554,
          FileUploadPolicy1814906215555,
          FileStorage1814906215530,
        ],
    namingStrategy: new SnakeNamingStrategy(),
    synchronize: false,
    logging: false,
  });
  applyUtcSessions(migration);
  await migration.initialize();
  try {
    // 锁和迁移共用同一条连接，避免连接释放后另一个执行者并发跑 DDL。
    const runner = migration.createQueryRunner();
    try {
      const [lock] = await runner.query(
        "SELECT GET_LOCK(CONCAT('jim:migrate:', LEFT(DATABASE(), 50)), 0) AS acquired",
      );
      if (Number(lock?.acquired) !== 1)
        throw new Error('数据库迁移正由其他进程执行或无法取得迁移锁');
      try {
        if (deployment) {
          const [state] = await runner.query(
            'SELECT COUNT(*) AS total FROM information_schema.tables WHERE table_schema = DATABASE()',
          );
          provision = Number(state.total) === 0;
          if (provision && deployment !== 'init')
            throw new Error('空库需要显式初始化');
          if (!provision && !(await runner.hasTable('migrations')))
            throw new Error('缺少迁移历史，拒绝接管已有库');
        }
        const executor = new MigrationExecutor(migration, runner);
        executor.transaction =
          migration.options.migrationsTransactionMode ?? 'all';
        if (deployment) {
          const known = new Set([
            ...migration.migrations.map((m) => m.name ?? m.constructor.name),
            // 已移除的内置 AI 仅兼容旧迁移记录，不再建表。
            'AiFoundation1794722400000',
            'AiReconciliation1794726000000',
            // 旧版本即使未选模块也执行过这五项。只认可历史，不补建或删除表。
            CmsSites1814906215529.name,
            CmsChannels1814906215531.name,
            CmsContent1814906215532.name,
            CmsSites1814906215533.name,
            Members1814906215534.name,
            // 按需模块可能已执行过迁移，停用后保留精确的历史类名。
            CreatePurchasingSupplier1814906215544.name,
            CreateOrderTest1814906215522.name,
            OrderApproval1814906215539.name,
            ...inactiveMigrationNames(plugins.entries),
          ]);
          if (
            (await executor.getExecutedMigrations()).some(
              (m) => !known.has(m.name),
            )
          )
            throw new Error('存在当前版本未知的已执行迁移，请先核对回退兼容性');
        }
        await executor.executePendingMigrations();
        if (deployment && !provision) {
          if (!(await runner.query('SELECT 1 FROM sys_user LIMIT 1')).length)
            throw new Error('已有库未完成初始化，请检查上次任务并从备份恢复');
        }
      } finally {
        await runner.query(
          "SELECT RELEASE_LOCK(CONCAT('jim:migrate:', LEFT(DATABASE(), 50)))",
        );
      }
    } finally {
      await runner.release();
    }
  } finally {
    await migration.destroy();
  }
  if (migrateOnly || (deployment && !provision)) {
    console.log('版本化迁移完成，未创建或重置账号');
    return;
  }
  const app = await NestFactory.createApplicationContext(AppModule, {
    logger: false,
  });
  try {
    const context = app.get(RequestContext);
    const repos = app.get(TenantRepositoryFactory);
    const source = app.get(DataSource);
    const codes = new Set(
      app
        .get(PermissionRegistry)
        .all()
        .map((m) => m.code),
    );
    const generated = await loadGeneratedMenus(
      join(process.cwd(), 'src/modules'),
    );
    const passwordHash = credentials
      ? await PasswordHasher.hash(credentials.password)
      : '';
    const report = await context.run({ tenantId: PLATFORM_TENANT_ID }, () =>
      source.transaction(async (manager) => {
        const menus = await seedMenus(manager, repos, codes, generated);
        const tenants = await app
          .get(TenantSeedService)
          .seed(
            manager,
            platform
              ? await PasswordHasher.hash(platform.password)
              : passwordHash,
            !menuOnly,
            !deployment,
          );
        if (!credentials) return { menus, dicts: 0, admin: '跳过', tenants };
        const dicts = await context.run({ tenantId: PLATFORM_TENANT_ID }, () =>
          seedDicts(manager, repos),
        );
        const admin = await context.run({ tenantId: DEFAULT_TENANT_ID }, () =>
          seedAdmin(manager, repos, credentials.username, passwordHash),
        );
        return { menus, dicts, admin, tenants };
      }),
    );
    if (!menuOnly)
      for (const tenantId of [
        PLATFORM_TENANT_ID,
        DEFAULT_TENANT_ID,
        report.tenants.demo,
      ]) {
        if (tenantId)
          await context.run({ tenantId }, () =>
            app.get(CodeRuleService).ensureDocumentDefaults(),
          );
      }
    await app.get(PermissionService).bumpVersion(DEFAULT_TENANT_ID);
    await app.get(PermissionService).bumpVersion(PLATFORM_TENANT_ID);
    if (report.tenants.demo)
      await app.get(PermissionService).bumpVersion(report.tenants.demo);
    console.log(
      `本地初始化完成：菜单新增 ${report.menus.added} 个（已有 ${report.menus.kept} 个，` +
        `权限码未声明而跳过 ${report.menus.skipped.length} 个${report.menus.skipped.length ? '：' + report.menus.skipped.join('、') : ''}）；` +
        `字典新增 ${report.dicts} 项；管理员：${report.admin}`,
    );
  } finally {
    await app.close();
  }
}

type Repos = TenantRepositoryFactory;

/**
 * 菜单：目录按路径、页面按路径、按钮按「上级 + 权限码」判断是否已有，只补缺的，不改已有菜单
 * （管理员可能已经调整过名称、排序、图标）。仅迁移旧默认的菜单管理分组和内容管理图标。
 * 权限码没在后端声明的页面跳过。
 */
async function seedMenus(
  manager: EntityManager,
  repos: Repos,
  codes: Set<string>,
  generated: { file: string; menu: GeneratedMenu }[],
): Promise<{ added: number; kept: number; skipped: string[] }> {
  const repo = repos.for(SystemMenu);
  const rows = await repo.query('m', manager).getMany();
  const byPath = new Map(
    rows.filter((r) => r.type !== 'button').map((r) => [r.path, r]),
  );
  // 只处理登记快照认领的页面与直属按钮，保留自定义菜单和授权关系。
  const owners = new Map<string, boolean>();
  for (const item of plugins.entries) {
    if (!item.resources) continue;
    const page = byPath.get(item.resources.path);
    if (
      page?.type === 'page' &&
      page.component === item.id &&
      page.permission === item.resources.permissions[0]
    ) {
      owners.set(page.id, !!item.archived);
      const own = new Set(item.resources.permissions);
      for (const row of rows)
        if (
          row.type === 'button' &&
          row.parentId === page.id &&
          row.permission &&
          own.has(row.permission)
        )
          owners.set(row.id, !!item.archived);
    }
  }
  for (const state of [true, false]) {
    const ids = rows
      .filter((r) => owners.get(r.id) === state && r.moduleArchived !== state)
      .map((r) => r.id);
    if (ids.length) await repo.update(ids, { moduleArchived: state }, manager);
  }
  const buttons = new Set(
    rows
      .filter((r) => r.type === 'button')
      .map((r) => `${r.parentId}|${r.permission}`),
  );
  const stats = { added: 0, kept: 0, skipped: [] as string[] };

  const node = async (
    values: Partial<SystemMenu> & Pick<SystemMenu, 'type' | 'path' | 'title'>,
  ): Promise<string> => {
    const hit = byPath.get(values.path);
    if (hit) {
      if (
        hit.path === '/cms' &&
        hit.type === 'directory' &&
        hit.scope === 'tenant' &&
        hit.icon === 'ri/global-line' &&
        values.icon
      ) {
        await repo.update([hit.id], { icon: values.icon }, manager);
      }
      if (
        hit.path === '/system/menu' &&
        hit.type === 'page' &&
        hit.component === 'system/menu' &&
        hit.permission === 'system:menu:page' &&
        hit.scope === 'platform' &&
        hit.parentId === byPath.get('/platform')?.id &&
        values.parentId === byPath.get('/system')?.id
      ) {
        await repo.update([hit.id], { parentId: values.parentId }, manager);
      }
      stats.kept++;
      return hit.id;
    }
    const id = await repo.insert(
      {
        icon: null,
        component: null,
        permission: null,
        keepAlive: false,
        hidden: false,
        rank: 0,
        parentId: null,
        scope: 'tenant',
        ...values,
      },
      manager,
    );
    byPath.set(values.path, { ...values, id } as SystemMenu);
    stats.added++;
    return id;
  };
  const button = async (
    parentId: string,
    code: string,
    title: string,
    scope: 'platform' | 'tenant' = 'tenant',
  ) => {
    const key = `${parentId}|${code}`;
    if (buttons.has(key)) {
      stats.kept++;
      return;
    }
    await repo.insert(
      {
        parentId,
        scope,
        type: 'button',
        path: '',
        title,
        icon: null,
        rank: 0,
        component: null,
        permission: code,
        keepAlive: false,
        hidden: false,
      },
      manager,
    );
    buttons.add(key);
    stats.added++;
  };

  let dirRank = 0;
  for (const dir of DEFAULT_MENUS) {
    dirRank += 10;
    const pages = dir.pages.filter((p) => {
      if (codes.has(p.permission)) return true;
      stats.skipped.push(p.title);
      return false;
    });
    if (!pages.length) continue;
    const dirId = await node({
      type: 'directory',
      path: dir.path,
      title: dir.title,
      icon: dir.icon ?? null,
      rank: dirRank,
      scope: dir.scope ?? 'tenant',
    });
    let rank = 0;
    for (const p of pages) {
      rank += 10;
      const pageId = await node({
        parentId: dirId,
        type: 'page',
        path: p.path,
        title: p.title,
        icon: p.icon ?? null,
        rank,
        component: p.component,
        hidden: p.hidden ?? false,
        permission: p.permission,
        scope: p.scope ?? dir.scope ?? 'tenant',
      });
      const own = [...codes]
        .filter(
          (c) =>
            c !== p.permission &&
            (p.buttonPrefixes.some((pre) => c.startsWith(`${pre}:`)) ||
              p.buttonPermissions?.includes(c)),
        )
        .sort();
      for (const c of own)
        await button(
          pageId,
          c,
          buttonTitle(c),
          p.scope ?? dir.scope ?? 'tenant',
        );
    }
  }

  // 代码生成器生成的模块：放在「业务模块」目录下
  const usable = generated.filter(({ menu }) => {
    const installed = plugins.entries.find((m) => m.id === menu.page.component);
    if (installed && !installed.enabled) return false;
    if (installed?.resources) {
      const { path, permissions } = installed.resources;
      if (
        path !== menu.page.path ||
        JSON.stringify(permissions) !==
          JSON.stringify([
            menu.page.permission,
            ...menu.buttons.map((b) => b.permission),
          ]) ||
        permissions.some((p) => !codes.has(p))
      )
        throw Error('模块登记或权限声明不一致 ' + installed.id);
      const previous = byPath.get(path);
      if (
        previous &&
        (previous.component !== installed.id ||
          previous.permission !== menu.page.permission)
      )
        throw Error('菜单路径已占用 ' + path);
    }
    if (codes.has(menu.page.permission)) return true;
    stats.skipped.push(menu.page.title);
    return false;
  });
  if (usable.length) {
    const bizId = await node({
      type: 'directory',
      path: '/business',
      title: '业务模块',
      icon: 'ri:apps-line',
      rank: 5,
    });
    let rank = 0;
    for (const { menu } of usable) {
      rank += 10;
      const pageId = await node({
        parentId: bizId,
        type: 'page',
        path: menu.page.path,
        title: menu.page.title,
        rank,
        component: menu.page.component,
        permission: menu.page.permission,
      });
      for (const b of menu.buttons)
        if (codes.has(b.permission))
          await button(pageId, b.permission, b.title);
    }
  }
  return stats;
}

/** 基础字典：通用状态、是否。已有同编码的字典就不动 */
async function seedDicts(
  manager: EntityManager,
  repos: Repos,
): Promise<number> {
  const seeds: { code: string; name: string; items: [string, string][] }[] = [
    {
      code: 'sys.common_status',
      name: '通用状态',
      items: [
        ['1', '启用'],
        ['0', '停用'],
      ],
    },
    {
      code: 'sys.yes_no',
      name: '是否',
      items: [
        ['1', '是'],
        ['0', '否'],
      ],
    },
  ];
  let added = 0;
  for (const d of seeds) {
    const hit = await repos
      .for(SystemDictType)
      .query('t', manager)
      .where('t.code = :code', { code: d.code })
      .getOne();
    if (hit) continue;
    const typeId = await repos
      .for(SystemDictType)
      .insert(
        { code: d.code, name: d.name, enabled: true, builtin: true, rank: 0 },
        manager,
      );
    let rank = 0;
    for (const [value, label] of d.items) {
      rank += 10;
      await repos
        .for(SystemDictItem)
        .insert({ typeId, value, label, enabled: true, rank }, manager);
      added++;
    }
  }
  return added;
}

/** 超级管理员：库里还没有任何用户时才创建；已有用户就跳过，不改任何账号的密码或权限 */
async function seedAdmin(
  manager: EntityManager,
  repos: Repos,
  username: string,
  passwordHash: string,
): Promise<string> {
  if (await repos.for(SystemUser).query('u', manager).getCount())
    return '已有用户，未创建、未改密码';
  const orgId = await repos
    .for(SystemOrg)
    .insert(
      { name: '默认组织', parentId: null, enabled: true, rank: 0 },
      manager,
    );
  const roleId = await repos.for(SystemRole).insert(
    {
      code: 'superadmin',
      name: '超级管理员',
      enabled: true,
      allPermissions: true,
      permissions: [],
      dataScope: 'all',
      customOrgIds: [],
    },
    manager,
  );
  const userId = await repos.for(SystemUser).insert(
    {
      username,
      passwordHash,
      nickname: '管理员',
      avatar: null,
      enabled: true,
      locale: 'zh-CN',
      defaultOrgId: orgId,
    },
    manager,
  );
  await repos
    .for(SystemUserRole)
    .insert({ userId, roleId, scopeOrgId: orgId }, manager);
  return `已创建 ${username}（请使用本机初始化凭据登录）`;
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  await bootstrapLocal();
