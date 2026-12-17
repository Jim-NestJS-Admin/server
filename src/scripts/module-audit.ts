import { existsSync, readFileSync, realpathSync, readdirSync } from 'node:fs';
import { join, relative, isAbsolute } from 'node:path';
import { modulePlan } from './module-plan.js';
import type { ModuleSpec } from '../modules/codegen/module-spec.js';

// Only inspect the fixed project locations. Never export file contents to a tool.
export function auditModule(
  input: unknown,
  approval = false,
  grants?: string[],
  server = process.cwd(),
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
  const bootstrap = read('src/scripts/bootstrap-local.ts');
  const files = safe('src/database/migrations');
  const migrations = files
    ? readdirSync(files).filter((f) => /^\d{13}-[\w-]+\.ts$/.test(f))
    : [];
  const tables = [
    spec.tableName,
    ...(spec.children ?? []).map((child) => child.tableName),
  ];
  const states = tables.map((table) => {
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
  const checks = {
    selected:
      !example ||
      selected.includes("'" + example + "'") ||
      selected.includes('"' + example + '"'),
    appModule: read('src/app.module.ts').includes(
      'modules/' + spec.moduleName + '/' + spec.businessName + '.module.js',
    ),
    migrations: states.every((x) => x.afterMetadata && x.registered),
    menu: component === plan.component && !missingMenu.length,
    approval:
      !plan.review ||
      (controller.includes(plan.review.submitPermission) &&
        controller.includes('review-plan') &&
        module.includes('WorkflowModule') &&
        bootstrap.includes('WorkflowSnapshot')),
    package: missingGrants ? missingGrants.length === 0 : null,
  };
  return {
    valid: true as const,
    ready: Object.values(checks).every((x) => x === true),
    checks,
    missingMenu,
    missingGrants,
    migrations: states,
    component: plan.component,
    scope: 'static',
    note: '静态文件与传入权限清单检查。未提供套餐权限时为 null。请另验实际迁移、角色、字段权限和已发布流程。',
  };
}
