import { Project, SyntaxKind, type Node } from 'ts-morph';
import { expect, it } from 'vitest';
import { Fixtures } from '../../src/analyzer/fixtures.js';

function setup(definition: string, requests: string[], files: Record<string, string> = {}) {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { noLib: true } });
  for (const [name, text] of Object.entries(files)) project.createSourceFile(name, text);
  const file = project.createSourceFile(
    'sample.spec.ts',
    definition +
      '\n' +
      requests.map((key) => 'test("Example", async ({' + key + '})=>{});').join('\n'),
  );
  const calls = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((call) => call.getExpression().getText() === 'test');
  const warnings: string[] = [];
  const fixtures = new Fixtures(calls[0]!.getExpression(), (_, message) => warnings.push(message));
  const request = (index: number, phase: 'each' | 'all' = 'each') =>
    fixtures.request(calls[index]!.getArguments()[1]!, phase);
  return { fixtures, warnings, request };
}

const texts = (nodes: Node[]) => nodes.map((node) => node.getText());
const base = "import {test as base} from '@playwright/test';";

it('splits the requested fixture around use and preserves source locations', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({
   unused: async({},use)=>{doNotInclude();await use(0)},
   cart: async({},provide)=>{open();await provide(1);close();}
 });`,
    ['cart: basket'],
  );
  const before = request(0);
  expect(texts(before)).toEqual(['open();']);
  expect(before[0]?.getStartLineNumber()).toBe(4);
  expect(texts(fixtures.cleanup('test'))).toEqual(['close();']);
  expect(warnings).toEqual([]);
});

it('prepares dependencies once across hooks and tests and unwinds fixtures in reverse order', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({
   cart: async({user: account},use)=>{open();await use(1);clear();close();},
   user: async({},use)=>{login();await use(1);logout();},
   payment: async({cart,user},use)=>{pay();await use(1);refund();}
 });`,
    ['cart', 'payment,cart'],
  );
  expect(texts(request(0))).toEqual(['login();', 'open();']);
  expect(texts(request(1))).toEqual(['pay();']);
  expect(texts(fixtures.cleanup('test'))).toEqual([
    'refund();',
    'clear();',
    'close();',
    'logout();',
  ]);
  expect(warnings).toEqual([]);
});

it('resolves aliased fixture sets through re-exports, merging and chained extends', () => {
  const { request, fixtures, warnings } = setup("import {test} from './fixtures';", ['cart'], {
    'fixtures/index.ts': "export {it as test} from './custom';",
    'fixtures/custom.ts':
      base +
      `import {mergeTests as merge} from '@playwright/test';
 const a=base.extend({user:async({},use)=>{login();await use();logout();}});
 const b=base.extend({data:async({},use)=>{load();await use();unload();}});
 export const it=merge(a,b).extend({cart:async({user,data},use)=>{open();await use();close();}});`,
  });
  expect(texts(request(0))).toEqual(['login();', 'load();', 'open();']);
  expect(texts(fixtures.cleanup('test'))).toEqual(['close();', 'unload();', 'logout();']);
  expect(warnings).toEqual([]);
});

it('separates automatic worker and per-test lifetimes', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({
   audit:[async({},use)=>{record();await use();stop();},{auto:true}],
   db:[async({},use)=>{connect();await use();disconnect();},{auto:true,scope:'worker'}],
   user:async({db},use)=>{login();await use();logout();}
 });`,
    ['', 'user'],
  );
  expect(texts(request(0, 'all'))).toEqual(['connect();']);
  expect(texts(request(1))).toEqual(['record();', 'login();']);
  expect(texts(fixtures.cleanup('test'))).toEqual(['logout();', 'stop();']);
  expect(texts(request(0, 'all'))).toEqual([]);
  expect(texts(fixtures.cleanup('worker'))).toEqual(['disconnect();']);
  expect(warnings).toEqual([]);
});

it('reports dependency cycles once without inventing steps', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({
   a:async({b},use)=>{open();await use();close();},
   b:async({a},use)=>{prepare();await use();reset();}
 });`,
    ['a,b'],
  );
  expect(warnings).toEqual([]);
  expect(texts(request(0))).toEqual([]);
  expect(warnings).toEqual([expect.stringMatching(/cycle/i)]);
  expect(texts(fixtures.cleanup('test'))).toEqual([]);
});

it('resolves a self-named fixture override against the previous definition', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({page:async({page},use)=>{open();await use(page);close();}})
   .extend({page:async({page},use)=>{login();await use(page);logout();}});`,
    ['page'],
  );
  expect(texts(request(0))).toEqual(['open();', 'login();']);
  expect(texts(fixtures.cleanup('test'))).toEqual(['logout();', 'close();']);
  expect(warnings).toEqual([]);
});

it('splits try-finally around use without mistaking nested callbacks for the boundary', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({
   db:async({},use)=>{
     const nested=()=>use(1);
     try {connect();await use(2);save();}finally{disconnect();}
     clean();
   }
 });`,
    ['db'],
  );
  expect(texts(request(0))).toEqual(['const nested=()=>use(1);', 'connect();']);
  expect(texts(fixtures.cleanup('test'))).toEqual(['save();', 'disconnect();', 'clean();']);
  expect(warnings).toEqual([]);
});

it('accepts reusable fixture maps, aliases and function callbacks', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 async function database({},use){connect();await use();disconnect();}
 const options={database};
 const more={...options,async user({database},use){login();await use();logout();}};
 const extended=base.extend(more);
 const test=extended;`,
    ['user'],
  );
  expect(texts(request(0))).toEqual(['connect();', 'login();']);
  expect(texts(fixtures.cleanup('test'))).toEqual(['logout();', 'disconnect();']);
  expect(warnings).toEqual([]);
});

it('warns on ambiguous use boundaries and omits unclassifiable steps', () => {
  const { request, fixtures, warnings } = setup(
    base +
      `
 const test=base.extend({
   db:async({},use)=>{connect();if(enabled) await use();disconnect();},
   user:async({},use)=>{login();await use();await use();logout();}
 });`,
    ['db,user'],
  );
  expect(texts(request(0))).toEqual([]);
  expect(texts(fixtures.cleanup('test'))).toEqual([]);
  expect(warnings).toEqual([expect.stringMatching(/db.*use/), expect.stringMatching(/user.*use/)]);
});
