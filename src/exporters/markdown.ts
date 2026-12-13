import type { Documentation, Step, TestCase } from '../documentation/index.js';

function escapeText(text: string) {
  return text
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replace(/[\\|\[\]*_~`#]/g, '\\$&')
    .replace(/\r\n?|\n/g, '<br>');
}

function location({ filePath, line, column }: TestCase['source']) {
  return `${filePath}:${line}:${column}`;
}

function table(steps: Step[], file: string) {
  function from(text: string, source: TestCase['source']) {
    return escapeText(source.filePath === file ? text : text + '\n' + location(source));
  }
  const rows = ['| # | Action | Expected result |', '| --- | --- | --- |'];
  function action(step: Step, number: string) {
    let title: string | undefined = from(step.title, step.source);
    let child = 0;
    function row(result: string) {
      rows.push(`| ${number} | ${title ?? ''} | ${result} |`);
      title = undefined;
    }
    const events = [...step.steps, ...step.expectedResults].sort((a, b) => a.order - b.order);
    for (const event of events) {
      if ('description' in event) row(from(event.description, event.source));
      else {
        if (title !== undefined) row('');
        action(event, `${number}.${++child}`);
      }
    }
    if (title !== undefined) row('');
  }
  steps.forEach((step, index) => action(step, String(index + 1)));
  return rows.join('\n');
}

function renderCase(test: TestCase) {
  const fields = ['| Field | Value |', '| --- | --- |'];
  function field(label: string, value?: string) {
    if (value) fields.push(`| ${label} | ${escapeText(value)} |`);
  }
  function entries(record: Record<string, string>) {
    return Object.entries(record)
      .map(([name, value]) => name + ' — ' + value)
      .join('\n');
  }
  field('Suite', test.suite.join(' / '));
  field('Description', test.description);
  field('Priority', test.priority);
  field('Tags', test.tags.join(', '));
  field('Projects', test.projects.join(', '));
  field('Modifiers', test.modifiers.join(', '));
  field('Test data', entries(test.testData));
  field('Custom fields', entries(test.customFields));
  field(
    'Annotations',
    test.annotations
      ?.map((a) => (a.description ? a.type + ' — ' + a.description : a.type))
      .join('\n'),
  );
  field('Source', location(test.source));
  const sections = [`## ${escapeText(test.title)}`, fields.join('\n')];
  function phase(label: string, steps: Step[]) {
    if (steps.length) sections.push('### ' + label, table(steps, test.source.filePath));
  }
  phase('Preconditions', test.preconditions);
  phase('Steps', test.steps);
  phase('Postconditions', test.postconditions);
  return sections.join('\n\n');
}

export function renderMarkdown(doc: Documentation): string {
  return ['# Test cases', ...doc.cases.map(renderCase)].join('\n\n') + '\n';
}
