import { randomUUID } from 'node:crypto';
import { unzipSync, zipSync } from 'fflate';
import ExcelJS from 'exceljs';
import type { QueryRunner } from 'typeorm';
import { FileOfficeMime1814906215554 } from '../../database/migrations/1814906215554-FileOfficeMime.js';
import {
  FILE_CENTER_MIMES,
  inspectFile,
  validateFilePolicy,
} from './file.policy.js';
import { checkOffice, OFFICE } from './office.js';
import { assertBlobKey } from './storage/blob-store.js';
import { FileService } from './service/file.service.js';
import { DenyFileAccess } from './file.ports.js';

const policy = validateFilePolicy({
  maxBytes: 10 * 1024 * 1024,
  mimeTypes: FILE_CENTER_MIMES,
});
it('兼容由 ExcelJS 写出的真实工作簿', async () => {
  const workbook = new ExcelJS.Workbook();
  workbook.addWorksheet('设备').addRow(['编号', 42]);
  const data = Buffer.from(await workbook.xlsx.writeBuffer());
  await expect(inspectFile(data, policy, true)).resolves.toMatchObject({
    ext: 'xlsx',
  });
});
function sample(
  ext: keyof typeof OFFICE,
  overrides: Record<string, string> = {},
) {
  const { main, root, mime } = OFFICE[ext];
  const xml = {
    '[Content_Types].xml': `<Types><Override PartName="/${main}" ContentType="${mime}.main+xml"/></Types>`,
    '_rels/.rels': `<Relationships><Relationship Target="${main}"/></Relationships>`,
    [main]: `<${root}><t>test</t></${root}>`,
    ...overrides,
  };
  return Buffer.from(
    zipSync(
      Object.fromEntries(
        Object.entries(xml).map(([name, value]) => [name, Buffer.from(value)]),
      ),
    ),
  );
}

it.each(['docx', 'xlsx', 'pptx'] as const)(
  '仅文件中心按内容接收 %s，存储扩展名可用',
  async (ext) => {
    const data = sample(ext);
    await expect(inspectFile(data, policy, true)).resolves.toMatchObject({
      ext,
      mime: OFFICE[ext].mime,
    });
    await expect(inspectFile(data, policy)).rejects.toMatchObject({
      code: 4000,
    });
    expect(() =>
      assertBlobKey(`tenants/1/${randomUUID()}.${ext}`),
    ).not.toThrow();
  },
);
const relations =
  'http://schemas.openxmlformats.org/officeDocument/2006/relationships/';
const link = (target: string, kind = 'hyperlink') =>
  `<Relationships><Relationship Type="${relations}${kind}" TargetMode="External" Target="${target}"/></Relationships>`;
const graphic = (body: string) =>
  `<svg xmlns="http://www.w3.org/2000/svg">${body}</svg>`;

it('普通网页链接、静态图形和图表工作簿可共存', () => {
  const chart = (book: Buffer) =>
    Buffer.from(
      zipSync({
        ...unzipSync(
          sample('pptx', {
            'ppt/slides/_rels/slide1.xml.rels': link('https://example.org/'),
            'ppt/media/icon.svg': graphic('<path id="图标" d="M0 0L1 1"/>'),
            'ppt/charts/chart1.xml': '<chart/>',
            'ppt/charts/_rels/chart1.xml.rels': `<Relationships><Relationship Type="${relations}package" Target="../embeddings/data.xlsx"/></Relationships>`,
          }),
        ),
        'ppt/embeddings/data.xlsx': book,
      }),
    );
  expect(() =>
    checkOffice(chart(sample('xlsx')), OFFICE.pptx.mime),
  ).not.toThrow();
  for (const book of [
    Buffer.from('invalid'),
    sample('xlsx', { 'xl/vbaProject.bin': 'macro' }),
    sample('xlsx', { 'xl/embeddings/file.xlsx': 'nested' }),
  ])
    expect(() => checkOffice(chart(book), OFFICE.pptx.mime)).toThrow();
});
it('拒绝自动加载资源、非网页协议、活动图形与无关附件', () => {
  for (const rel of [
    link('https://example.org/a', 'image'),
    link('file:///local'),
    link('javascript:void(0)'),
    link('&#106;avascript:void(0)'),
  ])
    expect(() =>
      checkOffice(
        sample('docx', { 'word/_rels/document.xml.rels': rel }),
        OFFICE.docx.mime,
      ),
    ).toThrow();
  for (const body of [
    '<script/>',
    '<g onload="run()"/>',
    '<path fill="url(https://example.org)"/>',
    '<foreignObject/>',
    '<image href="data:"/>',
  ])
    expect(() =>
      checkOffice(
        sample('pptx', { 'ppt/media/i.svg': graphic(body) }),
        OFFICE.pptx.mime,
      ),
    ).toThrow();
  expect(() =>
    checkOffice(
      sample('pptx', { 'ppt/embeddings/ignored.xlsx': 'not a workbook' }),
      OFFICE.pptx.mime,
    ),
  ).toThrow();
});
it('拒绝伪造包、外部关系、宏、DTD、嵌入内容和实际过量解压', async () => {
  for (const doc of [
    Buffer.from('PK fake docx'),
    sample('docx', { 'word/document.xml': '<x>wrong</x>' }),
    sample('docx', {
      'word/_rels/document.xml.rels': '<Relationship TargetMode="External"/>',
    }),
    sample('docx', { 'word/vbaProject.bin': 'macro' }),
    sample('docx', { 'word/settings.xml': '<!DOCTYPE foo>' }),
    sample('docx', { 'word/embeddings/example.xml': 'nested' }),
    sample('docx', { 'word/extra.xml': 'x'.repeat(4 * 1024 * 1024 + 1) }),
  ])
    await expect(inspectFile(doc, policy, true)).rejects.toMatchObject({
      code: 4000,
    });
});
it('工作表解压超过 4 MiB 仍能上传，跨块危险标记仍被拒绝', async () => {
  const prefix =
    '<worksheet><sheetData>' + '<row><c><v>123</v></c></row>'.repeat(165000);
  const sheet = (suffix: string) =>
    sample('xlsx', {
      'xl/worksheets/sheet1.xml': prefix + suffix + '</sheetData></worksheet>',
    });
  expect(Buffer.byteLength(prefix)).toBeGreaterThan(4566059);
  await expect(inspectFile(sheet(''), policy, true)).resolves.toMatchObject({
    ext: 'xlsx',
  });
  expect(() =>
    checkOffice(sheet('<!ENTITY test>'), OFFICE.xlsx.mime),
  ).toThrow();
});
it('没有文件权限时拒绝读取；业务表单不能通过文件中心参数上传 Office', async () => {
  const get = vi.fn(),
    put = vi.fn();
  const catalog = { ready: async () => {}, find: vi.fn(), insert: vi.fn() };
  const store = { get, put, discard: vi.fn() };
  const denied = new FileService(new DenyFileAccess(), catalog, store, policy);
  await expect(denied.download('1')).rejects.toMatchObject({ code: 4001 });
  expect(catalog.find).not.toHaveBeenCalled();
  expect(get).not.toHaveBeenCalled();
  const allowed = new FileService(
    { current: async () => ({ tenantId: '1', userId: '1' }) },
    catalog,
    store,
    policy,
  );
  await expect(
    allowed.upload(sample('xlsx'), true, 'file-center'),
  ).rejects.toMatchObject({ code: 4000 });
  expect(put).not.toHaveBeenCalled();
});
it('MIME 列扩容后，若存在长值就拒绝回退截断', async () => {
  const query = vi.fn().mockResolvedValueOnce([]).mockResolvedValueOnce([{}]);
  const runner = { query } as unknown as QueryRunner;
  const migration = new FileOfficeMime1814906215554();
  await migration.up(runner);
  expect(query.mock.calls[0][0]).toContain('varchar(128)');
  await expect(migration.down(runner)).rejects.toThrow('拒绝截断');
  expect(query).toHaveBeenCalledTimes(2);
});
