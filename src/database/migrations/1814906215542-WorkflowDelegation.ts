import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';
export class WorkflowDelegation1814906215542 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.createTable(
      new Table({
        name: 'wf_delegation',
        columns: [
          {
            name: 'id',
            type: 'bigint',
            unsigned: true,
            isPrimary: true,
            isGenerated: true,
            generationStrategy: 'increment',
          },
          { name: 'tenant_id', type: 'bigint', unsigned: true, default: '1' },
          { name: 'org_id', type: 'bigint', unsigned: true, isNullable: true },
          {
            name: 'created_by',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
          {
            name: 'updated_by',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
          {
            name: 'created_at',
            type: 'datetime',
            precision: 3,
            default: 'CURRENT_TIMESTAMP(3)',
          },
          {
            name: 'updated_at',
            type: 'datetime',
            precision: 3,
            default: 'CURRENT_TIMESTAMP(3)',
            onUpdate: 'CURRENT_TIMESTAMP(3)',
          },
          { name: 'version', type: 'int', unsigned: true, default: '1' },
          {
            name: 'deleted_at',
            type: 'datetime',
            precision: 3,
            isNullable: true,
          },
          {
            name: 'delete_batch',
            type: 'char',
            length: '36',
            isNullable: true,
          },
          {
            name: 'active_guard',
            type: 'tinyint',
            isNullable: true,
            generatedType: 'STORED',
            asExpression: 'IF(`deleted_at` IS NULL, 1, NULL)',
          },

          { name: 'owner_id', type: 'bigint', unsigned: true },
          { name: 'org_key', type: 'bigint', unsigned: true },
          {
            name: 'delegate_id',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
          {
            name: 'starts_at',
            type: 'datetime',
            precision: 3,
            isNullable: true,
          },
          { name: 'ends_at', type: 'datetime', precision: 3, isNullable: true },
        ],
        indices: [
          {
            name: 'uk_wf_delegation_owner',
            columnNames: ['tenant_id', 'owner_id', 'org_key', 'active_guard'],
            isUnique: true,
          },
        ],
      }),
    );
  }
  async down(runner: QueryRunner) {
    if (
      ((await runner.query('SELECT 1 FROM wf_delegation LIMIT 1')) as unknown[])
        .length
    )
      throw new Error('已有委托记录，拒绝回退');
    await runner.dropTable('wf_delegation');
  }
}
