import type { MigrationInterface, QueryRunner } from 'typeorm';

export class FileOfficeMime1814906215554 implements MigrationInterface {
  async up(q: QueryRunner) {
    await q.query('ALTER TABLE file_asset MODIFY mime varchar(128) NOT NULL');
  }
  async down(q: QueryRunner) {
    const rows: unknown[] = await q.query(
      'SELECT 1 FROM file_asset WHERE CHAR_LENGTH(mime) > 64 LIMIT 1',
    );
    if (rows.length)
      throw Error('存在长 MIME 文件记录，拒绝截断，请保留扩展列');
    await q.query('ALTER TABLE file_asset MODIFY mime varchar(64) NOT NULL');
  }
}
