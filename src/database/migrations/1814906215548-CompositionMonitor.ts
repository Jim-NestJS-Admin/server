import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
export class CompositionMonitor1814906215548 implements MigrationInterface {
  async up(q: QueryRunner) {
    const table = 'sys_composition_run';
    for (const column of [
      { name: 'name', type: 'varchar', length: '64' },
      { name: 'lease', type: 'varchar', length: '36' },
      { name: 'lease_until', type: 'datetime', precision: 3 },
      { name: 'failure_code', type: 'varchar', length: '24' },
    ]) {
      if (!(await q.hasColumn(table, column.name)))
        await q.addColumn(
          table,
          new TableColumn({ ...column, isNullable: true }),
        );
    }
  }
  async down() {
    throw Error('保留编排记录，回退请使用向前迁移');
  }
}
