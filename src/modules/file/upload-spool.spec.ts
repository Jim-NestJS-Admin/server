import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UploadSpool } from './service/upload-spool.js';

it('私有分片目录限制路径、按位置写入、校验整文件并仅回收已过期的上传', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jim-spool-'));
  try {
    const spool = new UploadSpool(root);
    const id = randomUUID();
    const data = Buffer.from('hello');
    const hash = createHash('sha256').update(data).digest('hex');
    await expect(spool.write('../outside', 0, data)).rejects.toThrow();
    await expect(spool.discard('sub/' + id)).rejects.toThrow();
    await expect(spool.write('sub\\' + id, 0, data)).rejects.toThrow();
    await spool.write(id, 0, data.subarray(0, 2));
    await expect(spool.write(id, 4, data)).rejects.toThrow();
    await spool.write(id, 2, data.subarray(2));
    await spool.write(id, 2, data.subarray(2));
    expect(await spool.verify(id, 5, '0'.repeat(64))).toBeUndefined();
    expect(await spool.verify(id, 6, hash)).toBeUndefined();
    const path = join(root, '.upload-parts', id);
    expect(await spool.verify(id, 5, hash)).toBe(path);
    const other = join(root, '.upload-parts', 'unrelated');
    await writeFile(other, data);
    await spool.sweep(Date.now() + 31 * 60000);
    expect((await stat(path)).size).toBe(5);
    await spool.sweep(Date.now() + 41 * 60000);
    await expect(stat(path)).rejects.toMatchObject({ code: 'ENOENT' });
    expect((await stat(other)).size).toBe(5);
    await spool.discard(id);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
