import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-npm-'));
const npm = (args, dir = cwd) =>
  execFileSync('npm', args, { cwd: dir, shell: process.platform === 'win32', encoding: 'utf8' });
const write = (file, text) => writeFileSync(join(cwd, file), text);
try {
  const [archive] = JSON.parse(
    npm(
      ['pack', '--json', '--pack-destination', process.platform === 'win32' ? `"${cwd}"` : cwd],
      process.cwd(),
    ),
  );
  for (const { path } of archive.files)
    assert.match(path, /^(dist\/|README(\.ru)?\.md$|package\.json$)/);
  write(
    'package.json',
    JSON.stringify({
      private: true,
      scripts: {
        generate: 'spec2docs generate --format json --output cases.json',
        check: 'spec2docs check',
        types: 'tsc --noEmit',
        help: 'spec2docs --help',
      },
    }),
  );
  const latest = process.env.COMPAT === 'latest';
  npm([
    'install',
    '--ignore-scripts',
    '--no-audit',
    '--no-fund',
    '--fetch-retries=1',
    `./${archive.filename}`,
    latest ? 'typescript@latest' : 'typescript@5.9.3',
    latest ? '@playwright/test@latest' : '@playwright/test@1.56.1',
    '@types/node@22',
  ]);
  console.log(npm(['ls', '--depth=0']));
  for (const mode of ['module', 'commonjs']) {
    const load =
      mode === 'module'
        ? "import {defineConfig} from 'spec2docs'"
        : "const {defineConfig}=require('spec2docs')";
    execFileSync(
      process.execPath,
      [
        '--input-type=' + mode,
        '-e',
        load + ";if(defineConfig({testDir:'ok'}).testDir!=='ok')process.exit(1)",
      ],
      { cwd },
    );
  }
  assert.match(npm(['run', '--silent', 'help']), /check/);
  write(
    'tsconfig.json',
    JSON.stringify({
      compilerOptions: {
        strict: true,
        module: 'NodeNext',
        target: 'ES2022',
        types: ['node'],
        paths: { '@fixtures': ['./fixtures.ts'] },
      },
    }),
  );
  for (const ext of ['mts', 'cts'])
    write(
      'consumer.' + ext,
      "import {defineConfig, type Config} from 'spec2docs'; const config: Config = defineConfig({testDir:'tests',exporters:[{format:'markdown',grouping:'file'},{format:'xlsx',preset:'testit'}],validation:{'missing-steps':'error','unresolved-call':'warn'}});",
    );
  mkdirSync(join(cwd, 'tests/api'), { recursive: true });
  const marker = "import {writeFileSync} from 'node:fs'; writeFileSync('executed','yes');";
  write(
    'tests/cart.spec.ts',
    marker +
      `
    import {test, expect} from '@playwright/test';
    test('Cart',async()=>{
      await test.step('Open',async()=>{
        await expect(async()=>{
          expect(1, 'One item').toBe(1);
        }).toPass();
      });
    });`,
  );
  write(
    'fixtures.ts',
    marker +
      `
    import {test as base,mergeTests,expect} from '@playwright/test';
    class Table {
      verify(name:string){expect(1,\`Product \${name} is present\`).toBe(1)}
    }
    class Cart {table=new Table()}
    const ui=base.extend<{cart:Cart}>({cart: async ({},use)=>{
      await base.step('Prepare',async()=>{});
      await use(new Cart());
      await base.step('Cleanup',async()=>{});
    }});
    export const test=mergeTests(ui,base);
    `,
  );
  write(
    'tests/api/user.test.ts',
    marker +
      `
    import {test} from '@fixtures';
    test.beforeEach(async()=>test.step('Open',async()=>{}));
    test('Products',{tag:'@api',annotation:{type:'priority',description:'P1'}},async({cart})=>{
      await test.step('Check',async()=>cart.table.verify('Blue Top'));
    });`,
  );
  write('tests/helpers.ts', marker);
  write(
    'playwright.config.ts',
    marker +
      "import {defineConfig} from '@playwright/test'; export default defineConfig({testDir:'tests',projects:[{name:'web'},{name:'mobile'}]});",
  );
  npm(['run', '--silent', 'types']);
  const before = readdirSync(cwd);
  const output = npm(['run', '--silent', 'check']);
  console.log(output);
  assert.deepEqual(output.trim().split(/\r?\n/).slice(0, -1), [
    'tests/api/user.test.ts',
    'tests/cart.spec.ts',
  ]);
  assert.match(output, /Found 2 \| Valid 2 \| Skipped 0 \| Warnings 0/);
  assert.deepEqual(readdirSync(cwd), before);
  npm(['run', '--silent', 'generate']);
  assert.deepEqual(readdirSync(cwd).sort(), [...before, 'cases.json'].sort());
  const { cases } = JSON.parse(readFileSync(join(cwd, 'cases.json'), 'utf8'));
  assert.equal(cases.length, 2);
  assert.equal(cases[0].title, 'Products');
  assert.deepEqual(cases[0].projects, ['web', 'mobile']);
  assert.deepEqual(cases[0].tags, ['@api']);
  assert.equal(cases[0].priority, 'P1');
  assert.deepEqual(
    cases[0].preconditions.map((s) => s.title),
    ['Open', 'Prepare'],
  );
  assert.deepEqual(
    cases[0].postconditions.map((s) => s.title),
    ['Cleanup'],
  );
  const result = cases[0].steps[0].expectedResults[0];
  assert.equal(result.description, 'Product Blue Top is present');
  assert.equal(result.source.filePath, 'fixtures.ts');
  assert.equal(result.callStack[0].filePath, 'tests/api/user.test.ts');
  assert.equal(cases[1].title, 'Cart');
  assert.equal(cases[1].steps[0].title, 'Open');
  assert.deepEqual(
    cases[1].steps[0].expectedResults.map((r) => r.description),
    ['One item'],
  );
  const run = (...args) =>
    spawnSync(process.execPath, ['node_modules/spec2docs/dist/cli.js', ...args], {
      cwd,
      encoding: 'utf8',
    });
  write(
    'tests/mixed.spec.ts',
    marker +
      `
    import {test, expect} from '@playwright/test';
    test('Incomplete',()=>test.step('Read',async()=>{}));
    test('Complete',()=>test.step('Read',async()=>{expect(1,'Visible').toBe(1)}));`,
  );
  const checked = run('check');
  assert.equal(checked.status, 1);
  assert.match(checked.stderr, /Skipped \[Incomplete\] .*tests\/mixed\.spec\.ts:3:.*error D002/);
  assert.match(checked.stdout, /Found 4 \| Valid 3 \| Skipped 1 \| Warnings 0/);
  assert.deepEqual(readdirSync(cwd).sort(), [...before, 'cases.json'].sort());
  assert.deepEqual(JSON.parse(readFileSync(join(cwd, 'cases.json'), 'utf8')).cases, cases);
  const generated = run('generate', '--output', 'cases.json');
  assert.equal(generated.status, 1);
  assert.equal(generated.stderr, checked.stderr);
  assert.match(generated.stdout, /Found 4 \| Generated 3 \| Skipped 1 \| Warnings 0/);
  assert.deepEqual(
    JSON.parse(readFileSync(join(cwd, 'cases.json'), 'utf8')).cases.map((item) => item.title),
    ['Products', 'Cart', 'Complete'],
  );
  assert.deepEqual(readdirSync(cwd).sort(), [...before, 'cases.json'].sort());
  const bundle = run(
    'generate',
    '--format',
    'markdown',
    '--format',
    'json',
    '--format',
    'csv',
    '--format',
    'xlsx',
    '--output',
    'bundle',
  );
  assert.equal(bundle.status, 1);
  assert.equal(bundle.stderr, checked.stderr);
  assert.match(bundle.stdout, /Found 4 \| Generated 3 \| Skipped 1/);
  const bundleFile = (name) => readFileSync(join(cwd, 'bundle', name));
  assert.match(bundleFile('api/user.test.md').toString(), /Product Blue Top is present/);
  assert.match(bundleFile('cases.csv').toString(), /Product Blue Top is present/);
  assert.doesNotMatch(bundleFile('cases.csv').toString(), /Incomplete/);
  assert.equal(bundleFile('cases.xlsx').subarray(0, 2).toString(), 'PK');
  assert.deepEqual(bundleFile('cases.json'), readFileSync(join(cwd, 'cases.json')));
  const selected = run(
    'generate',
    'tests/api',
    '--tag',
    '@api',
    '--project',
    'web',
    '--project',
    'mobile',
    '--grep',
    'Products',
    '--preset',
    'testit',
    '--output',
    'feature.xlsx',
  );
  assert.equal(selected.status, 0, selected.stderr);
  assert.match(selected.stdout, /Found 1 \| Generated 1/);
  assert.equal(readFileSync(join(cwd, 'feature.xlsx')).subarray(0, 2).toString(), 'PK');
  write('spec2docs.config.ts', 'export default {testDir:42}');
  const invalid = run('check');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /testDir/);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
