import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';

/** 审批节点的独立办理表单，每份待办最多一条记录。 */
export class FormTaskEntry1814906215536 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.createTable(
      new Table({
        name: 'form_task_entry',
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
          { name: 'instance_id', type: 'bigint', unsigned: true },
          { name: 'round', type: 'int', unsigned: true },
          { name: 'task_id', type: 'bigint', unsigned: true },
          { name: 'node_id', type: 'varchar', length: '100' },
          { name: 'actor_index', type: 'int', unsigned: true },
          { name: 'definition_id', type: 'bigint', unsigned: true },
          { name: 'values', type: 'json' },
        ],
        indices: [
          {
            name: 'uk_form_task_entry',
            columnNames: [
              'tenant_id',
              'instance_id',
              'round',
              'task_id',
              'active_guard',
            ],
            isUnique: true,
          },
          {
            name: 'idx_form_task_version',
            columnNames: ['tenant_id', 'definition_id'],
          },
        ],
      }),
      true,
    );
  }
  async down(runner: QueryRunner): Promise<void> {
    if (
      (
        (await runner.query(
          'SELECT 1 FROM form_task_entry LIMIT 1',
        )) as unknown[]
      ).length
    )
      throw new Error('已有办理记录，不能回退');
    await runner.dropTable('form_task_entry', true);
  }
}
