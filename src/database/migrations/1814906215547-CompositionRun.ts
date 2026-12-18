import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';
import { baseColumns } from './1794628800000-WorkflowRuntime.js';
export class CompositionRun1814906215547 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.createTable(
      new Table({
        name: 'sys_composition_run',
        columns: [
          ...baseColumns(),
          { name: 'run_key', type: 'char', length: '64' },
          { name: 'fingerprint', type: 'char', length: '64' },
          { name: 'phase', type: 'varchar', length: '16' },
          { name: 'completed', type: 'json' },
          {
            name: 'failed_action',
            type: 'varchar',
            length: '96',
            isNullable: true,
          },
        ],
        indices: [
          {
            name: 'uk_composition_run',
            columnNames: ['tenant_id', 'run_key', 'active_guard'],
            isUnique: true,
          },
        ],
      }),
      true,
    );
  }
  async down() {
    // 保留防重复记录，防止回滚后重复入账。
  }
}
