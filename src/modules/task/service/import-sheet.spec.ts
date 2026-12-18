import ExcelJS from 'exceljs';
import { book, readSheet } from './import-sheet.js';
import type { CrudFieldMeta } from '../../../core/crud/crud-field.decorator.js';
const fields = [
  { property: 'name', form: { component: 'input' } },
] as CrudFieldMeta[];
it('拒绝超限工作簿和与模板不匹配的列', async () => {
  await expect(
    readSheet(Buffer.alloc(640 * 1024 + 1).toString('base64'), fields, Object),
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
