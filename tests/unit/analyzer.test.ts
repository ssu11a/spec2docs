import { resolveConfig } from '../../src/config/index.js';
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
    projects: [{ testDir: './other' }],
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

it('resolves Spec2Docs exclusions, annotation names and the data set limit', () => {
  const source = `export default {
 excludeProjects:['setup'],excludeTags:['@manual'],
 annotations:{description:'summary',priority:'level',testDataPrefix:'data.',customFields:{component:'area'}},
 analysis:{maxParameterizedCases:5}
 }`;
  const parsed = parseConfig(spec2docs, source, 'spec2docs');
  const result = resolveConfig([parsed]);
  expect(result.diagnostics).toEqual([]);
  expect(result.config).toMatchObject({
    excludeProjects: ['setup'],
    excludeTags: ['@manual'],
    annotations: {
      description: 'summary',
      priority: 'level',
      testDataPrefix: 'data.',
      customFields: { component: 'area' },
    },
    analysis: { maxParameterizedCases: 5 },
  });
});

it('reads Playwright regex literals and keeps static projects alongside dynamic fields', () => {
  const layer = parseConfig(
    playwright,
    String.raw`export default {
  testMatch: [/\.spec\.ts$/i,'**/*.test.ts'],
  grep: /@cart/,
  projects:[
    {name:'web', testIgnore:/\/api\//,use:{...devices['Desktop Chrome']}},
    {name:'api', testMatch:/\/api\//,grepInvert: getGrep()}
  ]
 }`,
    'playwright',
  );
  expect(layer.values).toEqual({
    testMatch: [/\.spec\.ts$/i, '**/*.test.ts'],
    grep: /@cart/,
    projects: [
      { name: 'web', testIgnore: /\/api\// },
      { name: 'api', testMatch: /\/api\// },
    ],
  });
  expect(layer.diagnostics).toMatchObject([
    {
      code: 'A006',
      source: { line: 6 },
      message: expect.stringContaining('projects[1].grepInvert'),
    },
  ]);
});

it('rejects invalid limits and names on the nested configuration field', () => {
  const parsed = parseConfig(
    spec2docs,
    `export default {
  analysis:{maxParameterizedCases:0},annotations:{priority:'',customFields:{component:false}},excludeTags:['']
 }`,
    'spec2docs',
  );
  const result = resolveConfig([parsed]);
  expect(result.config).toBeUndefined();
  expect(result.diagnostics.map((d) => d.message.split(':')[0])).toEqual([
    'analysis.maxParameterizedCases',
    'annotations.priority',
    'annotations.customFields.component',
    'excludeTags.0',
  ]);
});

it('reports a dynamic project once and falls back to global settings', () => {
  const layer = parseConfig(
    playwright,
    "export default { testDir: 'specs', projects: [getProject()] }",
    'playwright',
  );
  expect(layer.values).toEqual({ testDir: 'specs' });
  expect(layer.diagnostics).toMatchObject([
    { code: 'A006', message: expect.stringContaining('projects[0]') },
  ]);
});

it('reads validation levels only from static Spec2Docs settings', () => {
  const text = `throw Error('must never run');
export default defineConfig({validation: {'missing-steps': 'warn', 'unresolved-call': 'off'} as const});`;
  const layer = parseConfig(spec2docs, text, 'spec2docs');
  expect(layer.diagnostics).toEqual([]);
  expect(layer.values.validation).toEqual({ 'missing-steps': 'warn', 'unresolved-call': 'off' });
  expect(layer.sources.validation).toEqual({ filePath: spec2docs, line: 2, column: 30 });
  expect(parseConfig(playwright, text, 'playwright').values).toEqual({});
});

it.each(['process.env.LEVEL', '{...unknown}', 'readLevel()'])(
  'rejects a dynamic validation level %s without evaluating it',
  (expression) => {
    const layer = parseConfig(
      spec2docs,
      `export default {validation:{'missing-steps':${expression}}}`,
      'spec2docs',
    );
    expect(resolveConfig([layer]).diagnostics).toMatchObject([
      {
        code: 'C001',
        source: { filePath: spec2docs, line: 1, column: 17 },
        message: expect.stringContaining('missing-steps'),
      },
    ]);
  },
);

it('statically reads export jobs, custom column order and hierarchy from Spec2Docs only', () => {
  const text = `throw Error('must never execute');
 export default defineConfig({
   hierarchy:{includeDirectories:false,includeFileName:true},
   exporters:[{format:'markdown',grouping:'file'}, {format:'csv',delimiter:';',columns:{title:'Case', 'customFields.area':'Area'}} as const] as const
 });`;
  const layer = parseConfig(spec2docs, text, 'spec2docs');
  expect(layer.diagnostics).toEqual([]);
  expect(layer.values).toEqual({
    hierarchy: { includeDirectories: false, includeFileName: true },
    exporters: [
      { format: 'markdown', grouping: 'file' },
      { format: 'csv', delimiter: ';', columns: { title: 'Case', 'customFields.area': 'Area' } },
    ],
  });
  expect(parseConfig(playwright, text, 'playwright').values).toEqual({});
});

it('rejects unknown columns even when valid columns are present', () => {
  const layer = parseConfig(
    spec2docs,
    `export default {exporters:[{format:'csv',columns:{title:'Case', '__proto__':'Invalid'}}]}`,
    'spec2docs',
  );
  expect(resolveConfig([layer]).diagnostics).toMatchObject([
    { code: 'C001', message: expect.stringContaining('__proto__') },
  ]);
});

it.each([
  'jobs()',
  '[createExporter()]',
  "[{format:'csv',columns:readColumns()}]",
  "[{format:'json',output:process.env.FILE}]",
])('rejects unsupported dynamic exporters %s without partial output', (expression) => {
  const layer = parseConfig(spec2docs, `export default {exporters:${expression}}`, 'spec2docs');
  const result = resolveConfig([layer]);
  expect(result.config).toBeUndefined();
  expect(result.diagnostics[0]).toMatchObject({
    code: 'C001',
    source: { filePath: spec2docs, line: 1, column: 17 },
  });
});
