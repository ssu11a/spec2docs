import { posix } from 'node:path';
import type { EventIR, Origin, TestIR } from '../ir/index.js';

export type ExpectedResult = Origin & { description: string; order: number };
export type Step = Origin & {
  title: string;
  order: number;
  steps: Step[];
  expectedResults: ExpectedResult[];
};
export type TestCase = Origin & {
  suite: string[];
  title: string;
  description?: string;
  priority?: string;
  tags: string[];
  projects: string[];
  modifiers: string[];
  testData: Record<string, string>;
  customFields: Record<string, string>;
  preconditions: Step[];
  steps: Step[];
  postconditions: Step[];
};
export type Documentation = { cases: TestCase[] };

function buildStep(
  { source, callStack, title, events }: Extract<EventIR, { kind: 'step' }>,
  order: number,
): Step {
  const steps: Step[] = [];
  const expectedResults: ExpectedResult[] = [];
  for (const event of events) {
    const index = steps.length + expectedResults.length;
    if (event.kind === 'step') steps.push(buildStep(event, index));
    else if (event.message?.trim()) {
      expectedResults.push({
        source: event.source,
        callStack: event.callStack,
        description: event.message,
        order: index,
      });
    }
  }
  return { source, callStack, title, order, steps, expectedResults };
}

export function buildDocumentation(tests: TestIR[], testDir: string): Documentation {
  return {
    cases: tests.map(({ source, callStack, suite, title, events }) => {
      const directory = posix.relative(testDir, posix.dirname(source.filePath));
      return {
        source,
        callStack,
        title,
        suite: [...directory.split('/').filter(Boolean), ...suite],
        tags: [],
        projects: [],
        modifiers: [],
        testData: {},
        customFields: {},
        preconditions: [],
        steps: events.filter((event) => event.kind === 'step').map(buildStep),
        postconditions: [],
      };
    }),
  };
}
