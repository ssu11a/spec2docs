import { readMetadata } from '../../src/analyzer/metadata.js';
import { Project, SyntaxKind } from 'ts-morph';
import { expect, it } from 'vitest';
import { bindForEach, evaluateText } from '../../src/analyzer/evaluator.js';

function source(text: string, helpers = '') {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { noLib: true } });
  project.createSourceFile('helpers.ts', helpers);
  return project.createSourceFile('cases.ts', text);
}

it('binds destructured forEach items, indices and the original array in separate frames', () => {
  const file = source(`
    const rows = [{ id: 'one' }, { id: 'two' }] as const;
    rows.forEach(({id: title},index,all) => {
      test(\`\${index}: \${title} of \${all.length}\`, () => {});
    });
  `);
  const [loop, test] = file.getDescendantsOfKind(SyntaxKind.CallExpression);
  const title = test?.getArguments()[0];
  if (!loop || !title) throw new Error('Missing test declaration');
  const frames = bindForEach(loop, new Map());
  expect(frames?.map((frame) => evaluateText(title, frame))).toEqual([
    '0: one of 2',
    '1: two of 2',
  ]);
});

it('distinguishes empty collections from dynamic loops and unrelated methods', () => {
  function bind(text: string) {
    return bindForEach(
      source(text).getFirstDescendantByKindOrThrow(SyntaxKind.CallExpression),
      new Map(),
    );
  }
  expect(bind('[].forEach(function(){})')).toEqual([]);
  expect(bind('items.forEach(()=>{})')).toBeUndefined();
  expect(bind('[0].map(()=>{})')).toBeUndefined();
  expect(bind('[0].forEach(cb)')).toBeUndefined();
});

it('projects description, priority and test data and retains unmapped annotations', () => {
  const details = source(`
    const details={tag:['@cart','@ui','@cart'],annotation:[
      {type:'description',description:'Удаление товара'},
      {type:'priority',description:'High'},
      {type:'testData.name',description:'Existing item'},
      {type:'owner',description:'QA'},
      {type:'knownIssue'}
    ]};
  `)
    .getVariableDeclarationOrThrow('details')
    .getInitializerOrThrow();
  expect(readMetadata(details, new Map())).toEqual({
    tags: ['@cart', '@ui'],
    description: 'Удаление товара',
    priority: 'High',
    testData: { name: 'Existing item' },
    annotations: [{ type: 'owner', description: 'QA' }, { type: 'knownIssue' }],
  });
});

it('matches configured annotation types and maps them to requested custom field names', () => {
  const details = source(`
 const details={tag:'@one',annotation:[
 {type:'summary',description:'Title'},
 {type:'severity',description:'critical'},
 {type:'data.account',description:'Buyer'},
 {type:'area',description:'Store'},
 {type:'priority',description:'legacy'}
 ]};`)
    .getVariableDeclarationOrThrow('details')
    .getInitializerOrThrow();
  expect(
    readMetadata(details, new Map(), {
      description: 'summary',
      priority: 'severity',
      testDataPrefix: 'data.',
      customFields: { component: 'area' },
    }),
  ).toEqual({
    tags: ['@one'],
    description: 'Title',
    priority: 'critical',
    testData: { account: 'Buyer' },
    customFields: { component: 'Store' },
    annotations: [{ type: 'priority', description: 'legacy' }],
  });
});

it('resolves imported metadata factories with rest parameters without running their modules', () => {
  const file = source(
    `
 import {details as info} from './helpers';
 const first=info('@cart','@store');
 const second=info('@products');`,
    `
 throw Error('do not run');
 export const details=(...tags:string[])=>({
  tag:['@regression',...tags],
  annotation:{type:'@allure.label.severity',description:'normal'}
 });
 `,
  );
  const [first, second] = file
    .getVariableDeclarations()
    .map((v) => readMetadata(v.getInitializer(), new Map()));
  expect(first).toEqual({
    tags: ['@regression', '@cart', '@store'],
    annotations: [{ type: '@allure.label.severity', description: 'normal' }],
  });
  expect(second?.tags).toEqual(['@regression', '@products']);
});

it('resolves nested static returns per frame while rejecting recursive or conditional factories', () => {
  const file = source(`
 function tags(name:string) {return ['@ui', name];}
 function details(name:string) {
   const tag=tags(name);
   return { tag,annotation:{type:'priority',description:'P1'} };
 }
 const more = (label:string) => details(label);
 function cycle(){return cycle()}
 function branch(){if(unknown)return {tag:'@first'};return {tag:'@second'}}
 function blocked(){throw Error('stop');return {tag:'@blocked'}}
 const result=more('@cart');
 const recursive=cycle();
 const dynamic=branch();
 const unreachable=blocked();`);
  const read = (name: string) =>
    readMetadata(file.getVariableDeclarationOrThrow(name).getInitializer(), new Map());
  expect(read('result')).toEqual({ tags: ['@ui', '@cart'], priority: 'P1' });
  expect(read('recursive')).toEqual({});
  expect(read('dynamic')).toEqual({});
  expect(read('unreachable')).toEqual({});
});

it('resolves metadata helper arguments and preserves parameter values for each row', () => {
  const file = source(`
 const makeTag=(name:string)=>'@'+name;
 const info=(tag:string)=>({tag});
 [{name:'one'},{name:'two'}].forEach(({name})=>{
   test('Item',info(makeTag(name)),()=>{});
 });`);
  const [loop, test] = file.getDescendantsOfKind(SyntaxKind.CallExpression);
  if (!loop || !test) throw Error('Missing test declaration');
  const frames = bindForEach(loop, new Map());
  expect(frames?.map((frame) => readMetadata(test.getArguments()[1], frame))).toEqual([
    { tags: ['@one'] },
    { tags: ['@two'] },
  ]);
});

it('retains explicit exclusion tags and annotations alongside unknown values', () => {
  const file = source(`
 const details={tag:['@no-docs',process.env.SECRET],annotation:[
   dynamic(),{type:'priority',description:'P2'},{type:unknown}
 ]};`);
  expect(
    readMetadata(file.getVariableDeclarationOrThrow('details').getInitializer(), new Map()),
  ).toEqual({
    tags: ['@no-docs'],
    priority: 'P2',
  });
});
