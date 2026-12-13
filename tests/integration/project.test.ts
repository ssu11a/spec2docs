import { existsSync, mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished } from 'vitest';
import { check, generate } from '../../src/core/index.js';
import type { Documentation } from '../../src/documentation/index.js';

function setup() {
  const cwd = mkdtempSync(join(tmpdir(), 'spec2docs-project-'));
  onTestFinished(() => rmSync(cwd, { recursive: true, force: true }));
  function write(path: string, text: string) {
    const target = join(cwd, path);
    mkdirSync(dirname(target), { recursive: true });
    writeFileSync(target, text);
  }
  return {
    cwd,
    write,
    run: (tsconfig?: string) => generate(cwd, tsconfig ? { tsconfig } : {}, 'cases.json'),
    read: () => JSON.parse(readFileSync(join(cwd, 'cases.json'), 'utf8')) as Documentation,
  };
}

it('uses the selected tsconfig to follow re-exports, extended fixtures and merged tests', async () => {
  const { write, run, read } = setup();
  write(
    'config/custom.json',
    JSON.stringify({
      compilerOptions: { baseUrl: '..', paths: { '@fixtures': ['fixtures/index.ts'] } },
    }),
  );
  write(
    'fixtures/index.ts',
    "export {test} from './test'; export {expect as verify} from '@playwright/test';",
  );
  write(
    'fixtures/test.ts',
    `import {test as base,mergeTests} from '@playwright/test';
 throw Error('must never execute');
 const ui=base.extend({});
 export const test=mergeTests(ui,base.extend({}));`,
  );
  write(
    'tests/cart.spec.ts',
    `import {test as scenario, verify} from '@fixtures';
 scenario('Cart',async()=>{await scenario.step('Open',()=>verify(1,'One item').toBe(1))});`,
  );
  expect(await run('config/custom.json')).toEqual({
    outputs: [{ path: 'cases.json', count: 1 }],
    count: 1,
    diagnostics: [],
    summary: { found: 1, skipped: 0 },
  });
  expect(read().cases[0]?.steps[0]?.expectedResults[0]?.description).toBe('One item');
});

it('links the calling step to a component assertion through this and isolates repeated calls', async () => {
  const { write, run, read } = setup();
  write(
    'components/table.ts',
    `import {expect} from '@playwright/test';
 throw Error("must not execute");
 export class Table {
   verify(productName:string){
     expect.poll(()=>0,{message:\`Product \${productName} is absent from the cart\`}).toBe(0);
   }
 }`,
  );
  write(
    'pages/cart.ts',
    `import {Table} from '../components/table';
 export class Cart {
   table=new Table();
   check(name:string){this.table.verify(name)}
 }`,
  );
  write('data.ts', "export const item={name:'Blue Top'};");
  write(
    'tests/cart.spec.ts',
    `import {test} from '@playwright/test';
 import {Cart} from '../pages/cart';
 import {item} from '../data';
 test('Cart',async({cart}:{cart:Cart})=>{
   await test.step('Remove',async()=>{
     cart.check(item.name);
     cart.check('Red Top');
   });
 });`,
  );
  expect(await run()).toEqual({
    outputs: [{ path: 'cases.json', count: 1 }],
    count: 1,
    diagnostics: [],
    summary: { found: 1, skipped: 0 },
  });
  const results = read().cases[0]?.steps[0]?.expectedResults;
  expect(results).toEqual(
    ['Blue Top', 'Red Top'].map((name, order) => ({
      description: 'Product ' + name + ' is absent from the cart',
      order,
      source: { filePath: 'components/table.ts', line: 5, column: 6 },
      callStack: [
        { filePath: 'tests/cart.spec.ts', line: 6 + order, column: 6 },
        { filePath: 'pages/cart.ts', line: 4, column: 23 },
      ],
    })),
  );
});

it('stops recursive expansion only along the current path', async () => {
  const { write, run, read } = setup();
  write(
    'tests/cycle.spec.ts',
    `import {test, expect} from '@playwright/test';
 function check(name:string){check(name);expect(1,name).toBe(1)}
 test('Loop',()=>test.step('Read',()=>{check('First');check('Second')}));`,
  );
  const { diagnostics } = await run();
  expect(diagnostics).toMatchObject([
    { code: 'A002', severity: 'warning', source: { line: 2 } },
    { code: 'A002' },
  ]);
  expect(read().cases[0]?.steps[0]?.expectedResults.map((r) => r.description)).toEqual([
    'First',
    'Second',
  ]);
});

it('warns about unresolved calls and stops at the configured depth', async () => {
  const { write, run, read } = setup();
  write('spec2docs.config.ts', 'export default {analysis:{maxDepth:1}}');
  write(
    'tests/depth.spec.ts',
    `import {test, expect} from '@playwright/test';
 function nested(){expect(1,'Too deep').toBe(1)}
 function helper(){nested();expect(1,'Kept').toBe(1)}
 test('Depth',()=>test.step('Read',()=>{missing();helper()}));`,
  );
  expect((await run()).diagnostics).toMatchObject([
    { code: 'A001', source: { line: 4 } },
    { code: 'A003', source: { line: 3 }, callStack: [{ line: 4 }] },
  ]);
  expect(read().cases[0]?.steps[0]?.expectedResults.map((r) => r.description)).toEqual(['Kept']);
});

it('reports missing custom and malformed TypeScript configuration files', async () => {
  const { write, run } = setup();
  write('tests/example.spec.ts', "import {test} from '@playwright/test'; test('Example',()=>{});");
  expect((await run('missing.json')).diagnostics).toMatchObject([
    { code: 'C002', severity: 'error', message: expect.stringContaining('missing.json') },
  ]);
  write('tsconfig.json', '{"compilerOptions": {');
  expect((await run()).diagnostics).toMatchObject([
    { code: 'C002', severity: 'error', message: expect.stringContaining('tsconfig.json') },
  ]);
});

it('rejects invalid syntax in a reached helper and keeps unrelated files out of analysis', async () => {
  const { write, run } = setup();
  write(
    'tests/page.spec.ts',
    "import {test} from '@playwright/test'; import {helper} from '../actions';test('Page',()=>test.step('Read',()=>helper()));",
  );
  write('actions.ts', 'export function helper(){const x = ;}');
  write('unrelated.ts', 'const y = ;');
  expect((await run()).diagnostics).toMatchObject([
    { code: 'A007', severity: 'error', source: { filePath: 'actions.ts' } },
  ]);
});

it('stops static expansion at the configured loop limit instead of truncating output', async () => {
  const { write, run } = setup();
  write('spec2docs.config.ts', 'export default {analysis:{maxLoopIterations:1}}');
  write(
    'tests/list.spec.ts',
    `import {test,expect} from '@playwright/test'; test('List',()=>test.step('Read',()=>{for(const x of ['a','b'])expect(1,x).toBe(1)}));`,
  );
  expect((await run()).diagnostics).toMatchObject([
    { code: 'A005', severity: 'error' },
    { code: 'D002' },
  ]);
});

it('bounds nested parameter sets for one declaration', async () => {
  const { write, run } = setup();
  write('spec2docs.config.ts', 'export default {analysis:{maxParameterizedCases:3}}');
  write(
    'tests/list.spec.ts',
    `import {test} from '@playwright/test'; for(const p of [1,2]) [3,4].forEach(q=>test('Same',()=>{}));`,
  );
  expect((await run()).diagnostics).toMatchObject([{ code: 'A005', severity: 'error' }]);
});

it('merges project matches per row and filters inherited tags before analyzing callbacks', async () => {
  const { write, run, read } = setup();
  write(
    'playwright.config.ts',
    `export default {projects:[
  {name:'web',testDir:'tests/ui',grep:/@shop/},
  {name:'mobile',testMatch:/ui\\/.*spec\\.ts$/,grepInvert:/@desktop/},
  {name:'setup'}
 ]}`,
  );
  write(
    'spec2docs.config.ts',
    `export default {excludeTags:['@private'],excludeProjects:['setup'],
 annotations:{priority:'level',customFields:{component:'area'}}}`,
  );
  write(
    'tests/ui/cart.spec.ts',
    `import {test,expect} from '@playwright/test';
 test.describe('Cart',{tag:'@shop',annotation:{type:'level',description:'P1'}},()=>{
 for(const item of ['One','Two'])test('Same',{annotation:{type:'area',description:item}},()=>test.step(item,()=>expect(1,'OK').toBe(1)));
 test('Same',{tag:'@desktop'},()=>test.step('Read',()=>expect(1,'OK').toBe(1)));
 test.describe('Hidden',{tag:'@private'},()=>test('Lost',()=>unresolved()));
 });`,
  );
  expect(await run()).toEqual({
    outputs: [{ path: 'cases.json', count: 3 }],
    count: 3,
    diagnostics: [],
    summary: { found: 3, skipped: 0 },
  });
  expect(read().cases).toMatchObject([
    {
      title: 'Same',
      suite: ['Cart'],
      projects: ['web', 'mobile'],
      priority: 'P1',
      customFields: { component: 'One' },
    },
    {
      title: 'Same',
      suite: ['Cart'],
      projects: ['web', 'mobile'],
      priority: 'P1',
      customFields: { component: 'Two' },
    },
    { title: 'Same', suite: ['Cart'], projects: ['web'] },
  ]);
});
it('discards excluded suites before dynamic loops and counts only selected rows', async () => {
  const { write, run } = setup();
  write(
    'spec2docs.config.ts',
    "export default {excludeTags:['@private'],analysis:{maxParameterizedCases:1}}",
  );
  write('playwright.config.ts', 'export default {grep:/Visible/}');
  write(
    'tests/filter.spec.ts',
    `import {test,expect} from '@playwright/test';
 test.describe('Hidden',{tag:'@private'},()=>{for(const r of rows()) test('Hidden',()=>{})});
 for(const title of ['Visible','Hidden']) test(title,()=>test.step('Read',()=>expect(1,'OK').toBe(1)));`,
  );
  expect(await run()).toEqual({
    outputs: [{ path: 'cases.json', count: 1 }],
    count: 1,
    diagnostics: [],
    summary: { found: 1, skipped: 0 },
  });
});

it('isolates analysis errors per row even for identical titles and locations', async () => {
  const { write, run, read } = setup();
  write(
    'tests/shop/list.spec.ts',
    `import {test,expect} from '@playwright/test';
 test.describe('Cart',()=>{
 for(const item of [[1],[1,2]])test('Same',()=>test.step('Read',()=>{
 expect(1,'Visible').toBe(1);
 for(const x of item)expect(1,'Item').toBe(1);
 }));
 });`,
  );
  write('spec2docs.config.ts', 'export default {analysis:{maxLoopIterations:1}}');
  expect(await run()).toMatchObject({
    count: 1,
    summary: { found: 2, skipped: 1 },
    diagnostics: [
      {
        code: 'A005',
        testTitle: 'shop > Cart > Same',
        testSource: { line: 3 },
        source: { line: 5 },
      },
    ],
  });
  expect(read().cases).toHaveLength(1);
  expect(read().cases[0]?.steps[0]?.expectedResults).toHaveLength(2);
});

it('uses the same rule levels for check and generate without writing diagnostics to JSON', async () => {
  const { cwd, write, run, read } = setup();
  write(
    'spec2docs.config.ts',
    `export default {validation:{'missing-results':'warn','missing-steps':'off','unresolved-call':'error'}}`,
  );
  write(
    'tests/data.spec.ts',
    `import {test,expect} from '@playwright/test';
 test('Empty',()=>{});
 test('Broken',()=>test.step('Read',()=>{missing();expect(1,'OK').toBe(1)}));`,
  );
  const result = await check(cwd);
  expect(result.diagnostics).toMatchObject([
    { code: 'D002', severity: 'warning', testTitle: 'Empty' },
    { code: 'A001', severity: 'error', testTitle: 'Broken' },
  ]);
  expect(existsSync(join(cwd, 'cases.json'))).toBe(false);
  expect(await run()).toEqual({
    outputs: [{ path: 'cases.json', count: 1 }],
    count: 1,
    summary: { found: 2, skipped: 1 },
    diagnostics: result.diagnostics,
  });
  expect(read().cases.map((c) => c.title)).toEqual(['Empty']);
  expect(read().cases[0]).not.toHaveProperty('diagnostics');
});

it('validates named callbacks and reports unavailable implementations by case', async () => {
  const { write, run, read } = setup();
  write('spec2docs.config.ts', "export default {validation:{'unresolved-call':'error'}}");
  write(
    'tests/named.spec.ts',
    `import {test,expect} from '@playwright/test';
 const impl=()=>test.step('Read',()=>expect(1,'Visible').toBe(1));
 test('Good',impl);
 test.only('Unknown',externalCallback);
 test.skip(flag,'Reason');`,
  );
  const result = await run();
  expect(result.summary).toEqual({ found: 2, skipped: 1 });
  expect(result.diagnostics).toContainEqual(
    expect.objectContaining({ code: 'A001', severity: 'error', testTitle: 'Unknown' }),
  );
  expect(read().cases.map((c) => c.title)).toEqual(['Good']);
});
it('preserves the export on syntax errors in requested fixtures with no lifecycle steps', async () => {
  const { write, run, cwd } = setup();
  write('cases.json', 'previous');
  write(
    'helper.ts',
    `import {test as base} from '@playwright/test';const bad = ;export const custom=base.extend({user: async({},use)=>{await use(42)}});`,
  );
  write(
    'tests/cart.spec.ts',
    `import {expect} from '@playwright/test'; import {custom} from '../helper'; custom('User',({user})=>custom.step('Read',()=>expect(user,'Visible').toBe(1)));`,
  );
  expect((await run()).diagnostics).toMatchObject([
    { code: 'A007', source: { filePath: 'helper.ts' } },
  ]);
  expect(readFileSync(join(cwd, 'cases.json'), 'utf8')).toBe('previous');
});
it('honors strict unresolved-call for an unknown declaration title before replacing output', async () => {
  const { write, run, cwd } = setup();
  write('cases.json', 'previous');
  write('spec2docs.config.ts', "export default {validation:{'unresolved-call':'error'}}");
  write(
    'tests/example.spec.ts',
    `import {test} from '@playwright/test'; test(dynamicTitle,()=>{});`,
  );
  expect((await run()).diagnostics).toContainEqual(
    expect.objectContaining({ code: 'A001', severity: 'error' }),
  );
  expect(readFileSync(join(cwd, 'cases.json'), 'utf8')).toBe('previous');
});
