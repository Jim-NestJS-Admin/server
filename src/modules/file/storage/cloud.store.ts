import {
  S3Client,
  PutObjectCommand,
  GetObjectCommand,
  DeleteObjectCommand,
} from '@aws-sdk/client-s3';
import OSS from 'ali-oss';
import type { Readable } from 'node:stream';
import { randomUUID } from 'node:crypto';
import { open, statfs, unlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  assertBlobKey,
  BlobStore,
  boundedBuffer,
  verifiedChunks,
  type BlobIntegrity,
} from './blob-store.js';

/** 单次读取云对象，完整性验证后才允许下发。打开即解除目录项，异常退出也随句柄释放。 */
async function verifiedCopy(source: Readable, expected: BlobIntegrity) {
  const name = join(tmpdir(), 'jim-read-' + randomUUID());
  // 申请临时空间期间上游也可能中断。迭代流时将继续抛出原始错误。
  source.once('error', () => {});
  try {
    const { bavail, bsize } = await statfs(tmpdir());
    if (bavail * bsize < expected.bytes + 64 * 1024 * 1024)
      throw new Error('临时存储空间不足');
    const handle = await open(name, 'wx+', 0o600);
    try {
      await unlink(name);
      for await (const chunk of verifiedChunks(source, expected))
        await handle.writeFile(chunk);
      return handle.createReadStream({ start: 0, end: expected.bytes - 1 });
    } catch (reason) {
      await handle.close();
      throw reason;
    }
  } finally {
    source.destroy();
  }
}

/** 客户端/桶只能由管理员配置，不能从上传请求接受 endpoint、bucket 或凭据。 */
export class S3BlobStore extends BlobStore {
  constructor(
    private readonly client: S3Client,
    private readonly bucket: string,
  ) {
    super();
    if (!bucket.trim()) throw new Error('S3 存储桶未配置');
  }
  async put(key: string, data: Buffer, mime: string): Promise<void> {
    return this.write(key, data, mime, data.length);
  }
  async putStream(
    key: string,
    data: Readable,
    mime: string,
    bytes: number,
  ): Promise<void> {
    return this.write(key, data, mime, bytes);
  }
  private async write(
    key: string,
    data: Buffer | Readable,
    mime: string,
    bytes: number,
  ): Promise<void> {
    assertBlobKey(key);
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: key,
        Body: data,
        ContentLength: bytes,
        ContentType: mime,
        ContentDisposition: 'attachment',
        IfNoneMatch: '*',
      }),
    );
  }
  private async reader(key: string) {
    assertBlobKey(key);
    const result = await this.client.send(
      new GetObjectCommand({ Bucket: this.bucket, Key: key }),
    );
    const body = result.Body;
    if (!body || !(Symbol.asyncIterator in body))
      throw new Error('存储没有返回文件流');
    return body as Readable;
  }
  async getVerifiedStream(key: string, expected: BlobIntegrity) {
    return verifiedCopy(await this.reader(key), expected);
  }
  async get(key: string, maxBytes: number): Promise<Buffer> {
    const body = await this.reader(key);
    try {
      return await boundedBuffer(body as AsyncIterable<Uint8Array>, maxBytes);
    } finally {
      if ('destroy' in body && typeof body.destroy === 'function')
        body.destroy();
    }
  }
  async discard(key: string): Promise<void> {
    assertBlobKey(key);
    await this.client.send(
      new DeleteObjectCommand({ Bucket: this.bucket, Key: key }),
    );
  }
}

export class OssBlobStore extends BlobStore {
  constructor(private readonly client: OSS) {
    super();
  }
  async put(key: string, data: Buffer, mime: string): Promise<void> {
    assertBlobKey(key);
    await this.client.put(key, data, { headers: this.headers(mime) });
  }
  private headers(mime: string) {
    return {
      'Content-Type': mime,
      'Content-Disposition': 'attachment',
      'x-oss-object-acl': 'private',
      'x-oss-forbid-overwrite': 'true',
    };
  }
  async putStream(key: string, input: Readable, mime: string, bytes: number) {
    assertBlobKey(key);
    // @types/ali-oss 将 SDK 可省略的回调和元数据标成必填。
    await this.client.putStream(key, input, {
      headers: this.headers(mime),
      contentLength: bytes,
      mime,
      timeout: 900000,
    } as OSS.PutStreamOptions);
  }
  async getVerifiedStream(key: string, expected: BlobIntegrity) {
    assertBlobKey(key);
    const { stream } = await this.client.getStream(key, { timeout: 900000 });
    if (!stream) throw new Error('存储没有返回文件流');
    return verifiedCopy(stream as Readable, expected);
  }
  async get(key: string, maxBytes: number): Promise<Buffer> {
    assertBlobKey(key);
    const result = await this.client.getStream(key);
    try {
      return await boundedBuffer(
        result.stream as AsyncIterable<Uint8Array>,
        maxBytes,
      );
    } finally {
      result.stream.destroy();
    }
  }
  async discard(key: string): Promise<void> {
    assertBlobKey(key);
    await this.client.delete(key);
  }
}
