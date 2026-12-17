// 由代码生成器生成（purchasing.supplier）。只生成，不会自动执行：确认后用迁移命令执行
import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';
export class CreatePurchasingSupplier1814906215544 implements MigrationInterface {
  async up(q: QueryRunner): Promise<void> {
    await q.createTable(
      new Table({
        name: 'purchasing_supplier',
        columns: [
          {
            name: 'approval_status',
            type: 'varchar',
            length: '16',
            default: "'draft'",
          },
          {
            name: 'approval_id',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
          {
            name: 'id',
            type: 'bigint',
            unsigned: true,
            isPrimary: true,
            isGenerated: true,
            generationStrategy: 'increment',
          },
          {
            name: 'tenant_id',
            type: 'bigint',
            unsigned: true,
            default: "'1'",
          },
          {
            name: 'org_id',
            type: 'bigint',
            unsigned: true,
            isNullable: true,
          },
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
          {
            name: 'version',
            type: 'int',
            unsigned: true,
            default: '1',
          },
          {
            name: 'deleted_at',
            type: 'datetime',
            precision: 3,
            isNullable: true,
          },
          {
            name: 'active_guard',
            type: 'tinyint',
            isNullable: true,
            asExpression: 'IF(`deleted_at` IS NULL, 1, NULL)',
            generatedType: 'STORED',
          },
          {
            name: 'delete_batch',
            type: 'char',
            length: '36',
            isNullable: true,
          },
          {
            name: 'name',
            type: 'varchar',
            length: '100',
            isNullable: false,
            comment: '供应商名称',
          },
          {
            name: 'contact_phone',
            type: 'varchar',
            length: '32',
            isNullable: true,
            comment: '联系电话',
          },
          {
            name: 'enabled',
            type: 'boolean',
            isNullable: false,
            comment: '启用',
            default: '1',
          },
        ],
        indices: [
          {
            columnNames: ['tenant_id'],
          },
          {
            columnNames: ['org_id'],
          },
        ],
      }),
    );
  }
  async down(q: QueryRunner): Promise<void> {
    await q.dropTable('purchasing_supplier');
  }
}
