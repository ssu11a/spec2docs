import { qase } from './presets/qase.js';
import { testit } from './presets/testit.js';
import type { Documentation } from '../documentation/index.js';
import type { ExportOptions } from '../types.js';
import { genericTable } from './generic.js';
import { testrail } from './presets/testrail.js';
import { testops } from './presets/testops.js';

export function table(doc: Documentation, options: ExportOptions) {
  switch (options.preset) {
    case 'testit':
      return testit(doc);
    case 'qase':
      return qase(doc);
    case 'testrail':
      return testrail(doc);
    case 'testops':
      return testops(doc);
    default:
      return genericTable(doc, options);
  }
}
