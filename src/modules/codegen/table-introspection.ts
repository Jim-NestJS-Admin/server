import { Injectable } from '@nestjs/common';

import { DataSource } from 'typeorm';

import { crudErrors } from '../../core/crud/crud.errors.js';

import {
  mapColumnType,
  toCamel,
  type CodegenConfig,
  type CodegenField,
} from './codegen.types.js';

/** 框架基类自带的列：导入表时不生成字段 */
const BASE_COLUMNS = new Set([
  'id',
  'tenant_id',
  'org_id',
  'created_by',
  'updated_by',
  'created_at',
  'updated_at',
  'deleted_at',
  'version',
  'active_guard',
  'delete_batch',
]);

@Injectable()
export class TableIntrospection {
  constructor(private readonly dataSource: DataSource) {}
  async tables(used: ReadonlySet<string>) {
    const rows: { table: string; comment: string; fieldCount: number }[] =
      await this.dataSource.query(
        'SELECT TABLE_NAME AS `table`, TABLE_COMMENT AS comment, (SELECT COUNT(*) FROM information_schema.COLUMNS c WHERE c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME) AS fieldCount FROM information_schema.TABLES t WHERE TABLE_SCHEMA = DATABASE() AND TABLE_TYPE = ? ORDER BY TABLE_NAME',
        ['BASE TABLE'],
      );
    return rows
      .filter((r) => !used.has(r.table) && this.importableTable(r.table))
      .map((r) => ({ ...r, fieldCount: Number(r.fieldCount) }));
  }

  private importableTable(table: string) {
    const frameworkTables = new Set([
      'migrations',
      'typeorm_metadata',
      'file_asset',
    ]);
    return !table.startsWith('sys_') && !frameworkTables.has(table);
  }

  async columns(table: string): Promise<CodegenField[]> {
    if (!/^[a-z][a-z0-9_]{0,62}$/.test(table) || !this.importableTable(table))
      throw crudErrors.badRequest('表名格式不对');
    const cols: {
      name: string;
      dataType: string;
      columnType: string;
      nullable: string;
      length: number | null;
      comment: string;
      key: string;
      precision: number | null;
      scale: number | null;
      defaultValue: string | number | null;
    }[] = await this.dataSource.query(
      'SELECT COLUMN_NAME AS name, DATA_TYPE AS dataType, COLUMN_TYPE AS columnType, IS_NULLABLE AS nullable, CHARACTER_MAXIMUM_LENGTH AS length, COLUMN_COMMENT AS comment, COLUMN_KEY AS `key`, NUMERIC_PRECISION AS `precision`, NUMERIC_SCALE AS scale, COLUMN_DEFAULT AS defaultValue FROM information_schema.COLUMNS WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION',
      [table],
    );
    if (!cols.length) throw crudErrors.notFound();
    return cols
      .filter((c) => !BASE_COLUMNS.has(c.name))
      .map((c) => {
        const type =
          c.dataType.toLowerCase() === 'bigint'
            ? 'reference'
            : mapColumnType(c.dataType, c.columnType);
        return {
          name: toCamel(c.name),
          column: c.name,
          label: (c.comment || c.name).slice(0, 30),
          type,
          length: type === 'string' && c.length ? Number(c.length) : undefined,
          ...(type === 'decimal'
            ? {
                precision: Number(c.precision ?? 14),
                scale: Number(c.scale ?? 4),
              }
            : {}),
          ...(c.defaultValue !== null &&
          c.defaultValue !== undefined &&
          !['text', 'json'].includes(type) &&
          !String(c.defaultValue).toUpperCase().includes('CURRENT_TIMESTAMP')
            ? {
                defaultValue:
                  type === 'boolean'
                    ? String(c.defaultValue).replace(/^'|'$/g, '') === '1'
                    : type === 'int'
                      ? Number(c.defaultValue)
                      : String(c.defaultValue).replace(/^'(.*)'$/, '$1'),
              }
            : {}),
          comment: c.comment,
          nullable: c.nullable === 'YES',
          list: type !== 'json',
          query: null,
          form: true,
          required: c.nullable !== 'YES',
          unique: c.key === 'UNI',
          component:
            type === 'boolean'
              ? 'switch'
              : type === 'int' || type === 'decimal' || type === 'money'
                ? 'number'
                : type === 'date' || type === 'datetime'
                  ? 'date'
                  : 'input',
        } satisfies CodegenField;
      });
  }

  /** 按表结构生成一份初始配置（不保存，前端改完再 save） */
  async importTable(table: string): Promise<CodegenConfig> {
    const fields = await this.columns(table);
    const [module, ...rest] = table.split('_');
    const business = rest.join('_') || module;
    return {
      module,
      business,
      label: (await this.tableTitle(table)) || business,
      permPrefix: `${module}:${business.replace(/_/g, '-')}`,
      table,
      template: 'single',
      options: {
        deleteMode: 'soft',
        formMode: 'dialog',
        export: true,
        import: false,
        dataScope: false,
      },
      fields,
    };
  }

  private async tableTitle(table: string): Promise<string> {
    const rows: { comment: string }[] = await this.dataSource.query(
      'SELECT TABLE_COMMENT AS comment FROM information_schema.TABLES WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ?',
      [table],
    );
    return (rows[0]?.comment ?? '').slice(0, 30);
  }
}
