import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';
import { baseColumns } from './1794628800000-WorkflowRuntime.js';
export class FileUploadPolicy1814906215555 implements MigrationInterface {
  async up(runner: QueryRunner) {
    await runner.createTable(
      new Table({
        name: 'file_upload_policy',
        columns: [
          ...baseColumns(),
          { name: 'max_mib', type: 'int', unsigned: true },
          { name: 'extensions', type: 'json' },
        ],
        indices: [
          {
            name: 'uk_file_upload_policy_tenant',
            columnNames: ['tenant_id', 'active_guard'],
            isUnique: true,
          },
          { name: 'idx_file_upload_policy_org', columnNames: ['org_id'] },
        ],
      }),
      true,
    );
  }
  async down(runner: QueryRunner) {
    if (!(await runner.hasTable('file_upload_policy'))) return;
    if ((await runner.query('SELECT 1 FROM file_upload_policy LIMIT 1')).length)
      throw new Error('存在上传策略，回滚前请先备份并迁移策略');
    await runner.dropTable('file_upload_policy');
  }
}
