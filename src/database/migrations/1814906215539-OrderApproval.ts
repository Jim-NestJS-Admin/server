import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

export class OrderApproval1814906215539 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.addColumns('order_test', [
      new TableColumn({
        name: 'approval_status',
        type: 'varchar',
        length: '16',
        default: "'draft'",
      }),
      new TableColumn({
        name: 'approval_id',
        type: 'bigint',
        unsigned: true,
        isNullable: true,
      }),
    ]);
    await q.addColumn(
      'wf_instance',
      new TableColumn({
        name: 'business_snapshot',
        type: 'json',
        isNullable: true,
      }),
    );
  }
  async down(q: QueryRunner) {
    await q.dropColumn('wf_instance', 'business_snapshot');
    await q.dropColumns('order_test', ['approval_status', 'approval_id']);
  }
}
