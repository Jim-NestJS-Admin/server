import { randomUUID } from 'node:crypto';
import type { DataSource, QueryRunner, Table, TableColumn } from 'typeorm';
import { expect } from 'vitest';
import { WorkflowDeadline1814906215540 } from '../../src/database/migrations/1814906215540-WorkflowDeadline.js';
import { AttendanceLeave1814906215541 } from '../../src/database/migrations/1814906215541-AttendanceLeave.js';
import { AttendancePeriod1814906215543 } from '../../src/database/migrations/1814906215543-AttendancePeriod.js';
import { WorkflowDelegation1814906215542 } from '../../src/database/migrations/1814906215542-WorkflowDelegation.js';
import { assertTestDatabase } from './test-database.js';

/** 在共享测试库内使用独立表名，避免回退其他套件已写入的审批记录。 */
export async function verifyWorkflowMigrations(db: DataSource) {
  assertTestDatabase(db.options.database, process.env.DB_NAME);
  const runner = db.createQueryRunner();
  const prefix =
    'upgrade_' + randomUUID().replaceAll('-', '').slice(0, 12) + '_';
  const tables = [
    'wf_task',
    'wf_timer',
    'wf_outbox',
    'attendance_leave',
    'wf_delegation',
  ];
  const name = (table: string) => {
    if (!tables.includes(table)) throw new Error('非审批迁移测试表');
    return prefix + table;
  };
  const names = new RegExp('\\b(' + tables.join('|') + ')\\b', 'g');
  const query = (sql: string): Promise<unknown[]> =>
    runner.query(sql.replace(names, name));
  // 仅隔离表名，DDL、回填、索引和回退保护均由正式迁移在 MySQL 中执行。
  const isolated = {
    query,
    addColumn: (table: string, col: TableColumn) =>
      runner.addColumn(name(table), col),
    dropColumn: (table: string, col: string) =>
      runner.dropColumn(name(table), col),
    createTable: (table: Table) => {
      const copy = table.clone();
      copy.name = name(table.name);
      return runner.createTable(copy);
    },
    dropTable: (table: string) => runner.dropTable(name(table)),
  } as QueryRunner;
  const deadline = new WorkflowDeadline1814906215540();
  const leave = new AttendanceLeave1814906215541();
  const delegation = new WorkflowDelegation1814906215542();
  try {
    await query(
      'CREATE TABLE wf_task (id bigint PRIMARY KEY, tenant_id bigint, status varchar(16), deleted_at datetime(3))',
    );
    await query(
      'CREATE TABLE wf_timer (task_id bigint, tenant_id bigint, due_at datetime(3), deleted_at datetime(3))',
    );
    await query('CREATE TABLE wf_outbox (id bigint PRIMARY KEY)');
    await query(`INSERT INTO wf_task VALUES
      (1,10,'pending',NULL),(2,10,'approved',NULL),(3,10,'pending',NOW()),
      (4,10,'pending',NULL),(5,10,'pending',NULL),(6,10,'pending',NULL)`);
    await query(`INSERT INTO wf_timer VALUES
      (1,10,'2026-10-10 10:10:10.123',NULL),(2,10,NOW(),NULL),(3,10,NOW(),NULL),
      (4,11,NOW(),NULL),(5,10,NOW(),NOW())`);
    await deadline.up(isolated);
    expect(
      await query(
        'SELECT CAST(id AS CHAR) AS task, CAST(deadline AS CHAR) AS due FROM wf_task WHERE deadline IS NOT NULL',
      ),
    ).toEqual([{ task: '1', due: '2026-10-10 10:10:10.123' }]);
    await deadline.down(isolated);
    expect(await runner.hasColumn(name('wf_task'), 'deadline')).toBe(false);
    await deadline.up(isolated);

    await leave.up(isolated);
    await leave.down(isolated);
    await leave.up(isolated);
    await query(
      'INSERT INTO wf_outbox (id,attendance) VALUES (1,JSON_OBJECT())',
    );
    await expect(leave.down(isolated)).rejects.toThrow('不允许回退');
    await query('UPDATE wf_outbox SET attendance=NULL WHERE id=1');
    const record =
      "INSERT INTO attendance_leave (instance_id,submission_id,applicant_id,date,event_key) VALUES (5,6,7,'2026-01-01','test')";
    await query(record);
    await expect(query(record)).rejects.toMatchObject({ code: 'ER_DUP_ENTRY' });
    await expect(leave.down(isolated)).rejects.toThrow('不允许回退');

    const period = new AttendancePeriod1814906215543();
    await period.up(isolated);
    expect(await query('SELECT end_date FROM attendance_leave')).toEqual([
      { end_date: null },
    ]);
    await period.down(isolated);
    await period.up(isolated);
    await query(
      "UPDATE wf_outbox SET attendance=JSON_OBJECT('endDate','2026-01-03') WHERE id=1",
    );
    await expect(period.down(isolated)).rejects.toThrow('不允许回退');
    await query('UPDATE wf_outbox SET attendance=NULL WHERE id=1');
    await query("UPDATE attendance_leave SET end_date='2026-01-03'");
    await expect(period.down(isolated)).rejects.toThrow('不允许回退');

    await delegation.up(isolated);
    await delegation.down(isolated);
    await delegation.up(isolated);
    const insert =
      'INSERT INTO wf_delegation (tenant_id,owner_id,org_key) VALUES ';
    await query(insert + '(1,2,3),(1,2,4),(2,2,3)');
    await expect(query(insert + '(1,2,3)')).rejects.toMatchObject({
      code: 'ER_DUP_ENTRY',
    });
    await query(
      'UPDATE wf_delegation SET deleted_at=NOW() WHERE tenant_id=1 AND org_key=3',
    );
    await query(insert + '(1,2,3)');
    await expect(delegation.down(isolated)).rejects.toThrow('拒绝回退');
  } finally {
    try {
      for (const table of tables) await runner.dropTable(name(table), true);
    } finally {
      await runner.release();
    }
  }
}
