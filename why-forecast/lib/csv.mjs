// Small CSV reader and writer (RFC 4180 quoting). No dependencies, so the scorer
// and the generator run anywhere Node runs.
import { readFileSync, writeFileSync } from 'node:fs';

const needsQuotes = /[",\r\n]/;

export function csvCell(value) {
  if (value === null || value === undefined) return '';
  const text = typeof value === 'number' ? numberText(value) : String(value);
  return needsQuotes.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** Numbers print without exponent and without float noise beyond what was rounded. */
function numberText(value) {
  if (!Number.isFinite(value)) throw new Error(`not a finite number: ${value}`);
  if (Number.isInteger(value)) return String(value);
  return String(Math.round(value * 1e6) / 1e6);
}

/** Rows are objects; columns fix the order. */
export function toCsv(columns, rows) {
  const lines = [columns.map(csvCell).join(',')];
  for (const row of rows) lines.push(columns.map((column) => csvCell(row[column])).join(','));
  return `${lines.join('\n')}\n`;
}

export function writeCsv(path, columns, rows) {
  writeFileSync(path, toCsv(columns, rows));
}

/** Parse CSV text into { columns, rows } where rows are objects of strings ('' for empty). */
export function parseCsv(text) {
  const records = [];
  let field = '';
  let record = [];
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else quoted = false;
      } else field += ch;
      continue;
    }
    if (ch === '"') quoted = true;
    else if (ch === ',') { record.push(field); field = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      record.push(field); field = '';
      if (record.length > 1 || record[0] !== '') records.push(record);
      record = [];
    } else field += ch;
  }
  if (field !== '' || record.length) { record.push(field); records.push(record); }
  const [columns = [], ...body] = records;
  const rows = body.map((cells) => Object.fromEntries(columns.map((column, index) => [column, cells[index] ?? ''])));
  return { columns, rows };
}

export function readCsv(path) {
  return parseCsv(readFileSync(path, 'utf-8'));
}
