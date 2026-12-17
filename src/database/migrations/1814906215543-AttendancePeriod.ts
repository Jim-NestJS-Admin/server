import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

/** 单日记录沿用 date。只有配置了结束日期的流程才填写 end_date。 */
export class AttendancePeriod1814906215543 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.addColumn(
      'attendance_leave',
      new TableColumn({
        name: 'end_date',
        type: 'date',
        isNullable: true,
      }),
    );
  }
  async down(runner: QueryRunner) {
    if (
      (
        (await runner.query(
          'SELECT 1 FROM attendance_leave WHERE end_date IS NOT NULL LIMIT 1',
        )) as unknown[]
      ).length ||
      (
        (await runner.query(
          "SELECT 1 FROM wf_outbox WHERE JSON_CONTAINS_PATH(attendance, 'one', '$.endDate') = 1 LIMIT 1",
        )) as unknown[]
      ).length
    )
      throw new Error('存在区间请假记录或待登记事件，不允许回退');
    await runner.dropColumn('attendance_leave', 'end_date');
  }
}
