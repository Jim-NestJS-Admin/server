import {
  TableColumn,
  TableIndex,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
export class CompositionOperations1814906215550 implements MigrationInterface {
  async up(q: QueryRunner) {
    const name = 'sys_composition_run';
    if (!(await q.hasColumn(name, 'recovery_requested')))
      await q.addColumn(
        name,
        new TableColumn({
          name: 'recovery_requested',
          type: 'tinyint',
          default: 0,
        }),
      );
    const index = 'idx_composition_alert';
    if (!(await q.getTable(name))?.indices.some((i) => i.name === index))
      await q.createIndex(
        name,
        new TableIndex({
          name: index,
          columnNames: ['tenant_id', 'phase', 'updated_at'],
        }),
      );
  }
  async down() {
    throw Error('保留恢复申请与审计，请使用向前迁移');
  }
}
