import { numbered } from '../generic.js';
import type { Documentation, Step } from '../../documentation/index.js';

// Qase CSV v2 requires a fixed column order and suite definitions before all cases.
const headers =
  'v2.id,title,description,preconditions,postconditions,tags,priority,severity,type,behavior,automation,status,is_flaky,layer,steps_type,steps_actions,steps_result,steps_data,milestone_id,milestone,suite_id,suite_parent_id,suite,suite_without_cases,parameters,is_muted'.split(
    ',',
  );

function classic(steps: Step[], data: [string, string][]) {
  const used = new Set<string>();
  const cells: { line: (value: string) => string; keys: Set<string> }[] = [];
  let steps_actions = '',
    steps_result = '';
  function visit(list: Step[], indent: string) {
    list.forEach((step, i) => {
      const line = (value: string) =>
        indent + (i + 1) + '. ' + JSON.stringify(value).replaceAll('/', '\\/') + '\n';
      steps_actions += line(step.title);
      steps_result += line(step.expectedResults.map((item) => item.description).join('\n'));
      const keys = new Set<string>();
      for (const [key] of data) {
        const token = '{' + key + '}';
        if (
          step.title.includes(token) ||
          step.expectedResults.some((result) => result.description.includes(token))
        ) {
          keys.add(key);
          used.add(key);
        }
      }
      cells.push({ line, keys });
      visit(step.steps, indent + '\t');
    });
  }
  visit(steps, '');
  const steps_data = cells
    .map(({ line, keys }, index) =>
      line(formatData(data.filter(([key]) => keys.has(key) || (index === 0 && !used.has(key))))),
    )
    .join('');
  return { steps_type: 'classic', steps_actions, steps_data, steps_result };
}

function formatData(data: [string, string][]) {
  return data.map(([key, value]) => key + ': ' + value).join('\n');
}
export function qase(doc: Documentation) {
  const suites = new Map<string, string>();
  const definitions: string[][] = [];
  function row(values: Record<string, string>) {
    return headers.map((name) => values[name] ?? '');
  }
  const cases = doc.cases.map((test) => {
    let suite_id = '';
    let suite_parent_id = '';
    for (const suite of test.suite) {
      suite_parent_id = suite_id;
      const key = suite_parent_id + ':' + suite;
      if (!suites.has(key)) {
        const id = String(suites.size + 1);
        suites.set(key, id);
        definitions.push(row({ suite_id: id, suite_parent_id, suite, suite_without_cases: '1' }));
      }
      suite_id = suites.get(key)!;
    }
    const data = Object.entries(test.testData);
    return row({
      ...classic(test.steps, data),
      title: test.title,
      description: test.description ?? '',
      priority: test.priority?.toLowerCase() ?? '',
      tags: test.tags.join(','),
      preconditions: [numbered(test.preconditions).all, !test.steps.length ? formatData(data) : '']
        .filter(Boolean)
        .join('\n'),
      postconditions: numbered(test.postconditions).all,
      suite_id,
      suite_parent_id,
      suite: test.suite.at(-1) ?? '',
    });
  });
  return { headers: [...headers], rows: [...definitions, ...cases] };
}
