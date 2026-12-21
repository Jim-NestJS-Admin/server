import {
  Table,
  TableColumn,
  TableIndex,
  type DataSource,
  type TableColumnOptions,
  type TableIndexOptions,
} from 'typeorm';
import { createHash } from 'node:crypto';
import { crudErrors } from '../../core/crud/crud.errors.js';
import type { CodegenConfig } from './codegen.types.js';
import { tableDefinition } from './table-definition.js';
import { pascal, type GeneratedFile } from './render-server.js';

type Action =
  | { kind: 'addColumn'; column: TableColumnOptions }
  | { kind: 'changeColumn'; before: TableColumn; after: TableColumn }
  | { kind: 'createIndex' | 'dropIndex'; index: TableIndexOptions };
export interface TableMigrationPlan {
  table: string;
  existing: boolean;
  snapshot: unknown;
  sql: string[];
  file?: GeneratedFile;
}
const hash = (value: unknown) =>
  createHash('sha256').update(JSON.stringify(value)).digest('hex');
const equivalent = (a: TableIndex, b: TableIndex) =>
  a.isUnique === b.isUnique &&
  a.columnNames.join(',') === b.columnNames.join(',');
const normalizedType = (t: string) =>
  t === 'boolean' || t === 'bool' ? 'tinyint' : t === 'integer' ? 'int' : t;

/** 现有字段只接受兼容结构；拒绝通过自动删列/重建列改变类型，避免丢失导入表的数据。 */
function compatible(actual: TableColumn, wanted: TableColumn) {
  return (
    normalizedType(actual.type) === normalizedType(wanted.type) &&
    actual.isNullable === wanted.isNullable &&
    actual.unsigned === wanted.unsigned &&
    actual.isPrimary === wanted.isPrimary &&
    actual.isGenerated === wanted.isGenerated &&
    (!wanted.length || actual.length === wanted.length) &&
    (wanted.precision === undefined ||
      (actual.precision ?? 0) === wanted.precision) &&
    (wanted.scale === undefined || (actual.scale ?? 0) === wanted.scale) &&
    (!wanted.asExpression ||
      (actual.asExpression ?? '').replace(/[\s`()]/g, '').toLowerCase() ===
        wanted.asExpression.replace(/[\s`()]/g, '').toLowerCase())
  );
}

function renderIncremental(
  table: string,
  actions: Action[],
  stamp: number,
  snapshot: unknown,
  prior: string[],
): GeneratedFile | undefined {
  if (!actions.length) return undefined;
  const suffix = hash([snapshot, actions]).slice(0, 10);
  // 同一结构、同一增量复用原文件。未执行的迁移再次预览不能生成第二份。
  const ending = '-Update' + pascal(table) + '-' + suffix + '.ts';
  const match = prior.find((file) => file.endsWith(ending));
  if (match) stamp = Number(match.slice(0, 13));
  if (!Number.isSafeInteger(stamp) || String(stamp).length !== 13)
    throw crudErrors.badRequest('迁移时间戳无效');
  const name = `Update${pascal(table)}${suffix}${stamp}`;
  const quoted = JSON.stringify(table);
  const statement = (action: Action, down: boolean) =>
    action.kind === 'addColumn'
      ? down
        ? `await q.dropColumn(${quoted}, ${JSON.stringify(action.column.name)});`
        : `await q.addColumn(${quoted}, new TableColumn(${JSON.stringify(action.column)}));`
      : action.kind === 'changeColumn'
        ? `await q.changeColumn(${quoted}, new TableColumn(${JSON.stringify(down ? action.after : action.before)}), new TableColumn(${JSON.stringify(down ? action.before : action.after)}));`
        : (action.kind === 'createIndex') !== down
          ? `await q.createIndex(${quoted}, new TableIndex(${JSON.stringify(action.index)}));`
          : `await q.dropIndex(${quoted}, ${JSON.stringify(action.index.name)});`;
  const addedColumns = actions.flatMap((action) =>
    action.kind === 'addColumn' ? [action.column.name] : [],
  );
  // 唯一键按租户和未删除行计算。新增列在 DDL 前还不可引用，按将写入的常量分组。
  const quote = (value: string) => {
    if (!/^[A-Za-z0-9_]{1,64}$/.test(value))
      throw crudErrors.badRequest('索引标识符不受支持');
    return '\u0060' + value + '\u0060';
  };
  const uniqueChecks = actions.flatMap((action) => {
    if (action.kind !== 'createIndex' || !action.index.isUnique) return [];
    const groups: string[] = [],
      filters: string[] = [];
    for (const name of action.index.columnNames ?? []) {
      const added = actions.find(
        (a) => a.kind === 'addColumn' && a.column.name === name,
      );
      if (added?.kind === 'addColumn') {
        if (name === 'active_guard') {
          if (!addedColumns.includes('deleted_at'))
            filters.push('deleted_at IS NULL');
        } else if (
          added.column.default === 'NULL' ||
          (added.column.isNullable && added.column.default == null)
        )
          return [];
        continue;
      }
      groups.push(quote(name));
      filters.push(quote(name) + ' IS NOT NULL');
    }
    const sql =
      'SELECT 1 AS duplicate_found FROM ' +
      quote(table) +
      (filters.length ? ' WHERE ' + filters.join(' AND ') : '') +
      (groups.length ? ' GROUP BY ' + groups.join(', ') : '') +
      ' HAVING COUNT(*) > 1 LIMIT 1';
    return [
      `if ((await q.query(${JSON.stringify(sql)})).length) throw new Error('存量数据违反拟建唯一索引，请先核对重复记录');`,
    ];
  });
  const checks = actions.flatMap((action) => {
    if (action.kind === 'addColumn') return [];
    if (action.kind === 'changeColumn') {
      const c = action.before;
      const shape = [
        c.type,
        c.length,
        c.precision,
        c.scale,
        c.unsigned,
        c.isNullable,
        c.isPrimary,
        c.isGenerated,
        c.default,
        c.comment,
        c.asExpression,
        c.onUpdate,
        c.collation,
        c.charset,
        c.enum,
      ];
      return [
        `{
      const c=table.findColumnByName(${JSON.stringify(c.name)});
      if(!c || JSON.stringify([c.type,c.length,c.precision,c.scale,c.unsigned,c.isNullable,c.isPrimary,c.isGenerated,c.default,c.comment,c.asExpression,c.onUpdate,c.collation,c.charset,c.enum]) !== ${JSON.stringify(JSON.stringify(shape))}) throw new Error('待改列已变化，请先核对迁移记录和备份');
    }`,
      ];
    }
    const name = JSON.stringify(action.index.name);
    const columns = JSON.stringify(JSON.stringify(action.index.columnNames));
    const required =
      action.index.columnNames?.filter(
        (name) => !addedColumns.includes(name),
      ) ?? [];
    return [
      action.kind === 'dropIndex'
        ? `if (!table.indices.some(i=>i.name===${name} && i.isUnique===${action.index.isUnique === true} && JSON.stringify(i.columnNames)===${columns})) throw new Error('待删索引已变化，请先核对迁移记录和备份');`
        : `if (${JSON.stringify(required)}.some(name=>!table.findColumnByName(name))) throw new Error('待建索引依赖列缺失，请核对备份');
    if (table.indices.some(i=>i.name===${name} || (i.isUnique===${action.index.isUnique === true} && JSON.stringify(i.columnNames)===${columns}))) throw new Error('新增索引已存在，请先核对迁移记录和备份');`,
    ];
  });
  const guard = `const table = await q.getTable(${quoted});
    if (!table) throw new Error('导入表不存在，请重新预览迁移');
    for (const name of ${JSON.stringify(addedColumns)}) {
      if (table.findColumnByName(name)) throw new Error('新增列已存在，请先核对迁移记录和备份：' + name);
    }
    ${[...checks, ...uniqueChecks].join('\n    ')}`;
  const imports = [
    ...(actions.some((a) => a.kind === 'addColumn' || a.kind === 'changeColumn')
      ? ['TableColumn']
      : []),
    ...(actions.some((a) => a.kind === 'createIndex' || a.kind === 'dropIndex')
      ? ['TableIndex']
      : []),
  ];
  return {
    project: 'server',
    path: `src/database/migrations/${stamp}-Update${pascal(table)}-${suffix}.ts`,
    content: `// 由代码生成器生成：已有表的增量迁移；保留原表和原数据，回退仅撤销本次变更。
import { ${imports.join(', ')}, type MigrationInterface, type QueryRunner } from 'typeorm';
export class ${name} implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    const lock = ${JSON.stringify('jna:' + hash(table.toLowerCase()).slice(0, 32))};
    const [result] = await q.query("SELECT GET_LOCK(CONCAT(LEFT(DATABASE(), 26), ':', ?), 0) AS acquired", [lock]);
    if (Number(result?.acquired)!==1) throw new Error('本表已有迁移执行中，请等待并复核迁移记录');
    try {
    ${guard}
${actions.map((a) => `    ${statement(a, false)}`).join('\n')}
    } finally {
      await q.query("SELECT RELEASE_LOCK(CONCAT(LEFT(DATABASE(), 26), ':', ?))", [lock]);
    }
  }
  async down(q: QueryRunner): Promise<void> {
${[...actions]
  .reverse()
  .map((a) => `    ${statement(a, true)}`)
  .join('\n')}
  }
}
`,
  };
}

/** QueryRunner 的 SQL 内存模式只构建 SQL；生成、预览和写文件均不会执行迁移。 */
export async function planMigrations(
  ds: DataSource,
  config: CodegenConfig,
  stamp: number,
  files: string[] = [],
  lang: 'zh' | 'en' = 'zh',
): Promise<TableMigrationPlan[]> {
  const definitions = [
    tableDefinition(
      config,
      undefined,
      config.template === 'tree' ? config.tree?.parentField : undefined,
    ),
    ...(config.template === 'master-detail' ? (config.children ?? []) : []).map(
      (ch) =>
        tableDefinition({ table: ch.table, fields: ch.fields }, ch.foreignKey),
    ),
  ];
  const prior = files.filter((f) => /^\d{13}-[\w-]+\.ts$/.test(f));
  const next = prior.reduce(
    (n, file) => Math.max(n, Number(file.slice(0, 13)) + 1),
    stamp + definitions.length,
  );
  const result: TableMigrationPlan[] = [];
  for (let i = 0; i < definitions.length; i++) {
    const definition = definitions[i],
      wanted = new Table(definition),
      runner = ds.createQueryRunner();
    await runner.connect();
    try {
      const current = await runner.getTable(wanted.name);
      const snapshot = current
        ? {
            columns: current.columns.map((c) => ({
              name: c.name,
              type: c.type,
              length: c.length,
              precision: c.precision,
              scale: c.scale,
              isNullable: c.isNullable,
              unsigned: c.unsigned,
              isPrimary: c.isPrimary,
              isGenerated: c.isGenerated,
              default: c.default as unknown,
              asExpression: c.asExpression,
            })),
            indices: current.indices.map((index) => ({
              name: index.name,
              columnNames: index.columnNames,
              isUnique: index.isUnique,
            })),
          }
        : null;
      runner.enableSqlMemory();
      const actions: Action[] = [];
      if (!current) await runner.createTable(wanted);
      else {
        const errors = wanted.columns.flatMap((column) => {
          const actual = current.findColumnByName(column.name);
          return actual && !compatible(actual, column)
            ? [
                {
                  field: `tables.${wanted.name}.${column.name}`,
                  messages: [
                    '已有字段结构与规格不兼容；请先确认独立的数据转换迁移，不自动删除或重建现有字段',
                  ],
                },
              ]
            : [];
        });
        if (current.primaryColumns.some((c) => c.name !== 'id'))
          errors.push({
            field: `tables.${wanted.name}.id`,
            messages: ['已有表主键必须为自增 bigint id，请先确认主键转换方案'],
          });
        if (errors.length)
          throw crudErrors.badRequest('导入表结构不兼容', errors);
        for (const column of wanted.columns)
          if (!current.findColumnByName(column.name)) {
            actions.push({
              kind: 'addColumn',
              column: definition.columns!.find((c) => c.name === column.name)!,
            });
            await runner.addColumn(wanted.name, column);
          }
        for (const column of wanted.columns) {
          const actual = current.findColumnByName(column.name);
          if (!actual) continue;
          const next = actual.clone();
          const normalizeDefault = (value: unknown) =>
            value == null || value === 'NULL'
              ? null
              : /^current_timestamp(?:\(\d*\))?$/i.test(
                    String(value as string | number | boolean),
                  )
                ? String(value as string).toLowerCase()
                : String(value as string | number | boolean).replace(
                    /^'(.*)'$/s,
                    '$1',
                  );
          // 仅修改常量默认值和注释；保留没有在规格中声明的既有默认值。
          if (
            column.default !== undefined &&
            normalizeDefault(column.default) !==
              normalizeDefault(actual.default)
          )
            next.default = column.default;
          if (
            definition.columns!.find((item) => item.name === column.name)
              ?.comment !== undefined &&
            column.comment !== actual.comment
          )
            next.comment = column.comment;
          if (
            next.default !== actual.default ||
            next.comment !== actual.comment
          ) {
            actions.push({ kind: 'changeColumn', before: actual, after: next });
            await runner.changeColumn(wanted.name, actual, next);
          }
        }
        // 原来的单字段唯一索引会阻止软删除后重用值；仅替换规格显式声明的单字段唯一约束。
        for (const field of (i === 0
          ? config.fields
          : config.children![i - 1].fields
        ).filter((f) => f.unique)) {
          for (const index of current.indices.filter(
            (idx) =>
              idx.isUnique &&
              idx.columnNames.length === 1 &&
              idx.columnNames[0] === field.column,
          )) {
            actions.push({
              kind: 'dropIndex',
              index: {
                name: index.name,
                columnNames: index.columnNames,
                isUnique: true,
              },
            });
            if (!/^[A-Za-z0-9_]{1,64}$/.test(index.name ?? ''))
              throw crudErrors.badRequest(
                '已有索引名称不受支持，请先规范索引名称',
              );
            await runner.dropIndex(wanted.name, index.name!);
          }
        }
        for (const index of wanted.indices) {
          if (current.indices.some((existing) => equivalent(existing, index)))
            continue;
          index.name ||= ds.namingStrategy.indexName(
            wanted.name,
            index.columnNames,
          );
          if (current.indices.some((existing) => existing.name === index.name))
            throw crudErrors.badRequest(
              `索引名称冲突：${wanted.name}.${index.name}`,
            );
          actions.push({
            kind: 'createIndex',
            index: {
              name: index.name,
              columnNames: index.columnNames,
              isUnique: index.isUnique,
            },
          });
          await runner.createIndex(wanted.name, index);
        }
      }
      const sql = runner
        .getMemorySql()
        .upQueries.map(
          (query) =>
            query.query +
            (query.parameters?.length
              ? `; -- ${lang === 'en' ? 'Parameters: ' : '参数：'}${JSON.stringify(query.parameters)}`
              : ';'),
        );
      result.push({
        table: wanted.name,
        existing: !!current,
        snapshot,
        sql: sql.length
          ? sql
          : [
              lang === 'en'
                ? `-- ${wanted.name} already matches the requested schema. No changes required.`
                : `-- ${wanted.name} 已存在且结构匹配，无需变更表结构。`,
            ],
        ...(current
          ? {
              file: renderIncremental(
                wanted.name,
                actions,
                next + i,
                snapshot,
                prior,
              ),
            }
          : {}),
      });
    } finally {
      runner.disableSqlMemory();
      await runner.release();
    }
  }
  return result;
}
