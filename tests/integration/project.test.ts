import { mkdirSync, mkdtempSync, writeFileSync, readFileSync, rmSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { tmpdir } from 'node:os';
import { expect, it, onTestFinished } from 'vitest';
import { generate } from '../../src/core/index.js';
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
  expect(await run('config/custom.json')).toEqual({ count: 1, diagnostics: [] });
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
  expect(await run()).toEqual({ count: 1, diagnostics: [] });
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
  expect((await run()).diagnostics).toMatchObject([{ code: 'A005', severity: 'error' }]);
});
