import ExcelJS from 'exceljs';
import { book, readSheet } from './import-sheet.js';
import type { CrudFieldMeta } from '../../../core/crud/crud-field.decorator.js';
const fields = [
  { property: 'name', form: { component: 'input' } },
] as CrudFieldMeta[];
it('拒绝超限工作簿和与模板不匹配的列', async () => {
  await expect(
    readSheet(
      Buffer.alloc(2 * 1024 * 1024 + 1).toString('base64'),
      fields,
      Object,
    ),
  ).rejects.toThrow();
  await expect(
    readSheet(await book([['hidden'], ['sample']]), fields, Object),
  ).rejects.toThrow();
});
it.each(['formula', 'merge', 'second', 'link'])(
  '拒绝复杂工作簿 %s',
  async (kind) => {
    const w = new ExcelJS.Workbook();
    const sheet = w.addWorksheet('Data');
    sheet.addRows([['name'], ['sample']]);
    if (kind === 'formula')
      sheet.getCell('A2').value = { formula: '1+1', result: 2 };
    if (kind === 'merge') sheet.mergeCells('A2:A3');
    if (kind === 'second') w.addWorksheet('more');
    if (kind === 'link')
      sheet.getCell('A2').value = {
        text: 'example',
        hyperlink: 'https://example.org/',
      };
    await expect(
      readSheet(
        Buffer.from(await w.xlsx.writeBuffer()).toString('base64'),
        fields,
        Object,
      ),
    ).rejects.toThrow();
  },
);

it('主子表按唯一标题映射、交错分组、拒绝冲突主表和超限行', async () => {
  const columns = [
    { property: '_group', label: '分组编号' },
    { property: 'name', label: '巡检人' },
    { property: 'lines.item', label: '项目' },
  ] as CrudFieldMeta[];
  const child = {
    min: 1,
    max: 2,
    rowDtos: { AddRow: Object, UpdateRow: Object },
  };
  const parsed = await readSheet(
    await book([
      ['项目', 'name', '分组编号'],
      ['门', 'A', 'a'],
      ['窗', 'B', 'b'],
      ['灯', 'A', 'a'],
      [],
      ['X', 'C', 'a'],
      ['Y', 'A', 'a'],
    ]),
    columns,
    Object,
    child,
  );
  expect(parsed.sourceRows).toBe(5);
  expect(parsed.rows).toHaveLength(2);
  expect(parsed.rows[0]).toEqual({
    line: 2,
    data: { name: 'A' },
    details: [{ item: '门' }, { item: '灯' }],
  });
  expect(parsed.errors.map((e) => [e.line, e.reason])).toEqual([
    [6, 'mismatch'],
    [7, 'limit'],
  ]);
  await expect(
    readSheet(
      await book([['name', '巡检人', '_group']]),
      columns,
      Object,
      child,
    ),
  ).rejects.toThrow();
});
it('超过 5000 条仍可预检，重复校验不依赖列序', async () => {
  const rows = Array.from({ length: 5001 }, (_, i) => ['v' + i]);
  const parsed = await readSheet(
    await book([['name'], ...rows]),
    fields,
    Object,
  );
  expect(parsed.rows).toHaveLength(5001);
  expect(parsed.sample).toHaveLength(5);
  expect(parsed.errors).toEqual([]);
}, 20000);
