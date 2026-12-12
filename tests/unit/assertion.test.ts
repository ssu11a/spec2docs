import { isPlaywrightImport } from '../../src/analyzer/syntax.js';
import { Project, SyntaxKind } from 'ts-morph';
import { expect, it } from 'vitest';
import { readAssertion } from '../../src/analyzer/assertion.js';

const direct = "import {expect} from '@playwright/test';";
function firstCall(text: string, imports = direct) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: { noLib: true, noResolve: true },
  });
  const file = project.createSourceFile('sample.spec.ts', imports + '\n' + text);
  return file.getFirstDescendantByKindOrThrow(SyntaxKind.CallExpression);
}

function read(text: string, imports = direct) {
  return readAssertion(firstCall(text, imports));
}

it('reads custom matchers and preserves literal author messages', () => {
  expect(read("expect(cart,'Корзина пуста').toBeEmptyCart()")).toEqual({
    matcher: 'toBeEmptyCart',
    message: 'Корзина пуста',
    soft: false,
    not: false,
    poll: false,
  });
});

it('rejects shadowed, unrelated and type-only imports', () => {
  expect(read("function f(expect){expect(value,'shadow').toBe(1)}")).toBeUndefined();
  for (const imports of [
    "import {expect} from 'vitest';",
    "import {other as expect} from '@playwright/test';",
    "import type {expect} from '@playwright/test';",
    "import {type expect} from '@playwright/test';",
    '',
  ]) {
    expect(read("expect(value,'skip').toBe(1)", imports)).toBeUndefined();
  }
});

it('distinguishes soft and poll, preserving not and literal message options', () => {
  expect(read("expect.soft(cart,{message:'No errors'}).not.toBeVisible()")).toEqual({
    matcher: 'toBeVisible',
    soft: true,
    not: true,
    poll: false,
    message: 'No errors',
  });
  expect(read("expect.poll(()=>cart.count(),{timeout:100,'message':`Ready`}).toBe(1)")).toEqual({
    matcher: 'toBe',
    soft: false,
    not: false,
    poll: true,
    message: 'Ready',
  });
});

it('returns only the callback of toPass for traversal without invoking it', () => {
  for (const callback of ['async () => { throw Error() }', 'function () { throw Error() }']) {
    const assertion = read('expect(' + callback + ').toPass()');
    expect(assertion?.callback?.getText()).toBe(callback);
    expect(assertion).not.toHaveProperty('message');
  }
  expect(read('expect(()=>fail()).toThrow()')).not.toHaveProperty('callback');
});

it('does not trust a stale message overridden by dynamic configuration', () => {
  expect(read("expect(cart,{message:'old',...options}).toBeVisible()")).not.toHaveProperty(
    'message',
  );
  expect(read("expect(cart,{...options,message:'current'}).toBeVisible()")?.message).toBe(
    'current',
  );
  expect(read('expect(cart,{message:process.env.SECRET}).toBeVisible()')).not.toHaveProperty(
    'message',
  );
  expect(read("expect(cart,{message:'old',message}).toBeVisible()")).not.toHaveProperty('message');
  expect(read('expect.configure(options).toBeVisible()')).toBeUndefined();
});

it('accepts a Playwright default test import only as a runtime binding', () => {
  const isTest = (imports: string) =>
    isPlaywrightImport(firstCall('test()', imports).getExpression(), 'test');
  expect(isTest("import test from '@playwright/test';")).toBe(true);
  expect(isTest("import type test from '@playwright/test';")).toBe(false);
  expect(isTest("import test from 'node:test';")).toBe(false);
  expect(read('expect(1).toBe(1)', "import expect from '@playwright/test';")).toBeUndefined();
});

it('unwraps grouping and TypeScript assertions in matcher chains and messages', () => {
  for (const [source, message] of [
    ["(expect(x,'A')).toBe(1)", 'A'],
    ["expect(x,'B' as const).toBe(2)", 'B'],
    ["expect(1,{message:'One'} as const).toBe(1)", 'One'],
    ["(expect!)(1,{message:('Hi' satisfies string)}).not.toBe(2)", 'Hi'],
    ["expect(1,<string>'Value').toBe(1)", 'Value'],
  ] as const)
    expect(read(source)?.message).toBe(message);
});

it('accepts static bracket matcher names and rejects dynamic keys', () => {
  expect(read("expect(x,'C')['toBe'](3)")).toMatchObject({ matcher: 'toBe', message: 'C' });
  expect(read("expect['soft'](x,'D')['not']['toBe'](4)")).toMatchObject({
    matcher: 'toBe',
    message: 'D',
    soft: true,
    not: true,
  });
  expect(read("expect(x,'skip')[key](3)")).toBeUndefined();
});

it('resolves constant assertion options without executing the subject', () => {
  expect(read("const options={message:'Ready'}; expect(1,options).toBe(1)")?.message).toBe('Ready');
});
