import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

const fields = [
  { name: 'avatar_data', type: 'mediumblob' },
  { name: 'avatar_mime', type: 'varchar', length: '32' },
  { name: 'email', type: 'varchar', length: '254' },
  { name: 'phone', type: 'varchar', length: '26' },
  { name: 'bio', type: 'varchar', length: '250' },
];

export class SystemSelfProfile1814906215525 implements MigrationInterface {
  async up(runner: QueryRunner) {
    for (const field of fields)
      if (!(await runner.hasColumn('sys_user', field.name)))
        await runner.addColumn(
          'sys_user',
          new TableColumn({ ...field, isNullable: true }),
        );
  }

  async down(runner: QueryRunner) {
    for (const { name } of [...fields].reverse())
      if (await runner.hasColumn('sys_user', name))
        await runner.dropColumn('sys_user', name);
  }
}
