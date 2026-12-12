import { Project, SyntaxKind } from 'ts-morph';
import { expect, it } from 'vitest';
import { CallResolver } from '../../src/analyzer/resolver.js';

function setup() {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { noLib: true } });
  const resolver = new CallResolver();
  const calls = (source: string) =>
    project.createSourceFile('spec.ts', source).getDescendantsOfKind(SyntaxKind.CallExpression);
  return { project, resolver, calls };
}

it('follows imported pages, this, typed nested components and aliased helpers to their bodies', () => {
  const { project, resolver, calls } = setup();
  const page = project.createSourceFile(
    'page.ts',
    `
 class Table { check(item:string){ throw Error(item) } }
 export class Cart {
   table=new Table();
   verify(item:string){ this.table.check(item) }
 }
 export const helper = (item:string) => item;
 export const other = function () { return 2 };
 `,
  );
  project.createSourceFile('index.ts', "export * from './page';");
  const statements = calls(`import {Cart,helper as show,other} from './index';
 function read({cart}:{cart:Cart}){ cart.verify("Blue"); show("Red"); other(); }`);
  const nested = page
    .getClassOrThrow('Cart')
    .getMethodOrThrow('verify')
    .getFirstDescendantByKindOrThrow(SyntaxKind.CallExpression);
  const targets = [...statements, nested].map((call) => resolver.resolve(call));
  expect(targets.map((fn) => fn && fn !== 'external' && fn.getBody()?.getText())).toEqual([
    '{ this.table.check(item) }',
    'item',
    '{ return 2 }',
    '{ throw Error(item) }',
  ]);
  expect(resolver.resolve(nested)).toBe(targets.at(-1));
});

it('separates library declarations, package implementations and Node builtins from unresolved user calls', () => {
  const { project, resolver, calls } = setup();
  project.createSourceFile('types.d.ts', 'declare function globalTool():void;');
  project.createSourceFile(
    'node_modules/vendor/index.ts',
    'export function vendorTool(){ throw Error() }',
  );
  const targets = calls(`import {vendorTool} from './node_modules/vendor';
 import {readFile} from 'node:fs/promises';
 import * as path from 'path';
 globalTool();vendorTool();readFile('a');path.join('b');unknown();missing.page();
 `).map((call) => resolver.resolve(call));
  expect(targets.map((value) => (typeof value === 'object' ? 'body' : value))).toEqual([
    'external',
    'external',
    'external',
    'external',
    undefined,
    undefined,
  ]);
});

it('follows overloads to implementations and excludes declarations without a body', () => {
  const { resolver, calls } = setup();
  const targets = calls(`
 function show(text:string):void;
 function show(text:unknown){ return; }
 class Page { check(x:string):void; check(x:unknown) { return; } }
 declare function missing():void;
 interface Unknown { call():void }
 declare const unresolved:Unknown;
 show('a');new Page().check('b');missing();unresolved.call();
 `).map((call) => resolver.resolve(call));
  expect(targets.map((fn) => fn && fn !== 'external' && fn.getBody()?.getText())).toEqual([
    '{ return; }',
    '{ return; }',
    undefined,
    undefined,
  ]);
  expect(targets.slice(2)).toEqual([undefined, undefined]);
});

it('follows explicitly typed callback variables and class properties to their initializers', () => {
  const { project, resolver, calls } = setup();
  project.createSourceFile(
    'checks.ts',
    `
 type Check=(x:string)=>string;
 export const verify:Check = x=>x;
 export class Page { assert:Check = function(x){return x}; }
 `,
  );
  const targets = calls(
    `import {verify as check,Page} from './checks';check("a");new Page().assert("b");`,
  ).map((call) => resolver.resolve(call));
  expect(targets.map((fn) => fn && fn !== 'external' && fn.getBody()?.getText())).toEqual([
    'x',
    '{return x}',
  ]);
});

it('resolves aliases without treating an imported external callback as local', () => {
  const { project, resolver, calls } = setup();
  project.createSourceFile('node_modules/vendor/index.ts', 'export const vendor = () => 10;');
  const targets = calls(`import {vendor} from './node_modules/vendor';
 const helper = () => 3;
 const alias = helper;
 alias();
 vendor();
 (unknown as any)();
 `).map((call) => resolver.resolve(call));
  expect(targets.map((fn) => (typeof fn === 'object' ? fn.getBody()?.getText() : fn))).toEqual([
    '3',
    'external',
    undefined,
  ]);
});
