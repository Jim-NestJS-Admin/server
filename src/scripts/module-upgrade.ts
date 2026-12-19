import { createHash } from 'node:crypto';
import { z } from 'zod';
import { migrationClass } from '../core/plugin-contract.js';
import { stableStringify } from '../core/swagger/swagger.js';
import {
  validateSpec,
  specToConfig,
  type ModuleSpec,
  type SpecField,
} from '../modules/codegen/module-spec.js';

import { tableDefinition } from '../modules/codegen/table-definition.js';

// 仅比较本次新增列。actual 来自隔离库元数据，null 表示列尚不存在。
const observation = z
  .object({
    migration: z.string().min(1).max(255),
    table: z.string().min(1).max(64),
    column: z.string().min(1).max(64),
    actual: z
      .object({ type: z.string().min(1).max(80), nullable: z.boolean() })
      .strict()
      .nullable(),
  })
  .strict();

function inspectColumns(
  spec: ModuleSpec,
  additions: string[],
  registered: string[],
  applied: string[],
  rows: z.infer<typeof observation>[],
  conflicts: string[],
) {
  const config = specToConfig(spec);
  const observed = new Set<string>();
  const byTable = [config, ...(config.children ?? [])];
  for (const row of rows) {
    const table = byTable.find((t) => t.table === row.table);
    const field = table?.fields.find((f) => f.column === row.column);
    const key = row.table + '.' + row.column;
    const index = registered.indexOf(row.migration);
    const stem = row.table.replace(/(^|_)([a-z0-9])/g, (_m, _p, c: string) =>
      c.toUpperCase(),
    );
    if (index < 0) conflicts.push('audit:registration');
    if (
      !table ||
      !field ||
      observed.has(key) ||
      !additions.includes('add:' + row.table + '.' + field.name) ||
      index < 0 ||
      !row.migration.slice(14).startsWith('Update' + stem + '-')
    ) {
      conflicts.push('schema:evidence');
      continue;
    }
    observed.add(key);
    const done = applied.includes(migrationClass(row.migration));
    if (!row.actual) {
      if (done) conflicts.push('schema:missing:' + key);
      continue;
    }
    if (!done) conflicts.push('schema:unrecorded:' + key);
    const col = tableDefinition(
      { ...table, options: config.options },
      'foreignKey' in table ? table.foreignKey : undefined,
      table === config ? config.tree?.parentField : undefined,
    ).columns!.find((c) => c.name === row.column)!;
    const type =
      col.type === 'boolean'
        ? 'tinyint(1)'
        : String(col.type) +
          (col.length
            ? '(' + col.length + ')'
            : col.precision != null
              ? '(' +
                col.precision +
                (col.scale != null ? ',' + col.scale : '') +
                ')'
              : '') +
          (col.unsigned ? ' unsigned' : '');
    if (
      row.actual.type.toLowerCase() !== type ||
      row.actual.nullable !== !!col.isNullable
    )
      conflicts.push('schema:mismatch:' + key);
  }
  if (observed.size !== additions.length) conflicts.push('schema:incomplete');
}

const indexObservation = observation.extend({
  actual: z
    .object({
      unique: z.boolean(),
      columns: z.array(z.string().min(1).max(64)).max(16),
    })
    .strict()
    .nullable(),
});

function inspectIndexes(
  expected: Map<string, boolean>,
  registered: string[],
  applied: string[],
  rows: z.infer<typeof indexObservation>[],
  conflicts: string[],
) {
  const seen = new Set<string>();
  for (const row of rows) {
    const key = row.table + '.' + row.column;
    const stem = row.table.replace(/(^|_)([a-z0-9])/g, (_m, _p, c: string) =>
      c.toUpperCase(),
    );
    const create = expected.get(key);
    if (
      create === undefined ||
      seen.has(key) ||
      !registered.includes(row.migration) ||
      !row.migration.slice(14).startsWith('Update' + stem + '-')
    ) {
      conflicts.push('schema:index_evidence');
      continue;
    }
    seen.add(key);
    const present = applied.includes(migrationClass(row.migration)) === create;
    if (
      present !== !!row.actual ||
      (row.actual &&
        (!row.actual.unique ||
          JSON.stringify(row.actual.columns) !==
            JSON.stringify(['tenant_id', row.column, 'active_guard'])))
    )
      conflicts.push('schema:index:' + key);
  }
  if (seen.size !== expected.size) conflicts.push('schema:index_incomplete');
}

const release = z
  .string()
  .regex(/^(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})\.(0|[1-9]\d{0,8})$/);
export const upgradeInput = z
  .object({
    versions: z.object({ from: release, to: release }).strict().optional(),
    before: z.record(z.string(), z.unknown()),
    after: z.record(z.string(), z.unknown()),
    preview: z
      .object({
        spec: z.unknown(),
        fingerprint: z.string().min(1).max(256).optional(),
        files: z
          .array(
            z.object({
              key: z.string().min(1).max(512),
              action: z.enum([
                'skip-modified',
                'unchanged',
                'create',
                'overwrite',
              ]),
            }),
          )
          .min(1),
      })
      .optional(),
    audit: z
      .object({
        component: z.string(),
        checks: z.object({
          migrations: z.boolean(),
          package: z.boolean().nullable(),
        }),
      })
      .optional(),
    history: z
      .object({
        registered: z
          .array(
            z
              .string()
              .regex(
                /^\d{13}-(?:Create[A-Za-z0-9]+|Update[A-Za-z0-9]+-[0-9a-f]{10})\.ts$/,
              ),
          )
          .max(500),
        observed: z.array(observation).max(500).optional(),
        indexes: z.array(indexObservation).max(500).optional(),
        applied: z
          .array(z.string().regex(/^(?:Create|Update)[A-Za-z0-9]+\d{13}$/))
          .max(500),
      })
      .strict()
      .optional(),
    check: z.boolean().optional(),
  })
  .strict();

/** 只读比较。文件状态取自现有生成器预览，绝不签发写令牌或执行迁移。 */
export function planUpgrade(input: unknown) {
  const { before, after, preview, check, versions, history, audit } =
    upgradeInput.parse(input);
  for (const spec of [before, after]) {
    if (validateSpec(spec).length) throw Error('请先校验新旧规格');
  }
  const from = before as unknown as ModuleSpec,
    to = after as unknown as ModuleSpec;
  const conflicts: string[] = [],
    changes: string[] = [],
    migrations: string[] = [];
  const same = (a: unknown, b: unknown) =>
    stableStringify(a) === stableStringify(b);
  for (const key of [
    'moduleName',
    'businessName',
    'tableName',
    'permissionPrefix',
    'template',
    'tree',
    'options',
  ] as const) {
    if (!same(from[key], to[key])) conflicts.push('review:' + key);
  }
  if (from.title !== to.title) changes.push('title');
  const indexes = new Map<string, boolean>();
  let changedColumn = false;
  const compare = (table: string, old: SpecField[], next: SpecField[]) => {
    const map = new Map(next.map((f) => [f.property, f]));
    for (const prev of old) {
      const key = table + '.' + prev.property;
      const updated = map.get(prev.property);
      if (!updated) {
        changedColumn = true;
        if (prev.unique) indexes.set(table + '.' + prev.column, false);
        conflicts.push('removed:' + key);
        continue;
      }
      map.delete(prev.property);
      if (!same(prev, updated)) {
        const indexChanged = !!prev.unique !== !!updated.unique;
        if (indexChanged)
          indexes.set(table + '.' + updated.column, !!updated.unique);
        const otherChange = !same(
          Object.assign({}, prev, {
            label: updated.label,
            comment: updated.comment,
            unique: updated.unique,
          }),
          updated,
        );
        if (otherChange) changedColumn = true;
        if (indexChanged || otherChange) conflicts.push('review:' + key);
        else changes.push('label:' + key);
      }
    }
    for (const f of map.values()) {
      const key = table + '.' + f.property;
      migrations.push('add:' + key);
      if (f.unique) indexes.set(table + '.' + f.column, true);
      if (f.unique || f.codeCharset || (!f.nullable && f.defaultValue == null))
        conflicts.push('backfill:' + key);
    }
    if (
      !same(
        old.map((f) => f.property),
        next.filter((f) => !map.has(f.property)).map((f) => f.property),
      )
    )
      changes.push('order:' + table);
  };
  compare(from.tableName, from.fields, to.fields);
  const children = new Map(to.children?.map((c) => [c.tableName, c]));
  if (
    !same(
      from.children?.map((c) => c.tableName),
      to.children?.map((c) => c.tableName),
    )
  )
    conflicts.push('review:children');
  for (const c of from.children ?? []) {
    const current = children.get(c.tableName);
    if (!current) continue;
    if (current.foreignKey !== c.foreignKey)
      conflicts.push('foreignKey:' + c.tableName);
    if (current.title !== c.title) changes.push('title:' + c.tableName);
    compare(c.tableName, c.fields, current.fields);
  }
  if (preview && !same(preview.spec, to)) throw Error('预览与目标规格不符');
  for (const f of preview?.files ?? []) {
    if (f.action === 'skip-modified') conflicts.push('modified:' + f.key);
    else if (f.action !== 'unchanged') changes.push(f.action + ':' + f.key);
  }
  if (
    preview &&
    new Set(preview.files.map((f) => f.key)).size !== preview.files.length
  )
    throw Error('预览文件重复');
  const pending = preview?.files.filter((f) => f.action !== 'unchanged').length;
  if (check && pending !== 0) conflicts.push('require_clean_preview');
  const minimumBump = conflicts.some((c) =>
    /^(review:|removed:|foreignKey:|backfill:)/.test(c),
  )
    ? 'major'
    : migrations.length
      ? 'minor'
      : 'patch';
  if (versions) {
    const prev = versions.from.split('.').map(Number),
      next = versions.to.split('.').map(Number);
    const i = prev.findIndex((n, j) => n !== next[j]);
    if (i === -1 || next[i] < prev[i]) conflicts.push('version:non_increasing');
    else if (i > ['major', 'minor', 'patch'].indexOf(minimumBump))
      conflicts.push('version:' + minimumBump);
  }
  // 仅核对调用方提供的本模块清单，离线规划不查询、登记或修改数据库。
  let remaining: string[] | undefined;
  if (history) {
    const { registered, applied } = history;
    const tables = [
      to.tableName,
      ...(to.children ?? []).map((c) => c.tableName),
    ].map((t) =>
      t.replace(/(^|_)([a-z0-9])/g, (_m, _p, c: string) => c.toUpperCase()),
    );
    const names = registered.map(migrationClass);
    const stems = registered.map((f) => f.slice(14, -3).split('-')[0]);
    if (
      tables.some((name, i) => stems[i] !== 'Create' + name) ||
      stems
        .slice(tables.length)
        .some((s) => !tables.some((name) => s === 'Update' + name))
    )
      conflicts.push('history:tables');
    if (
      registered.some(
        (f, i) => i > 0 && f.slice(0, 13) <= registered[i - 1].slice(0, 13),
      )
    )
      conflicts.push('history:order');
    if (applied.some((name, i) => names[i] !== name))
      conflicts.push('history:diverged');
    remaining = registered.slice(applied.length);
    if (check && remaining.length) conflicts.push('history:pending');
  }
  const issues: string[] = [];
  if (audit && audit.component !== to.moduleName + '/' + to.businessName)
    throw Error('审计与目标模块不符');
  if (audit?.checks.package !== true)
    issues.push(
      audit?.checks.package === false ? 'grants_missing' : 'grants_unknown',
    );
  if (audit?.checks.package === false) conflicts.push('audit:grants');
  if (audit?.checks.migrations === false || history?.registered.length === 0)
    conflicts.push('audit:registration');
  const beforeColumns = conflicts.length;
  if (history?.observed)
    inspectColumns(
      to,
      migrations,
      history.registered,
      history.applied,
      history.observed,
      conflicts,
    );
  const columnConflict =
    changedColumn ||
    conflicts.slice(beforeColumns).some((c) => c !== 'schema:incomplete');
  const columns = columnConflict
    ? 'conflict'
    : !migrations.length
      ? 'not_applicable'
      : history?.observed?.length === migrations.length
        ? 'verified'
        : 'missing';
  const beforeIndexes = conflicts.length;
  if (history?.indexes)
    inspectIndexes(
      indexes,
      history.registered,
      history.applied,
      history.indexes,
      conflicts,
    );
  const indexState = conflicts
    .slice(beforeIndexes)
    .some((c) => c !== 'schema:index_incomplete')
    ? 'conflict'
    : !indexes.size
      ? 'not_applicable'
      : history?.indexes?.length === indexes.size
        ? 'verified'
        : 'missing';
  if (!history) issues.push('history_unknown');
  if (columns === 'missing' || indexState === 'missing')
    issues.push('schema_unknown');
  if (
    conflicts.some((c) => c === 'audit:registration' || c === 'history:tables')
  )
    issues.push('registration');
  if (conflicts.some((c) => ['history:order', 'history:diverged'].includes(c)))
    issues.push('diverged');
  if (conflicts.some((c) => c.startsWith('schema:'))) issues.push('schema');
  if (remaining?.length) issues.push('pending');
  if (conflicts.length) issues.push('blocked');
  const valid = !conflicts.length;
  return {
    valid,
    minimumBump,
    diagnostics: {
      version: 3,
      scope: 'offline',
      target: createHash('sha256').update(stableStringify(after)).digest('hex'),
      preview: preview?.fingerprint
        ? createHash('sha256')
            .update(stableStringify(preview.fingerprint))
            .digest('hex')
        : null,
      evidence: {
        history: !!history,
        audit: !!audit,
        columns,
        indexes: indexState,
      },
      module: to.moduleName + '/' + to.businessName,
      issues,
    },
    versions,
    rollback:
      migrations.length || minimumBump === 'major'
        ? 'review_schema_first'
        : 'review_source',
    scope: preview ? 'preview' : 'spec',
    changes,
    migrations,
    conflicts,
    digest: createHash('sha256')
      .update(
        stableStringify({
          before,
          after,
          ...(versions ? { versions } : {}),
          files: preview?.files,
          previewFingerprint: preview?.fingerprint,
          ...(history ? { history } : {}),
          ...(audit ? { audit } : {}),
        }),
      )
      .digest('hex'),
    converged: valid && pending === 0 && !remaining?.length,
    ...(remaining ? { remainingMigrations: remaining } : {}),
    databaseChanged: false,
    ...(migrations.length
      ? {
          migrationOrder:
            preview?.files
              .filter((f) =>
                /^server:src\/database\/migrations\/\d{13}-/.test(f.key),
              )
              .map((f) => f.key)
              .sort() ?? [],
          compatibility: {
            labels: migrations.map((change) => change.slice(4)),
            sourceRollback: 'verify_previous_code_with_current_schema',
            dataRecovery: 'backup_and_verify_restore_before_down',
            verification: [
              'old_rows',
              'old_snapshots',
              'zh',
              'en',
              'repeat_preview',
            ],
          },
        }
      : {}),
    next:
      valid && pending === 0
        ? remaining?.length
          ? [
              'review_migration_order',
              'backup_before_migration',
              'verify_migration',
            ]
          : ['audit_module', 'run_checks', 'browser']
        : valid
          ? [
              'preview_spec',
              'review_diff',
              'write_spec',
              ...(migrations.length
                ? [
                    'review_migration_order',
                    'sync_modules',
                    'backup_before_migration',
                    'verify_migration',
                  ]
                : []),
              'preview_spec',
              'audit_module',
              'run_checks',
              'browser',
            ]
          : ['resolve_conflicts', 'preview_spec'],
  };
}
