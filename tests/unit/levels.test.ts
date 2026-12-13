import { expect, it } from 'vitest';
import { applyLevels } from '../../src/validation/levels.js';
import type { Diagnostic } from '../../src/types.js';

it('changes severity or omits case diagnostics without losing source or changing defaults', () => {
  const source = { filePath: 'cart.ts', line: 9, column: 2 };
  const issues: Diagnostic[] = [
    { code: 'A001', severity: 'warning', message: 'Unresolved', callStack: [source] },
    { code: 'D002', severity: 'error', message: 'No results', source },
    { code: 'D006', severity: 'error', message: 'Empty step' },
    { code: 'C001', severity: 'error', message: 'Invalid settings' },
  ];
  const original = structuredClone(issues);
  expect(
    applyLevels(issues, {
      'unresolved-call': 'error',
      'missing-results': 'warn',
      'empty-step-title': 'off',
    }),
  ).toEqual([
    { ...original[0], severity: 'error' },
    { ...original[1], severity: 'warning' },
    original[3],
  ]);
  expect(applyLevels(issues)).toEqual(original);
});
