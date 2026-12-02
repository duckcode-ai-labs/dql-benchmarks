// A generated drinks wholesaler ("the shop"): daily sales by region, channel and
// category, with weekday pattern, optional season and trend, and multiplicative noise.
// Every number comes from the case's seed. Revenue is always units × the cell's unit
// price, so a planted price change and a planted volume change stay separate.
import { addDays, daysBetween, dayOfYear, daysIn, inWindow, weekday } from './dates.mjs';
import { round2 } from './rng.mjs';
import { sliceMatches } from './breakdown.mjs';

export const SHOP_DIMENSIONS = {
  region: ['North', 'South', 'East', 'West'],
  channel: ['Online', 'Store', 'Wholesale'],
  category: ['Spirits', 'Wine', 'Beer', 'Mixers', 'Snacks'],
};
export const SHOP_UNIT_PRICE = { Spirits: 24.5, Wine: 12.8, Beer: 2.1, Mixers: 3.4, Snacks: 4.2 };
const UNITS_PER_ORDER = { Online: 6, Store: 3, Wholesale: 40 };
const WEEKDAY = [0.92, 0.95, 1.0, 1.04, 1.18, 1.24, 0.67];

export const SHOP_COLUMNS = ['order_date', 'region', 'channel', 'category', 'orders', 'units', 'revenue'];
export const SHOP_TYPES = { order_date: 'DATE', region: 'VARCHAR', channel: 'VARCHAR', category: 'VARCHAR', orders: 'INTEGER', units: 'INTEGER', revenue: 'DECIMAL(18,2)' };

function normalisedWeights(rng, names, spread) {
  const raw = names.map(() => rng.lognormal(spread));
  const total = raw.reduce((sum, value) => sum + value, 0);
  return Object.fromEntries(names.map((name, index) => [name, raw[index] / total]));
}

/**
 * Daily rows for [start, end). Options:
 *   dailyUnits  average units sold per day across the shop
 *   noise       log-scale spread of each cell's daily value
 *   season      { amplitude, peakDay, holiday: { from, to, lift } } on day of year, or null
 *   trend       growth per year (0.1 = +10% a year), or 0
 *   dimensions  override SHOP_DIMENSIONS
 */
export function makeShop(rng, { start, end, dailyUnits = 6000, noise = 0.06, season = null, trend = 0, dimensions = SHOP_DIMENSIONS, unitPrice = SHOP_UNIT_PRICE }) {
  const dims = Object.keys(dimensions);
  const weights = Object.fromEntries(dims.map((dim) => [dim, normalisedWeights(rng.child(`weights:${dim}`), dimensions[dim], 0.45)]));
  const cellRng = rng.child('cells');
  const cells = [];
  const walk = (index, partial) => {
    if (index === dims.length) {
      const share = dims.reduce((product, dim) => product * weights[dim][partial[dim]], 1);
      const category = partial.category;
      cells.push({
        slice: { ...partial },
        base: dailyUnits * share * cellRng.lognormal(0.25),
        price: round2((unitPrice[category] ?? 5) * cellRng.lognormal(0.04)),
        unitsPerOrder: UNITS_PER_ORDER[partial.channel] ?? 5,
      });
      return;
    }
    for (const value of dimensions[dims[index]]) walk(index + 1, { ...partial, [dims[index]]: value });
  };
  walk(0, {});
  const noiseRng = rng.child('noise');
  const rows = [];
  for (const day of daysIn(start, end)) {
    let factor = WEEKDAY[weekday(day)];
    if (season) {
      const doy = dayOfYear(day);
      factor *= 1 + season.amplitude * Math.cos((2 * Math.PI * (doy - season.peakDay)) / 365.25);
      if (season.holiday && doy >= season.holiday.from && doy <= season.holiday.to) factor *= 1 + season.holiday.lift;
    }
    if (trend) factor *= (1 + trend) ** (daysBetween(start, day) / 365.25);
    for (const cell of cells) {
      const units = Math.round(cell.base * factor * noiseRng.lognormal(noise));
      if (units <= 0) continue;
      rows.push({
        order_date: day,
        ...cell.slice,
        orders: Math.max(1, Math.round(units / cell.unitsPerOrder)),
        units,
        revenue: round2(units * cell.price),
        _price: cell.price,
      });
    }
  }
  return rows;
}

/** Multiply units (and so revenue and orders) by factor for rows in a window and slice. */
export function scaleVolume(rows, { window, slice = {}, factor }) {
  for (const row of rows) {
    if (!inWindow(row.order_date, window) || !sliceMatches(row, slice)) continue;
    row.units = Math.max(0, Math.round(row.units * factor));
    row.revenue = round2(row.units * row._price);
    row.orders = row.units === 0 ? 0 : Math.max(1, Math.round(row.orders * factor));
  }
  return rows.filter((row) => row.units > 0);
}

/** Change the unit price by factor for rows in a window and slice (units unchanged). */
export function scalePrice(rows, { window, slice = {}, factor }) {
  for (const row of rows) {
    if (!inWindow(row.order_date, window) || !sliceMatches(row, slice)) continue;
    row._price = round2(row._price * factor);
    row.revenue = round2(row.units * row._price);
  }
  return rows;
}

/** Shop rows ready to write: drop the private price column. */
export const shopTable = (rows, columns = SHOP_COLUMNS) => rows.map((row) => Object.fromEntries(columns.map((column) => [column, row[column]])));

/** Four Monday-aligned 28-day windows: the two compared, and the same two a year (364 days) earlier. */
export function fourWeekWindows(currentStart) {
  const current = { start: currentStart, end: addDays(currentStart, 28) };
  const prior = { start: addDays(currentStart, -28), end: currentStart };
  return { current, prior, yearAgo: { start: addDays(current.start, -364), end: addDays(current.end, -364) }, yearAgoPrior: { start: addDays(prior.start, -364), end: addDays(prior.end, -364) } };
}
