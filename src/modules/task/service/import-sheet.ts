import ExcelJS from 'exceljs';
import { Unzip, UnzipInflate, zipSync, strFromU8 } from 'fflate';
import { createHash } from 'node:crypto';
import type { CrudFieldMeta } from '../../../core/crud/crud-field.decorator.js';
import { crudErrors } from '../../../core/crud/crud.errors.js';
import { BusinessException } from '../../../core/exceptions/business.exception.js';
import {
  createValidationPipe,
  type FieldError,
} from '../../../core/validation.js';
import type { Type } from '@nestjs/common';

export type ImportRow = {
  line: number;
  data: Record<string, string | number | boolean>;
};
export type Problem = { line: number; field: string; reason: string };
const pipe = createValidationPipe();
export const hash = (val: unknown) =>
  createHash('sha256').update(JSON.stringify(val)).digest('hex');
export async function validateRow(type: Type, row: ImportRow) {
  const result = await pipe.transform(
    { data: row.data },
    { type: 'body', metatype: type },
  );
  return result.data as object;
}
export async function book(rows: (string | number | boolean)[][]) {
  const wb = new ExcelJS.Workbook();
  const sheet = wb.addWorksheet('Data', {
    views: [{ state: 'frozen', ySplit: 1 }],
  });
  sheet.addRows(rows);
  sheet.columns.forEach((c) => {
    c.width = 28;
  });
  sheet.getRow(1).eachCell((c) => {
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = {
      type: 'pattern',
      pattern: 'solid',
      fgColor: { argb: 'FF2653AC' },
    };
  });
  return Buffer.from(await wb.xlsx.writeBuffer()).toString('base64');
}
// 按实际解压字节限额，拒绝宏、嵌入对象、合并单元格和多工作表。只把检查后的条目交给 ExcelJS。
function boundedZip(input: Buffer) {
  const files: Record<string, Uint8Array> = Object.create(null);
  const names = new Set<string>();
  let expanded = 0;
  const stream = new Unzip((entry) => {
    const name = entry.name;
    if (
      names.size >= 128 ||
      names.has(name) ||
      name.includes('..') ||
      !/^(xl\/|docProps\/|_rels\/|\[Content_Types\]\.xml$)/.test(name) ||
      !/(\.xml|\.rels|\/)$/i.test(name) ||
      /(?:externalLinks|embeddings|drawings|pivotCache|comments|vbaProject)/i.test(
        name,
      )
    )
      throw Error();
    names.add(name);
    const parts: Buffer[] = [];
    entry.ondata = (error, bytes, last) => {
      if (error) throw error;
      expanded += bytes.length;
      if (expanded > 8 * 1024 * 1024) throw Error();
      parts.push(Buffer.from(bytes));
      if (last) {
        const content = Buffer.concat(parts);
        if (!name.endsWith('/')) {
          const xml = strFromU8(content);
          if (
            /<!DOCTYPE|<!ENTITY|<mergeCell|<hyperlink\b|TargetMode\s*=\s*["']External|<f[ >\/]/i.test(
              xml,
            )
          )
            throw Error();
          if (
            name.startsWith('xl/worksheets/') &&
            (name !== 'xl/worksheets/sheet1.xml' ||
              (xml.match(/<row\b/g)?.length ?? 0) > 5001 ||
              [
                ...xml.matchAll(
                  /<(?:row|c)\b[^>]*?\br=["'](?:[A-Z]+)?(\d+)["']/g,
                ),
              ].some((match) => Number(match[1]) > 5001) ||
              (xml.match(/<c\b/g)?.length ?? 0) > 60000)
          )
            throw Error();
        }
        files[name] = content;
      }
    };
    entry.start();
  });
  stream.register(UnzipInflate);
  for (let i = 0; i < input.length; i += 4096)
    stream.push(input.subarray(i, i + 4096), i + 4096 >= input.length);
  if (
    !files['xl/worksheets/sheet1.xml'] ||
    names.size !== Object.keys(files).length
  )
    throw Error();
  return Buffer.from(zipSync(files, { level: 0 }));
}

function parse(value: ExcelJS.CellValue, field: CrudFieldMeta) {
  const type = field.form && field.form.component;
  if (typeof value === 'object' || value === undefined) throw Error();
  if (type === 'switch') {
    if (['true', '1', '是', '启用'].includes(String(value).toLowerCase()))
      return true;
    if (['false', '0', '否', '停用'].includes(String(value).toLowerCase()))
      return false;
    throw Error();
  }
  if (type === 'number') {
    if (
      typeof value === 'boolean' ||
      !Number.isFinite(Number(value)) ||
      !String(value).trim()
    )
      throw Error();
    return Number(value);
  }
  if (typeof value !== 'string' || value.length > 4096) throw Error();
  return value.trim();
}

export async function readSheet(
  workbookBase64: string,
  fields: CrudFieldMeta[],
  dto: Type,
) {
  const wb = new ExcelJS.Workbook();
  try {
    const raw = Buffer.from(workbookBase64, 'base64');
    if (raw.length > 640 * 1024) throw Error();
    await wb.xlsx.load(boundedZip(raw).buffer);
  } catch {
    throw crudErrors.badRequest(
      '请使用单表 XLSX 模板，文件不超过 640 KB，不含公式、合并单元格或外部链接',
    );
  }
  const sheet = wb.worksheets[0];
  const headers = fields.map((f) => f.property);
  if (
    !sheet ||
    wb.worksheets.length !== 1 ||
    sheet.rowCount > 5001 ||
    sheet.columnCount > fields.length ||
    headers.some((name, i) => sheet.getCell(1, i + 1).value !== name)
  )
    throw crudErrors.badRequest(
      '模板列与当前权限不一致或超过 5000 行，请重新下载',
    );
  const rows: ImportRow[] = [],
    errors: Problem[] = [];
  const seen = new Set<string>();
  for (let line = 2; line <= sheet.rowCount; line++) {
    const source = sheet.getRow(line);
    if (!source.hasValues) continue;
    const row: ImportRow = { line, data: {} };
    rows.push(row);
    let field = '';
    try {
      for (const [i, f] of fields.entries()) {
        field = f.property;
        const cell = source.getCell(i + 1);
        if (cell.value != null && cell.value !== '')
          row.data[field] = parse(cell.value, f);
      }
      field = '';
      await validateRow(dto, row);
      const fingerprint = hash(row.data);
      if (seen.has(fingerprint))
        errors.push({ line, field, reason: 'duplicate' });
      seen.add(fingerprint);
    } catch (e) {
      if (e instanceof BusinessException) {
        const details = e.details as { errors?: FieldError[] };
        field = details?.errors?.[0]?.field.replace(/^data\./, '') ?? '';
      }
      errors.push({ line, field, reason: 'invalid' });
    }
  }
  if (!rows.length || Buffer.byteLength(JSON.stringify(rows)) > 2 * 1024 * 1024)
    throw crudErrors.badRequest('请填写数据或拆分文件');
  return { rows, errors, headers };
}
