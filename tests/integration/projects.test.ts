import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { parseConfig } from '../../src/analyzer/index.js';
import { resolveConfig } from '../../src/config/index.js';
import { discoverProjects, selectProjects } from '../../src/discovery/index.js';

function setup(...files: string[]) {
  const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-projects-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  for (const file of files) {
    const path = join(cwd, file);
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, 'throw Error("must never run")');
  }
  return async (playwright: string, spec = '{}', overrides: Record<string, unknown> = {}) => {
    const result = resolveConfig([
      parseConfig(
        'playwright.config.ts',
        'throw Error(); export default defineConfig(' + playwright + ');',
        'playwright',
      ),
      parseConfig('spec2docs.config.ts', 'export default ' + spec, 'spec2docs'),
      { kind: 'cli', values: overrides, sources: {}, diagnostics: [] },
    ]);
    expect(result.diagnostics).toEqual([]);
    if (!result.config) throw new Error('Missing config');
    return discoverProjects(cwd, result.config);
  };
}

it('groups shared browser files once, honors regex filters and excludes named projects before discovery', async () => {
  const discover = setup('tests/api/user.spec.ts', 'tests/shop/cart.spec.ts', 'tests/skip.ts');
  const files = await discover(
    String.raw`{
  projects:[
   {name:'web',testIgnore:/\/api\//},
   {name:'fox',testIgnore:['**/api/**']},
   {name:'api',testMatch:/\/api\/.*\.spec\.ts$/},
   {name:'setup',testDir:'missing'}
  ]
 }`,
    "{excludeProjects:['setup']}",
  );
  expect([...files.keys()]).toEqual(['tests/api/user.spec.ts', 'tests/shop/cart.spec.ts']);
  expect(files.get('tests/shop/cart.spec.ts')?.map((p) => p.name)).toEqual(['web', 'fox']);
  expect(files.get('tests/api/user.spec.ts')?.map((p) => p.name)).toEqual(['api']);
});

it('matches a full title with project, relative file, suites and tags and applies project grep overrides', async () => {
  const discover = setup('specs/shop/cart.spec.ts');
  const files = await discover(String.raw`{
  testDir:'specs',grep:/@smoke/g,grepInvert:/@skip/,
  projects:[
    {name:'web'},
    {name:'fox',grep:[/^fox shop\/cart\.spec\.ts Cart Buy/,/@fox/],grepInvert:[/@blocked/]}
  ]
 }`);
  const filePath = 'specs/shop/cart.spec.ts';
  const filter = (...tags: string[]) =>
    selectProjects(files.get(filePath) ?? [], {
      title: 'Buy',
      source: { filePath },
      suite: ['Cart'],
      tags,
    });
  expect(filter('@smoke')).toEqual({ projects: ['web', 'fox'], testDir: 'specs' });
  expect(filter('@smoke', '@skip')).toEqual({ projects: ['fox'], testDir: 'specs' });
  expect(filter('@smoke', '@blocked')).toEqual({ projects: ['web'], testDir: 'specs' });
  expect(filter('@blocked')).toBeUndefined();
});

it('applies CLI and Spec2Docs overrides to project fields without losing independent filters', async () => {
  const discover = setup('specs/one.ts', 'specs/sub/two.ts', 'specs/ignored.ts');
  const files = await discover(
    `{projects:[
 {name:'web',testDir:'pw',testMatch:'*.js',testIgnore:'ignored.ts'}
 ]}`,
    "{testDir:'docs',testMatch:'*.ts'}",
    { testDir: 'specs' },
  );
  expect([...files.keys()]).toEqual(['specs/one.ts']);
});

it('applies mixed regex and glob filters and inherits independent global patterns', async () => {
  const discover = setup(
    'tests/api/user.spec.ts',
    'tests/api/ignore.spec.ts',
    'tests/shop/cart.test.ts',
    'tests/shop/ignore.test.ts',
    'tests/excluded.js',
  );
  const files = await discover(String.raw`{
  testMatch:[/\.spec\.ts$/, '*.test.ts'], testIgnore:[/ignore\.spec\.ts$/, 'ignore.test.ts'],
  projects:[{name:'both'},{name:'only api',testMatch:'api/*.ts'}]
 }`);
  expect([...files.keys()]).toEqual(['tests/api/user.spec.ts', 'tests/shop/cart.test.ts']);
  expect(files.get('tests/api/user.spec.ts')?.map((p) => p.name)).toEqual(['both', 'only api']);
  expect(files.get('tests/shop/cart.test.ts')?.map((p) => p.name)).toEqual(['both']);
});
