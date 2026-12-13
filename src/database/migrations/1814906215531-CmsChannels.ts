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

export class CmsChannels1814906215531 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.createTable(
      new Table({
        name: 'cms_channel',
        columns: [
          ...base(),
          text('name', 100),
          id('site_id'),
          id('parent_id', true),
          text('type', 16),
          text('slug', 100),
          { ...text('link_url', 2048), isNullable: true },
          { name: 'sort', type: 'int', default: '0' },
        ],
        indices: [
          unique('uk_cms_channel_slug', 'site_id', 'slug'),
          {
            name: 'idx_cms_channel_tree',
            columnNames: ['tenant_id', 'site_id', 'deleted_at', 'sort', 'id'],
          },
          {
            name: 'idx_cms_channel_parent',
            columnNames: ['tenant_id', 'parent_id', 'deleted_at'],
          },
          { name: 'idx_cms_channel_org', columnNames: ['org_id'] },
        ],
      }),
      true,
    );
  }
  async down(runner: QueryRunner) {
    await runner.dropTable('cms_channel', true);
  }
}
