import { expect, it } from 'vitest';
import { parseConfig } from '../../src/analyzer/index.js';

const playwright = 'playwright.config.ts';
const spec2docs = 'spec2docs.config.ts';

it('reads global discovery settings without importing Playwright or running user code', () => {
  const layer = parseConfig(
    playwright,
    `import {defineConfig} from '@playwright/test';
throw Error('must never run');
export default defineConfig({
  testDir: './e2e',
  testMatch: ['**/*.ui.ts', '**/*.api.ts'],
  testIgnore: '**/skip/**',
  projects: [{testDir: './other'}]
});`,
    'playwright',
  );
  expect(layer.values).toEqual({
    testDir: './e2e',
    testMatch: ['**/*.ui.ts', '**/*.api.ts'],
    testIgnore: '**/skip/**',
  });
  expect(layer.sources.testDir).toEqual({ filePath: playwright, line: 4, column: 3 });
  expect(layer.diagnostics).toEqual([]);
});

it('warns at dynamic Playwright fields and keeps independent literals', () => {
  const layer = parseConfig(
    playwright,
    `export default {
  testDir: process.env.SECRET,
  testMatch: '**/*.api.ts',
  testIgnore: ['**/skip/*', someFunction()]
}`,
    'playwright',
  );
  expect(layer.diagnostics).toMatchObject([
    {
      code: 'A006',
      severity: 'warning',
      message: expect.stringContaining('testDir'),
      source: { filePath: playwright, line: 2, column: 3 },
    },
    { code: 'A006', severity: 'warning', message: expect.stringContaining('testIgnore') },
  ]);
  expect(layer.values).toStrictEqual({ testMatch: '**/*.api.ts' });
});

it('reports unsupported or dynamic Spec2Docs keys as errors and passes static values to validation', () => {
  const layer = parseConfig(
    spec2docs,
    `export default defineConfig({
    testDri:'typo', testIgnore: getPatterns(), testDir: 42, tsconfig:'./tsconfig.app.json'
  })`,
    'spec2docs',
  );
  expect(layer.diagnostics).toMatchObject([
    { severity: 'error', message: expect.stringContaining('testDri') },
    { severity: 'error', message: expect.stringContaining('testIgnore') },
  ]);
  expect(layer.values).toEqual({ testDir: 42, tsconfig: './tsconfig.app.json' });
});

it('accepts quoted properties, literal templates and type annotations', () => {
  const layer = parseConfig(
    spec2docs,
    "export default ({ 'testDir': `tests`, testMatch: ['*.ts'] as const } satisfies Config)",
    'spec2docs',
  );
  expect(layer.values).toEqual({ testDir: 'tests', testMatch: ['*.ts'] });
});

it('warns when Playwright exports an unknown object instead of silently using defaults', () => {
  const layer = parseConfig(playwright, 'export default loadSettings()', 'playwright');
  expect(layer.diagnostics).toMatchObject([
    { code: 'A006', severity: 'warning', source: { filePath: playwright, line: 1, column: 16 } },
  ]);
});

it('discards stale fields that could be overridden by a spread or shorthand', () => {
  const layer = parseConfig(
    playwright,
    `export default {
    testDir: 'old', ...base, testMatch: '**/*.api.ts', testIgnore: '**/old/*', testIgnore
  }`,
    'playwright',
  );
  expect(layer.values).toStrictEqual({ testMatch: '**/*.api.ts' });
  expect(Object.keys(layer.sources)).toEqual(['testMatch']);
  expect(layer.diagnostics).toMatchObject([
    { code: 'A006' },
    { code: 'A006', message: expect.stringContaining('testIgnore') },
  ]);
});

it('does not trust a recovered AST after a syntax error', () => {
  const layer = parseConfig(spec2docs, "export default { testDir: 'partial'", 'spec2docs');
  expect(layer.values).toStrictEqual({});
  expect(layer.diagnostics).toMatchObject([
    { severity: 'error', source: { filePath: spec2docs, line: 1 } },
  ]);
});

it('does not silently trust the first argument of a merged config', () => {
  const layer = parseConfig(
    playwright,
    "export default defineConfig({testDir:'first'}, external)",
    'playwright',
  );
  expect(layer.values).toStrictEqual({});
  expect(layer.diagnostics).toMatchObject([{ code: 'A006' }]);
});

it('preserves invalid primitive literals for field validation', () => {
  const layer = parseConfig(
    playwright,
    'export default {testDir:false, tsconfig:null}',
    'playwright',
  );
  expect(layer.values).toStrictEqual({ testDir: false, tsconfig: null });
  expect(layer.diagnostics).toEqual([]);
});

it('reads traversal settings only from Spec2Docs without evaluating expressions', () => {
  const text = 'export default {analysis: {maxDepth: 3}}';
  expect(parseConfig(spec2docs, text, 'spec2docs').values).toEqual({ analysis: { maxDepth: 3 } });
  expect(parseConfig(playwright, text, 'playwright').values).toEqual({});
  expect(
    parseConfig(spec2docs, 'export default {analysis:{maxDepth: getDepth()}}', 'spec2docs').values,
  ).toStrictEqual({ analysis: { maxDepth: null } });
});
