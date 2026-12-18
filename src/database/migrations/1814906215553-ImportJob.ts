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
export class ImportJob1814906215553 implements MigrationInterface {
  async up(q: QueryRunner) {
    if (await q.hasTable('task_import')) return;
    await q.createTable(
      new Table({
        name: 'task_import',
        columns: [
          ...base(),
          text('resource', 128),
          text('digest', 64),
          text('state', 16),
          { name: 'total', type: 'int', unsigned: true },
          { name: 'cursor', type: 'int', unsigned: true, default: '0' },
          { name: 'payload', type: 'json', isNullable: true },
          { name: 'issues', type: 'json' },
        ],
        indices: [
          {
            name: 'uq_task_import_digest',
            columnNames: ['tenant_id', 'digest'],
            isUnique: true,
          },
          {
            name: 'ix_task_import_pending',
            columnNames: ['tenant_id', 'state', 'id'],
          },
        ],
      }),
    );
  }
  async down(q: QueryRunner) {
    await q.dropTable('task_import', true);
  }
}
