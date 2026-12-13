import { expect, it } from 'vitest';
import { buildDocumentation } from '../../src/documentation/index.js';
import type { EventIR, TestIR } from '../../src/ir/index.js';

const source = { filePath: 'tests/shop/api/cart.spec.ts', line: 3, column: 1 };
const test: TestIR = {
  title: 'Remove',
  suite: ['Cart', 'Items'],
  source,
  callStack: [],
  events: [],
};

it('keeps test order and prefixes describe titles with directories relative to testDir', () => {
  const root = { ...test, source: { ...source, filePath: 'tests/home.spec.ts' }, suite: [] };
  expect(buildDocumentation([test, root], './tests').cases).toMatchObject([
    { title: 'Remove', suite: ['shop', 'api', 'Cart', 'Items'], source, callStack: [], steps: [] },
    { title: 'Remove', suite: [], source: root.source },
  ]);
});

function step(title: string, events: EventIR[] = []): EventIR {
  return { kind: 'step', source, callStack: [], conditional: false, title, events };
}

const check: EventIR = {
  kind: 'expect',
  source: { filePath: 'pages/cart.ts', line: 15, column: 5 },
  callStack: [source],
  conditional: false,
  matcher: 'toBeVisible',
  soft: true,
  not: false,
  poll: false,
};

it('orders results and substeps together and retains the origin of each nested result', () => {
  const events: EventIR[] = [
    { ...check, message: 'Outside' },
    step('Open'),
    step('Remove', [
      { ...check, message: 'Before' },
      check,
      step('Confirm', [{ ...check, message: 'Confirmed' }]),
      { ...check, message: 'After' },
    ]),
  ];
  const doc = buildDocumentation([{ ...test, events }], 'tests');
  expect(doc.cases[0]?.steps).toMatchObject([
    { title: 'Open', order: 0, source, callStack: [], steps: [], expectedResults: [] },
    {
      title: 'Remove',
      order: 1,
      expectedResults: [
        { description: 'Before', order: 0 },
        { description: 'After', order: 2 },
      ],
      steps: [
        {
          title: 'Confirm',
          order: 1,
          expectedResults: [
            { description: 'Confirmed', order: 0, source: check.source, callStack: [source] },
          ],
        },
      ],
    },
  ]);
});

it('includes the full source file name between independent directory and describe levels', () => {
  const input = [{ ...test, testDir: 'tests/shop' }];
  expect(buildDocumentation(input, 'tests', { includeFileName: true }).cases[0]?.suite).toEqual([
    'api',
    'cart.spec.ts',
    'Cart',
    'Items',
  ]);
  expect(buildDocumentation(input, 'tests', { includeDirectories: false }).cases[0]?.suite).toEqual(
    ['Cart', 'Items'],
  );
  expect(buildDocumentation(input, 'tests', { includeDescribe: false }).cases[0]?.suite).toEqual([
    'api',
  ]);
  expect(
    buildDocumentation(input, 'tests', { includeDirectories: false, includeDescribe: false })
      .cases[0]?.suite,
  ).toEqual([]);
});
