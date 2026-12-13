import { expect, it } from 'vitest';
import { resolveConfig } from '../../src/config/index.js';
import { defineConfig } from '../../src/index.js';

it('uses discovery defaults and overrides individual fields in ascending priority', () => {
  expect(resolveConfig([]).config).toEqual({
    testDir: './tests',
    testMatch: ['**/*.{spec,test}.ts'],
    testIgnore: [],
    tsconfig: './tsconfig.json',
  });
  const layers = [
    { testDir: 'pw', testMatch: '**/*.pw.ts' },
    defineConfig({ testDir: 'docs', testIgnore: ['**/slow.ts'] }),
    { testDir: 'cli' },
  ].map((values) => ({ values, sources: {}, diagnostics: [] }));
  expect(resolveConfig(layers).config).toEqual({
    testDir: 'cli',
    testMatch: ['**/*.pw.ts'],
    testIgnore: ['**/slow.ts'],
    tsconfig: './tsconfig.json',
  });
});

it('reports invalid fields with their source even when a later layer overrides them', () => {
  const source = { filePath: 'spec2docs.config.ts', line: 2, column: 3 };
  const result = resolveConfig([
    {
      values: { testDir: 42, testMatch: [], tsconfig: '  ' },
      sources: { testDir: source },
      diagnostics: [],
    },
    { values: { testDir: 'valid' }, sources: {}, diagnostics: [] },
  ]);
  expect(result.config).toBeUndefined();
  expect(result.diagnostics).toEqual([
    expect.objectContaining({
      severity: 'error',
      source,
      message: expect.stringContaining('testDir'),
    }),
    expect.objectContaining({ message: expect.stringContaining('testMatch') }),
    expect.objectContaining({ message: expect.stringContaining('tsconfig') }),
  ]);
});

it('allows an empty ignore list to clear inherited exclusions', () => {
  const layers = [{ testIgnore: '**/slow/**' }, { testIgnore: [] }].map((values) => ({
    values,
    sources: {},
    diagnostics: [],
  }));
  expect(resolveConfig(layers).config?.testIgnore).toEqual([]);
});

it('accepts a positive traversal depth and reports invalid nested settings', () => {
  const layer = (maxDepth: number) => ({
    values: { analysis: { maxDepth } },
    sources: {},
    diagnostics: [],
  });
  expect(resolveConfig([layer(3)]).config?.analysis).toEqual({ maxDepth: 3 });
  for (const value of [0, 1.2]) {
    expect(resolveConfig([layer(value)]).diagnostics).toMatchObject([
      { severity: 'error', message: expect.stringContaining('analysis.maxDepth') },
    ]);
  }
});

it('accepts a typed subset of documented rules with error, warn and off levels', () => {
  const values = defineConfig({
    validation: { 'missing-steps': 'off', 'missing-results': 'warn', 'unresolved-call': 'error' },
  });
  const result = resolveConfig([{ values, sources: {}, diagnostics: [] }]);
  expect(result.diagnostics).toEqual([]);
  expect(result.config?.validation).toEqual(values.validation);
});

it.each([
  ['missing-step', 'warn'],
  ['missing-steps', 'warning'],
  ['__proto__', 'off'],
])('reports invalid validation rule %s or level %s with its source', (name, level) => {
  const source = { filePath: 'spec2docs.config.ts', line: 2, column: 3 };
  const result = resolveConfig([
    { values: { validation: { [name]: level } }, sources: { validation: source }, diagnostics: [] },
  ]);
  expect(result.config).toBeUndefined();
  expect(result.diagnostics).toMatchObject([
    { code: 'C001', severity: 'error', source, message: expect.stringContaining(name) },
  ]);
});

it('accepts typed export jobs and independent hierarchy options in order', () => {
  const values = defineConfig({
    hierarchy: { includeDirectories: false, includeFileName: true, includeDescribe: false },
    exporters: [
      { format: 'markdown', grouping: 'file' },
      { format: 'json', grouping: 'case', output: 'json' },
      {
        format: 'csv',
        delimiter: ';',
        columns: { title: 'Case', 'customFields.area': 'Area' },
        rowMode: 'case',
      },
      { format: 'xlsx', grouping: 'project', rowMode: 'step' },
    ],
  });
  const result = resolveConfig([{ values, sources: {}, diagnostics: [] }]);
  expect(result.diagnostics).toEqual([]);
  expect(result.config).toMatchObject(values);
});

it.each([
  { exporters: [] },
  { exporters: [{ format: 'html' }] },
  { exporters: [{ format: 'markdown', rowMode: 'case' }] },
  { exporters: [{ format: 'json', columns: { title: 'Case' } }] },
  { exporters: [{ format: 'xlsx', delimiter: ';' }] },
  { exporters: [{ format: 'csv', delimiter: '' }] },
  { exporters: [{ format: 'csv', delimiter: '\n' }] },
  { exporters: [{ format: 'csv', delimiter: '"' }] },
  { exporters: [{ format: 'xlsx', columns: {} }] },
  { exporters: [{ format: 'xlsx', columns: { unexpected: 'No' } }] },
  { exporters: [{ format: 'csv', columns: { 'customFields.': 'Invalid' } }] },
  { exporters: [{ format: 'csv', columns: { title: ' ' } }] },
  { exporters: [{ format: 'csv', output: '  ' }] },
  { exporters: [{ format: 'xlsx', preset: 'not-supported' }] },
  { hierarchy: { includeFileName: 'yes' } },
  { hierarchy: { directories: true } },
])('rejects invalid format options or hierarchy %j at their source', (values) => {
  const source = { filePath: 'spec2docs.config.ts', line: 4, column: 5 };
  const result = resolveConfig([
    { values, sources: { exporters: source, hierarchy: source }, diagnostics: [] },
  ]);
  expect(result.config).toBeUndefined();
  expect(result.diagnostics[0]).toMatchObject({ code: 'C001', severity: 'error', source });
});
