import { Unzip, UnzipInflate, unzipSync } from 'fflate';
import { inspectResources } from './office-resources.js';

export const OFFICE = {
  docx: {
    mime: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    main: 'word/document.xml',
    root: 'document',
  },
  xlsx: {
    mime: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    main: 'xl/workbook.xml',
    root: 'workbook',
  },
  pptx: {
    mime: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
    main: 'ppt/presentation.xml',
    root: 'presentation',
  },
};
export const OFFICE_MIMES = Object.values(OFFICE).map((item) => item.mime);
class OfficeLimit extends Error {}
export function officeFailure(error: unknown) {
  return error instanceof OfficeLimit
    ? error.message
    : 'Office 文件结构不支持，请检查加密、宏、外部资源或嵌入对象';
}

// 仅接收可静态读取的 UTF-8 OOXML 子集。按实际解压量计费，不信任 ZIP 长度声明。
export function checkOffice(input: Buffer, mime: string) {
  inspectPackage(
    input,
    mime,
    { expanded: 0, entries: 0, limit: mime === OFFICE.xlsx.mime ? 64 : 20 },
    false,
  );
}

function inspectPackage(
  input: Buffer,
  mime: string,
  budget: { expanded: number; entries: number; limit: number },
  nested: boolean,
) {
  const type = Object.values(OFFICE).find((item) => item.mime === mime);
  const xlsx = type === OFFICE.xlsx;
  const maxExpanded = budget.limit;
  if (
    !type ||
    input.length < 22 ||
    input.readUInt32LE(input.length - 22) !== 0x06054b50
  )
    throw Error();
  const sizes = new Map<string, number>();
  const names = new Set<string>();
  const charts = new Set<string>();
  const workbooks = new Set<string>();
  let main = false;
  let manifest = false;
  const decoder = new TextDecoder('utf-8', { fatal: true });
  const stream = new Unzip((entry) => {
    const name = entry.name;
    const embedded =
      !nested &&
      !xlsx &&
      /^(?:ppt|word)\/embeddings\/[\w.-]+\.xlsx$/.test(name);
    const svg = /^(?:word|ppt|xl)\/media\/[\w.-]+\.svg$/.test(name);
    if (
      ++budget.entries > 512 ||
      names.has(name.toLowerCase()) ||
      !/^(?:\[Content_Types\]\.xml|(?:docProps|_rels|word|xl|ppt|customXml)\/[a-zA-Z0-9_.\-/]*)$/.test(
        name,
      ) ||
      name.includes('..') ||
      (!embedded &&
        !svg &&
        !/(?:\.xml|\.rels|\.png|\.jpe?g|\.gif|\.webp|\/)$/i.test(name)) ||
      /externalLinks|activeX|vbaProject|macrosheet/i.test(name) ||
      (!embedded && /embeddings/i.test(name))
    )
      throw Error();
    names.add(name.toLowerCase());
    const xml = svg || /\.(xml|rels)$/i.test(name);
    // 只流式扫描工作表和共享字符串，避免拼接整张表或按 ZIP 声明分配内存。
    const sheet =
      xlsx && /^xl\/(?:worksheets\/sheet\d+|sharedStrings)\.xml$/.test(name);
    const sheetDecoder = sheet
      ? new TextDecoder('utf-8', { fatal: true })
      : undefined;
    let tail = '';
    const parts: Buffer[] = [];
    let length = 0;
    entry.ondata = (error, bytes, last) => {
      if (error) throw error;
      budget.expanded += bytes.length;
      length += bytes.length;
      if (budget.expanded > maxExpanded * 1024 * 1024)
        throw new OfficeLimit(
          `Office 文件解压后超过 ${maxExpanded} MiB，请拆分后上传`,
        );
      if (sheetDecoder) {
        const fragment = tail + sheetDecoder.decode(bytes, { stream: !last });
        if (
          /\0|<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject|oleObject|TargetMode/i.test(
            fragment,
          )
        )
          throw Error();
        tail = fragment.slice(-32);
      } else if (xml || embedded) {
        if (length > 4 * 1024 * 1024)
          throw new OfficeLimit(
            'Office 元数据或页面解压后超过 4 MiB，请拆分后上传',
          );
        if (bytes.length) parts.push(Buffer.from(bytes));
      }
      if (!last) return;
      sizes.set(name, length);
      if (embedded) {
        inspectPackage(Buffer.concat(parts), OFFICE.xlsx.mime, budget, true);
        workbooks.add(name);
        return;
      }
      if (!xml || sheet) return;
      const text = decoder.decode(Buffer.concat(parts));
      if (
        /\0|<!DOCTYPE|<!ENTITY|macroEnabled|vbaProject|oleObject|activeX/i.test(
          text,
        ) ||
        (!name.endsWith('.rels') && /TargetMode\s*=/i.test(text))
      )
        throw Error();
      if (svg || /\.rels$/i.test(name)) inspectResources(name, text, charts);
      if (name === type.main)
        main = new RegExp('<(?:[\\w.-]+:)?' + type.root + '(?:\\s|>)').test(
          text,
        );
      if (name === '[Content_Types].xml')
        manifest =
          text.includes('/' + type.main) && text.includes(mime + '.main+xml');
    };
    entry.start();
  });
  stream.register(UnzipInflate);
  for (let i = 0; i < input.length; i += 4096)
    stream.push(input.subarray(i, i + 4096), i + 4096 >= input.length);
  if (
    !main ||
    !manifest ||
    !sizes.has('_rels/.rels') ||
    sizes.size !== names.size
  )
    throw Error();
  // 浏览器按中央目录读取。只遍历目录，不根据其中的大小分配解压缓冲区。
  unzipSync(input, {
    filter(entry) {
      if (sizes.get(entry.name) !== entry.originalSize) throw Error();
      sizes.delete(entry.name);
      return false;
    },
  });
  if (
    sizes.size ||
    charts.size !== workbooks.size ||
    [...charts].some((key) => !workbooks.has(key)) ||
    [...names].some(
      (key) =>
        /^(ppt|word)\/charts\/_rels\/chart\d+\.xml\.rels$/.test(key) &&
        !names.has(key.replace('/_rels/', '/').slice(0, -5)),
    )
  )
    throw Error();
}
