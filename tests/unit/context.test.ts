import { expect, it } from 'vitest';
import { analyzeFile } from '../../src/analyzer/spec.js';
import { buildDocumentation } from '../../src/documentation/index.js';

function cases(text: string) {
  const analysis = analyzeFile(
    'tests/cart.spec.ts',
    "import { test, expect } from '@playwright/test';\n" + text,
  );
  expect(analysis.diagnostics).toEqual([]);
  return buildDocumentation(analysis.tests, 'tests').cases;
}

it('applies scoped hooks registered before or after a case in execution order', () => {
  const list = cases(`
 test.beforeEach(()=>test.step('outer',()=>{}));
 test.describe('Cart',()=>{
   test.beforeAll('open',()=>test.step('open',()=>{}));
   test('Remove',()=>test.step('body',()=>{}));
   test.afterEach(()=>test.step('inner clean',()=>{}));
   test.afterAll(()=>test.step('close',()=>{}));
   test.beforeEach(()=>test.step('inner',()=>expect(1,'ready').toBe(1)));
 });
 test('Other',()=>{});
 test.afterEach(()=>test.step('outer clean',()=>{}));
 test.beforeAll(()=>test.step('start',()=>{}));
 test.afterAll(()=>test.step('finish',()=>{}));`);
  expect(list[0]?.preconditions.map((s) => s.title)).toEqual(['start', 'open', 'outer', 'inner']);
  expect(list[0]?.steps.map((s) => s.title)).toEqual(['body']);
  expect(list[0]?.postconditions.map((s) => s.title)).toEqual([
    'inner clean',
    'outer clean',
    'close',
    'finish',
  ]);
  expect(list[0]?.preconditions[3]?.expectedResults[0]).toMatchObject({
    description: 'ready',
    source: { line: 9 },
  });
  expect(list[1]?.preconditions.map((s) => s.title)).toEqual(['start', 'outer']);
  expect(list[1]?.postconditions.map((s) => s.title)).toEqual(['outer clean', 'finish']);
});

it('includes focused and skipped siblings and records only explicit modifiers', () => {
  const list = cases(`
 test.describe.only('Shop',()=>{
   test.slow();
   test.skip('Skipped',()=>{});
   test.fixme('Later',()=>{});
   test.fail('Failure',()=>{});
   test('Regular',()=>{test.skip(enabled); test.fail(); if(x)test.slow()});
 });
 test.describe.skip('Deferred',()=>test.only('Item',()=>{}));
 test('Other',()=>{test.fixme(true);test.slow()});
 test('Last',()=>{});`);
  expect(list.map((t) => t.modifiers)).toEqual([
    ['only', 'slow', 'skip'],
    ['only', 'slow', 'fixme'],
    ['only', 'slow', 'fail'],
    ['only', 'slow', 'fail'],
    ['skip', 'only'],
    ['slow'],
    [],
  ]);
});

it('isolates nested rows and preserves duplicate titles and values', () => {
  const list = cases(`
 for(const prefix of ['A','B']){
   test.describe(prefix,()=>{
    test.beforeEach(()=>test.step(\`Before \${prefix}\`,()=>{}));
    [{value:1},{value:1}].forEach(({value},index)=>{
     test('Same',()=>test.step(\`Read \${prefix} \${index}\`,()=>expect(value,\`Found \${value}\`).toBe(1)));
    });
    test.afterAll(()=>test.step(\`After \${prefix}\`,()=>{}));
   });
 }`);
  expect(
    list.map((t) => [
      t.suite,
      t.preconditions[0]?.title,
      t.steps[0]?.title,
      t.steps[0]?.expectedResults[0]?.description,
      t.postconditions[0]?.title,
    ]),
  ).toEqual(
    ['A', 'B'].flatMap((p) =>
      [0, 1].map((i) => [[p], 'Before ' + p, 'Read ' + p + ' ' + i, 'Found 1', 'After ' + p]),
    ),
  );
});

it('reports dynamic parameter sources without inventing a single case', () => {
  const result = analyzeFile(
    'a.spec.ts',
    `import {test} from '@playwright/test';
 for(const item of load()) test(item,()=>{});
 load().forEach(x=>test('X',()=>{}));
 unrelated.forEach(x=>console.log(x));`,
  );
  expect(result.tests).toEqual([]);
  expect(result.diagnostics.map((d) => [d.code, d.source?.line])).toEqual([
    ['A004', 2],
    ['A004', 3],
  ]);
});

it('inherits tags, priority and data by key but keeps the description local', () => {
  const list = cases(`
 const details=(...tags:string[])=>({tag:['@suite',...tags],annotation:[
 {type:'description',description:'Only this test'},{type:'testData.name',description:'Child'}]});
 test.describe('Cart',{tag:['@shop','@suite'],annotation:[
 {type:'description',description:'Never inherited'},{type:'priority',description:'High'},
 {type:'testData.name',description:'Parent'},{type:'testData.size',description:'Small'}]},()=>{
  test('One',details('@first'),()=>{});
  test('Two',{annotation:{type:'priority',description:'Low'}},()=>{});
 });`);
  expect(list[0]).toMatchObject({
    tags: ['@shop', '@suite', '@first'],
    description: 'Only this test',
    priority: 'High',
    testData: { name: 'Child', size: 'Small' },
  });
  expect(list[1]).toMatchObject({
    tags: ['@shop', '@suite'],
    priority: 'Low',
    testData: { name: 'Parent', size: 'Small' },
  });
  expect(list[1]).not.toHaveProperty('description');
});

it('resolves fixture dependencies once per case and unwinds test then worker scope', () => {
  const list = cases(`
 const custom=test.extend({
   db:[async({},use)=>{await test.step('DB',()=>{});await use({});await test.step('Drop DB',()=>{})},{scope:'worker',auto:true}],
   user:async({db},use)=>{await test.step('Login',()=>{});await use(1);await test.step('Logout',()=>{})},
   unused:async({},use)=>{await test.step('Unused',()=>{});await use(1)}
 });
 custom.beforeAll(()=>custom.step('All',()=>{}));
 custom.beforeEach(({user})=>custom.step('Each',()=>{}));
 custom.afterEach(()=>custom.step('After',()=>{}));
 custom.afterAll(()=>custom.step('End',()=>{}));
 for(const name of ['One','Two'])custom(name,({user})=>custom.step('Body',()=>{}));`);
  expect(list).toHaveLength(2);
  for (const test of list) {
    expect(test.preconditions.map((s) => s.title)).toEqual(['DB', 'All', 'Login', 'Each']);
    expect(test.postconditions.map((s) => s.title)).toEqual(['After', 'Logout', 'End', 'Drop DB']);
  }
});

it('does not promote conditional modifiers to suite modifiers', () => {
  expect(cases("if (flag) {test.skip()} test('Visible',()=>{})")[0]?.modifiers).toEqual([]);
});
it('reports unsupported loop declarations without inventing a single case', () => {
  const result = analyzeFile(
    'loop.spec.ts',
    "import {test} from '@playwright/test'; while(next()) test('Row',()=>{});",
  );
  expect(result.diagnostics).toMatchObject([{ code: 'A004' }]);
  expect(result.tests).toEqual([]);
});
it('preserves nesting and focus through serial and parallel describe variants', () => {
  expect(
    cases("test.describe.parallel('A',()=>test.describe.serial.only('B',()=>test('X',()=>{})))"),
  ).toMatchObject([{ suite: ['A', 'B'], modifiers: ['only'] }]);
});
it('stops collecting declarations after direct loop exits', () => {
  expect(
    cases(
      "for(const x of ['A','B']){test(x,()=>{});break;} [1,2].forEach(x=>{return test('Live',()=>{});test('Dead',()=>{})})",
    ).map((c) => c.title),
  ).toEqual(['A', 'Live', 'Live']);
});
it('collects setup calls in use arguments and resolves static auto options', () => {
  const result = analyzeFile(
    'tests/x.spec.ts',
    `import {test as base} from '@playwright/test';
 const opts={auto:true} as const;
 const test=base.extend({user:[async({},use)=>{await base.step('Start',()=>{}); await use(await base.step('Login',()=>42)); await base.step('End',()=>{})},opts]});
 test('X',()=>{});`,
  );
  expect(result.tests[0]).toMatchObject({
    preconditions: [{ title: 'Start' }, { title: 'Login' }],
    postconditions: [{ title: 'End' }],
  });
});
