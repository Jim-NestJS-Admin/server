import {
  TableColumn,
  TableIndex,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
export class RecoveryDelivery1814906215552 implements MigrationInterface {
  async up(q: QueryRunner) {
    if (!(await q.hasColumn('sys_user', 'recovery_digests')))
      await q.addColumn(
        'sys_user',
        new TableColumn({
          name: 'recovery_digests',
          type: 'json',
          isNullable: true,
        }),
      );
    if (!(await q.hasTable('oauth_event'))) return;
    for (const column of [
      { name: 'delivery_state', type: 'varchar', length: '16' },
      { name: 'attempts', type: 'int', default: 0, isNullable: false },
      { name: 'due_at', type: 'datetime', precision: 3 },
      { name: 'target_hash', type: 'varchar', length: '64' },
    ]) {
      if (!(await q.hasColumn('oauth_event', column.name)))
        await q.addColumn(
          'oauth_event',
          new TableColumn({ isNullable: true, ...column }),
        );
    }
    const name = 'idx_oauth_delivery_due';
    if (
      !(await q.getTable('oauth_event'))?.indices.some((i) => i.name === name)
    )
      await q.createIndex(
        'oauth_event',
        new TableIndex({
          name,
          columnNames: ['tenant_id', 'action', 'due_at'],
        }),
      );
  }
  async down(): Promise<void> {
    throw Error('回退前须安全处理恢复码和未投递通知');
  }
}
