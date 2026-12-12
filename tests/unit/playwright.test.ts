import { Project, SyntaxKind, ts } from 'ts-morph';
import { expect, it } from 'vitest';
import { isPlaywrightImport } from '../../src/analyzer/syntax.js';

function bindings(text: string, files: Record<string, string> = {}) {
  const project = new Project({
    useInMemoryFileSystem: true,
    compilerOptions: {
      noLib: true,
      moduleResolution: ts.ModuleResolutionKind.Node10,
      baseUrl: '/',
      paths: { '@fixtures': ['fixtures/index.ts'] },
    },
  });
  for (const [file, source] of Object.entries(files)) project.createSourceFile(file, source);
  const spec = project.createSourceFile('tests/example.spec.ts', text);
  return spec.getDescendantsOfKind(SyntaxKind.CallExpression).map((call) => {
    const callee = call.getExpression();
    if (isPlaywrightImport(callee, 'test')) return 'test';
    if (isPlaywrightImport(callee, 'expect')) return 'expect';
    return undefined;
  });
}

it('follows renamed imports and respects shadowing', () => {
  expect(
    bindings(`import {test as check,expect as verify} from '@playwright/test';
 check(); verify(); function custom(check){check()}`),
  ).toEqual(['test', 'expect', undefined]);
});

it('resolves named re-exports and local export aliases through tsconfig paths', () => {
  expect(
    bindings("import {run,verify} from '@fixtures'; run(); verify();", {
      'fixtures/index.ts': "export {test as run, expect as verify} from './test';",
      'fixtures/test.ts':
        "import {expect as assertion} from '@playwright/test'; export {assertion as expect}; export {test} from '@playwright/test';",
    }),
  ).toEqual(['test', 'expect']);
});

it('resolves aliased fixture extensions without executing their initializers', () => {
  const source = "import {test, expect} from '@fixtures'; test(); expect();";
  const fixtures = `throw Error('never execute');
 import {test as base,expect as original} from '@playwright/test';
 const extended=base.extend<{cart:Cart}>({}); export const test=extended.extend({});
 export const expect=original;`;
  expect(bindings(source, { 'fixtures/index.ts': fixtures })).toEqual(['test', 'expect']);
  expect(
    bindings(source, { 'fixtures/index.ts': fixtures.replace('@playwright/test', 'vitest') }),
  ).toEqual([undefined, undefined]);
});

it('recognizes mergeTests by its import across barrel files and handles cyclic aliases', () => {
  const source = "import {test, expect} from '@fixtures'; test(); expect();";
  const files = {
    'fixtures/index.ts': "export * from './test';",
    'fixtures/test.ts': `import {mergeTests as merge, expect} from '@playwright/test';
 import {test as first} from './one'; import {test as second} from './two';
 export const test=merge(first,second); export {expect};`,
    'fixtures/one.ts':
      "import {test as base} from '@playwright/test'; export const test=base.extend({});",
    'fixtures/two.ts':
      "import testBase from '@playwright/test'; export const test=testBase.extend({});",
  };
  expect(bindings(source, files)).toEqual(['test', 'expect']);
  expect(
    bindings(source, {
      ...files,
      'fixtures/test.ts': files['fixtures/test.ts'].replace('@playwright/test', 'vitest'),
    }),
  ).toEqual([undefined, undefined]);
  expect(
    bindings(source, {
      'fixtures/index.ts': "export {test} from './loop'; export const expect=expect;",
      'fixtures/loop.ts': "export {test} from './index';",
    }),
  ).toEqual([undefined, undefined]);
});

it('resolves export stars without installed Playwright types and honors explicit overrides', () => {
  const source = "import {test, expect} from '@fixtures'; test(); expect();";
  const files = {
    'fixtures/index.ts': "export * from './pw'; export {expect} from 'vitest';",
    'fixtures/pw.ts': "export * from './index'; export * from '@playwright/test';",
  };
  expect(bindings(source, files)).toEqual(['test', undefined]);
  expect(bindings(source, { ...files, 'fixtures/index.ts': "export type * from './pw';" })).toEqual(
    [undefined, undefined],
  );
  expect(
    bindings(source, {
      'fixtures/index.ts': "export * from 'third-party';",
      'node_modules/third-party/index.ts': "export {test, expect} from '@playwright/test';",
    }),
  ).toEqual([undefined, undefined]);
});

it('resolves default re-exports and namespace-bound calls', () => {
  const source = "import scenario, * as pw from '@fixtures'; scenario(); pw.check();";
  expect(
    bindings(source, {
      'fixtures/index.ts':
        "import base from '@playwright/test'; export default base.extend({}); export {expect as check} from '@playwright/test';",
    }),
  ).toEqual(['test', 'expect']);
  expect(bindings("import * as pw from '@playwright/test'; pw.test(); pw.expect();")).toEqual([
    'test',
    'expect',
  ]);
  expect(bindings("import type * as pw from '@playwright/test'; pw.test(); pw.expect();")).toEqual([
    undefined,
    undefined,
  ]);
});
