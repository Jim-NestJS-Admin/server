// 仅限一次性空文件卷与合成测试库。断电模拟会留下两个孤立对象，不自动删除。
import assert from 'node:assert/strict';
import { randomUUID, createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { setTimeout as wait } from 'node:timers/promises';
import mysql from 'mysql2/promise';

export async function uploads({ launch, stop, call, login, redis }) {
  const env = process.env;
  assert.equal(env.JIM_CLUSTER_TEST, '1');
  assert.equal(env.DB_NAME, 'jim_admin_local');
  assert.equal(env.DB_HOST, '127.0.0.1');
  assert.equal(env.JIM_UPLOAD_LAB, '1');
  const root = env.SHARED_FILE_ROOT;
  const files = async () =>
    (await readdir(root, { recursive: true, withFileTypes: true }))
      .filter((d) => d.isFile() && d.name !== '.jim-volume')
      .map((d) => join(d.parentPath, d.name));
  assert.equal((await files()).length, 0, '需要全新的临时共享目录');
  const db = await mysql.createConnection({
    host: env.DB_HOST,
    port: Number(env.DB_PORT),
    user: env.DB_USER,
    password: env.DB_PASSWORD,
    database: env.DB_NAME,
  });
  try {
    const rows = async () =>
      (
        await db.query(
          'SELECT id,bytes,sha256,form_attachment FROM file_asset WHERE tenant_id=1 ORDER BY id',
        )
      )[0];
    assert.equal((await rows()).length, 0, '只允许空附件专库');
    const peer = await launch('api'),
      admin = await login(peer, peer);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+aWQAAAABJRU5ErkJggg==',
      'base64',
    );
    function form(data = png) {
      const f = new FormData();
      f.append('file', new Blob([data], { type: 'image/png' }), 'upload.png');
      return f;
    }
    const userId = (await call(peer, 'session/profile', admin)).user.id;
    const trials = [];
    for (const path of ['file/asset/upload', 'file/asset/form-upload']) {
      for (const stage of ['before', 'object', 'receipt']) {
        const node = await launch('api', { JIM_UPLOAD_STOP: stage });
        const key = randomUUID(),
          seen = node.message();
        const interrupted = assert.rejects(
          call(node, path, admin, form(), 200, key),
          /fetch failed|socket|aborted/,
        );
        const msg = await seen;
        assert.equal(msg.stage, stage);
        await stop(node.child, true);
        await interrupted;
        trials.push({ path, stage, key });
        assert.equal(
          (await files()).length,
          trials.filter((t) => t.stage !== 'before').length,
        );
        assert.equal(
          (await rows()).length,
          trials.filter((t) => t.stage === 'receipt').length,
        );
        const res = await call(peer, path, admin, form(), [200, 409], key);
        if (stage !== 'receipt') assert.equal(res, 409);
        console.log(path, stage, '立即重试', res);
      }
    }
    const deadline = Date.now() + 70000;
    for (const { path, key } of trials) {
      // 不篡改锁或账本，等待原处理锁自然到期。
      while (Date.now() < deadline) {
        const lock = await redis.get(
          env.REDIS_KEY_PREFIX + 't:1:idem:' + userId + ':' + key,
        );
        if (!lock || JSON.parse(lock).status !== 'processing') break;
        await wait(500);
      }
      const receipt = await call(peer, path, admin, form(), 200, key);
      assert.deepEqual(
        await call(peer, path, admin, form(), 200, key),
        receipt,
      );
      await call(
        peer,
        path,
        admin,
        form(Buffer.concat([png, Buffer.of(1)])),
        409,
        key,
      );
      if (path.endsWith('/upload'))
        assert.deepEqual(
          await call(peer, 'file/asset/download', admin, { id: receipt.id }),
          png,
        );
    }
    const records = await rows(),
      objects = await files();
    assert.equal(records.length, 6);
    assert.equal(records.filter((r) => Number(r.form_attachment)).length, 3);
    assert.equal(
      records.reduce((n, r) => n + Number(r.bytes), 0),
      png.length * 6,
    );
    const digest = createHash('sha256').update(png).digest('hex');
    assert(records.every((r) => r.sha256 === digest));
    assert.equal(objects.length, 8);
    for (const path of objects) assert.deepEqual(await readFile(path), png);
    console.log(
      '六笔上传各计一次，两个孤立对象待核对',
      png.length * 6,
      objects.length * png.length,
    );
  } finally {
    await db.end();
  }
}
