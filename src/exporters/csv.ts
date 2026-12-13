import { stringify } from 'csv-stringify/sync';
import type { Documentation } from '../documentation/index.js';
import type { ExportOptions } from '../types.js';
import { table } from './table.js';

export function renderCsv(doc: Documentation, options: ExportOptions): string {
  const { headers, rows } = table(doc, options);
  return stringify([headers, ...rows], { delimiter: options.delimiter ?? ',' });
}
