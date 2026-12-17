import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
export class WorkflowDeadline1814906215540 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.addColumn(
      'wf_task',
      new TableColumn({
        name: 'deadline',
        type: 'datetime',
        precision: 3,
        isNullable: true,
      }),
    );
    await q.query(
      "UPDATE wf_task t JOIN wf_timer r ON t.id=r.task_id AND t.tenant_id=r.tenant_id SET t.deadline=r.due_at WHERE t.status='pending' AND t.deleted_at IS NULL AND r.deleted_at IS NULL",
    );
  }
  async down(q: QueryRunner) {
    await q.dropColumn('wf_task', 'deadline');
  }
}
