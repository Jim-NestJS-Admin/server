import type { MigrationInterface, QueryRunner } from 'typeorm';

// 旧流程保留原表单版本。单据直接用业务版本做唯一键，不占用表单或提交编号。
export class WorkflowBusiness1814906215535 implements MigrationInterface {
  async up(r: QueryRunner) {
    if (!(await r.hasColumn('wf_definition', 'business_type')))
      await r.query(
        'ALTER TABLE wf_definition ADD business_type VARCHAR(64) NULL, MODIFY form_definition_id BIGINT UNSIGNED NULL',
      );
    await r.query(
      'ALTER TABLE wf_instance MODIFY origin_submission_id BIGINT UNSIGNED NULL, MODIFY submission_id BIGINT UNSIGNED NULL, MODIFY form_definition_id BIGINT UNSIGNED NULL',
    );
  }
  async down(r: QueryRunner) {
    const used: unknown[] = await r.query(
      'SELECT 1 FROM wf_definition WHERE business_type IS NOT NULL OR form_definition_id IS NULL LIMIT 1',
    );
    if (used.length) throw new Error('已有业务单据流程，不能回退');
    await r.query(
      'ALTER TABLE wf_instance MODIFY origin_submission_id BIGINT UNSIGNED NOT NULL, MODIFY submission_id BIGINT UNSIGNED NOT NULL, MODIFY form_definition_id BIGINT UNSIGNED NOT NULL',
    );
    await r.query(
      'ALTER TABLE wf_definition DROP COLUMN business_type, MODIFY form_definition_id BIGINT UNSIGNED NOT NULL',
    );
  }
}
