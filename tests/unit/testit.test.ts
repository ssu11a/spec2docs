import ExcelJS from 'exceljs';
import { renderXlsx } from '../../src/exporters/xlsx.js';
import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Documentation } from '../../src/documentation/index.js';
import { testit } from '../../src/exporters/presets/testit.js';

function cart(): Documentation {
  return JSON.parse(readFileSync('tests/fixtures/cart/expected.json', 'utf8'));
}
const expected = JSON.parse(readFileSync('tests/fixtures/cart/testit.json', 'utf8'));

it('formats a Test IT metadata row followed by numbered action rows with paired results', () => {
  expect(testit(cart())).toEqual(expected);
});

it('separates lifecycle phases, associates test data by name and keeps custom attributes', () => {
  const doc = cart();
  const test = doc.cases[0]!;
  test.description = 'Scenario';
  test.priority = 'High';
  test.tags = ['@ui', '@smoke'];
  test.testData = { email: 'New email', user: 'Test user' };
  test.customFields = { component: 'Shop' };
  test.preconditions = [{ ...test.steps[0]!, title: 'Register {email}' }];
  test.postconditions = [{ ...test.steps[0]!, title: 'Remove account' }];
  doc.cases.push({
    ...test,
    steps: [],
    preconditions: [],
    postconditions: [],
    customFields: { region: 'EU' },
  });
  const { headers, rows } = testit(doc);
  expect(headers.slice(17)).toEqual(['component', 'region']);
  expect(rows).toHaveLength(6);
  expect(rows[0]?.slice(8)).toEqual([
    'user: Test user',
    'Scenario',
    '',
    'High',
    '',
    '',
    '',
    '',
    '@ui, @smoke',
    'Shop',
    '',
  ]);
  expect(rows[1]?.slice(4, 9)).toEqual(['1. Register {email}', '', '', '', 'email: New email']);
  expect(rows[2]?.[5]).toBe('1. Открыть корзину');
  expect(rows[4]?.slice(4, 9)).toEqual(['', '', '1. Remove account', '', '']);
  expect(rows[5]?.slice(17)).toEqual(['', 'EU']);
  expect(rows[5]?.[8]).toBe('email: New email\nuser: Test user');
});

it('preserves the import template after serializing and reading the workbook', async () => {
  const bytes = await renderXlsx(cart(), { format: 'xlsx', preset: 'testit' });
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(Uint8Array.from(bytes).buffer);
  const sheet = workbook.getWorksheet('Test Cases')!;
  expect(sheet.rowCount).toBe(4);
  expect(sheet.columnCount).toBe(17);
  const actual = Array.from({ length: sheet.rowCount }, (_, i) =>
    Array.from({ length: sheet.columnCount }, (_, j) => sheet.getCell(i + 1, j + 1).text),
  );
  expect(actual).toEqual([expected.headers, ...expected.rows]);
});
it('keeps absent optional attributes empty even when names overlap object properties', () => {
  const doc = cart();
  doc.cases.push({ ...doc.cases[0]!, customFields: { constructor: 'A' } });
  expect(testit(doc).rows[0]?.[17]).toBe('');
});
