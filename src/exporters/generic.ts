import type { Documentation, Step } from '../documentation/index.js';
import type { ExportOptions } from '../types.js';

const standard = {
  suite: 'Suite',
  title: 'Title',
  description: 'Description',
  priority: 'Priority',
  tags: 'Tags',
  preconditions: 'Preconditions',
  testData: 'Test Data',
  steps: 'Steps',
  expectedResults: 'Expected Results',
  postconditions: 'Postconditions',
  source: 'Source',
};

export function numbered(steps: Step[], start = 1) {
  const all: string[] = [];
  const actions: string[] = [];
  const results: string[] = [];
  function visit(step: Step, number: string) {
    all.push(`${number}. ${step.title}`);
    actions.push(`${number}. ${step.title}`);
    let child = 0;
    for (const event of [...step.steps, ...step.expectedResults].sort(
      (a, b) => a.order - b.order,
    )) {
      if ('steps' in event) visit(event, `${number}.${++child}`);
      else {
        results.push(`${number}. ${event.description}`);
        all.push(`${number}. Expected: ${event.description}`);
      }
    }
  }
  steps.forEach((s, i) => visit(s, String(i + start)));
  return { all: all.join('\n'), steps: actions.join('\n'), expectedResults: results.join('\n') };
}

export function genericTable(doc: Documentation, options: ExportOptions) {
  const columns = Object.entries(options.columns ?? standard);
  if (!options.columns) {
    const custom = new Set(doc.cases.flatMap((test) => Object.keys(test.customFields)));
    for (const name of custom) columns.push([`customFields.${name}`, name]);
  }
  const rows = doc.cases.flatMap((test) => {
    const { filePath, line, column } = test.source;
    const fields: Record<string, string> = {
      suite: test.suite.join('/'),
      title: test.title,
      description: test.description ?? '',
      priority: test.priority ?? '',
      projects: test.projects.join(', '),
      modifiers: test.modifiers.join(', '),
      annotations:
        test.annotations
          ?.map(({ type, description }) =>
            description === undefined ? type : `${type}: ${description}`,
          )
          .join('\n') ?? '',
      tags: test.tags.join(', '),
      source: `${filePath}:${line}:${column}`,
      testData: Object.entries(test.testData)
        .map(([name, value]) => `${name}: ${value}`)
        .join('\n'),
      preconditions: numbered(test.preconditions).all,
      postconditions: numbered(test.postconditions).all,
      ...Object.fromEntries(
        Object.entries(test.customFields).map(([k, v]) => [`customFields.${k}`, v]),
      ),
    };
    const groups =
      options.rowMode === 'step' && test.steps.length
        ? test.steps.map((step, index) => numbered([step], index + 1))
        : [numbered(test.steps)];
    return groups.map(({ steps, expectedResults }) => {
      const row: Record<string, string> = { ...fields, steps, expectedResults };
      return columns.map(([key]) => row[key] ?? '');
    });
  });
  return { headers: columns.map(([, label]) => label), rows };
}
