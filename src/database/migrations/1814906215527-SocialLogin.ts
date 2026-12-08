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

export class SocialLogin1814906215527 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.createTable(
      new Table({
        name: 'sys_social_login_app',
        columns: [
          ...base(),
          text('platform', 16),
          text('company_id', 100),
          text('client_id', 100),
          text('origin', 255),
          { name: 'enabled', type: 'tinyint', default: '0' },
          { name: 'secret_cipher', type: 'text' },
        ],
        indices: [unique('uk_social_login_platform', 'platform')],
      }),
      true,
    );
    await runner.createTable(
      new Table({
        name: 'sys_social_login_link',
        columns: [
          ...base(),
          id('app_id'),
          id('user_id'),
          { ...text('external_id', 150), collation: 'utf8mb4_bin' },
        ],
        indices: [
          unique('uk_social_login_identity', 'app_id', 'external_id'),
          unique('uk_social_login_employee', 'app_id', 'user_id'),
        ],
      }),
      true,
    );
  }

  async down(runner: QueryRunner) {
    await runner.dropTable('sys_social_login_link', true);
    await runner.dropTable('sys_social_login_app', true);
  }
}
