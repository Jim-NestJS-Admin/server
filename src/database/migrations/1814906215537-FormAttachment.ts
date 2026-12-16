import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';
// 旧文件保持原有可见范围，表单附件只能通过业务单据授权读取。
export class FormAttachment1814906215537 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.addColumn(
      'file_asset',
      new TableColumn({
        name: 'form_attachment',
        type: 'tinyint',
        default: 0,
      }),
    );
  }
  async down(runner: QueryRunner) {
    if (
      (
        (await runner.query(
          'SELECT id FROM file_asset WHERE form_attachment=1 LIMIT 1',
        )) as unknown[]
      ).length
    )
      throw Error('存在受保护的审批附件，禁止移除隔离标志');
    await runner.dropColumn('file_asset', 'form_attachment');
  }
}
