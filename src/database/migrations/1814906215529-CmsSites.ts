import {
  Table,
  type MigrationInterface,
  type QueryRunner,
  type TableColumnOptions,
} from 'typeorm';

const id = (name: string, isNullable = false): TableColumnOptions => ({
  name,
  type: 'bigint',
  unsigned: true,
  isNullable,
});
const text = (name: string, length: number): TableColumnOptions => ({
  name,
  type: 'varchar',
  length: String(length),
});
const time = (name: string, isNullable = false): TableColumnOptions => ({
  name,
  type: 'datetime',
  precision: 3,
  isNullable,
});
const base = (): TableColumnOptions[] => [
  {
    ...id('id'),
    isPrimary: true,
    isGenerated: true,
    generationStrategy: 'increment',
  },
  { ...id('tenant_id'), default: '1' },
  id('org_id', true),
  id('created_by', true),
  id('updated_by', true),
  { ...time('created_at'), default: 'CURRENT_TIMESTAMP(3)' },
  {
    ...time('updated_at'),
    default: 'CURRENT_TIMESTAMP(3)',
    onUpdate: 'CURRENT_TIMESTAMP(3)',
  },
  { name: 'version', type: 'int', unsigned: true, default: '1' },
  time('deleted_at', true),
  { name: 'delete_batch', type: 'char', length: '36', isNullable: true },
  {
    name: 'active_guard',
    type: 'tinyint',
    isNullable: true,
    generatedType: 'STORED',
    asExpression: 'IF(`deleted_at` IS NULL, 1, NULL)',
  },
];
const unique = (name: string, ...fields: string[]) => ({
  name,
  columnNames: ['tenant_id', ...fields, 'active_guard'],
  isUnique: true,
});

export class CmsSites1814906215529 implements MigrationInterface {
  async up(runner: QueryRunner) {
    const create = (name: string, columns: TableColumnOptions[]) =>
      runner.createTable(
        new Table({
          name,
          columns: [...base(), ...columns],
          indices: [
            unique('uk_' + name + '_code', 'code'),
            { name: 'idx_' + name + '_tenant', columnNames: ['tenant_id'] },
            { name: 'idx_' + name + '_org', columnNames: ['org_id'] },
          ],
        }),
        true,
      );
    await create('cms_locale', [
      text('code', 64),
      text('name', 100),
      { ...text('fallback', 64), isNullable: true },
    ]);
    await create('cms_site', [
      text('code', 32),
      text('name', 100),
      { name: 'domains', type: 'json' },
      { name: 'locales', type: 'json' },
      text('default_locale', 64),
      text('timezone', 64),
    ]);
  }
  async down(runner: QueryRunner) {
    await runner.dropTable('cms_site', true);
    await runner.dropTable('cms_locale', true);
  }
}
