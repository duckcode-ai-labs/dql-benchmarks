// UCI Online Retail II as the real base for planted changes. A case copies a real
// four-week window of sale lines forward by 28 days (keeping each weekday), with light
// invoice-level noise, and plants its change in the copy. The table a case ships is
// daily sales by five business fields, summed from those lines.
import { existsSync } from 'node:fs';
import { readCsv } from './csv.mjs';
import { addDays, daysBetween, inWindow } from './dates.mjs';
import { round2 } from './rng.mjs';
import { sliceMatches } from './breakdown.mjs';

export const RETAIL_DIMENSIONS = ['region', 'country', 'customer_type', 'product_group', 'price_band'];
export const RETAIL_COLUMNS = ['order_date', ...RETAIL_DIMENSIONS, 'lines', 'quantity', 'revenue'];
export const RETAIL_TYPES = {
  order_date: 'DATE', region: 'VARCHAR', country: 'VARCHAR', customer_type: 'VARCHAR', product_group: 'VARCHAR', price_band: 'VARCHAR',
  lines: 'INTEGER', quantity: 'INTEGER', revenue: 'DECIMAL(18,2)',
};

let cache = null;

/** Every kept sale line of the prepared base (scripts/download.sh writes it). */
export function loadRetail(path) {
  if (cache?.path === path) return cache.rows;
  if (!existsSync(path)) throw new Error(`${path} is missing: run bash why-forecast/scripts/download.sh first`);
  const { rows } = readCsv(path);
  for (const row of rows) {
    row.quantity = Number(row.quantity);
    row.price = Number(row.price);
    row.revenue = Number(row.revenue);
  }
  cache = { path, rows };
  return rows;
}

export const linesIn = (rows, window) => rows.filter((row) => inWindow(row.invoice_date, window));

/**
 * Copy the lines of `from` to start at `toStart`, keeping weekdays. Each invoice is
 * dropped with probability `noise`, doubled with probability `noise`, else kept once.
 */
export function copyLines(rows, { from, toStart, rng, noise = 0.01 }) {
  const shift = daysBetween(from.start, toStart);
  if (shift % 7 !== 0) throw new Error('a copy must keep weekdays (shift by whole weeks)');
  const multiplicity = new Map();
  const out = [];
  for (const row of linesIn(rows, from)) {
    let times = multiplicity.get(row.invoice);
    if (times === undefined) {
      const draw = rng.uniform();
      times = draw < noise ? 0 : draw < 2 * noise ? 2 : 1;
      multiplicity.set(row.invoice, times);
    }
    if (times === 0) continue;
    const quantity = row.quantity * times;
    out.push({ ...row, invoice_date: addDays(row.invoice_date, shift), quantity, revenue: round2(quantity * row.price) });
  }
  return out;
}

/** Scale quantity by factor on lines in a slice: floor(q·f) plus one more with the leftover probability. */
export function scaleLines(lines, { slice, factor, rng }) {
  const out = [];
  for (const row of lines) {
    if (!sliceMatches(row, slice)) { out.push(row); continue; }
    const target = row.quantity * factor;
    const quantity = Math.floor(target) + (rng.uniform() < target - Math.floor(target) ? 1 : 0);
    if (quantity <= 0) continue;
    out.push({ ...row, quantity, revenue: round2(quantity * row.price) });
  }
  return out;
}

/** Change the unit price by factor on lines in a slice. */
export function repriceLines(lines, { slice, factor }) {
  return lines.map((row) => {
    if (!sliceMatches(row, slice)) return row;
    const price = round2(row.price * factor);
    return { ...row, price, revenue: round2(row.quantity * price) };
  });
}

/** Daily sales by the five business fields, in a fixed order. */
export function dailyTable(lines) {
  const groups = new Map();
  for (const row of lines) {
    const key = [row.invoice_date, ...RETAIL_DIMENSIONS.map((dim) => row[dim])].join('\u0001');
    const entry = groups.get(key) ?? { order_date: row.invoice_date, ...Object.fromEntries(RETAIL_DIMENSIONS.map((dim) => [dim, row[dim]])), lines: 0, quantity: 0, cents: 0 };
    entry.lines += 1;
    entry.quantity += row.quantity;
    entry.cents += Math.round(row.revenue * 100);
    groups.set(key, entry);
  }
  return [...groups.keys()].sort().map((key) => {
    const { cents, ...entry } = groups.get(key);
    return { ...entry, revenue: cents / 100 };
  });
}
