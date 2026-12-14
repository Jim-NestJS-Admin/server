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

export class CmsContent1814906215532 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.createTable(
      new Table({
        name: 'cms_content_type',
        columns: [
          ...base(),
          text('code', 48),
          text('name', 96),
          { name: 'form_id', type: 'bigint', unsigned: true, isNullable: true },
          { name: 'enabled', type: 'tinyint' },
        ],
        indices: [
          { name: 'idx_cms_content_type_org', columnNames: ['org_id'] },
          unique('uk_cms_content_type_code', 'code'),
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: 'cms_content',
        columns: [
          ...base(),
          { name: 'site_id', type: 'bigint', unsigned: true },
          { name: 'channel_id', type: 'bigint', unsigned: true },
          { name: 'type_id', type: 'bigint', unsigned: true },
          text('slug', 120),
          { name: 'sort', type: 'int' },
        ],
        indices: [
          { name: 'idx_cms_content_org', columnNames: ['org_id'] },
          unique('uk_cms_content_site_id', 'site_id', 'slug'),
          {
            name: 'idx_cms_content_channel_id',
            columnNames: ['tenant_id', 'channel_id'],
          },
          {
            name: 'idx_cms_content_type_id',
            columnNames: ['tenant_id', 'type_id'],
          },
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: 'cms_content_i18n',
        columns: [
          ...base(),
          { name: 'content_id', type: 'bigint', unsigned: true },
          { name: 'site_id', type: 'bigint', unsigned: true },
          text('locale', 64),
          text('title', 180),
          text('summary', 600),
          { name: 'body', type: 'longtext' },
          { name: 'seo', type: 'json' },
          { name: 'extra', type: 'json' },
          { name: 'media_ids', type: 'json' },
          text('translate_status', 20),
          text('status', 16),
          {
            name: 'publish_at',
            type: 'datetime',
            precision: 3,
            isNullable: true,
          },
          {
            name: 'review_id',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
          { name: 'live_id', type: 'bigint', unsigned: true, isNullable: true },
          { name: 'draft_id', type: 'bigint', unsigned: true },
        ],
        indices: [
          { name: 'idx_cms_content_i18n_org', columnNames: ['org_id'] },
          unique('uk_cms_content_i18n_content_id', 'content_id', 'locale'),
          {
            name: 'idx_cms_content_i18n_site_id',
            columnNames: ['tenant_id', 'site_id', 'locale'],
          },
          {
            name: 'idx_cms_content_i18n_status',
            columnNames: ['tenant_id', 'status', 'publish_at'],
          },
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: 'cms_content_version',
        columns: [
          ...base(),
          { name: 'content_id', type: 'bigint', unsigned: true },
          text('locale', 64),
          { name: 'snapshot', type: 'json' },
        ],
        indices: [
          { name: 'idx_cms_content_version_org', columnNames: ['org_id'] },
          {
            name: 'idx_cms_content_version_content_id',
            columnNames: ['tenant_id', 'content_id', 'locale'],
          },
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: 'cms_media',
        columns: [
          ...base(),
          { name: 'site_id', type: 'bigint', unsigned: true },
          { name: 'file_id', type: 'bigint', unsigned: true },
          text('name', 160),
          text('mime', 64),
          { name: 'bytes', type: 'int' },
          text('folder', 100),
          { name: 'alt', type: 'json' },
        ],
        indices: [
          { name: 'idx_cms_media_org', columnNames: ['org_id'] },
          unique('uk_cms_media_site_id', 'site_id', 'file_id'),
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: 'cms_delivery',
        columns: [
          ...base(),
          { name: 'site_id', type: 'bigint', unsigned: true },
          {
            name: 'workflow_id',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
          text('key_hash', 64),
          text('webhook', 512),
        ],
        indices: [
          { name: 'idx_cms_delivery_org', columnNames: ['org_id'] },
          unique('uk_cms_delivery_site_id', 'site_id'),
        ],
      }),
    );
    await runner.createTable(
      new Table({
        name: 'cms_event',
        columns: [
          ...base(),
          { name: 'site_id', type: 'bigint', unsigned: true },
          text('slug', 120),
          text('locale', 64),
          text('action', 16),
          { name: 'next_at', type: 'datetime', precision: 3, isNullable: true },
          { name: 'attempts', type: 'int' },
        ],
        indices: [
          { name: 'idx_cms_event_org', columnNames: ['org_id'] },
          {
            name: 'idx_cms_event_next_at',
            columnNames: ['tenant_id', 'next_at'],
          },
        ],
      }),
    );
  }
  async down(runner: QueryRunner) {
    for (const table of [
      'cms_event',
      'cms_delivery',
      'cms_media',
      'cms_content_version',
      'cms_content_i18n',
      'cms_content',
      'cms_content_type',
    ])
      await runner.dropTable(table);
  }
}
