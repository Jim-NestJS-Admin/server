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

export class Members1814906215534 implements MigrationInterface {
  async up(runner: QueryRunner) {
    const flag = (name: string, d = '0') => ({
      name,
      type: 'tinyint',
      default: d,
    });
    const create = (
      name: string,
      columns: TableColumnOptions[],
      indices: { name: string; columnNames: string[]; isUnique?: boolean }[],
    ) =>
      runner.createTable(
        new Table({
          name,
          columns: [...base(), ...columns],
          indices: [
            ...indices,
            {
              name: 'idx_' + name + '_org',
              columnNames: ['tenant_id', 'org_id'],
            },
          ],
        }),
      );
    await create(
      'member_account',
      [
        text('nickname', 64),
        text('phone_mask', 32),
        text('source', 40),
        text('locale', 32),
        flag('wechat'),
        flag('enabled', '1'),
        time('last_login'),
        { name: 'epoch', type: 'int', default: '1' },
      ],
      [
        {
          name: 'idx_member_source',
          columnNames: ['tenant_id', 'source', 'created_at', 'id'],
        },
        {
          name: 'idx_member_status',
          columnNames: ['tenant_id', 'enabled', 'created_at', 'id'],
        },
        {
          name: 'idx_member_page',
          columnNames: ['tenant_id', 'deleted_at', 'created_at', 'id'],
        },
      ],
    );
    await create(
      'member_identity',
      [
        id('account_id'),
        text('issuer', 80),
        text('digest', 64),
        { name: 'encrypted', type: 'text' },
      ],
      [
        unique('uk_member_identity', 'issuer', 'digest'),
        unique('uk_member_binding', 'account_id', 'issuer'),
      ],
    );
    await create(
      'member_client',
      [
        text('code', 40),
        text('name', 64),
        text('channel', 12),
        id('site_id', true),
        text('origin', 260),
        flag('signup'),
        text('app_id', 64),
        flag('enabled'),
        { name: 'ciphertext', type: 'text' },
      ],
      [unique('uk_member_client', 'code')],
    );
  }
  async down(runner: QueryRunner) {
    for (const name of ['member_client', 'member_identity', 'member_account'])
      await runner.dropTable(name);
  }
}
