import { createServer } from 'node:http';
import { createHash, randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { buffer } from 'node:stream/consumers';
import type OSS from 'ali-oss';
import { once } from 'node:events';
import { S3Client } from '@aws-sdk/client-s3';
import { S3BlobStore, OssBlobStore } from './cloud.store.js';

it('两个 S3 客户端跨节点回读同一对象，拒绝覆盖，清理后不可再读', async () => {
  // 回环 HTTP 替身只模拟对象语义，真实 SDK 负责组装请求和读取响应流。
  const objects = new Map<string, Buffer>();
  const server = createServer(async (req, res) => {
    const path = (req.url ?? '').split('?')[0];
    if (req.method === 'PUT') {
      if (req.headers['if-none-match'] !== '*' || objects.has(path)) {
        res.writeHead(412).end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const part of req) chunks.push(Buffer.from(part));
      objects.set(path, Buffer.concat(chunks));
      res.writeHead(200).end();
    } else if (req.method === 'DELETE') {
      objects.delete(path);
      res.writeHead(204).end();
    } else if (req.method === 'GET' && objects.has(path)) {
      res.writeHead(200).end(objects.get(path));
    } else res.writeHead(404).end();
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  const address = server.address();
  if (!address || typeof address === 'string') throw Error('回环端口无效');
  const client = () =>
    new S3Client({
      endpoint: 'http://127.0.0.1:' + address.port,
      region: 'us-east-1',
      forcePathStyle: true,
      maxAttempts: 1,
      requestChecksumCalculation: 'WHEN_REQUIRED',
      credentials: { accessKeyId: randomUUID(), secretAccessKey: randomUUID() },
    });
  const first = client(),
    second = client();
  const a = new S3BlobStore(first, 'isolated'),
    b = new S3BlobStore(second, 'isolated');
  try {
    const key = 'tenants/1/storage-2/' + randomUUID() + '.png';
    const data = Buffer.from('test-only');
    const writes = await Promise.allSettled([
      a.put(key, data, 'image/png'),
      b.put(key, data, 'image/png'),
    ]);
    expect(writes.filter((r) => r.status === 'fulfilled')).toHaveLength(1);
    expect(await b.get(key, data.length)).toEqual(data);
    await expect(a.get(key, data.length - 1)).rejects.toMatchObject({
      status: 413,
    });
    await b.discard(key);
    await expect(a.get(key, 100)).rejects.toThrow();
    const expected = {
      bytes: data.length,
      sha256: createHash('sha256').update(data).digest('hex'),
    };
    await a.putStream(key, Readable.from(data), 'image/png', data.length);
    expect(await buffer(await b.getVerifiedStream(key, expected))).toEqual(
      data,
    );
    await expect(
      b.getVerifiedStream(key, { ...expected, bytes: data.length - 1 }),
    ).rejects.toThrow();
    await b.discard(key);
    expect(objects.size).toBe(0);
  } finally {
    first.destroy();
    second.destroy();
    await new Promise<void>((done) => server.close(() => done()));
  }
});

it('OSS 流式写入限定长度、私有且拒绝覆盖，下载先验证摘要', async () => {
  const key = 'tenants/1/storage-2/' + randomUUID() + '.mp4';
  const data = Buffer.alloc(300000, 9);
  const putStream = vi.fn(
    async (_key: string, input: Readable, options: OSS.PutStreamOptions) => {
      expect(options.contentLength).toBe(data.length);
      expect(options.headers).toMatchObject({
        'x-oss-object-acl': 'private',
        'x-oss-forbid-overwrite': 'true',
      });
      expect((await buffer(input)).equals(data)).toBe(true);
    },
  );
  const store = new OssBlobStore({
    putStream,
    getStream: async () => ({
      stream: Readable.from([data.subarray(0, 100), data.subarray(100)]),
    }),
  } as unknown as OSS);
  await store.putStream(key, Readable.from(data), 'video/mp4', data.length);
  expect(putStream).toHaveBeenCalledOnce();
  const expected = {
    bytes: data.length,
    sha256: createHash('sha256').update(data).digest('hex'),
  };
  await expect(
    store.getVerifiedStream(key, { ...expected, sha256: '0'.repeat(64) }),
  ).rejects.toThrow();
  expect(
    (await buffer(await store.getVerifiedStream(key, expected))).equals(data),
  ).toBe(true);
});
