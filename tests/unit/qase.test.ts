import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import { stringify } from 'csv-stringify/sync';
import type { Documentation } from '../../src/documentation/index.js';
import { qase } from '../../src/exporters/presets/qase.js';

function cart(): Documentation {
  return JSON.parse(readFileSync('tests/fixtures/cart/expected.json', 'utf8'));
}
it('defines parent suites before cases and distinguishes repeated names by ancestry', () => {
  const test = cart().cases[0]!;
  const { headers, rows } = qase({
    cases: [test, test, { ...test, suite: ['api', 'Cart'] }, { ...test, suite: [] }],
  });
  expect(headers[0]).toBe('v2.id');
  expect(rows.map((row) => row.slice(20, 24))).toEqual([
    ['1', '', 'shop', '1'],
    ['2', '1', 'Cart', '1'],
    ['3', '', 'api', '1'],
    ['4', '3', 'Cart', '1'],
    ['2', '1', 'Cart', ''],
    ['2', '1', 'Cart', ''],
    ['4', '3', 'Cart', ''],
    ['', '', '', ''],
  ]);
});
it('aligns classic steps, empty results and nested steps in the official v2 column order', () => {
  const doc = cart();
  const { headers, rows } = qase(doc);
  expect(stringify([headers, ...rows])).toBe(readFileSync('tests/fixtures/cart/qase.csv', 'utf8'));
  expect(doc).toEqual(cart());
});
it('preserves metadata, setup checks and multiline data without shifting step indices', () => {
  const doc = cart();
  const test = doc.cases[0]!;
  test.tags = ['@cart', '@regression'];
  test.priority = 'High';
  test.description = 'Cart';
  test.testData = { item: '"Hat"\nBlue' };
  test.preconditions = [test.steps[1]!];
  test.postconditions = [test.steps[0]!];
  const row = qase(doc).rows[2]!;
  expect(row[2]).toBe('Cart');
  expect(row[3]).toContain('1.1. Expected: Ошибки нет');
  expect(row[4]).toBe('1. Открыть корзину');
  expect(row[5]).toBe('@cart,@regression');
  expect(row[6]).toBe('high');
  expect(row[17]).toBe('1. ' + JSON.stringify('item: "Hat"\nBlue') + '\n2. ""\n\t1. ""\n');
});
it('aligns named data with actions and nested results', () => {
  const doc = cart();
  const test = doc.cases[0]!;
  test.testData = { item: 'Hat', total: '42', context: 'shop' };
  test.steps[1]!.title = 'Remove {item}';
  test.steps[1]!.steps[0]!.expectedResults[0]!.description = 'Total {total}';
  expect(qase(doc).rows[2]![17]).toBe('1. "context: shop"\n2. "item: Hat"\n\t1. "total: 42"\n');
});
