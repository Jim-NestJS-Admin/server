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
  details?: Record<string, string | number | boolean>[];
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
      if (expanded > 20 * 1024 * 1024) throw Error();
      parts.push(Buffer.from(bytes));
      if (last) {
        const content = Buffer.concat(parts);
        if (!name.endsWith('/')) {
          const xml = strFromU8(content);
          if (
            /<!DOCTYPE|<!ENTITY|<mergeCell|<hyperlink\b|TargetMode\s*=\s*["']External|<f[ >/]/i.test(
              xml,
            )
          )
            throw Error();
          if (
            name.startsWith('xl/worksheets/') &&
            (name !== 'xl/worksheets/sheet1.xml' ||
              (xml.match(/<row\b/g)?.length ?? 0) > 10001 ||
              [
                ...xml.matchAll(
                  /<(?:row|c)\b[^>]*?\br=["'](?:[A-Z]+)?(\d+)["']/g,
                ),
              ].some((match) => Number(match[1]) > 10001) ||
              (xml.match(/<c\b/g)?.length ?? 0) > 120000)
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
  child?: Pick<
    import('../../../core/crud/crud.types.js').CrudChildMeta,
    'min' | 'max' | 'rowDtos'
  >,
) {
  const wb = new ExcelJS.Workbook();
  try {
    const raw = Buffer.from(workbookBase64, 'base64');
    if (raw.length > 2 * 1024 * 1024) throw Error();
    await wb.xlsx.load(boundedZip(raw).buffer);
  } catch {
    throw crudErrors.badRequest(
      '请使用单表 XLSX 模板，文件不超过 2 MiB，不含公式、合并单元格或外部链接',
    );
  }
  const sheet = wb.worksheets[0];
  const headers = fields.map((f) => f.property);
  if (
    !sheet ||
    wb.worksheets.length !== 1 ||
    sheet.rowCount > 10001 ||
    sheet.columnCount !== fields.length ||
    (child && !child.rowDtos)
  )
    throw crudErrors.badRequest('请检查模板和列权限，最多 10000 行');
  // 由服务端的可编辑字段生成映射。只接受唯一的字段名或显示名，拒绝多义表头。
  const order = new Map<string, number>();
  for (let i = 1; i <= fields.length; i++) {
    const value = sheet.getCell(1, i).value;
    const key = typeof value === 'string' ? value.trim() : '';
    const exact = fields.find((f) => f.property === key);
    const matches = exact
      ? [exact]
      : fields.filter((f) => key && f.label === key);
    if (matches.length !== 1 || order.has(matches[0].property))
      throw crudErrors.badRequest(
        '表头重复、存在歧义或未获授权，请使用模板字段名',
      );
    order.set(matches[0].property, i);
  }
  const rows: ImportRow[] = [],
    errors: Problem[] = [],
    sample: string[][] = [];
  const seen = new Set<string>(),
    groups = new Map<string, ImportRow>();
  // 分批让出事件循环，并在拼装大批共享字符串时提前停止。
  let bytes = 0;
  let sourceRows = 0;
  for (let line = 2; line <= sheet.rowCount; line++) {
    if (bytes > 6 * 1024 * 1024)
      throw crudErrors.badRequest('数据过大，请拆分文件');
    if (line % 250 === 0)
      await new Promise<void>((resolve) => setImmediate(resolve));
    const source = sheet.getRow(line);
    if (!source.hasValues) continue;
    sourceRows++;
    const row: ImportRow = { line, data: {} },
      values: ImportRow['data'] = {},
      detail: ImportRow['data'] = {};
    let field = '',
      inDetail = false;
    try {
      for (const f of fields) {
        field = f.property;
        const cell = source.getCell(order.get(field)!);
        if (cell.value == null || cell.value === '') continue;
        const v = (values[field] = parse(cell.value, f));
        if (field.startsWith('lines.')) detail[field.slice(6)] = v;
        else if (field !== '_group') row.data[field] = v;
      }
      if (sample.length < 5)
        sample.push(headers.map((k) => String(values[k] ?? '')));
      field = '';
      await validateRow(dto, row);
      if (child) {
        const group = String(values._group ?? '');
        field = '_group';
        if (!group || group.length > 128) throw Error();
        const existing = groups.get(group);
        if (existing && hash(existing.data) !== hash(row.data)) {
          errors.push({ line, field, reason: 'mismatch' });
          continue;
        }
        if ((existing?.details?.length ?? 0) >= child.max) {
          errors.push({ line, field, reason: 'limit' });
          continue;
        }
        field = 'lines';
        inDetail = true;
        if (!Object.keys(detail).length) throw Error();
        await pipe.transform(
          { ...detail, clientId: 'sheet-' + line },
          { type: 'body', metatype: child.rowDtos!.AddRow },
        );
        if (existing) {
          bytes += Buffer.byteLength(JSON.stringify(detail));
          existing.details!.push(detail);
          continue;
        }
        row.details = [detail];
        groups.set(group, row);
      }
      bytes += Buffer.byteLength(JSON.stringify(row));
      rows.push(row);
      const fingerprint = hash(row.data);
      if (seen.has(fingerprint))
        errors.push({ line, field: '', reason: 'duplicate' });
      seen.add(fingerprint);
    } catch (e) {
      if (e instanceof BusinessException) {
        const info = e.details as { errors?: FieldError[] };
        field =
          (inDetail ? 'lines.' : '') +
          (info?.errors?.[0]?.field.replace(/^data\./, '') ?? '');
      }
      errors.push({ line, field, reason: 'invalid' });
    }
  }
  if (child)
    for (const row of rows)
      if (row.details!.length < child.min)
        errors.push({ line: row.line, field: 'lines', reason: 'limit' });
  if (
    (!rows.length && !errors.length) ||
    Buffer.byteLength(JSON.stringify(rows)) > 6 * 1024 * 1024
  )
    throw crudErrors.badRequest('请填写数据或拆分文件');
  return { rows, errors, headers, sample, sourceRows };
}
