import { open, type FileHandle } from 'node:fs/promises';
import { fileTypeFromBuffer } from 'file-type';
import { crudErrors } from '../../core/crud/crud.errors.js';
import { BusinessException } from '../../core/exceptions/business.exception.js';
import { checkOffice, officeFailure, OFFICE_MIMES } from './office.js';
import { MAX_UPLOAD_BYTES, UPLOAD_MIMES } from './upload-formats.js';

const invalid = () =>
  crudErrors.badRequest('文件内容与格式不符，或文件类型不受支持');
const badZip = () =>
  crudErrors.badRequest('ZIP 结构不支持，包含不安全的文件名、格式或超出限制');
async function read(file: FileHandle, offset: number, size: number) {
  const data = Buffer.alloc(size);
  if ((await file.read(data, 0, size, offset)).bytesRead !== size)
    throw invalid();
  return data;
}
// 仅允许普通单卷 ZIP。限制目录、文件数及声明展开量，校对本地头，全程不解压到磁盘。
async function checkZip(file: FileHandle, bytes: number) {
  if (bytes < 22) throw badZip();
  const end = await read(file, bytes - 22, 22);
  const count = end.readUInt16LE(10),
    size = end.readUInt32LE(12),
    offset = end.readUInt32LE(16);
  if (
    end.readUInt32LE() !== 0x06054b50 ||
    end.readUInt32LE(4) !== 0 ||
    end.readUInt16LE(20) !== 0 ||
    count === 0 ||
    count > 1024 ||
    count !== end.readUInt16LE(8) ||
    size > 1024 * 1024 ||
    size + offset !== bytes - 22
  )
    throw badZip();
  const dir = await read(file, offset, size);
  const seen = new Set<string>();
  const decoder = new TextDecoder('utf-8', { fatal: true });
  let at = 0,
    expanded = 0,
    previousEnd = 0;
  for (let i = 0; i < count; i++) {
    if (at + 46 > size || dir.readUInt32LE(at) !== 0x02014b50) throw badZip();
    const flags = dir.readUInt16LE(at + 8),
      method = dir.readUInt16LE(at + 10),
      compressed = dir.readUInt32LE(at + 20),
      length = dir.readUInt16LE(at + 28),
      localOffset = dir.readUInt32LE(at + 42);
    expanded += dir.readUInt32LE(at + 24);
    if (
      !length ||
      length > 512 ||
      at + 46 + length > size ||
      (flags & ~0x80e) !== 0 ||
      ![0, 8].includes(method) ||
      expanded > 2 * MAX_UPLOAD_BYTES ||
      dir.readUInt32LE(at + 38) >>> 28 === 10 ||
      localOffset < previousEnd ||
      localOffset + 30 + length > offset
    )
      throw badZip();
    const name = dir.subarray(at + 46, at + 46 + length);
    const path = decoder.decode(name).toLowerCase();
    if (
      seen.has(path) ||
      path.startsWith('/') ||
      path.includes('\\') ||
      path.includes(':') ||
      path.includes('\0') ||
      path
        .split('/')
        .some((part) => part === '.' || part === '..' || /[. ]$/.test(part)) ||
      !/(?:\/|\.(?:png|jpe?g|gif|webp|pdf|mp[34]|mov|m4a|wav|webm|txt|csv|md|json))$/.test(
        path,
      )
    )
      throw badZip();
    seen.add(path);
    const head = await read(file, localOffset, 30 + length);
    if (
      head.readUInt32LE() !== 0x04034b50 ||
      head.readUInt16LE(6) !== flags ||
      head.readUInt16LE(8) !== method ||
      head.readUInt16LE(26) !== length ||
      !head.subarray(30).equals(name)
    )
      throw badZip();
    previousEnd =
      localOffset + 30 + length + head.readUInt16LE(28) + compressed;
    if (previousEnd > offset) throw badZip();
    at += 46 + length + dir.readUInt16LE(at + 30) + dir.readUInt16LE(at + 32);
  }
  if (at !== size) throw badZip();
}
async function checkText(file: FileHandle) {
  const decoder = new TextDecoder('utf-8', { fatal: true });
  for await (const chunk of file.createReadStream({
    start: 0,
    autoClose: false,
  })) {
    const text = decoder.decode(chunk, { stream: true });
    if (/(?![\r\n\t\f])\p{Cc}/u.test(text)) throw invalid();
  }
  decoder.decode();
}
export async function inspectUpload(
  path: string,
  bytes: number,
  extension?: string,
): Promise<{ mime: string; ext: string }> {
  const file = await open(path, 'r');
  try {
    if (
      bytes <= 0 ||
      bytes > MAX_UPLOAD_BYTES ||
      (await file.stat()).size !== bytes
    )
      throw invalid();
    const head = await read(file, 0, Math.min(bytes, 64 * 1024));
    if (head.length >= 4 && head.readUInt32LE() === 0x04034b50) {
      if (extension === 'zip') {
        await checkZip(file, bytes);
        return { ext: 'zip', mime: UPLOAD_MIMES.zip };
      }
      if (bytes > 10 * 1024 * 1024) throw invalid();
      const data = await read(file, 0, bytes);
      const office = await fileTypeFromBuffer(data);
      if (
        !office ||
        !OFFICE_MIMES.includes(office.mime) ||
        (extension !== undefined && office.ext !== extension)
      )
        throw invalid();
      try {
        checkOffice(data, office.mime);
      } catch (error) {
        throw crudErrors.badRequest(officeFailure(error));
      }
      return office;
    }
    const type = await fileTypeFromBuffer(head);
    if (
      !type &&
      extension &&
      ['txt', 'html', 'css', 'js'].includes(extension)
    ) {
      await checkText(file);
      return { ext: extension, mime: UPLOAD_MIMES[extension] };
    }
    if (
      !type ||
      type.ext === 'zip' ||
      OFFICE_MIMES.includes(type.mime) ||
      UPLOAD_MIMES[type.ext] !== type.mime ||
      (extension !== undefined && extension !== type.ext)
    )
      throw invalid();
    return type;
  } catch (error) {
    if (error instanceof BusinessException) throw error;
    throw invalid();
  } finally {
    await file.close();
  }
}
