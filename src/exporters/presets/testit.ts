import type { Documentation } from '../../documentation/index.js';
import { numbered } from '../generic.js';

// The Russian headers match Test IT's published XLSX import template.
const template = [
  'ID',
  'Расположение',
  'Наименование',
  'Автоматизирован',
  'Предусловия',
  'Шаги',
  'Постусловия',
  'Ожидаемый результат',
  'Тестовые данные',
  'Комментарии',
  'Итерации',
  'Приоритет',
  'Статус',
  'Дата создания',
  'Автор',
  'Длительность',
  'Тег',
];

export function testit(doc: Documentation) {
  const custom = [...new Set(doc.cases.flatMap((test) => Object.keys(test.customFields)))];
  const headers = [...template, ...custom];
  const rows: string[][] = [];
  const empty = () => headers.map(() => '');
  for (const test of doc.cases) {
    const metadata = empty();
    metadata[1] = test.suite.join(' -> ');
    metadata[2] = test.title;
    metadata[9] = test.description ?? '';
    metadata[11] = test.priority ?? '';
    metadata[16] = test.tags.join(', ');
    custom.forEach((key, i) => {
      if (Object.hasOwn(test.customFields, key))
        metadata[template.length + i] = test.customFields[key]!;
    });
    rows.push(metadata);
    const data = Object.entries(test.testData);
    const used = new Set<string>();
    const describe = ([key, value]: [string, string]) => key + ': ' + value;
    const phases = [test.preconditions, test.steps, test.postconditions];
    phases.forEach((phase, column) => {
      phase.forEach((step, i) => {
        const { steps, expectedResults } = numbered([step], i + 1);
        const row = empty();
        row[4 + column] = steps;
        row[7] = expectedResults;
        row[8] = data
          .filter(([key]) => {
            const token = '{' + key + '}';
            if (!steps.includes(token) && !expectedResults.includes(token)) return false;
            used.add(key);
            return true;
          })
          .map(describe)
          .join('\n');
        rows.push(row);
      });
    });
    metadata[8] = data
      .filter(([key]) => !used.has(key))
      .map(describe)
      .join('\n');
  }
  return { headers, rows };
}
