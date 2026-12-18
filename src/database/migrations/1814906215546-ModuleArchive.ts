import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
export class ModuleArchive1814906215546 implements MigrationInterface {
  async up(q: QueryRunner) {
    if (!(await q.hasColumn('sys_menu', 'module_archived')))
      await q.addColumn(
        'sys_menu',
        new TableColumn({
          name: 'module_archived',
          type: 'tinyint',
          default: 0,
        }),
      );
  }
  async down() {
    // 回退应用后保留归档状态。
  }
}
