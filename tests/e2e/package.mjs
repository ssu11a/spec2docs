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
      "import {defineConfig, type Config} from 'spec2docs'; const config: Config = defineConfig({testDir:'tests'});",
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
  assert.match(output, /completeness is not checked/);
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
  write('spec2docs.config.ts', 'export default {testDir:42}');
  const invalid = spawnSync(process.execPath, ['node_modules/spec2docs/dist/cli.js', 'check'], {
    cwd,
    encoding: 'utf8',
  });
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /testDir/);
} finally {
  rmSync(cwd, { recursive: true, force: true });
}
