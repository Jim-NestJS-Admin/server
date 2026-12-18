import { Table, type MigrationInterface, type QueryRunner } from 'typeorm';
import { baseColumns } from './1794628800000-WorkflowRuntime.js';
export class CompositionEvents1814906215549 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.createTable(
      new Table({
        name: 'sys_composition_event',
        columns: [
          ...baseColumns(),
          { name: 'run_id', type: 'bigint', unsigned: true },
          { name: 'kind', type: 'varchar', length: '24' },
          { name: 'action', type: 'varchar', length: '96', isNullable: true },
          {
            name: 'failure_code',
            type: 'varchar',
            length: '24',
            isNullable: true,
          },
        ],
        indices: [
          {
            name: 'idx_composition_event',
            columnNames: ['tenant_id', 'run_id', 'id'],
          },
        ],
      }),
      true,
    );
  }
  async down() {
    /* 保留审计记录。 */
  }
}
