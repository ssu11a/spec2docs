import ExcelJS from 'exceljs';
import type { Documentation } from '../documentation/index.js';
import type { ExportOptions } from '../types.js';
import { table } from './table.js';

// ExcelJS will serialize text that Excel itself cannot store in a cell.
// https://support.microsoft.com/en-us/excel/excel-specifications-and-limits
function encodeCells(values: string[], row: number) {
  const index = values.findIndex((value) => value.length > 32_767);
  if (index >= 0)
    throw new Error(`Excel row ${row}, column ${index + 1} exceeds 32767 characters.`);
  // ExcelJS decodes OOXML escape sequences on read and drops XML control characters on write.
  return values.map((value) =>
    value.replace(/_(?=x[0-9A-Fa-f]{4}_)|[\p{Cc}\p{Cs}\uFFFE\uFFFF]/gu, (char) => {
      if (char === '\n' || char === '\t') return char;
      return '_x' + char.charCodeAt(0).toString(16).toUpperCase().padStart(4, '0') + '_';
    }),
  );
}

export async function renderXlsx(doc: Documentation, options: ExportOptions): Promise<Uint8Array> {
  const { headers, rows } = table(doc, options);
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet('Test Cases', {
    views: [{ state: 'frozen', ySplit: 1, showGridLines: false }],
  });
  const header = sheet.addRow(encodeCells(headers, 1));
  header.height = 27;
  header.alignment = { horizontal: 'left', vertical: 'middle', indent: 1 };
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF154561' } };
  sheet.autoFilter = { from: { row: 1, column: 1 }, to: { row: 1, column: headers.length } };
  const widths = headers.map((h) => Math.max(16, h.length + 6));
  for (const [index, values] of rows.entries()) {
    const row = sheet.addRow(encodeCells(values, index + 2));
    row.alignment = { vertical: 'top', horizontal: 'left', wrapText: true, indent: 1 };
    if (row.number % 2 === 0)
      row.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFEAF3F8' } };
    values.forEach((value, i) => {
      for (const line of value.split('\n')) widths[i] = Math.max(widths[i]!, line.length + 6);
    });
  }
  widths.forEach((width, i) => {
    sheet.getColumn(i + 1).width = Math.min(60, width);
  });
  return new Uint8Array(await workbook.xlsx.writeBuffer());
}
