import type { Hierarchy } from '../types.js';
import { posix } from 'node:path';
import type { EventIR, Origin, TestIR, Metadata } from '../ir/index.js';

export type ExpectedResult = Origin & { description: string; order: number };
export type Step = Origin & {
  title: string;
  order: number;
  steps: Step[];
  expectedResults: ExpectedResult[];
};
export type TestCase = Origin &
  Metadata & {
    suite: string[];
    title: string;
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

function steps(events: EventIR[] = []) {
  return events.filter((event) => event.kind === 'step').map(buildStep);
}

export function suitePath(
  test: Pick<TestIR, 'source' | 'suite' | 'testDir'>,
  testDir: string,
  { includeDirectories = true, includeFileName = false, includeDescribe = true }: Hierarchy = {},
) {
  const directory = posix.relative(test.testDir ?? testDir, posix.dirname(test.source.filePath));
  return [
    ...(includeDirectories ? directory.split('/').filter(Boolean) : []),
    ...(includeFileName ? [posix.basename(test.source.filePath)] : []),
    ...(includeDescribe ? test.suite : []),
  ];
}
export function buildDocumentation(
  tests: TestIR[],
  testDir: string,
  hierarchy?: Hierarchy,
): Documentation {
  return {
    cases: tests.map(
      ({
        source,
        callStack,
        suite,
        title,
        description,
        priority,
        annotations,
        tags,
        testData,
        customFields,
        events,
        preconditions,
        postconditions,
        modifiers,
        projects,
        testDir: root,
      }) => {
        return {
          source,
          callStack,
          title,
          suite: suitePath({ source, suite }, root ?? testDir, hierarchy),
          tags: tags ?? [],
          projects: projects ?? [],
          modifiers: modifiers ?? [],
          testData: testData ?? {},
          customFields: customFields ?? {},
          ...(description !== undefined && { description }),
          ...(priority !== undefined && { priority }),
          ...(annotations && { annotations }),
          preconditions: steps(preconditions),
          steps: steps(events),
          postconditions: steps(postconditions),
        };
      },
    ),
  };
}
