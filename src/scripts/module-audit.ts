import { existsSync, readFileSync, realpathSync, readdirSync } from 'node:fs';
import { z } from 'zod';
import { join, relative, isAbsolute } from 'node:path';
import { migrationClass } from '../core/plugin-contract.js';
import { modulePlan } from './module-plan.js';
import type { ModuleSpec } from '../modules/codegen/module-spec.js';

const list = z.array(z.string().min(1).max(200)).max(10000);
export const auditEvidence = z
  .object({
    migrations: list,
    components: list,
    permissions: list,
    publishedSources: list,
  })
  .strict();

// Only inspect the fixed project locations. Never export file contents to a tool.
export function auditModule(
  input: unknown,
  approval = false,
  grants?: string[],
  server = process.cwd(),
  evidence?: z.infer<typeof auditEvidence>,
) {
  const plan = modulePlan(input, approval);
  if (!plan.valid) return plan;
  const spec = input as ModuleSpec;
  const root = realpathSync(server);
  function safe(file: string) {
    const target = join(root, file);
    if (!existsSync(target)) return;
    const path = realpathSync(target),
      rel = relative(root, path);
    if (isAbsolute(rel) || rel.startsWith('..')) return;
    return path;
  }
  const read = (file: string) => {
    const path = safe(file);
    return path ? readFileSync(path, 'utf8') : '';
  };
  const base = 'src/modules/' + spec.moduleName + '/';
  const menu = read(base + spec.businessName + '.menu.json');
  let permissions: string[] = [],
    component = '';
  try {
    const data = JSON.parse(menu) as {
      page: { component: string; permission: string };
      buttons: { permission: string }[];
    };
    component = data.page.component;
    permissions = [
      data.page.permission,
      ...data.buttons.map((x) => x.permission),
    ];
  } catch {
    /* Report missing or malformed menu below. */
  }
  const required = [
    ...new Set([
      ...plan.permissions,
      ...(plan.review ? [plan.review.submitPermission] : []),
    ]),
  ];
  const missingMenu = required.filter((p) => !permissions.includes(p));
  const missingGrants = grants
    ? [
        ...new Set([...required, ...(plan.review?.requiredPermissions ?? [])]),
      ].filter((p) => !grants.includes(p))
    : null;
  const registry = read('src/installed.ts');
  const bootstrap = read('src/scripts/bootstrap-local.ts') + registry;
  const files = safe('src/database/migrations');
  const migrations = files
    ? readdirSync(files).filter((f) => /^\d{13}-[\w-]+\.ts$/.test(f))
    : [];
  const tables = [
    spec.tableName,
    ...(spec.children ?? []).map((child) => child.tableName),
  ];
  const tableFiles = tables.map((table) => {
    const name = table.replace(/(^|_)([a-z0-9])/g, (_, p, c: string) =>
      c.toUpperCase(),
    );
    const file = migrations.find((f) => f.endsWith('-Create' + name + '.ts'));
    const id = file?.split('-')[0];
    return {
      table,
      file: file ?? null,
      afterMetadata: !!file && Number(file.slice(0, 13)) > 1793923200000,
      registered:
        !!file &&
        bootstrap.includes(file.slice(0, -3)) &&
        bootstrap.split('Create' + name + id).length >= 3,
    };
  });
  const lastCreate = Math.max(
    ...tableFiles.map((x) => Number(x.file?.slice(0, 13) ?? 0)),
  );
  const updates = tableFiles
    .flatMap(({ table, file }) => {
      if (!file) return [];
      const name = file.slice(20, -3);
      return migrations
        .filter(
          (f) =>
            f.slice(14).startsWith('Update' + name + '-') &&
            /^\d{13}-Update\w+-[a-f0-9]{10}\.ts$/.test(f),
        )
        .map((f) => {
          const cls = migrationClass(f);
          const source = read('src/database/migrations/' + f);
          const valid =
            Number(f.slice(0, 13)) > lastCreate &&
            new RegExp('export\\s+class\\s+' + cls + '\\b').test(source);
          return {
            table,
            file: f,
            afterMetadata: valid,
            registered:
              valid &&
              bootstrap.includes(f.slice(0, -3)) &&
              bootstrap.split(cls).length >= 3,
          };
        });
    })
    .sort((a, b) => a.file.localeCompare(b.file));
  tableFiles.push(...updates);
  // 已落库的旧项目不能重排迁移。只认已登记、在业务表之前显式建元数据表的迁移。
  const provider = tableFiles
    .filter((x) => x.registered && x.file && !x.afterMetadata)
    .map((x) => x.file!)
    .sort()
    .find((f) => {
      const up = read('src/database/migrations/' + f)
        .split(/async\s+up\s*\(/)[1]
        ?.split(/async\s+down\s*\(/)[0];
      const firstTable = up?.match(
        /await\s+\w+\.createTable\s*\(\s*new Table\s*\(\s*\{\s*name:\s*['"]([^'"]+)['"]/,
      );
      return firstTable?.[1] === 'typeorm_metadata';
    });
  const states = tableFiles.map((x) => ({
    ...x,
    metadataProvider:
      x.file && provider && provider <= x.file ? provider : null,
  }));
  const controller = read(
    base + 'controller/admin/' + spec.businessName + '.controller.ts',
  );
  const module = read(base + spec.businessName + '.module.ts');
  const example = (
    { 'purchasing/supplier': 'supplier', 'order/test': 'order' } as Record<
      string,
      string
    >
  )[plan.component];
  const selected = read('src/examples.ts').split('export const examples')[0];
  const app = read('src/app.module.ts');
  const imported = app
    .split(
      'modules/' + spec.moduleName + '/' + spec.businessName + '.module.js',
    )[0]
    .match(/import\s*\{\s*(\w+Module)\s*\}\s*from\s*['"][^'"]*$/);
  const checks = {
    selected:
      !example ||
      selected.includes("'" + example + "'") ||
      selected.includes('"' + example + '"'),
    appModule:
      (app.includes('...installedModules') &&
        registry.includes(
          'modules/' + spec.moduleName + '/' + spec.businessName + '.module.js',
        )) ||
      (!!imported &&
        app.split('@Module(').at(-1)?.includes(imported[1]) === true),
    migrations: states.every(
      (x) => (x.afterMetadata || x.metadataProvider !== null) && x.registered,
    ),
    menu: component === plan.component && !missingMenu.length,
    approval:
      !plan.review ||
      (controller.includes(plan.review.submitPermission) &&
        controller.includes('review-plan') &&
        module.includes('WorkflowModule') &&
        bootstrap.includes('WorkflowSnapshot')),
    package: missingGrants ? missingGrants.length === 0 : null,
  };
  const runtime = evidence
    ? {
        missingMigrations: states
          .filter(
            (x) =>
              !x.file || !evidence.migrations.includes(migrationClass(x.file)),
          )
          .map((x) => x.table),
        missingPermissions: [
          ...new Set([
            spec.permissionPrefix + ':page',
            ...(plan.review
              ? [
                  plan.review.submitPermission,
                  ...plan.review.requiredPermissions,
                ]
              : []),
          ]),
        ].filter((p) => !evidence.permissions.includes(p)),
        menu: evidence.components.includes(plan.component),
        workflow:
          !plan.review || evidence.publishedSources.includes(plan.component),
      }
    : null;
  const staticReady = Object.values(checks).every((x) => x === true);
  return {
    valid: true as const,
    ready:
      staticReady &&
      (!runtime ||
        (runtime.menu &&
          runtime.workflow &&
          !runtime.missingMigrations.length &&
          !runtime.missingPermissions.length)),
    runtime,
    checks,
    missingMenu,
    missingGrants,
    migrations: states,
    component: plan.component,
    ...(plan.review ? { document: plan.document } : {}),
    scope: evidence ? 'provided-evidence' : 'static',
    note: '静态文件与传入权限清单检查。未提供套餐权限时为 null。请另验实际迁移、角色、字段权限和已发布流程。',
  };
}
