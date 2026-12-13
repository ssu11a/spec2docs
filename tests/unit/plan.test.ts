import { it, expect } from 'vitest';
import { planExports } from '../../src/exporters/plan.js';
import type { TestCase } from '../../src/documentation/index.js';
const example: TestCase = {
  title: 'Read',
  suite: [],
  source: { filePath: 'tests/shop/cart.spec.ts', line: 1, column: 1 },
  callStack: [],
  tags: [],
  projects: [],
  modifiers: [],
  testData: {},
  customFields: {},
  steps: [],
  preconditions: [],
  postconditions: [],
};
const roots = new Map([[example.source.filePath, 'tests']]);
it('groups Markdown by source file and keeps nested directories by default', () => {
  expect(planExports({ cases: [example, example] }, roots)).toMatchObject([
    {
      path: 'docs/test-cases/shop/cart.spec.md',
      options: { format: 'markdown' },
      document: { cases: [example, example] },
    },
  ]);
});
it('preserves identical rows and treats case titles as data, never paths', () => {
  const row = { ...example, title: '../book: A/B' };
  const plans = planExports({ cases: [row, row] }, roots, [
    { format: 'json' },
    { format: 'xlsx', grouping: 'case', output: 'sheets' },
  ]);
  expect(plans.map((p) => p.path)).toEqual([
    'docs/test-cases/cases.json',
    'sheets/shop/cart.spec/001-book-A-B.xlsx',
    'sheets/shop/cart.spec/002-book-A-B.xlsx',
  ]);
  expect(plans.map((p) => p.document.cases.length)).toEqual([2, 1, 1]);
});
it('rejects invalid and overlapping destinations before any write', () => {
  const doc = { cases: [example] };
  expect(() => planExports(doc, roots, [{ format: 'csv', output: 'report.json' }])).toThrow(
    /format/,
  );
  expect(() =>
    planExports(doc, roots, [
      { format: 'csv', output: 'report.csv' },
      { format: 'csv', output: 'out/../report.csv' },
    ]),
  ).toThrow(/conflict/i);
  expect(() =>
    planExports(doc, roots, [
      { format: 'json', output: 'report.json' },
      { format: 'csv', output: 'report.json/data.csv' },
    ]),
  ).toThrow(/conflict/i);
  expect(() => planExports(doc, new Map([[example.source.filePath, 'other']]))).toThrow(/outside/);
});
it('rejects stems that would leave the output directory after stripping an extension', () => {
  const source = { ...example.source, filePath: 'tests/...ts' };
  expect(() =>
    planExports({ cases: [{ ...example, source }] }, new Map([[source.filePath, 'tests']]), [
      { format: 'markdown', grouping: 'case' },
    ]),
  ).toThrow(/outside/);
});
