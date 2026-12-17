import {
  TableColumn,
  type MigrationInterface,
  type QueryRunner,
} from 'typeorm';

// 工作流查询始终读取此列。旧库只有选择示例订单时才会创建它。
export class WorkflowSnapshot1814906215545 implements MigrationInterface {
  async up(q: QueryRunner) {
    if (!(await q.hasColumn('wf_instance', 'business_snapshot'))) {
      await q.addColumn(
        'wf_instance',
        new TableColumn({
          name: 'business_snapshot',
          type: 'json',
          isNullable: true,
        }),
      );
    }
  }
  async down() {
    // 无法判断原列来自哪次模块安装，保留已归档的审批快照。
  }
}
