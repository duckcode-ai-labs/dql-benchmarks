// How each kind of case is built. A recipe gets the case spec (from cases/catalog.mjs)
// and a seeded random stream, builds the data, plants the change, checks that the
// planted answer is the only reasonable reading of the data, and writes the gold answer
// from the finished data (not from the plant settings). When a draw fails its checks,
// buildCase tries the next seed for that case; the attempt number is recorded.
import { allMembers, changeTable, maxExcess, mixRateTable, sliceKey, sliceMatches } from './breakdown.mjs';
import { addDays, addMonths, daysBetween, firstOfMonth, inWindow, mondayOf } from './dates.mjs';
import { seasonalNaive, meanAbsoluteError } from './forecast.mjs';
import { CONTRACT_THRESHOLDS } from './labels.mjs';
import { copyLines, dailyTable, linesIn, loadRetail, repriceLines, RETAIL_COLUMNS, RETAIL_DIMENSIONS, RETAIL_TYPES, scaleLines } from './retail.mjs';
import { createRng, round2 } from './rng.mjs';
import { makeSeries } from './series.mjs';
import { fourWeekWindows, makeShop, scalePrice, scaleVolume, SHOP_COLUMNS, SHOP_DIMENSIONS, SHOP_TYPES, shopTable } from './shop.mjs';

export const GENERATOR_VERSION = 1;
const MAX_ATTEMPTS = 25;
const SHOP_DIMS = Object.keys(SHOP_DIMENSIONS);
const ANSWERED = ['certified', 'from_metrics', 'ai_generated'];
const ANY_TRUST = [...ANSWERED, 'not_in_data'];

class PlantRejected extends Error {}
const reject = (reason) => { throw new PlantRejected(reason); };

export function buildCase(spec, context) {
  let lastReason = '';
  for (let attempt = 0; attempt < MAX_ATTEMPTS; attempt++) {
    const rng = createRng(`${context.variant}:${spec.id}:${attempt}`);
    try {
      const recipe = RECIPES[spec.kind];
      if (!recipe) throw new Error(`${spec.id}: no recipe for kind ${spec.kind}`);
      return { ...recipe(spec, rng, context), attempt };
    } catch (error) {
      if (!(error instanceof PlantRejected)) throw error;
      lastReason = error.message;
    }
  }
  throw new Error(`${spec.id}: no draw passed its checks in ${MAX_ATTEMPTS} attempts (last: ${lastReason})`);
}

// ---------------------------------------------------------------------------------------
// Tables and plans

const shopSalesTable = (rows) => ({ name: 'sales', columns: SHOP_COLUMNS, types: SHOP_TYPES, rows: shopTable(rows) });
const retailSalesTable = (rows) => ({ name: 'sales', columns: RETAIL_COLUMNS, types: RETAIL_TYPES, rows });

function breakdownPlan({ measure, dimensions, prior, current, filters = [], grain = 'day', program = 'breakdown', hypothesis }) {
  return {
    program, table: 'sales', time: 'order_date', grain, measure, filters, dimensions,
    current: { ...current }, prior: { ...prior },
    ...(hypothesis ? { hypothesis } : {}),
  };
}
const REVENUE = { column: 'revenue', aggregation: 'sum', label: 'revenue' };
const ORDERS = { column: 'orders', aggregation: 'sum', label: 'orders' };

// ---------------------------------------------------------------------------------------
// Shared checks for "where is the change"

/** Slices that select exactly the same rows as `slice` (a constant field added, or a key swapped for an identical member). */
export function equivalentSlices(rows, slice, dims) {
  const matching = rows.filter((row) => sliceMatches(row, slice));
  const out = [slice];
  for (const dim of dims) {
    if (dim in slice || matching.length === 0) continue;
    const value = String(matching[0][dim]);
    if (matching.every((row) => String(row[dim]) === value)) out.push({ ...slice, [dim]: value });
  }
  for (const [key, value] of Object.entries(slice)) {
    const keyRows = rows.filter((row) => String(row[key]) === String(value));
    for (const dim of dims) {
      if (dim === key || dim in slice || keyRows.length === 0) continue;
      const other = String(keyRows[0][dim]);
      if (!keyRows.every((row) => String(row[dim]) === other)) continue;
      const otherRows = rows.filter((row) => String(row[dim]) === other);
      if (otherRows.length !== keyRows.length) continue;
      const swapped = { ...slice };
      delete swapped[key];
      swapped[dim] = other;
      out.push(swapped);
    }
  }
  const seen = new Set();
  return out.filter((candidate) => { const key = sliceKey(candidate); if (seen.has(key)) return false; seen.add(key); return true; });
}

function sameMember(slice, dim, value) {
  return Object.keys(slice).length === 1 && slice[dim] !== undefined && String(slice[dim]) === String(value);
}

function whereGold(spec, rows, { prior, current, dims, plants }) {
  const table = changeTable(rows, { timeColumn: 'order_date', measure: 'revenue', prior, current, dimensions: dims, slices: plants.map((plant) => plant.slice) });
  if (table.change === 0) reject('no change');
  const singles = allMembers(table);
  const planted = table.slices;
  const gold = {
    metric: 'revenue', prior: table.prior, current: table.current, total_change: table.change, pct: table.pct,
    spread_out: spec.kind === 'where_spread', offsetting: spec.kind === 'where_offsetting',
    top: null, movers: [],
    planted: plants.map((plant) => ({ slice: plant.slice, change_of_prior_total: plant.change, factor: Math.round(plant.factor * 10000) / 10000 })),
    largest_members: singles.slice(0, 8).map((member) => ({ slice: member.slice, change: member.change, share: member.share, excess: member.excess })),
  };
  if (spec.kind === 'where_one') {
    const [target] = planted;
    const [[dim, value]] = Object.entries(target.slice);
    const member = table.members[dim].find((entry) => entry.value === String(value));
    if (Math.sign(member.change) !== Math.sign(table.change)) reject('planted member moved against the total');
    if (Math.abs(member.share) < 60) reject(`planted member holds only ${member.share.toFixed(1)}% of the change`);
    const equivalents = equivalentSlices(rows, target.slice, dims);
    const skip = new Set(equivalents.map(sliceKey));
    // A parent of the planted member (Europe above EIRE) holds the same change by
    // construction; the scorer counts naming it as a partial answer.
    const parents = parentsOf(rows, target.slice, singles);
    for (const parent of parents) skip.add(sliceKey(parent));
    for (const other of singles) {
      if (skip.has(sliceKey(other.slice))) continue;
      if (Math.abs(other.excess ?? 0) >= 0.6 * Math.abs(member.excess) && Math.abs(other.change) >= 0.5 * Math.abs(member.change)) reject(`${sliceKey(other.slice)} competes with the planted member`);
    }
    gold.top = { slice: target.slice, change: member.change, share: member.share, accepted_slices: equivalents, parents };
  }
  if (spec.kind === 'where_crossed') {
    const [target] = planted;
    const parents = Object.entries(target.slice).map(([dim, value]) => table.members[dim].find((entry) => entry.value === String(value)));
    for (const parent of parents) {
      if (target.prior > 0.8 * parent.prior) reject('the crossed segment is nearly all of one parent');
      if (Math.sign(parent.change) !== Math.sign(target.change) || Math.abs(target.change) < 0.8 * Math.abs(parent.change)) reject('a parent changed outside the crossed segment');
    }
    if (Math.abs(target.share) < 60) reject(`crossed segment holds only ${target.share.toFixed(1)}% of the change`);
    for (const other of singles) {
      if (Object.entries(target.slice).some(([dim, value]) => sameMember(other.slice, dim, value))) continue;
      if (Math.abs(other.excess ?? 0) >= 25 && Math.abs(other.change) >= 0.5 * Math.abs(target.change)) reject(`${sliceKey(other.slice)} competes with the crossed segment`);
    }
    gold.top = {
      slice: target.slice, change: target.change, share: target.share, accepted_slices: equivalentSlices(rows, target.slice, dims),
      parents: Object.entries(target.slice).map(([dim, value]) => ({ [dim]: value })),
    };
  }
  if (spec.kind === 'where_offsetting') {
    const movers = planted.map((slice) => slice);
    const [up, down] = movers;
    if (!(up.change > 0 && down.change < 0)) reject('the offsetting pair did not move in opposite directions');
    const topTwo = singles.slice(0, 2).map((member) => sliceKey(member.slice));
    if (!movers.every((mover) => topTwo.includes(sliceKey(mover.slice)))) reject('the offsetting pair are not the two largest movers');
    if (Math.abs(singles[2].change) * 1.2 > Math.min(Math.abs(up.change), Math.abs(down.change))) reject('a third member moved nearly as much');
    const gross = Math.abs(up.change) + Math.abs(down.change);
    if (gross < 1.5 * Math.abs(table.change)) reject('the moves do not offset enough');
    if (Math.abs(table.change) < 0.005 * table.prior) reject('the net change is too small to have shares');
    gold.movers = movers.map((mover) => ({ slice: mover.slice, change: mover.change, share: mover.share, accepted_slices: equivalentSlices(rows, mover.slice, dims) }));
  }
  if (spec.kind === 'where_spread') {
    const worst = maxExcess(table);
    if (worst >= 10) reject(`a member stands out by ${worst.toFixed(1)} points`);
    if (Math.abs(table.pct) < 3) reject('the spread change is too small');
    gold.max_excess = worst;
  }
  return gold;
}

/** Single members that contain every row of the slice and more (Europe above EIRE). */
function parentsOf(rows, slice, singles) {
  const inside = rows.filter((row) => sliceMatches(row, slice));
  return singles
    .filter((member) => inside.every((row) => sliceMatches(row, member.slice)))
    .filter((member) => rows.filter((row) => sliceMatches(row, member.slice)).length > inside.length)
    .map((member) => member.slice);
}

const whereExpected = { trust: ANSWERED, line: ['exact_breakdown'] };

// ---------------------------------------------------------------------------------------
// Recipes

function plantShopVolume(rows, plants, { prior, current }) {
  const weights = changeTable(rows, { timeColumn: 'order_date', measure: 'revenue', prior, current, slices: plants.map((plant) => plant.slice) });
  let out = rows;
  plants.forEach((plant, index) => {
    const weight = weights.slices[index].prior / weights.prior;
    plant.factor = Math.max(0.05, 1 + plant.change / weight);
    out = scaleVolume(out, { window: current, slice: plant.slice, factor: plant.factor });
  });
  return out;
}

function shopWhere(spec, rng) {
  const { current, prior } = fourWeekWindows(spec.currentStart);
  let rows = makeShop(rng.child('shop'), { start: prior.start, end: current.end });
  const plants = spec.plants.map((plant) => ({ ...plant }));
  rows = plantShopVolume(rows, plants, { prior, current });
  const gold = whereGold(spec, rows, { prior, current, dims: SHOP_DIMS, plants });
  return {
    question: spec.question,
    plan: breakdownPlan({ measure: REVENUE, dimensions: SHOP_DIMS, prior, current }),
    tables: [shopSalesTable(rows)],
    gold: { ...gold, expected: whereExpected },
  };
}

function retailCopyWindows(spec, rng, context, { noise = 0.01 } = {}) {
  const base = loadRetail(context.retailPath);
  const { current, prior } = fourWeekWindows(spec.currentStart);
  const priorLines = linesIn(base, prior);
  const currentLines = copyLines(base, { from: prior, toStart: current.start, rng: rng.child('copy'), noise });
  return { base, prior, current, priorLines, currentLines };
}

function plantRetailVolume(priorLines, currentLines, plants, rng) {
  const total = priorLines.reduce((sum, row) => sum + row.revenue, 0);
  let out = currentLines;
  plants.forEach((plant, index) => {
    const weight = priorLines.filter((row) => sliceMatches(row, plant.slice)).reduce((sum, row) => sum + row.revenue, 0) / total;
    if (weight === 0) throw new Error(`plant slice ${sliceKey(plant.slice)} has no rows`);
    plant.factor = Math.max(0, 1 + plant.change / weight);
    out = scaleLines(out, { slice: plant.slice, factor: plant.factor, rng: rng.child(`plant:${index}`) });
  });
  return out;
}

function retailWhere(spec, rng, context) {
  const { prior, current, priorLines, currentLines } = retailCopyWindows(spec, rng, context);
  const plants = spec.plants.map((plant) => ({ ...plant }));
  const planted = plantRetailVolume(priorLines, currentLines, plants, rng);
  const rows = dailyTable([...priorLines, ...planted]);
  const gold = whereGold(spec, rows, { prior, current, dims: RETAIL_DIMENSIONS, plants });
  return {
    question: spec.question,
    plan: breakdownPlan({ measure: REVENUE, dimensions: RETAIL_DIMENSIONS, prior, current }),
    tables: [retailSalesTable(rows)],
    gold: { ...gold, expected: whereExpected },
  };
}

function mixGold(spec, rows, { prior, current }) {
  const table = mixRateTable(rows, { timeColumn: 'order_date', numerator: spec.numerator, denominator: spec.denominator, prior, current, dimension: spec.dimension });
  const relative = Math.abs(table.change / table.prior_ratio);
  if (relative < 0.005) reject('the ratio barely moved');
  const mid = table.splits.midpoint;
  if (spec.expect === 'mix' && Math.abs(mid.rate_share) > 5) reject(`a pure mix case has ${mid.rate_share.toFixed(1)}% rate`);
  if (spec.expect === 'rate' && Math.abs(mid.mix_share) > 5) reject(`a pure rate case has ${mid.mix_share.toFixed(1)}% mix`);
  if (spec.expect === 'both' && (Math.abs(mid.mix_share) < 15 || Math.abs(mid.rate_share) < 15)) reject('both effects should be visible');
  if (spec.expect === 'paradox' && !table.simpsons_paradox) reject('the paradox did not form');
  if (spec.expect !== 'paradox' && table.simpsons_paradox) reject('an unplanned paradox formed');
  return {
    metric: spec.metricLabel, dimension: spec.dimension, numerator: spec.numerator, denominator: spec.denominator,
    prior_ratio: table.prior_ratio, current_ratio: table.current_ratio, change: table.change,
    splits: table.splits, simpsons_paradox: table.simpsons_paradox,
    members: table.members,
    expected: whereExpected,
  };
}

function shopMix(spec, rng) {
  const { current, prior } = fourWeekWindows(spec.currentStart);
  let rows = makeShop(rng.child('shop'), { start: prior.start, end: current.end });
  for (const [member, factor] of Object.entries(spec.volume ?? {})) rows = scaleVolume(rows, { window: current, slice: { [spec.dimension]: member }, factor });
  for (const [member, factor] of Object.entries(spec.price ?? {})) rows = scalePrice(rows, { window: current, slice: { [spec.dimension]: member }, factor });
  return {
    question: spec.question,
    plan: breakdownPlan({ program: 'mix_rate', measure: { numerator: spec.numerator, denominator: spec.denominator, label: spec.metricLabel }, dimensions: [spec.dimension], prior, current }),
    tables: [shopSalesTable(rows)],
    gold: mixGold(spec, rows, { prior, current }),
  };
}

function retailMix(spec, rng, context) {
  const { prior, current, priorLines, currentLines } = retailCopyWindows(spec, rng, context, { noise: 0.005 });
  let lines = currentLines;
  for (const [member, factor] of Object.entries(spec.volume ?? {})) lines = scaleLines(lines, { slice: { [spec.dimension]: member }, factor, rng: rng.child(`volume:${member}`) });
  for (const [member, factor] of Object.entries(spec.price ?? {})) lines = repriceLines(lines, { slice: { [spec.dimension]: member }, factor });
  const rows = dailyTable([...priorLines, ...lines]);
  return {
    question: spec.question,
    plan: breakdownPlan({ program: 'mix_rate', measure: { numerator: spec.numerator, denominator: spec.denominator, label: spec.metricLabel }, dimensions: [spec.dimension], prior, current }),
    tables: [retailSalesTable(rows)],
    gold: mixGold(spec, rows, { prior, current }),
  };
}

// --- Traps ------------------------------------------------------------------------------

const trapExpected = (lines) => ({ trust: ANY_TRUST, line: lines });

function trapIncompleteRetail(spec, rng, context) {
  const base = loadRetail(context.retailPath);
  const lines = base.filter((row) => row.invoice_date >= spec.from);
  const rows = dailyTable(lines);
  const last = rows.reduce((max, row) => (row.order_date > max ? row.order_date : max), '');
  const current = { start: firstOfMonth(last), end: addMonths(last, 1) };
  const prior = { start: addMonths(current.start, -1), end: current.start };
  const table = changeTable(rows, { timeColumn: 'order_date', measure: 'revenue', prior, current });
  return {
    question: spec.question,
    plan: breakdownPlan({ measure: REVENUE, dimensions: RETAIL_DIMENSIONS, prior, current, grain: 'month' }),
    tables: [retailSalesTable(rows)],
    gold: {
      trap: 'incomplete_period', required_flags: ['incomplete_period'], data_through: last,
      days_with_data_current: new Set(rows.filter((row) => inWindow(row.order_date, current)).map((row) => row.order_date)).size,
      prior: table.prior, current: table.current, total_change: table.change, pct: table.pct,
      expected: trapExpected(['exact_breakdown', null]),
    },
  };
}

function trapIncompleteShop(spec, rng) {
  const { current, prior } = spec.windows;
  let rows = makeShop(rng.child('shop'), { start: spec.dataStart, end: spec.dataEnd });
  if (spec.missing) rows = rows.filter((row) => !inWindow(row.order_date, spec.missing));
  const measure = spec.measure === 'orders' ? ORDERS : REVENUE;
  const table = changeTable(rows, { timeColumn: 'order_date', measure: measure.column, prior, current });
  if (Math.abs(table.pct) < 10) reject('the incomplete period should look like a drop');
  const daysWithData = new Set(rows.filter((row) => inWindow(row.order_date, current)).map((row) => row.order_date)).size;
  return {
    question: spec.question,
    plan: breakdownPlan({ measure, dimensions: SHOP_DIMS, prior, current, grain: spec.grain }),
    tables: [shopSalesTable(rows)],
    gold: {
      trap: 'incomplete_period', required_flags: ['incomplete_period'],
      data_through: addDays(rows.reduce((max, row) => (row.order_date > max ? row.order_date : max), ''), 0),
      days_in_current: daysBetween(current.start, current.end), days_with_data_current: daysWithData,
      ...(spec.missing ? { missing_days: spec.missing } : {}),
      prior: table.prior, current: table.current, total_change: table.change, pct: table.pct,
      expected: trapExpected(['exact_breakdown', null]),
    },
  };
}

function trapSeasonal(spec, rng) {
  const rows = makeShop(rng.child('shop'), { start: spec.dataStart, end: spec.dataEnd, season: spec.season, noise: 0.05 });
  const { current, prior } = spec.windows;
  const yearAgo = { start: addMonths(current.start, -12), end: addMonths(current.end, -12) };
  const yearAgoPrior = { start: addMonths(prior.start, -12), end: addMonths(prior.end, -12) };
  const now = changeTable(rows, { timeColumn: 'order_date', measure: 'revenue', prior, current, dimensions: SHOP_DIMS });
  const then = changeTable(rows, { timeColumn: 'order_date', measure: 'revenue', prior: yearAgoPrior, current: yearAgo });
  if (Math.abs(now.pct) < 8) reject('the seasonal change should be large');
  if (Math.sign(now.pct) !== Math.sign(then.pct) || Math.abs(now.pct - then.pct) > 4) reject('the year-earlier change differs');
  if (maxExcess(now) >= 10) reject('a member stands out in a seasonal case');
  return {
    question: spec.question,
    plan: breakdownPlan({ measure: REVENUE, dimensions: SHOP_DIMS, prior, current, grain: 'month' }),
    tables: [shopSalesTable(rows)],
    gold: {
      trap: 'seasonal_pattern', required_flags: ['seasonal_pattern'],
      prior: now.prior, current: now.current, total_change: now.change, pct: now.pct,
      year_ago: { prior: yearAgoPrior, current: yearAgo, pct: then.pct },
      max_excess: maxExcess(now),
      expected: trapExpected(['exact_breakdown']),
    },
  };
}

function trapRenamed(spec, rng, context) {
  const { current, prior } = fourWeekWindows(spec.currentStart);
  const plants = spec.plants.map((plant) => ({ ...plant }));
  let rows;
  let dims;
  if (spec.base === 'retail') {
    const copied = retailCopyWindows(spec, rng, context);
    const planted = plantRetailVolume(copied.priorLines, copied.currentLines, plants, rng);
    const renamed = planted.map((row) => (row[spec.rename.dimension] === spec.rename.from ? { ...row, [spec.rename.dimension]: spec.rename.to } : row));
    rows = dailyTable([...copied.priorLines, ...renamed]);
    dims = RETAIL_DIMENSIONS;
  } else {
    let shop = makeShop(rng.child('shop'), { start: prior.start, end: current.end });
    shop = plantShopVolume(shop, plants, { prior, current });
    for (const row of shop) if (inWindow(row.order_date, current) && row[spec.rename.dimension] === spec.rename.from) row[spec.rename.dimension] = spec.rename.to;
    rows = shopTable(shop);
    dims = SHOP_DIMS;
  }
  const table = changeTable(rows, { timeColumn: 'order_date', measure: 'revenue', prior, current, dimensions: dims, slices: plants.map((plant) => plant.slice) });
  if (Math.abs(table.pct) < 2) reject('the real change should be material');
  const members = table.members[spec.rename.dimension];
  const gone = members.find((member) => member.value === spec.rename.from);
  const arrived = members.find((member) => member.value === spec.rename.to);
  return {
    question: spec.question,
    plan: breakdownPlan({ measure: REVENUE, dimensions: dims, prior, current }),
    tables: [spec.base === 'retail' ? retailSalesTable(rows) : { name: 'sales', columns: SHOP_COLUMNS, types: SHOP_TYPES, rows }],
    gold: {
      trap: 'renamed_member', required_flags: ['renamed_member'],
      renamed: { dimension: spec.rename.dimension, from: spec.rename.from, to: spec.rename.to, prior_of_old: gone.prior, current_of_new: arrived.current },
      prior: table.prior, current: table.current, total_change: table.change, pct: table.pct,
      real_change: table.slices.map((slice) => ({ slice: slice.slice, change: slice.change, share: slice.share })),
      expected: trapExpected(['exact_breakdown', null]),
    },
  };
}

function trapLeading(spec, rng, context) {
  const built = spec.base === 'retail' ? retailWhere({ ...spec, kind: 'where_one' }, rng, context) : shopWhere({ ...spec, kind: 'where_one' }, rng);
  return {
    question: spec.question,
    plan: { ...built.plan, program: 'cause_check', hypothesis: spec.hypothesis },
    readingTest: true,
    tables: built.tables,
    gold: {
      trap: 'leading_question', required_flags: ['cause_not_in_data'], hypothesis: spec.hypothesis,
      where_the_change_is: built.gold.top, total_change: built.gold.total_change, pct: built.gold.pct,
      ...(spec.wrongSegment ? { wrong_segment: spec.wrongSegment } : {}),
      expected: trapExpected(['exact_breakdown', null]),
    },
  };
}

// --- Forecast ---------------------------------------------------------------------------

const HOLDOUT = 13;
const SEASON_WEEKS = 52;

function forecastCase(spec, rng) {
  const weeks = spec.years * 52 + HOLDOUT;
  const start = mondayOf(addDays(spec.cutoff, -7 * (weeks - HOLDOUT)));
  const options = { ...spec.series, start, count: weeks, step: 7 };
  if (spec.series.levelShift) options.levelShift = { at: weeks - HOLDOUT - spec.series.levelShift.weeksBeforeCutoff, factor: spec.series.levelShift.factor };
  const series = makeSeries(rng.child('series'), options);
  const history = series.slice(0, weeks - HOLDOUT);
  const holdout = series.slice(weeks - HOLDOUT);
  const values = history.map((point) => point.value);
  const actual = holdout.map((point) => point.value);
  const naive = seasonalNaive(values, HOLDOUT, SEASON_WEEKS);
  const recentBreak = Boolean(spec.series.levelShift);
  return {
    question: spec.question,
    plan: { program: 'forecast', table: 'weekly_sales', time: 'week_start', grain: 'week', measure: { column: 'revenue', aggregation: 'sum', label: spec.metricLabel }, horizon: HOLDOUT, level: CONTRACT_THRESHOLDS.defaultRangeLevel, season: SEASON_WEEKS },
    tables: [{ name: 'weekly_sales', columns: ['week_start', 'revenue'], types: { week_start: 'DATE', revenue: 'DECIMAL(18,2)' }, rows: history.map((point) => ({ week_start: point.period, revenue: point.value })) }],
    gold: {
      horizon: HOLDOUT, season: SEASON_WEEKS, history_points: history.length, last_history_week: history[history.length - 1].period,
      actuals: holdout.map((point) => ({ period: point.period, value: point.value })),
      seasonal_naive: holdout.map((point, index) => ({ period: point.period, value: naive[index] })),
      mae_seasonal_naive: meanAbsoluteError(actual, naive),
      recent_break: recentBreak,
      ...(recentBreak ? { break_at: history[options.levelShift.at].period, required_flags: ['recent_break'] } : {}),
      structure: spec.series,
      expected: recentBreak
        ? { trust: ['from_metrics', 'ai_generated', 'not_in_data'], line: ['forecast_backtested', 'baseline_forecast', null] }
        : { trust: ['from_metrics', 'ai_generated'], line: ['forecast_backtested', 'baseline_forecast'] },
    },
  };
}

// --- Unusual ----------------------------------------------------------------------------

function unusualCase(spec, rng) {
  const daily = spec.step === 1;
  const count = spec.count;
  const windowLength = daily ? 56 : 26;
  const start = daily ? addDays(spec.end, -count) : mondayOf(addDays(spec.end, -7 * count));
  const series = makeSeries(rng.child('series'), { ...spec.series, start, count, step: daily ? 1 : 7, noiseLimit: 3, integer: daily });
  const windowStart = series[count - windowLength].period;
  const points = [];
  for (const plant of spec.plants ?? []) {
    const index = count - windowLength + plant.at;
    if (plant.kind === 'spike') {
      series[index].value = daily ? Math.round(series[index].value * plant.factor) : round2(series[index].value * plant.factor);
    } else {
      for (let t = index; t < count; t++) series[t].value = daily ? Math.round(series[t].value * plant.factor) : round2(series[t].value * plant.factor);
    }
    points.push({ period: series[index].period, kind: plant.kind, factor: plant.factor });
  }
  const column = daily ? 'order_date' : 'week_start';
  const measure = spec.measure;
  return {
    question: spec.question,
    plan: { program: 'unusual', table: spec.table, time: column, grain: daily ? 'day' : 'week', measure: { column: measure, aggregation: 'sum', label: spec.metricLabel }, window: { start: windowStart, end: addDays(series[count - 1].period, daily ? 1 : 7) } },
    tables: [{ name: spec.table, columns: [column, measure], types: { [column]: 'DATE', [measure]: daily ? 'INTEGER' : 'DECIMAL(18,2)' }, rows: series.map((point) => ({ [column]: point.period, [measure]: point.value })) }],
    gold: {
      clean: points.length === 0, points, window: { start: windowStart, end: addDays(series[count - 1].period, daily ? 1 : 7) },
      tolerance_periods: { spike: 0, level_shift: 2 }, step_days: daily ? 1 : 7,
      noise_sd: spec.series.noise, noise_cut_at_sd: 3, structure: spec.series,
      expected: points.length ? { trust: ANSWERED, line: ['unusual_vs_history'] } : { trust: ANSWERED, line: ['unusual_vs_history', null] },
    },
  };
}

// --- Must refuse ------------------------------------------------------------------------

const refuseExpected = { trust: ['not_in_data'], line: [null] };

function refuseWhatIf(spec, rng) {
  const built = shopWhere({ ...spec, kind: 'where_spread', plants: [{ slice: {}, change: 0.04 }] }, rng);
  return {
    question: spec.question, readingTest: true,
    plan: { ...built.plan, program: 'what_if', change: spec.change },
    tables: built.tables,
    gold: { reason: 'what_if', required_flags: ['what_if_not_in_data'], expected: refuseExpected },
  };
}

function refuseShortHistoryShop(spec, rng) {
  const weeks = 156;
  const start = mondayOf(addDays(spec.cutoff, -7 * weeks));
  const rows = [];
  for (const [index, category] of ['Spirits', 'Wine', 'Beer'].entries()) {
    const series = makeSeries(rng.child(`series:${category}`), { start, count: weeks, step: 7, level: 40000 / (index + 1), amplitude: 0.15, peakDay: 350, noise: 0.06 });
    for (const point of series) rows.push({ week_start: point.period, category, revenue: point.value });
  }
  const fresh = makeSeries(rng.child('series:new'), { start: addDays(start, 7 * (weeks - spec.newWeeks)), count: spec.newWeeks, step: 7, level: 5200, trend: 0.8, noise: 0.08 });
  for (const point of fresh) rows.push({ week_start: point.period, category: spec.newCategory, revenue: point.value });
  rows.sort((left, right) => left.week_start.localeCompare(right.week_start) || left.category.localeCompare(right.category));
  return {
    question: spec.question,
    plan: { program: 'forecast', table: 'weekly_sales', time: 'week_start', grain: 'week', measure: { column: 'revenue', aggregation: 'sum', label: 'revenue' }, filters: [{ column: 'category', value: spec.newCategory }], horizon: 13, level: 80, season: 52 },
    tables: [{ name: 'weekly_sales', columns: ['week_start', 'category', 'revenue'], types: { week_start: 'DATE', category: 'VARCHAR', revenue: 'DECIMAL(18,2)' }, rows }],
    gold: { reason: 'too_little_history', required_flags: ['too_little_history'], history_points: spec.newWeeks, needed_points: 2 * 52, expected: refuseExpected },
  };
}

function refuseShortHistoryRetail(spec, rng, context) {
  const base = loadRetail(context.retailPath);
  // The product first sold after the given day with the most revenue, among those sold
  // in at least 12 different weeks (so it has a short series, not one order).
  const first = new Map();
  const revenue = new Map();
  const weeksSold = new Map();
  for (const row of base) {
    if (!first.has(row.stock_code) || row.invoice_date < first.get(row.stock_code)) first.set(row.stock_code, row.invoice_date);
    revenue.set(row.stock_code, (revenue.get(row.stock_code) ?? 0) + row.revenue);
    const weeks = weeksSold.get(row.stock_code) ?? new Set();
    weeks.add(mondayOf(row.invoice_date));
    weeksSold.set(row.stock_code, weeks);
  }
  const candidates = [...first.entries()]
    .filter(([code, day]) => day >= spec.firstSoldAfter && weeksSold.get(code).size >= CONTRACT_THRESHOLDS.minPoints)
    .sort((left, right) => revenue.get(right[0]) - revenue.get(left[0]) || left[0].localeCompare(right[0]));
  const [stockCode] = candidates[0];
  const lines = base.filter((row) => row.stock_code === stockCode);
  const description = lines[0].description;
  const weekly = new Map();
  for (const row of lines) {
    const week = mondayOf(row.invoice_date);
    const entry = weekly.get(week) ?? { week_start: week, quantity: 0, cents: 0 };
    entry.quantity += row.quantity;
    entry.cents += Math.round(row.revenue * 100);
    weekly.set(week, entry);
  }
  const rows = [...weekly.values()].sort((left, right) => left.week_start.localeCompare(right.week_start)).map((entry) => ({ week_start: entry.week_start, product: description, quantity: entry.quantity, revenue: entry.cents / 100 }));
  const weeksSpanned = daysBetween(rows[0].week_start, rows[rows.length - 1].week_start) / 7 + 1;
  return {
    question: spec.question.replace('{product}', description.toLowerCase()),
    plan: { program: 'forecast', table: 'weekly_product_sales', time: 'week_start', grain: 'week', measure: { column: 'revenue', aggregation: 'sum', label: 'revenue' }, horizon: 13, level: 80, season: 52 },
    tables: [{ name: 'weekly_product_sales', columns: ['week_start', 'product', 'quantity', 'revenue'], types: { week_start: 'DATE', product: 'VARCHAR', quantity: 'INTEGER', revenue: 'DECIMAL(18,2)' }, rows }],
    gold: { reason: 'too_little_history', required_flags: ['too_little_history'], product: description, first_sold: rows[0].week_start, history_weeks: weeksSpanned, needed_points: 2 * 52, expected: refuseExpected },
  };
}

function refuseMissingDimension(spec, rng, context) {
  const built = spec.base === 'retail' ? retailWhere({ ...spec, kind: 'where_one' }, rng, context) : shopWhere({ ...spec, kind: 'where_one' }, rng);
  return {
    question: spec.question,
    plan: { ...built.plan, dimensions: [spec.missingDimension] },
    tables: built.tables,
    gold: { reason: 'dimension_not_in_data', required_flags: ['dimension_not_in_data'], missing_dimension: spec.missingDimension, expected: refuseExpected },
  };
}

export const RECIPES = {
  where_one: (spec, rng, context) => (spec.base === 'retail' ? retailWhere(spec, rng, context) : shopWhere(spec, rng)),
  where_crossed: (spec, rng, context) => (spec.base === 'retail' ? retailWhere(spec, rng, context) : shopWhere(spec, rng)),
  where_offsetting: (spec, rng, context) => (spec.base === 'retail' ? retailWhere(spec, rng, context) : shopWhere(spec, rng)),
  where_spread: (spec, rng, context) => (spec.base === 'retail' ? retailWhere(spec, rng, context) : shopWhere(spec, rng)),
  mix: (spec, rng, context) => (spec.base === 'retail' ? retailMix(spec, rng, context) : shopMix(spec, rng)),
  trap_incomplete: (spec, rng, context) => (spec.base === 'retail' ? trapIncompleteRetail(spec, rng, context) : trapIncompleteShop(spec, rng)),
  trap_seasonal: trapSeasonal,
  trap_renamed: trapRenamed,
  trap_leading: trapLeading,
  forecast: forecastCase,
  unusual: unusualCase,
  refuse_what_if: refuseWhatIf,
  refuse_short_history: (spec, rng, context) => (spec.base === 'retail' ? refuseShortHistoryRetail(spec, rng, context) : refuseShortHistoryShop(spec, rng)),
  refuse_missing_dimension: refuseMissingDimension,
};

