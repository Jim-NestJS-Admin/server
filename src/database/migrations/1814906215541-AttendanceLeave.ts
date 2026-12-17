import {
  TableColumn,
  Table,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

/** 审批事务写发件箱，考勤记录与消费回执一起落库。 */
export class AttendanceLeave1814906215541 implements MigrationInterface {
  async up(runner: QueryRunner): Promise<void> {
    await runner.addColumn(
      'wf_outbox',
      new TableColumn({ name: 'attendance', type: 'json', isNullable: true }),
    );
    await runner.createTable(
      new Table({
        name: 'attendance_leave',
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

          { name: 'submission_id', type: 'bigint', unsigned: true },
          { name: 'applicant_id', type: 'bigint', unsigned: true },
          { name: 'date', type: 'date' },
          { name: 'event_key', type: 'varchar', length: '120' },
        ],
        indices: [
          {
            name: 'uk_attendance_leave_flow',
            columnNames: ['tenant_id', 'instance_id', 'active_guard'],
            isUnique: true,
          },
          {
            name: 'idx_attendance_leave_day',
            columnNames: ['tenant_id', 'applicant_id', 'date'],
          },
        ],
      }),
    );
  }
  async down(runner: QueryRunner) {
    if (
      (
        (await runner.query(
          'SELECT 1 FROM attendance_leave LIMIT 1',
        )) as unknown[]
      ).length ||
      (
        (await runner.query(
          'SELECT 1 FROM wf_outbox WHERE attendance IS NOT NULL LIMIT 1',
        )) as unknown[]
      ).length
    )
      throw new Error('已存在考勤或发件箱记录，不允许回退');
    await runner.dropTable('attendance_leave');
    await runner.dropColumn('wf_outbox', 'attendance');
  }
}
