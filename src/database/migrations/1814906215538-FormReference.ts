import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';

/** 业务引用只留存允许快照的字段，主单和办理记录仅存随机标识。 */
export class FormReference1814906215538 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.createTable(
      new Table({
        name: 'form_reference',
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
          { name: 'handle', type: 'char', length: '36' },
          { name: 'source', type: 'varchar', length: '96' },
          { name: 'record_id', type: 'bigint', unsigned: true },
          { name: 'revision', type: 'int', unsigned: true },
          { name: 'snapshot', type: 'json' },
        ],
        indices: [
          {
            name: 'uk_form_reference',
            columnNames: ['tenant_id', 'handle', 'active_guard'],
            isUnique: true,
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
          'SELECT 1 FROM form_reference LIMIT 1',
        )) as unknown[]
      ).length
    )
      throw new Error('已有业务引用，不能回退');
    await runner.dropTable('form_reference', true);
  }
}
