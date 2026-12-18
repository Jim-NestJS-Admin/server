import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
export class Authenticator1814906215551 implements MigrationInterface {
  async up(q: QueryRunner) {
    if (!(await q.hasColumn('sys_user', 'totp_cipher')))
      await q.addColumn(
        'sys_user',
        new TableColumn({
          name: 'totp_cipher',
          type: 'varchar',
          length: '400',
          isNullable: true,
        }),
      );
  }
  async down(): Promise<void> {
    throw new Error('回退前须逐账号解除认证器，禁止删除绑定数据');
  }
}
