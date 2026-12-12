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

export class TaskCenter1814906215528 implements MigrationInterface {
  async up(runner: QueryRunner) {
    const int = (name: string, def?: number) => ({
      name,
      type: 'int',
      default: def?.toString(),
    });
    const index = (name: string, ...fields: string[]) => ({
      name,
      columnNames: ['tenant_id', ...fields],
    });
    const create = (
      name: string,
      columns: TableColumnOptions[],
      indices: ReturnType<typeof index>[],
    ) =>
      runner.createTable(
        new Table({
          name,
          columns: [...base(), ...columns],
          indices: [
            ...indices,
            { name: 'idx_' + name + '_tenant', columnNames: ['tenant_id'] },
            { name: 'idx_' + name + '_org', columnNames: ['org_id'] },
          ],
        }),
        true,
      );
    await create(
      'task_plan',
      [
        text('name', 64),
        text('kind', 48),
        text('summary', 400),
        text('zone', 70),
        time('next_at', true),
        { ...text('last_state', 16), isNullable: true },
        { name: 'enabled', type: 'tinyint' },
        { ...text('singleton', 48), isNullable: true },
        { name: 'options', type: 'json' },
        int('fired', 0),
        int('revision', 1),
        id('owner', true),
      ],
      [
        unique('uk_task_kind', 'singleton'),
        index('idx_task_due', 'enabled', 'next_at'),
      ],
    );
    await create(
      'task_run',
      [
        text('name', 64),
        id('plan_id'),
        text('trigger', 16),
        time('scheduled_at'),
        time('finished_at', true),
        text('status', 16),
        int('attempts', 0),
        { ...text('detail', 160), default: "''" },
        time('ready_at'),
        int('revision'),
      ],
      [
        index('idx_run_queue', 'status', 'ready_at'),
        index('idx_run_plan', 'plan_id', 'status'),
      ],
    );
    await create(
      'sys_realtime',
      [text('key', 24), { name: 'config', type: 'json' }],
      [unique('uk_realtime_setting', 'key')],
    );
  }
  async down(runner: QueryRunner) {
    for (const name of ['sys_realtime', 'task_run', 'task_plan'])
      await runner.dropTable(name, true);
  }
}
