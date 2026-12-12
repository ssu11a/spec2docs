import { Project, SyntaxKind } from 'ts-morph';
import { expect, it } from 'vitest';
import {
  bindIterations,
  evaluateMessage,
  evaluateText,
  bindParameters,
} from '../../src/analyzer/evaluator.js';

function source(text: string, data = '') {
  const project = new Project({ useInMemoryFileSystem: true, compilerOptions: { noLib: true } });
  project.createSourceFile('data.ts', data);
  return project.createSourceFile('sample.ts', text);
}

function message(text: string, data = '') {
  const expr = source(text, data).getVariableDeclarationOrThrow('message').getInitializerOrThrow();
  return evaluateText(expr, new Map());
}

it('reads constants, properties and templates in the author language', () => {
  expect(
    message("const item = { name:'Blue Top' } as const; const message = `Нет ${item.name}`;"),
  ).toBe('Нет Blue Top');
});

it('binds the same helper independently for each invocation and keeps caller placeholders', () => {
  const file = source(`
    function check(name:string){const message=\`Product \${name}\`;}
    const userName = generateName();
    check('Blue Top');check('Red Top');check(userName);check(product.name);
  `);
  const fn = file.getFunctionOrThrow('check');
  const text = fn
    .getFirstDescendantByKindOrThrow(SyntaxKind.VariableDeclaration)
    .getInitializerOrThrow();
  const calls = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((call) => call.getExpression().getText() === 'check');
  expect(
    calls.map((call) =>
      evaluateText(text, bindParameters(fn.getParameters(), call.getArguments(), new Map())),
    ),
  ).toEqual([
    'Product Blue Top',
    'Product Red Top',
    'Product {userName}',
    'Product {product.name}',
  ]);
});

it('resolves aliased imports, arithmetic, object and array spreads, index access and destructuring', () => {
  expect(
    message(
      `
 import { order as cart } from './data';
 const product = {...cart,quantity:3};
 const items = [...[0], product];
 const [, { name: label }] = items;
 const message = label + ': ' + (items[1].price * product.quantity - 1);
 `,
      "export const order = { name: 'Red Top', price: 4 };",
    ),
  ).toBe('Red Top: 11');
});

it('stops constant cycles and never reads environment values or executes helper calls', () => {
  expect(message('const first=second;const second=first;const message=first;')).toBeUndefined();
  expect(message('const message=process.env.SECRET;')).toBeUndefined();
  expect(message('const message=missing;')).toBeUndefined();
  expect(
    message(
      'const userName=makeName();const message=`Welcome ${userName}, ${product.name}, ${process.env.SECRET}`;',
    ),
  ).toBe('Welcome {userName}, {product.name}, {process.env.SECRET}');
});

it('resolves shorthand object properties, signed arithmetic and primitive template substitutions', () => {
  expect(
    message(
      'const price=10; const product={price}; const message=`${(-product.price + 2**3)/2} ${true} ${false} ${null} ${5%2}`;',
    ),
  ).toBe('-1 true false null 1');
  expect(message('const message=`name: ${makeName()}`;')).toBeUndefined();
  expect(message('const message=1 + makePrice();')).toBeUndefined();
});

it('binds destructured arguments, spread values and defaults in a fresh parameter scope', () => {
  const file = source(`
 function check({name:label}, quantity, suffix = quantity + 1){
   const message=\`\${label}: \${quantity} to \${suffix}\`;
 }
 check(...[{name:'Blue Top'},2]);
 check({name:'Red Top'},4,0);
 `);
  const fn = file.getFunctionOrThrow('check');
  const expr = fn
    .getFirstDescendantByKindOrThrow(SyntaxKind.VariableDeclaration)
    .getInitializerOrThrow();
  const messages = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((call) =>
      evaluateText(expr, bindParameters(fn.getParameters(), call.getArguments(), new Map())),
    );
  expect(messages).toEqual(['Blue Top: 2 to 3', 'Red Top: 4 to 0']);
});

it('never reuses overwritten values and preserves known fields after unknown spreads', () => {
  expect(
    message("const item={name:'Old',name:generate()};const message=`Item ${item.name}`;"),
  ).toBe('Item {item.name}');
  expect(message("const item={name:'Old',...unknown};const message=item.name;")).toBeUndefined();
  expect(message("const item={...unknown,'name':'New'};const message=item['name'];")).toBe('New');
  expect(message('const message=[...unknown,2][1];')).toBeUndefined();
  expect(message('const message=[+2,3].length;')).toBe('2');
  expect(message('const message= !true;')).toBeUndefined();
  expect(message('const message=1 > 0;')).toBeUndefined();
});

it('resolves constants from namespace and default imports without following package code', () => {
  const data = "export const name = 'Blue Top'; export default { price: 7 };";
  expect(
    message(
      "import * as products from './data'; import product from './data';const message=`${products.name} ${product.price}`;",
      data,
    ),
  ).toBe('Blue Top 7');
  const file = source("import {name} from './node_modules/vendor/data'; const message=name;");
  file.getProject().createSourceFile('node_modules/vendor/data.ts', data);
  expect(
    evaluateText(file.getVariableDeclarationOrThrow('message').getInitializerOrThrow(), new Map()),
  ).toBeUndefined();
});

it('resolves known computed names without evaluating dynamic getters or trusting stale values', () => {
  expect(message("const key='name';const item={ [key]:'Top' };const message=item.name;")).toBe(
    'Top',
  );
  expect(
    message("const item={name:'Old',[dynamicKey]:'Different'};const message=item.name;"),
  ).toBeUndefined();
  expect(
    message('const item={get name(){throw Error()}};const message=item.name;'),
  ).toBeUndefined();
});

it('binds variadic arguments and avoids applying defaults after an unknown spread', () => {
  const file = source(`
 function check(name='Default', ...items){
   const message=\`\${name}: \${items[0]}\`;
 }
 check('Top', 'Blue', 'Red');
 check(...unknown);
 `);
  const fn = file.getFunctionOrThrow('check');
  const expr = fn
    .getFirstDescendantByKindOrThrow(SyntaxKind.VariableDeclaration)
    .getInitializerOrThrow();
  const messages = file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .map((call) =>
      evaluateText(expr, bindParameters(fn.getParameters(), call.getArguments(), new Map())),
    );
  expect(messages).toEqual(['Top: Blue', '{name}: {items[0]}']);
});

it('accepts direct messages or options from constants and rejects unknown overrides', () => {
  function read(expression: string) {
    const file = source(
      "const base = { message:'First' }; const options=" + expression + '; expect(1,options);',
    );
    const arg = file.getDescendantsOfKind(SyntaxKind.CallExpression).at(-1)?.getArguments()[1];
    return arg && evaluateMessage(arg, new Map());
  }
  expect(read("'Direct'")).toBe('Direct');
  expect(read('{...base,timeout:100}')).toBe('First');
  expect(read("{ ...dynamic, message:'Last' }")).toBe('Last');
  expect(read('{ ...base, ...dynamic }')).toBeUndefined();
  expect(read('{ ...base, message: process.env.SECRET }')).toBeUndefined();
  expect(read("{ ...base, [unknown]:'ignored' }")).toBeUndefined();
  expect(read('{ ...base, message }')).toBeUndefined();
  expect(read('process.env.SECRET')).toBeUndefined();
});

it('binds each static for-of element in order without changing the enclosing scope', () => {
  const file = source(`
   function list(prefix:string) {
     const items=[{name:'Blue Top'},{name:'Red Top'}];
     for(const {name} of items) {
       const title = \`\${prefix} \${name}\`;
     }
   }
   list('Open');
 `);
  const loop = file.getFirstDescendantByKindOrThrow(SyntaxKind.ForOfStatement);
  const title = loop
    .getStatement()
    .getFirstDescendantByKindOrThrow(SyntaxKind.VariableDeclaration)
    .getInitializerOrThrow();
  const parent = bindParameters(
    file.getFunctionOrThrow('list').getParameters(),
    file.getFirstDescendantByKindOrThrow(SyntaxKind.CallExpression).getArguments(),
    new Map(),
  );
  const iterations = bindIterations(loop, parent);
  expect(iterations?.map((frame) => evaluateText(title, frame))).toEqual([
    'Open Blue Top',
    'Open Red Top',
  ]);
  expect(evaluateText(title, parent)).toBe('Open {name}');
});

it('distinguishes empty collections from dynamic iterations or non-const loop variables', () => {
  const bindings = (header: string) =>
    bindIterations(
      source('for (' + header + ') {}').getFirstDescendantByKindOrThrow(SyntaxKind.ForOfStatement),
      new Map(),
    );
  expect(bindings('const x of []')).toEqual([]);
  expect(bindings('const x of fetchItems()')).toBeUndefined();
  expect(bindings('x of [1]')).toBeUndefined();
  expect(bindings('let x of [1]')).toBeUndefined();
});

function helperMessages(parameters: string, calls: string) {
  const file = source(`function f(${parameters}) { expect(1,name).toBe(1); } ${calls}`);
  const fn = file.getFunctionOrThrow('f');
  const assertion = fn
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .find((call) => call.getExpression().getText() === 'expect');
  const argument = assertion?.getArguments()[1];
  if (!argument) throw new Error('Missing assertion message');
  return file
    .getDescendantsOfKind(SyntaxKind.CallExpression)
    .filter((call) => call.getExpression().getText() === 'f')
    .map((call) =>
      evaluateMessage(argument, bindParameters(fn.getParameters(), call.getArguments(), new Map())),
    );
}

it('uses destructuring defaults only when the field is known to be absent', () => {
  expect(
    helperMessages(
      "{name='Blue'}={}",
      `
    f({});f();f({name:'Red'});f({name:load()});f({...unknown});f({[key]:'Red'});f({ ...{ ...unknown } });
  `,
    ),
  ).toEqual(['Blue', 'Blue', 'Red', undefined, undefined, undefined, undefined]);
  expect(helperMessages("[name='Blue']", "f([]);f(['Red']);")).toEqual(['Blue', 'Red']);
});

it('skips the TypeScript this parameter when matching runtime arguments', () => {
  expect(helperMessages('this:void, name:string', "f('Blue');")).toEqual(['Blue']);
});
