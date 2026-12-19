import type { Documentation, Step } from '../../documentation/index.js';
import { genericTable } from '../generic.js';

function scenario(steps: Step[]) {
  const lines: string[] = [];
  const inline = (text: string) => text.replace(/[\r\n]+\t*/g, ' ');
  function visit(step: Step, id: string, indent: string) {
    lines.push(`${indent}[step ${id}] ${inline(step.title)}`);
    const events = [...step.steps, ...step.expectedResults].sort((a, b) => a.order - b.order);
    events.forEach((event, index) => {
      const child = `${id}.${index + 1}`;
      if ('steps' in event) visit(event, child, indent + '\t');
      else
        lines.push(
          `${indent}\t[expected ${child}] Expected result`,
          `${indent}\t\t[expected.step ${child}.1] ${inline(event.description)}`,
        );
    });
  }
  steps.forEach((step, i) => visit(step, String(i + 1), ''));
  return lines.join('\n');
}
export function testops(doc: Documentation) {
  const { headers, rows } = genericTable(doc, {
    format: 'csv',
    columns: {
      title: 'name',
      suite: 'folder',
      description: 'description',
      priority: 'priority',
      tags: 'tags',
      preconditions: 'precondition',
      testData: 'test_data',
      postconditions: 'postcondition',
    },
  });
  headers.push('scenario');
  rows.forEach((row, index) => {
    const test = doc.cases[index]!;
    row[1] = JSON.stringify(test.suite);
    row[4] = test.tags.join(',');
    row.push(scenario(test.steps));
  });
  return { headers, rows };
}
