import { BusinessException } from '../../../core/exceptions/business.exception.js';
import { ErrorCode } from '../../../core/exceptions/error-code.js';
import { createHash } from 'node:crypto';
import { Readable } from 'node:stream';
import { UPLOAD_MIMES } from '../upload-formats.js';

/** 对象名只能由服务端生成；任何存储适配器都不能接受任意路径或 URL。 */
export const BLOB_KEY =
  /^tenants\/(?:0|[1-9]\d{0,19})\/(?:storage-([1-9]\d{0,19})\/)?[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\.([a-z0-9]{2,6})$/;
export function assertBlobKey(key: string): void {
  const match = BLOB_KEY.exec(key);
  if (!match || !Object.hasOwn(UPLOAD_MIMES, match[2]))
    throw new Error('文件对象名无效');
}
export interface BlobIntegrity {
  bytes: number;
  sha256: string;
}
export abstract class BlobStore {
  abstract put(key: string, data: Buffer, mime: string): Promise<void>;
  abstract get(key: string, maxBytes: number): Promise<Buffer>;
  /** 旧适配器保留小文件兼容。没有流式实现时拒绝大文件。 */
  putStream?(
    key: string,
    input: Readable,
    mime: string,
    bytes: number,
  ): Promise<void>;
  getVerifiedStream?(key: string, expected: BlobIntegrity): Promise<Readable>;
  /** 只用于上传失败后的清理，不开放为公共删除接口。 */
  abstract discard(key: string): Promise<void>;
}

/** 在交出最后一块前验证总量和摘要，避免云端在校验失败时收到完整对象。 */
export async function* verifiedChunks(
  source: AsyncIterable<Uint8Array>,
  expected: BlobIntegrity,
) {
  const hash = createHash('sha256');
  let size = 0;
  let last: Uint8Array | undefined;
  for await (const chunk of source) {
    size += chunk.byteLength;
    if (size > expected.bytes) throw new Error('对象长度异常');
    hash.update(chunk);
    if (last) yield last;
    last = chunk;
  }
  if (
    !last ||
    size !== expected.bytes ||
    hash.digest('hex') !== expected.sha256
  )
    throw new Error('对象校验失败');
  yield last;
}

/** 对下载流同样限量，不能因为存储中的对象被替换而无限读取。 */
export async function boundedBuffer(
  stream: AsyncIterable<Uint8Array>,
  maxBytes: number,
): Promise<Buffer> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const part of stream) {
    const chunk = Buffer.from(part);
    size += chunk.length;
    if (size > maxBytes)
      throw new BusinessException(
        ErrorCode.PayloadTooLarge,
        '文件超过大小限制',
        413,
      );
    chunks.push(chunk);
  }
  return Buffer.concat(chunks, size);
}
