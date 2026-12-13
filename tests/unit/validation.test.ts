import { expect, it } from 'vitest';
import { buildDocumentation } from '../../src/documentation/index.js';
import type { EventIR, TestIR } from '../../src/ir/index.js';
import { validateCase } from '../../src/validation/index.js';

const source = { filePath: 'tests/cart.spec.ts', line: 4, column: 1 };
const result: Extract<EventIR, { kind: 'expect' }> = {
  source: { filePath: 'pages/cart.ts', line: 9, column: 3 },
  callStack: [source],
  conditional: false,
  kind: 'expect',
  message: 'Cart is empty',
  matcher: 'toBeVisible',
  soft: false,
  not: false,
  poll: false,
};
function step(title: string, events: EventIR[] = []): EventIR {
  return { source, callStack: [], kind: 'step', title, conditional: false, events };
}
function validate(events: EventIR[], details: Partial<TestIR> = {}) {
  const ir: TestIR = { title: 'Cart', suite: [], source, callStack: [], events, ...details };
  return validateCase(buildDocumentation([ir], 'tests').cases[0]!, ir);
}

it('requires a body step even with documented setup and cleanup', () => {
  const ready = step('Open', [result]);
  expect(validate([], { preconditions: [ready], postconditions: [ready] })).toMatchObject([
    { code: 'D001', severity: 'error', source, callStack: [] },
    { code: 'D002', severity: 'error', source, callStack: [] },
  ]);
});

it('accepts a single nested result and ignores technical checks', () => {
  const technical = { ...result, conditional: true, message: '  ' };
  expect(validate([technical, step('Open'), step('Check', [step('Contents', [result])])])).toEqual(
    [],
  );
  expect(validate([step('Open', [technical])])).toMatchObject([{ code: 'D002' }]);
});

it('reports unattached assertions in every phase with the actual Page Object location', () => {
  const issue = { code: 'D003', severity: 'error', source: result.source, callStack: [source] };
  expect(
    validate([step('Open', [result]), result], {
      preconditions: [result],
      postconditions: [result],
    }),
  ).toMatchObject([issue, issue, issue]);
});

it('reports conditional steps and described assertions recursively in hooks and the body', () => {
  const maybe = { ...result, conditional: true };
  const action = { ...step('Submit', [maybe]), conditional: true };
  expect(
    validate([step('Open', [action])], {
      preconditions: [action],
      postconditions: [step('Cleanup', [maybe])],
    }),
  ).toMatchObject([
    { code: 'D004', severity: 'error', source },
    { code: 'D005', severity: 'error', source: result.source, callStack: [source] },
    { code: 'D004' },
    { code: 'D005' },
    { code: 'D005' },
  ]);
});

it('rejects whitespace-only titles of nested steps', () => {
  expect(validate([step('Open', [step('  ', [result])])])).toMatchObject([
    { code: 'D006', severity: 'error', source },
  ]);
});

it('warns once per undescribed placeholder at its first occurrence, matching complete paths', () => {
  const message = 'Found {products[1].name} and {email} with {"key":"value"}';
  expect(
    validate([step('Open {email} as {user.name}', [{ ...result, message }])], {
      title: 'Cart {account}',
      description: 'For {клиент}',
      preconditions: [step('Sign in as {email}')],
      postconditions: [step('Delete {record}')],
      testData: { 'user.name': 'Full name', email: '  ', products: 'Catalog' },
    }),
  ).toMatchObject([
    { code: 'D007', severity: 'warning', message: expect.stringContaining('{account}') },
    { code: 'D007', message: expect.stringContaining('{клиент}') },
    { code: 'D007', message: expect.stringContaining('{email}') },
    {
      code: 'D007',
      message: expect.stringContaining('{products[1].name}'),
      source: result.source,
      callStack: [source],
    },
    { code: 'D007', message: expect.stringContaining('{record}') },
  ]);
});
