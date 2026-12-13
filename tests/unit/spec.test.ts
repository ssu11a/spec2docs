import { expect, it } from 'vitest';
import { analyzeFile } from '../../src/analyzer/spec.js';

const path = 'tests/shop/cart.spec.ts';
const imports = "import { test, expect } from '@playwright/test';\n";
const analyze = (text: string) => analyzeFile(path, imports + text);

it('reads test declarations in source order without executing top-level code', () => {
  const result = analyze(`throw Error("do not run");
test('Cart', async () => {});
test(\`Checkout\`, {tag: '@shop'}, function () {});`);
  expect(result).toEqual({
    diagnostics: [],
    tests: [
      {
        title: 'Cart',
        suite: [],
        events: [],
        source: { filePath: path, line: 3, column: 1 },
        callStack: [],
      },
      {
        title: 'Checkout',
        tags: ['@shop'],
        suite: [],
        events: [],
        source: { filePath: path, line: 4, column: 1 },
        callStack: [],
      },
    ],
  });
});

it('visits inline describe callbacks and skips unrelated functions', () => {
  const result = analyze(`
function unused(){test('hidden',()=>{})}
test.describe('Shop', {tag:'@shop'}, ()=>{
 test.describe("Cart",function () {
  test('Add',()=>{});
 });
 test('Open',()=>{});
});
test('Home',()=>{});`);
  expect(result.tests.map(({ suite, title }) => [suite, title])).toEqual([
    [['Shop', 'Cart'], 'Add'],
    [['Shop'], 'Open'],
    [[], 'Home'],
  ]);
});

it('does not treat unrelated imports or shadowed bindings as Playwright tests', () => {
  expect(analyzeFile(path, "import {test} from 'vitest'; test('other',()=>{});").tests).toEqual([]);
  expect(analyze("{const test = custom; test('wrong', ()=>{})}").tests).toEqual([]);
});

it('retains the nearest step, assertions outside steps, and one-based source positions', () => {
  const result = analyze(`test('Review', async ()=>{
  expect(x, 'Outside').toBe(true);
  await test.step('Outer',async ()=>{
    const unused = ()=>expect(x,'Hidden').toBe(true);
    await test.step('Inner',()=>expect(x, 'Visible').toBeVisible(), { timeout: 500 });
    expect(x).toBeDefined();
  });
});`);
  expect(result.tests[0]?.events).toMatchObject([
    { kind: 'expect', message: 'Outside', source: { line: 3, column: 3 }, conditional: false },
    {
      kind: 'step',
      title: 'Outer',
      source: { filePath: path, line: 4, column: 9 },
      events: [
        {
          kind: 'step',
          title: 'Inner',
          events: [
            {
              kind: 'expect',
              message: 'Visible',
              source: { filePath: path, line: 6, column: 33 },
              matcher: 'toBeVisible',
              callStack: [],
            },
          ],
        },
        { kind: 'expect', matcher: 'toBeDefined' },
      ],
    },
  ]);
});

it('records nested toPass assertions exactly once and keeps the IR serializable', () => {
  const result = analyze(`test('Retry', async ()=>{
  await expect(async ()=>{
   expect.soft(x, "First").not.toBe(0);
   await expect.poll(()=>x,{message:'Next'}).toMatchCustom();
  },'Ready').toPass();
 });`);
  const events = result.tests[0]?.events;
  expect(events).toMatchObject([
    { matcher: 'toPass', message: 'Ready' },
    { matcher: 'toBe', soft: true, not: true, message: 'First' },
    { matcher: 'toMatchCustom', poll: true, message: 'Next' },
  ]);
  expect(JSON.parse(JSON.stringify(result))).toStrictEqual(result);
});

it('propagates conditional control flow into steps and resets it for siblings', () => {
  const result = analyze(`test('Optional',async()=>{
   if (enabled) await test.step('Maybe',()=>expect(x).toBe(true));
   switch (x) {case 1:expect(x).toBe(1);}
   enabled ? expect(x).toBe(1) : expect(x).toBe(2);
   enabled && expect(x).toBe(1);
   enabled || expect(x).toBe(2);
   enabled ?? expect(x).toBe(3);
   expect(enabled && x).toBe(true);
 });`);
  expect(result.tests[0]?.events).toMatchObject([
    { conditional: true, events: [{ conditional: true }] },
    ...Array(6).fill({ conditional: true }),
    { conditional: false },
  ]);
});

it('accepts untitled describe and reports unsupported declarations at their source', () => {
  const result = analyze(`test.describe(()=>{
 test('Inside',()=>test.step(dynamicTitle,()=>{}));
 test(dynamicTitle,()=>{});
 test('Other',externalCallback);
});`);
  expect(result.tests).toMatchObject([
    { title: 'Inside', suite: [], events: [] },
    { title: 'Other', diagnostics: [{ code: 'A001', source: { line: 5 } }] },
  ]);
  expect(result.tests[0]?.diagnostics).toMatchObject([
    { severity: 'warning', code: 'A001', source: { line: 3 } },
  ]);
  expect(result.diagnostics).toMatchObject([
    { severity: 'warning', code: 'A001', source: { line: 4 } },
  ]);
});

it('rejects a syntactically invalid file instead of trusting a partially recovered tree', () => {
  const result = analyze("test('valid',()=>{});\nconst broken = ;");
  expect(result.tests).toEqual([]);
  expect(result.diagnostics).toMatchObject([
    { severity: 'error', code: 'A007', source: { filePath: path, line: 3, column: 16 } },
  ]);
});

it('ignores callbacks, object methods and test-like methods unrelated to Playwright declarations', () => {
  const result = analyze(`
 test.test('Fake',()=>{});
 test('Actual',()=>{
   const page = { open() {expect(x,'method').toBe(1)} };
   class Hidden { field = expect(x,'field').toBe(1) }
   onEvent(()=>test.step('hidden',()=>{}));
   other.step('hidden',()=>{});
 });
 `);
  expect(result.tests).toMatchObject([{ title: 'Actual', events: [] }]);
});

it('records steps in expect and matcher arguments before the outer assertion', () => {
  const result = analyze(`test('Review', async ()=>{
  expect(await test.step('Count',async()=>{
   expect(1,'Inner').toBe(1);
   return 1;
  }), 'Outer').toBe(await test.step('Read',async()=>1));
 });`);
  expect(result.tests[0]?.events).toMatchObject([
    { kind: 'step', title: 'Count', events: [{ kind: 'expect', message: 'Inner' }] },
    { kind: 'step', title: 'Read', events: [] },
    { kind: 'expect', message: 'Outer' },
  ]);
});

it('accepts the Playwright default import for tests, describe and steps', () => {
  const result = analyzeFile(
    path,
    `import test from '@playwright/test';
 test.describe('Shop',()=>test('Review',()=>test.step('Read',async()=>{})));`,
  );
  expect(result.tests).toMatchObject([
    { suite: ['Shop'], title: 'Review', events: [{ title: 'Read' }] },
  ]);
});

it('unwraps grouping and type assertions around names and inline callbacks', () => {
  const result = analyze(`
 test.describe(('Shop' as const), (() => {
   test(('Review'), (async ()=> {
     await test.step(('Read' as const), (async ()=>{}) as Handler);
   }));
 }));`);
  expect(result.diagnostics).toEqual([]);
  expect(result.tests).toMatchObject([
    { suite: ['Shop'], title: 'Review', events: [{ title: 'Read' }] },
  ]);
});

it('accepts a grouped call target for Playwright methods', () => {
  const result = analyze(`
 (test.describe)('Shop',()=> test('Review',()=> (test.step)('Read',async()=>{})));`);
  expect(result.tests).toMatchObject([
    { suite: ['Shop'], title: 'Review', events: [{ title: 'Read' }] },
  ]);
});

it('resolves literal describe and step members while skipping computed methods', () => {
  const result = analyze(`
  test['describe']('Cart', () => test('Open', async () => {
    await test['step']('Read', async () => {});
    await test[method]('Dynamic', async () => {});
  }));`);
  expect(result.tests).toMatchObject([
    { suite: ['Cart'], title: 'Open', events: [{ title: 'Read' }] },
  ]);
});

it('resolves template step titles and messages through a helper with namespace imports', () => {
  const result = analyzeFile(
    path,
    `import * as pw from 'playwright/test';
 const name='Blue Top';
 function verify(product:string){
   pw.test.step(\`Open \${product}\`,()=>pw.expect(1,\`Visible: \${product}\`).toBe(1));
 }
 pw.test('Cart',()=>verify(name));`,
  );
  expect(result.tests[0]?.events).toMatchObject([
    { title: 'Open Blue Top', events: [{ message: 'Visible: Blue Top' }] },
  ]);
  expect(result.diagnostics).toEqual([]);
});

it('expands static arrays in helper calls inside a step in iteration order', () => {
  const result = analyze(`
 const products=[{name:'Blue Top'},{name:'Men Tshirt'}];
 function verify(item:{name:string}){expect(1,\`Found \${item.name}\`).toBe(1)}
 test('Basket',()=>test.step('Read',()=>{for(const product of products)verify(product)}));`);
  expect(result.tests[0]?.events).toMatchObject([
    { events: [{ message: 'Found Blue Top' }, { message: 'Found Men Tshirt' }] },
  ]);
});

it('rejects a dynamic loop that affects documentation but allows technical assertions', () => {
  const result = analyze(`test('Review',()=>test.step('Read',()=>{
  for(const entry of incoming)expect(entry).toBeTruthy();
  for(const entry of incoming)expect(entry,'Item exists').toBeTruthy();
 }));`);
  expect(result.tests[0]?.diagnostics).toMatchObject([
    { code: 'A004', severity: 'error', source: { line: 4 } },
  ]);
});

it('stops at unconditional exits while preserving calls in return expressions', () => {
  const result = analyze(`
 function f(){
   for(const name of ['First','Second']){
     expect(1,name).toBe(1);
     break;
     expect(1,'After break').toBe(1);
   }
   return expect(1,'Returned').toBe(1);
   expect(1,'Unreachable').toBe(1);
 }
 test('Return',()=>test.step('Read',()=>{f();expect(1,'Next').toBe(1)}));`);
  expect(result.tests[0]?.events).toMatchObject([
    { events: [{ message: 'First' }, { message: 'Returned' }, { message: 'Next' }] },
  ]);
});
it('preserves the caller when a helper step cannot be analyzed', () => {
  const result = analyze(`function helper(){test.step(dynamic,()=>{})}
 test('X',()=>helper());`);
  expect(result.tests[0]?.diagnostics).toMatchObject([
    { code: 'A001', source: { line: 2 }, callStack: [{ line: 3 }] },
  ]);
});
it('marks results guarded by an early return without affecting the calling block', () => {
  const result = analyze(`function helper(){if (flag) return;expect(1,'Optional').toBe(1)}
 test('X',()=>test.step('Read',()=>{helper();expect(1,'Always').toBe(1)}));`);
  expect(result.tests[0]?.events).toMatchObject([
    { events: [{ conditional: true }, { conditional: false }] },
  ]);
});
