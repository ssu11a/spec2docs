import { analyzeProject } from '../../src/analyzer/project.js';
import { existsSync, mkdtempSync, mkdirSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { expect, it, onTestFinished } from 'vitest';
import { run } from '../../src/cli/run.js';
import { filterSelection, discoverProjects } from '../../src/discovery/index.js';

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-filter-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  const write = (path: string, text: string) => {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  };
  const cli = async (...args: string[]) => {
    const stdout: string[] = [],
      stderr: string[] = [];
    const status = await run(
      args,
      cwd,
      (line) => stdout.push(line),
      (line) => stderr.push(line),
    );
    return { status, stdout, stderr };
  };
  return { cwd, write, cli };
}

const config = {
  testDir: 'tests',
  testMatch: ['**/*.spec.ts'],
  testIgnore: [],
  tsconfig: 'tsconfig.json',
};

it('unions exact paths and directory descendants without matching sibling prefixes', async () => {
  const { cwd, write } = setup();
  write('tests/shop/a.spec.ts', '');
  write('tests/shop2/a.spec.ts', '');
  write('tests/shop2/b.spec.ts', '');
  const { acceptsFile } = await filterSelection(cwd, config, {
    paths: ['tests/shop/', join(cwd, 'tests/shop2/b.spec.ts')],
  });
  const all = await discoverProjects(cwd, config);
  expect([...all.keys()].filter(acceptsFile)).toEqual([
    'tests/shop/a.spec.ts',
    'tests/shop2/b.spec.ts',
  ]);
});

it('unions requested projects before discovery and intersects inherited tags and titles', async () => {
  const { cwd, write } = setup();
  write('tests/shop/a.spec.ts', '');
  const all = {
    ...config,
    projects: [{ name: 'a' }, { name: 'b' }, { name: 'skip', testDir: 'missing' }],
  };
  const selected = await filterSelection(cwd, all, {
    projects: ['b', 'a', 'a'],
    tags: ['@shop', '@cart'],
    grep: ['^Cart > Remove$'],
  });
  const result = await discoverProjects(cwd, selected.config);
  expect(result.get('tests/shop/a.spec.ts')?.map((p) => p.name)).toEqual(['a', 'b']);
  const test = { title: 'Remove', suite: ['Cart'], tags: ['@cart'] };
  expect(selected.acceptsTest(test)).toBe(true);
  expect(selected.acceptsTest({ ...test, tags: ['@cart2'] })).toBe(false);
  expect(selected.acceptsTest({ ...test, title: 'Clear' })).toBe(false);
});
it.each([
  { projects: ['a', 'missing'] },
  { projects: ['setup'] },
  { grep: ['['] },
  { grep: [' '] },
  { paths: ['not-found'] },
  { paths: [''] },
  { tags: [''] },
])('rejects invalid filters %j', async (selection) => {
  const { cwd } = setup();
  await expect(
    filterSelection(
      cwd,
      { ...config, projects: [{ name: 'a' }, { name: 'setup' }], excludeProjects: ['setup'] },
      selection,
    ),
  ).rejects.toThrow();
});
it('discards nonmatching cases before analyzing their callbacks', async () => {
  const { cwd } = setup();
  const path = 'tests/cart.spec.ts';
  const code = `import {test} from '@playwright/test'; test('Other',()=>missing());test('Keep',()=>{});`;
  const result = analyzeProject(
    cwd,
    new Map([[path, code]]),
    config,
    new Map([[path, [{ name: 'a', testDir: 'tests' }]]]),
    (test) => test.title === 'Keep',
  );
  expect(result.diagnostics).toEqual([]);
  expect(result.tests.map((test) => test.title)).toEqual(['Keep']);
});

it('applies the same combined selection to check and generate without duplicating tests', async () => {
  const { cwd, write, cli } = setup();
  write(
    'playwright.config.ts',
    "export default {projects:[{name:'a'},{name:'b'},{name:'c',testDir:'absent'}]}",
  );
  write('spec2docs.config.ts', "export default {excludeTags:['@private']}");
  write(
    'tests/shop/cart.spec.ts',
    `import {test,expect} from '@playwright/test';
 test.describe('Cart',{tag:'@shop'},()=>{
 test('Read',()=>test.step('Open',()=>expect(1,'Visible').toBe(1)));
 test('Read',{tag:'@private'},()=>{});
 test('Edit',()=>unresolved());
 });
 test('Read',()=>{});`,
  );
  write('tests/shop2/broken.spec.ts', 'const x = ;');
  const args = [
    'tests/shop',
    'tests/shop/cart.spec.ts',
    '--project',
    'a',
    '--project',
    'b',
    '--tag',
    '@other',
    '--tag',
    '@shop',
    '--grep',
    'Read$',
  ];
  const checked = await cli('check', ...args);
  expect(checked).toEqual({
    status: 0,
    stderr: [],
    stdout: ['tests/shop/cart.spec.ts', 'Found 1 | Valid 1 | Skipped 0 | Warnings 0'],
  });
  expect(existsSync(join(cwd, 'docs'))).toBe(false);
  const generated = await cli('generate', ...args, '--output', 'cases.json');
  expect(generated).toMatchObject({ status: 0, stderr: [] });
  expect(JSON.parse(readFileSync(join(cwd, 'cases.json'), 'utf8')).cases).toMatchObject([
    { title: 'Read', projects: ['a', 'b'] },
  ]);
});

it('preserves previous exports on invalid project, path and expression filters', async () => {
  const { cwd, write, cli } = setup();
  write('cases.json', 'previous');
  write('tests/page.spec.ts', "import {test} from '@playwright/test'; test('Example',()=>{});");
  for (const args of [['--project', 'missing'], ['tests/not-found'], ['--grep', '[']]) {
    const result = await cli('generate', ...args, '--output', 'cases.json');
    expect(result.status).toBe(1);
    expect(result.stderr.join(' ')).toContain('C001');
    expect(readFileSync(join(cwd, 'cases.json'), 'utf8')).toBe('previous');
  }
});
