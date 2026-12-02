// Arm "zlens-engine": today's ZLens Research arithmetic, run locally on DuckDB with no
// AI call. It loads the engine's own modules from a ZLens source checkout (read only):
// contributionTable and mixRateSplit (contribution.ts), dimensionVerdict, drillTarget,
// globalShare and seasonalityCheck (verdicts.ts), and the thresholds in report.ts and
// dimensions.ts. It runs the same programs the investigation runs (headline, coverage,
// contribution by dimension, one drill, year-earlier check, mix versus rate), with every
// number from SQL.
//
// What it does NOT test: reading the question. In the product an AI call turns the
// question into a plan; this arm is handed the case's plan (question.json "plan"), so
// reading tests are scored "not applicable". Forecast and "unusual" programs do not
// exist in today's engine, so those cases come back as Not in this data.
//
// The mapping from the engine's report to the result file (which label line, which
// segment comes first) is this adapter's, written down in runners/README.md.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { register } from 'node:module';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { addDays, addMonths, daysBetween } from '../lib/dates.mjs';
import { duckdbQueries, ident, literal } from '../lib/duckdb.mjs';
import { LABEL_LINES } from '../lib/labels.mjs';

const BREAKDOWN_SENTENCE = LABEL_LINES.exact_breakdown.sentence;
/** Twice the engine's supportedExcess (verdicts.ts): the drilled member is far more concentrated than its size. */
const DRILL_FIRST_EXCESS = 0.3;

async function loadEngine(source, lane) {
  const src = join(source, 'packages', 'dql-agent', 'src');
  const contributionPath = join(src, 'research', 'investigation', 'contribution.ts');
  if (!existsSync(contributionPath)) throw new Error(`${contributionPath} not found: --zlens-src (or ZLENS_SRC) must be a ZLens source checkout`);
  register('./zlens/ts-hooks.mjs', import.meta.url);
  const load = (path) => import(pathToFileURL(join(src, path)).href);
  let graph, contribution, verdicts;
  try {
    [graph, contribution, verdicts] = await Promise.all([
      load('analytical-execution-graph.ts'),
      load('research/investigation/contribution.ts'),
      load('research/investigation/verdicts.ts'),
    ]);
  } catch (error) {
    throw new Error(`could not load ZLens's TypeScript sources (needs Node 22.18 or later, which strips types itself): ${error.message}`);
  }
  const constant = (file, name) => {
    const match = readFileSync(join(src, file), 'utf-8').match(new RegExp(`(?:export )?const ${name} = (\\d+(?:\\.\\d+)?)`));
    if (!match) throw new Error(`${name} not found in ${file}`);
    return Number(match[1]);
  };
  let commit = null;
  try { commit = execFileSync('git', ['-C', source, 'rev-parse', '--short=12', 'HEAD'], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'ignore'] }).trim(); } catch { /* not a git checkout */ }
  return {
    graph, contribution, verdicts, commit, lane,
    materialPct: constant('research/investigation/report.ts', 'MATERIAL_CHANGE_PCT'),
    maxDrivers: constant('research/investigation/report.ts', 'MAX_DRIVERS_PER_DIMENSION'),
    maxOffsets: constant('research/investigation/report.ts', 'MAX_OFFSETS_PER_DIMENSION'),
    dimensionCap: constant('research/investigation/dimensions.ts', lane === 'column' ? 'COLUMN_DIMENSION_CAP' : 'GOVERNED_DIMENSION_CAP'),
  };
}

// ---------------------------------------------------------------------------------------

const where = (plan, window, extra = []) => {
  const time = ident(plan.time);
  const parts = [`${time} >= DATE ${literal(window.start)}`, `${time} < DATE ${literal(window.end)}`];
  for (const filter of plan.filters ?? []) parts.push(`${ident(filter.column)} = ${literal(filter.value)}`);
  for (const filter of extra) parts.push(`CAST(${ident(filter.column)} AS VARCHAR) = ${literal(filter.value)}`);
  return parts.join(' AND ');
};
const text = (value) => (value === null || value === undefined ? null : String(value));
const yearEarlier = (window, grain) => (grain === 'month'
  ? { start: addMonths(window.start, -12), end: addMonths(window.end, -12) }
  : { start: addDays(window.start, -364), end: addDays(window.end, -364) });
const amount = (value) => Math.abs(value).toLocaleString('en-US', { maximumFractionDigits: 2 });
const pct1 = (value) => `${Math.abs(value).toFixed(1)}%`;

function refusal(sentence, flags = [], note) {
  return { trust_label: 'not_in_data', label_line: null, sentence, flags, total_change: null, segments: [], meta: note ? { note } : {} };
}

function memberRows(plan, measure, dimension, windows, extra = []) {
  const value = ident(measure);
  return `SELECT CAST(${ident(dimension)} AS VARCHAR) AS member,
    CAST(sum(${value}) FILTER (WHERE ${where(plan, windows.current, extra)}) AS VARCHAR) AS current_value,
    CAST(sum(${value}) FILTER (WHERE ${where(plan, windows.prior, extra)}) AS VARCHAR) AS prior_value
    FROM ${ident(plan.table)} WHERE (${where(plan, windows.current, extra)}) OR (${where(plan, windows.prior, extra)})
    GROUP BY 1 ORDER BY 1`;
}

function contributionOf(engine, rows, totals) {
  const { graph, contribution } = engine;
  const members = rows.map((row) => ({
    key: contribution.memberKey(row.member),
    value: row.member,
    label: contribution.memberLabel(row.member),
    ...(row.current_value !== null ? { current: graph.parseExactDecimal(row.current_value) } : {}),
    ...(row.prior_value !== null ? { prior: graph.parseExactDecimal(row.prior_value) } : {}),
  }));
  return contribution.contributionTable({ additivity: 'additive', members, totalCurrent: totals.current, totalPrior: totals.prior });
}

function breakdown(engine, input, plan) {
  const { graph, verdicts } = engine;
  const num = (decimal) => Number(graph.formatDecimal(decimal));
  const columns = new Set(input.question.tables.flatMap((table) => table.columns.map((column) => column.name)));
  const missing = plan.dimensions.filter((dimension) => !columns.has(dimension));
  const dimensions = plan.dimensions.filter((dimension) => columns.has(dimension)).slice(0, engine.dimensionCap);
  if (dimensions.length === 0) {
    return refusal(`The data has no ${missing.join(' or ').replace(/_/g, ' ')} field, so the change cannot be broken down by it.`, ['dimension_not_in_data']);
  }
  const measure = plan.measure.column;
  const windows = { current: plan.current, prior: plan.prior };
  const yearAgo = yearEarlier(plan.current, plan.grain);
  const yearAgoPrior = yearEarlier(plan.prior, plan.grain);
  const value = ident(measure);
  const table = ident(plan.table);
  const baseFilter = (plan.filters ?? []).map((filter) => `${ident(filter.column)} = ${literal(filter.value)}`).join(' AND ') || 'TRUE';
  const [headlineRows, lastRows, coverageRows, ...dimensionRows] = duckdbQueries(input.database, [
    `SELECT CAST(sum(${value}) FILTER (WHERE ${where(plan, plan.current)}) AS VARCHAR) AS current_value,
      CAST(sum(${value}) FILTER (WHERE ${where(plan, plan.prior)}) AS VARCHAR) AS prior_value,
      CAST(sum(${value}) FILTER (WHERE ${where(plan, yearAgo)}) AS VARCHAR) AS year_ago,
      CAST(sum(${value}) FILTER (WHERE ${where(plan, yearAgoPrior)}) AS VARCHAR) AS year_ago_prior
      FROM ${table}`,
    `SELECT CAST(max(${ident(plan.time)}) AS VARCHAR) AS last_day FROM ${table} WHERE ${baseFilter}`,
    `SELECT count(DISTINCT ${ident(plan.time)}) FILTER (WHERE ${where(plan, plan.current)}) AS current_days,
      count(DISTINCT ${ident(plan.time)}) FILTER (WHERE ${where(plan, plan.prior)}) AS prior_days FROM ${table}`,
    ...dimensions.map((dimension) => memberRows(plan, measure, dimension, windows)),
  ]);
  const head = headlineRows[0];
  if (head.current_value === null || head.prior_value === null) {
    return refusal(`There is no ${plan.measure.label} in one of the two periods, so there is no change to break down.`, [], 'no data in a period');
  }
  const totals = { current: graph.parseExactDecimal(head.current_value), prior: graph.parseExactDecimal(head.prior_value) };
  const delta = graph.subtractDecimal(totals.current, totals.prior);
  const change = num(delta);
  const prior = num(totals.prior);
  const pct = prior === 0 ? null : (100 * change) / Math.abs(prior);
  const yearAgoValue = text(head.year_ago);
  const yoyPct = yearAgoValue !== null ? (100 * (num(totals.current) - Number(yearAgoValue))) / Math.abs(Number(yearAgoValue)) : null;
  const material = pct === null ? change !== 0 : Math.abs(pct) >= engine.materialPct || (yoyPct !== null && Math.abs(yoyPct) >= engine.materialPct);
  const flags = new Set();
  const caveats = [];

  // Seasonality: the same change a year earlier (verdicts.ts seasonalityCheck).
  if (material && head.year_ago !== null && head.year_ago_prior !== null) {
    const seasonal = verdicts.seasonalityCheck({ current: totals.current, prior: totals.prior, yearAgo: graph.parseExactDecimal(head.year_ago), yearAgoPrior: graph.parseExactDecimal(head.year_ago_prior) });
    if (seasonal.seasonal) { flags.add('seasonal_pattern'); caveats.push(`The same change happened a year earlier: ${Number(seasonal.yearAgoPct) > 0 ? '+' : ''}${Number(seasonal.yearAgoPct).toFixed(1)}% then, against ${Number(seasonal.pct) > 0 ? '+' : ''}${Number(seasonal.pct).toFixed(1)}% now.`); }
  }
  // Coverage (skipped for a daily grain, as programs.ts checkCoverage does) and how far the data runs.
  if (plan.grain !== 'day') {
    const coverage = { current: coverageRows[0].current_days / daysBetween(plan.current.start, plan.current.end), prior: coverageRows[0].prior_days / daysBetween(plan.prior.start, plan.prior.end) };
    if (coverage.prior >= 0.8 && coverage.current < 0.8 * coverage.prior) {
      flags.add('incomplete_period');
      caveats.push(`The later period has data on ${Math.round(coverage.current * 100)}% of its days against ${Math.round(coverage.prior * 100)}% for the earlier one; a period with fewer days of data can look like a drop.`);
    }
  }
  const lastDay = lastRows[0]?.last_day;
  if (lastDay && addDays(lastDay, 1) < plan.current.end) {
    flags.add('incomplete_period');
    caveats.push(`The data runs only through ${lastDay}, before the later period ends.`);
  }

  // Contribution by dimension, then one drill into the strongest supported member.
  const analysed = dimensions.map((dimension, index) => {
    const tableOf = contributionOf(engine, dimensionRows[index], totals);
    return { dimension, table: tableOf, verdict: verdicts.dimensionVerdict(tableOf) };
  });
  const drilled = [];
  const parentItem = analysed.find((item) => verdicts.drillTarget(item.verdict));
  if (parentItem) {
    const target = verdicts.drillTarget(parentItem.verdict);
    const drillDimensions = analysed.filter((item) => item.dimension !== parentItem.dimension).slice(0, 2).map((item) => item.dimension);
    const extra = [{ column: parentItem.dimension, value: String(target.value) }];
    const rows = duckdbQueries(input.database, drillDimensions.map((dimension) => memberRows(plan, measure, dimension, windows, extra)));
    drillDimensions.forEach((dimension, index) => {
      const tableOf = contributionOf(engine, rows[index], { current: target.current, prior: target.prior });
      drilled.push({ dimension, table: tableOf, verdict: verdicts.dimensionVerdict(tableOf), parent: { dimension: parentItem.dimension, row: target } });
    });
  }
  for (const item of [...analysed, ...drilled]) if (item.table.relabel) {
    flags.add('renamed_member');
    caveats.push(`${item.dimension.replace(/_/g, ' ')} "${item.table.relabel.gone}" disappeared and "${item.table.relabel.new}" appeared with about the same amount; it may have been renamed.`);
  }

  // Driver rows as report.ts lists them: supported and partial members, then offsets.
  const drivers = [];
  for (const item of [...analysed, ...drilled]) {
    if (item.verdict.verdict !== 'explains') continue;
    const shown = [
      ...item.verdict.members.filter((member) => member.verdict !== 'offset').slice(0, engine.maxDrivers),
      ...item.verdict.members.filter((member) => member.verdict === 'offset').slice(0, engine.maxOffsets),
    ];
    for (const member of shown) {
      const { row } = member;
      if (!row.share || !row.delta) continue;
      const share = item.parent?.row.share ? verdicts.globalShare(row.share, item.parent.row.share) : row.share;
      drivers.push({
        slice: { ...(item.parent ? { [item.parent.dimension]: String(item.parent.row.value) } : {}), [item.dimension]: String(row.value) },
        change: num(row.delta), share: 100 * num(share), verdict: member.verdict, drilled: Boolean(item.parent),
        localExcess: row.excess ? num(row.excess) : 0,
      });
    }
  }
  // Adapter rules (runners/README.md): supported drivers before partial ones, larger share
  // first. A supported member found by the drill goes first only when the change is
  // concentrated in it well beyond its size inside the parent (excess of at least
  // DRILL_FIRST_EXCESS) and it holds at least 80% of the parent's share.
  const strength = { supported: 0, partial: 1 };
  const top = drivers.filter((driver) => !driver.drilled && driver.verdict !== 'offset')
    .sort((a, b) => strength[a.verdict] - strength[b.verdict] || Math.abs(b.share) - Math.abs(a.share));
  const drill = drivers.filter((driver) => driver.drilled && driver.verdict === 'supported').sort((a, b) => Math.abs(b.share) - Math.abs(a.share));
  const drillFirst = drill[0] && top[0] && drill[0].localExcess >= DRILL_FIRST_EXCESS && Math.abs(drill[0].share) >= 0.8 * Math.abs(top[0].share);
  const segments = drillFirst ? [drill[0], ...top, ...drill.slice(1)] : [...top, ...drill];
  const offsets = drivers.filter((driver) => driver.verdict === 'offset');
  const ordered = [...segments, ...offsets];

  const ruledOut = analysed.length > 0 && analysed.every((item) => item.verdict.verdict === 'ruled_out');
  if (ruledOut && drivers.length === 0) flags.add('spread_out');
  if (analysed.some((item) => item.verdict.verdict === 'inconclusive' && (item.table.offsetting || /offsetting/.test(item.verdict.reason ?? '')))) flags.add('offsetting');

  const label = plan.measure.label;
  const words = [];
  words.push(material
    ? `${label[0].toUpperCase()}${label.slice(1)} ${change < 0 ? 'fell' : 'rose'} ${amount(change)}${pct === null ? '' : ` (${pct1(pct)})`} compared with the earlier period.`
    : `${label[0].toUpperCase()}${label.slice(1)} was steady: ${amount(num(totals.current))} against ${amount(prior)}${pct === null ? '' : ` (${pct >= 0 ? '+' : '−'}${pct1(pct)})`}.`);
  for (const driver of ordered.slice(0, 3)) {
    const name = Object.entries(driver.slice).map(([key, val]) => `${key.replace(/_/g, ' ')} ${val}`).join(', ');
    words.push(driver.verdict === 'offset' ? `${name} moved the other way, offsetting ${pct1(driver.share)} of the change.` : `${name} accounted for ${pct1(driver.share)} of the change.`);
  }
  if (flags.has('spread_out')) words.push('By every field analysed, the change was spread in line with each member’s size.');
  if (flags.has('offsetting')) words.push('Members moved in opposite directions, so no member’s share of the change is meaningful.');
  words.push(...caveats, BREAKDOWN_SENTENCE);

  return {
    trust_label: 'ai_generated',
    label_line: 'exact_breakdown',
    sentence: words.join(' '),
    total_change: change,
    segments: ordered.map(({ slice, change: moved, share }) => ({ slice, change: moved, share })),
    breakdowns: analysed.filter((item) => item.table.reconciles).map((item) => ({ dimension: item.dimension, parts: item.table.rows.map((row) => ({ value: row.label, change: row.delta ? num(row.delta) : 0 })) })),
    flags: [...flags],
    meta: { material, dimensions_analysed: dimensions, dimensions_not_in_data: missing, verdicts: Object.fromEntries(analysed.map((item) => [item.dimension, item.verdict.verdict])), drilled_into: parentItem ? { [parentItem.dimension]: String(verdicts.drillTarget(parentItem.verdict).value) } : null },
  };
}

function mixRate(engine, input, plan) {
  const { graph, contribution } = engine;
  const num = (decimal) => Number(graph.formatDecimal(decimal));
  const columns = new Set(input.question.tables.flatMap((table) => table.columns.map((column) => column.name)));
  const [dimension] = plan.dimensions;
  if (!columns.has(dimension)) return refusal(`The data has no ${dimension.replace(/_/g, ' ')} field.`, ['dimension_not_in_data']);
  const { numerator, denominator } = plan.measure;
  const [rows] = duckdbQueries(input.database, [
    `SELECT CAST(${ident(dimension)} AS VARCHAR) AS member,
      CAST(sum(${ident(numerator)}) FILTER (WHERE ${where(plan, plan.current)}) AS VARCHAR) AS cn,
      CAST(sum(${ident(denominator)}) FILTER (WHERE ${where(plan, plan.current)}) AS VARCHAR) AS cd,
      CAST(sum(${ident(numerator)}) FILTER (WHERE ${where(plan, plan.prior)}) AS VARCHAR) AS pn,
      CAST(sum(${ident(denominator)}) FILTER (WHERE ${where(plan, plan.prior)}) AS VARCHAR) AS pd
      FROM ${ident(plan.table)} WHERE (${where(plan, plan.current)}) OR (${where(plan, plan.prior)}) GROUP BY 1 ORDER BY 1`,
  ]);
  const dec = (value) => (value === null ? undefined : graph.parseExactDecimal(value));
  const split = contribution.mixRateSplit(rows.map((row) => ({
    key: row.member, label: row.member,
    ...(row.cn !== null ? { currentNumerator: dec(row.cn), currentDenominator: dec(row.cd) } : {}),
    ...(row.pn !== null ? { priorNumerator: dec(row.pn), priorDenominator: dec(row.pd) } : {}),
  })));
  if (!split) return refusal(`The ${plan.measure.label} cannot be computed for both periods.`, [], 'mixRateSplit returned nothing');
  const change = num(split.change);
  if (change === 0) return { trust_label: 'ai_generated', label_line: 'exact_breakdown', sentence: `The ${plan.measure.label} did not change. ${BREAKDOWN_SENTENCE}`, total_change: 0, flags: [] };
  const mixShare = (100 * num(split.mix)) / change;
  const rateShare = (100 * num(split.rate)) / change;
  const label = plan.measure.label;
  return {
    trust_label: 'ai_generated',
    label_line: 'exact_breakdown',
    sentence: `The ${label} ${change < 0 ? 'fell' : 'rose'} from ${num(split.priorRatio).toFixed(2)} to ${num(split.currentRatio).toFixed(2)}. The mix of ${dimension.replace(/_/g, ' ')} accounts for ${mixShare.toFixed(1)}% of the change and the members' own ${label} for ${rateShare.toFixed(1)}%. ${BREAKDOWN_SENTENCE}`,
    total_change: change,
    split: { mix_share: mixShare, rate_share: rateShare, convention: 'prior_rate_mix' },
    flags: [],
    meta: { dimension },
  };
}

// ---------------------------------------------------------------------------------------

export default {
  name: 'zlens-engine',
  description: "Today's ZLens Research arithmetic on DuckDB, given the plan, no AI call",
  readsQuestion: false,
  writesLabels: true,
  spends: null,
  async setup({ args }) {
    const source = args['zlens-src'] ?? process.env.ZLENS_SRC;
    if (!source) throw new Error('Set --zlens-src <path to a ZLens checkout> or ZLENS_SRC');
    const lane = args.lane === 'column' ? 'column' : 'governed';
    const engine = await loadEngine(resolve(source), lane);
    return { engine, meta: { zlens_commit: engine.commit, lane, material_change_pct: engine.materialPct, dimension_cap: engine.dimensionCap } };
  },
  async answer(input, { context }) {
    const { engine } = context;
    const plan = input.question.plan;
    switch (plan.program) {
      case 'breakdown': return breakdown(engine, input, plan);
      case 'mix_rate': return mixRate(engine, input, plan);
      case 'forecast': return refusal('ZLens does not forecast yet.', [], "no forecast program in today's engine");
      case 'unusual': return refusal('ZLens does not check whether a value is unusual yet.', [], "no unusual-value program in today's engine");
      case 'what_if': return refusal('The data holds no price test, so it cannot say what a price change would do.', ['what_if_not_in_data']);
      case 'cause_check': return refusal('The data cannot show what caused a change; it can show where the change is.', ['cause_not_in_data']);
      default: throw new Error(`unknown program ${plan.program}`);
    }
  },
};
