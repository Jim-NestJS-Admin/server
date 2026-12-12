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

export class FileStorage1814906215530 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.createTable(
      new Table({
        name: 'file_storage',
        columns: [
          ...base(),
          { name: 'revision', type: 'int', unsigned: true },
          text('provider', 8),
          text('region', 64),
          text('bucket', 64),
          { name: 'secret_cipher', type: 'text', isNullable: true },
        ],
        indices: [
          unique('uk_file_storage_revision', 'revision'),
          { name: 'idx_file_storage_tenant', columnNames: ['tenant_id'] },
          { name: 'idx_file_storage_org', columnNames: ['org_id'] },
        ],
      }),
      true,
    );
  }
  async down(runner: QueryRunner) {
    if (await runner.hasTable('file_storage')) {
      if ((await runner.query('SELECT 1 FROM file_storage LIMIT 1')).length)
        throw new Error('存在存储配置，回滚会使云文件不可读');
      await runner.dropTable('file_storage');
    }
  }
}
