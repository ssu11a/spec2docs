import type { TestCase } from '../documentation/index.js';
import type { TestIR, Origin } from '../ir/index.js';
import type { Diagnostic } from '../types.js';

const placeholder =
  /\{[$_\p{ID_Start}][$\p{ID_Continue}]*(?:\.[$_\p{ID_Start}][$\p{ID_Continue}]*|\[\d+\])*\}/gu;

export function validateCase(test: TestCase, ir: TestIR): Diagnostic[] {
  const diagnostics: Diagnostic[] = [];
  function report(code: string, message: string, { source, callStack }: Origin) {
    diagnostics.push({
      code,
      message,
      severity: code === 'D007' ? 'warning' : 'error',
      source,
      callStack,
    });
  }
  if (!test.steps.length) report('D001', 'Missing steps.', test);
  function hasResult(steps: TestCase['steps']): boolean {
    return steps.some((step) => step.expectedResults.length > 0 || hasResult(step.steps));
  }
  if (!hasResult(test.steps)) report('D002', 'Missing expected results.', test);
  const seen = new Set<string>();
  function parameters(text: string, origin: Origin) {
    for (const token of text.match(placeholder) ?? []) {
      const name = token.slice(1, -1);
      if (seen.has(name)) continue;
      seen.add(name);
      if (!Object.hasOwn(test.testData, name) || !test.testData[name]?.trim()) {
        report('D007', `Missing test data description for ${token}.`, origin);
      }
    }
  }
  for (const title of ir.suite) parameters(title, test);
  parameters(test.title, test);
  parameters(test.description ?? '', test);
  function visit(events: TestIR['events'], inStep = false) {
    for (const event of events) {
      if (event.kind === 'step') {
        if (event.conditional) report('D004', 'Conditional step.', event);
        if (!event.title.trim()) report('D006', 'Empty step title.', event);
        parameters(event.title, event);
        visit(event.events, true);
      } else if (event.message?.trim()) {
        if (!inStep) report('D003', 'Assertion with a message outside a step.', event);
        if (event.conditional) report('D005', 'Conditional assertion with a message.', event);
        parameters(event.message, event);
      }
    }
  }
  visit(ir.preconditions ?? []);
  visit(ir.events);
  visit(ir.postconditions ?? []);
  return diagnostics;
}
