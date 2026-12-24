import { createHash } from 'node:crypto';
import { mkdtemp, writeFile, rm, readdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { once } from 'node:events';
import { buffer } from 'node:stream/consumers';
import {
  FileMetadataWriteFailure,
  type StoredFile,
  type FileCatalog,
} from '../file.ports.js';
import { FileService } from '../service/file.service.js';
import { LocalBlobStore } from './local.store.js';

it('私有文件流不走整文件接口，拒绝串租户、摘要不符及越界，事务回滚时清理', async () => {
  const root = await mkdtemp(join(tmpdir(), 'jim-stream-'));
  try {
    const source = join(root, 'source');
    const payload = Buffer.alloc(2 * 1024 * 1024 + 77, 31);
    const type = { ext: 'mp4', mime: 'video/mp4' };
    const digest = createHash('sha256').update(payload).digest('hex');
    await writeFile(source, payload);
    const store = new LocalBlobStore(root);
    const put = vi.spyOn(store, 'put'),
      get = vi.spyOn(store, 'get');
    let file: StoredFile | null = null;
    let tenantId = '12',
      rejected = false;
    const catalog: FileCatalog = {
      ready: async () => {},
      insert: async (row) => {
        if (rejected) throw new FileMetadataWriteFailure(Error('quota'), true);
        return (file = { ...row, id: '3' });
      },
      find: async () => file,
    };
    const service = new FileService(
      { current: async () => ({ userId: '1', tenantId }) },
      catalog,
      store,
      { mimeTypes: ['image/png'], maxBytes: 1024 },
    );
    const upload = (hash = digest) =>
      service.uploadStream(source, payload.length, type, hash);
    await expect(
      service.uploadStream('../source', payload.length, type, digest),
    ).rejects.toThrow();
    await expect(upload('0'.repeat(64))).rejects.toThrow();
    const dir = join(root, 'tenants', '12');
    expect(await readdir(dir)).toEqual([]);
    const { id, name } = await upload();
    expect(name).toMatch(/\.mp4$/);
    tenantId = '13';
    await expect(service.download(id)).rejects.toMatchObject({ status: 404 });
    tenantId = '12';
    const { data } = await service.download(id);
    expect(data).toBeInstanceOf(Readable);
    expect((await buffer(data as Readable)).equals(payload)).toBe(true);
    const streams: Readable[] = [];
    for (let n = 0; n < 8; n++)
      streams.push((await service.download(id)).data as Readable);
    await expect(service.download(id)).rejects.toMatchObject({ status: 503 });
    await Promise.all(
      streams.map(async (stream) => {
        const closed = once(stream, 'close');
        stream.destroy();
        await closed;
      }),
    );
    expect(
      (await buffer((await service.download(id)).data as Readable)).equals(
        payload,
      ),
    ).toBe(true);
    await writeFile(join(dir, name), Buffer.alloc(payload.length));
    await expect(service.download(id)).rejects.toMatchObject({ status: 503 });
    rejected = true;
    await expect(upload()).rejects.toThrow('quota');
    expect(await readdir(dir)).toEqual([name]);
    expect(put).not.toHaveBeenCalled();
    expect(get).not.toHaveBeenCalled();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
