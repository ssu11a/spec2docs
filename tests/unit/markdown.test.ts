import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';
import type { Documentation } from '../../src/documentation/index.js';
import { renderMarkdown } from '../../src/exporters/markdown.js';

const fixture = (name: string) => readFileSync('tests/fixtures/cart/expected.' + name, 'utf8');
const cart: Documentation = JSON.parse(fixture('json'));

it('numbers nested actions independently of interleaved results and keeps the model intact', () => {
  expect(renderMarkdown(cart)).toEqual(fixture('md'));
  expect(cart).toEqual(JSON.parse(fixture('json')));
});

it('includes every phase, metadata and the origin of results from helpers', () => {
  const test = cart.cases[0]!;
  const action = test.steps[1]!;
  const result = action.expectedResults[0]!;
  const hook = {
    ...action,
    steps: [],
    title: 'Hook',
    expectedResults: [{ ...result, source: { filePath: 'pages/setup.ts', line: 9, column: 3 } }],
  };
  const md = renderMarkdown({
    cases: [
      {
        ...test,
        priority: 'High',
        tags: ['@shop', '@cart'],
        projects: ['api', 'firefox'],
        modifiers: ['slow'],
        description: 'Read the cart',
        testData: { product: 'Blue Top' },
        customFields: { owner: 'Alice' },
        annotations: [{ type: 'note', description: 'Ready' }, { type: 'manual' }],
        preconditions: [hook],
        postconditions: [hook],
      },
      test,
    ],
  });
  for (const row of [
    'Priority | High',
    'Tags | @shop, @cart',
    'Projects | api, firefox',
    'Modifiers | slow',
    'Description | Read the cart',
    'Test data | product — Blue Top',
    'Custom fields | owner — Alice',
    'Annotations | note — Ready<br>manual',
  ])
    expect(md).toContain('| ' + row + ' |');
  expect(md.match(/^## .+$/gm)).toEqual(['## Удаление товара', '## Удаление товара']);
  expect(md.match(/^### .+$/gm)).toEqual([
    '### Preconditions',
    '### Steps',
    '### Postconditions',
    '### Steps',
  ]);
  expect(md.split('| 1 | Hook | В корзине один товар<br>pages/setup.ts:9:3 |')).toHaveLength(3);
});

it('escapes Markdown and HTML before inserting line breaks and table separators', () => {
  const test = cart.cases[0]!;
  const action = test.steps[0]!;
  const md = renderMarkdown({
    cases: [
      {
        ...test,
        title: 'A *title*\r\n# Next',
        suite: [],
        testData: { 'x|y': '<script> & "ok"' },
        steps: [{ ...action, title: '[Open](url)\nB | C' }],
      },
    ],
  });
  expect(md).toContain('## A \\*title\\*<br>\\# Next');
  expect(md).toContain('| Test data | x\\|y — &lt;script&gt; &amp; "ok" |');
  expect(md).toContain('| 1 | \\[Open\\](url)<br>B \\| C |  |');
  expect(md).not.toContain('| Suite |');
});

it('keeps parent actions before nested steps even when no result precedes the child', () => {
  const test = cart.cases[0]!;
  const parent = test.steps[1]!;
  const action = { ...parent, expectedResults: [parent.expectedResults[1]!] };
  const md = renderMarkdown({ cases: [{ ...test, steps: [action] }] });
  expect(md.split('### Steps\n\n')[1]).toContain(
    [
      '| 1 | Удалить товар |  |',
      '| 1.1 | Подтвердить | Ошибки нет |',
      '| 1 |  | Корзина пуста |',
    ].join('\n'),
  );
});
