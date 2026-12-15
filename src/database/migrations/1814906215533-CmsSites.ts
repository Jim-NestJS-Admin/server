import type { MigrationInterface, QueryRunner } from 'typeorm';

export class CmsSites1814906215533 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query(
      'ALTER TABLE cms_site ADD fallback_to_default tinyint NOT NULL DEFAULT 0',
    );
    await q.query(
      "ALTER TABLE cms_content_type ADD mode varchar(12) NOT NULL DEFAULT 'collection'",
    );
    await q.query(
      'ALTER TABLE cms_content MODIFY channel_id bigint unsigned NULL, ADD INDEX idx_cms_site_type_sort (tenant_id,site_id,type_id,sort,id)',
    );
    await q.query(
      'ALTER TABLE cms_content_i18n ADD fallback_blocked tinyint NOT NULL DEFAULT 0',
    );
    await q.query(
      "UPDATE cms_content_i18n SET fallback_blocked=1 WHERE status='offline'",
    );
  }
  async down(q: QueryRunner) {
    if (
      (
        await q.query(
          'SELECT id FROM cms_content WHERE channel_id IS NULL LIMIT 1',
        )
      ).length ||
      (
        await q.query(
          "SELECT id FROM cms_content_type WHERE mode <> 'collection' LIMIT 1",
        )
      ).length
    )
      throw new Error('请先迁移无栏目内容和新模型');
    await q.query('ALTER TABLE cms_content_i18n DROP COLUMN fallback_blocked');
    await q.query(
      'ALTER TABLE cms_content DROP INDEX idx_cms_site_type_sort, MODIFY channel_id bigint unsigned NOT NULL',
    );
    await q.query('ALTER TABLE cms_content_type DROP COLUMN mode');
    await q.query('ALTER TABLE cms_site DROP COLUMN fallback_to_default');
  }
}
