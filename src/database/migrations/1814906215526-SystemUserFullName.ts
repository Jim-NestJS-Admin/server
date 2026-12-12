import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

export class SystemUserFullName1814906215526 implements MigrationInterface {
  async up(runner: QueryRunner) {
    if (!(await runner.hasColumn('sys_user', 'full_name')))
      await runner.addColumn(
        'sys_user',
        new TableColumn({
          name: 'full_name',
          type: 'varchar',
          length: '120',
          isNullable: true,
        }),
      );
  }

  async down(runner: QueryRunner) {
    if (await runner.hasColumn('sys_user', 'full_name'))
      await runner.dropColumn('sys_user', 'full_name');
  }
}
