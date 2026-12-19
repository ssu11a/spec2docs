import type { Documentation } from '../../documentation/index.js';
import { genericTable } from '../generic.js';

export function testrail(doc: Documentation) {
  const columns = {
    title: 'Title',
    suite: 'Section Hierarchy',
    description: 'Description',
    priority: 'Priority',
    tags: 'Tags',
    preconditions: 'Preconditions',
    testData: 'Test Data',
    postconditions: 'Postconditions',
    steps: 'Step',
    expectedResults: 'Expected Result',
  };
  const headers = Object.values(columns);
  const rows = doc.cases.flatMap((test) => {
    const { rows } = genericTable({ cases: [test] }, { format: 'csv', rowMode: 'step', columns });
    // Only the first row starts a new case in the multi-row importer.
    rows[0]![1] = test.suite.join(' > ');
    for (const row of rows.slice(1)) row.fill('', 0, headers.length - 2);
    return rows;
  });
  return { headers, rows };
}
