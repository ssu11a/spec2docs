import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Documentation } from '../../src/documentation/index.js';
import ExcelJS from 'exceljs';
import { renderCsv } from '../../src/exporters/csv.js';
import { renderXlsx } from '../../src/exporters/xlsx.js';
import { table } from '../../src/exporters/table.js';

function cart(): Documentation {
  return JSON.parse(readFileSync('tests/fixtures/cart/expected.json', 'utf8'));
}

it('keeps the original order and step numbers of nested results in CSV', () => {
  const doc = cart();
  expect(renderCsv(doc, { format: 'csv' })).toBe(
    readFileSync('tests/fixtures/cart/expected.csv', 'utf8'),
  );
  expect(doc).toEqual(cart());
});

it('keeps together the actions and results of each lifecycle phase and aligns custom fields', () => {
  const doc = cart();
  const test = doc.cases[0]!;
  doc.cases.push({ ...test, customFields: { region: 'EU' } });
  test.testData = { item: 'SKU 1', email: 'New email' };
  test.customFields = { component: 'Orders' };
  const step = test.steps[1]!;
  test.preconditions = [step];
  test.postconditions = [test.steps[0]!];
  const { headers, rows } = table(doc, { format: 'csv' });
  expect(headers.slice(-2)).toEqual(['component', 'region']);
  expect(rows[0]?.slice(5, 7)).toEqual([
    '1. Удалить товар\n1. Expected: В корзине один товар\n1.1. Подтвердить\n1.1. Expected: Ошибки нет\n1. Expected: Корзина пуста',
    'item: SKU 1\nemail: New email',
  ]);
  expect(rows[0]?.[9]).toBe('1. Открыть корзину');
  expect(rows[0]?.slice(-2)).toEqual(['Orders', '']);
  expect(rows[1]?.slice(-2)).toEqual(['', 'EU']);
});

it('writes one row per top-level step with ordered columns, quoted delimiters and blank results', () => {
  const doc = cart();
  const test = doc.cases[0]!;
  test.title = 'Quoted "text"; next\nline';
  test.customFields = { component: 'Shop' };
  expect(
    renderCsv(doc, {
      format: 'csv',
      delimiter: ';',
      rowMode: 'step',
      columns: {
        title: 'Case',
        expectedResults: 'Expected',
        steps: 'Action',
        'customFields.component': 'Area',
      },
    }),
  ).toBe(
    `Case;Expected;Action;Area
"Quoted ""text""; next
line";;1. Открыть корзину;Shop
"Quoted ""text""; next
line";"2. В корзине один товар
2.1. Ошибки нет
2. Корзина пуста";"2. Удалить товар
2.1. Подтвердить";Shop
`,
  );
});

it('preserves metadata and emits a row even when missing steps are allowed', () => {
  const doc = cart();
  const test = doc.cases[0]!;
  test.steps = [];
  test.projects = ['api', 'ui'];
  test.modifiers = ['slow'];
  test.annotations = [{ type: 'issue', description: '123' }, { type: 'pending' }];
  expect(
    renderCsv(doc, {
      format: 'csv',
      rowMode: 'step',
      columns: { projects: 'Projects', modifiers: 'Flags', annotations: 'Details', steps: 'Steps' },
    }),
  ).toBe('Projects,Flags,Details,Steps\n"api, ui",slow,"issue: 123\npending",\n');
});

it('writes a readable Excel workbook with wrapped text, a fixed header and literal cell values', async () => {
  const doc = cart();
  doc.cases[0]!.title = '=1+1';
  doc.cases[0]!.customFields = { component: 'Orders' };
  const bytes = await renderXlsx(doc, { format: 'xlsx', rowMode: 'step' });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  expect(workbook.worksheets.map((s) => s.name)).toEqual(['Test Cases']);
  const sheet = workbook.getWorksheet('Test Cases')!;
  expect(sheet.views[0]).toMatchObject({ state: 'frozen', ySplit: 1 });
  expect(sheet.rowCount).toBe(3);
  expect(sheet.getCell('B2').value).toBe('=1+1');
  expect(sheet.getCell('H1').value).toBe('Steps');
  expect(sheet.getCell('I2').text).toBe('');
  expect(sheet.getCell('H3').text).toBe('2. Удалить товар\n2.1. Подтвердить');
  expect(sheet.getCell('I3').text).toBe(
    '2. В корзине один товар\n2.1. Ошибки нет\n2. Корзина пуста',
  );
  expect(sheet.getCell('I3').alignment.wrapText).toBe(true);
  expect(sheet.getCell('L3').text).toBe('Orders');
});

it('rejects an oversized Excel cell before creating an unreadable workbook', async () => {
  const doc = cart();
  doc.cases[0]!.description = 'a'.repeat(32768);
  await expect(renderXlsx(doc, { format: 'xlsx' })).rejects.toThrow(/row 2, column 3.*32767/);
});
it('round trips literal Excel escapes and control characters without text loss', async () => {
  const doc = cart();
  const title = 'Literal _x000D_ X\u0001Y\r\nNext';
  doc.cases[0]!.title = title;
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(await renderXlsx(doc, { format: 'xlsx' })).buffer);
  expect(workbook.worksheets[0]?.getCell('B2').text).toBe(title);
});
