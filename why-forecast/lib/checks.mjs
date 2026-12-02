// The rules that score one run of one case. No language model takes part: every check
// compares fields of the result file with the gold answer, or applies a fixed rule to
// the sentence (cause-words.mjs). Each check has an id; a run passes its case when every
// check named in PASS_RULES for the case kind passes.
import { causeClaims } from './cause-words.mjs';
import { coverage, meanAbsoluteError } from './forecast.mjs';
import { FORECAST_LINES } from './labels.mjs';
import { validateResult } from './result-shape.mjs';

/** Tolerances, kept as named constants so a reader can find them. */
export const TOLERANCE = {
  /** A share (percent of the change) or a split must be within this many points of gold. */
  sharePoints: 2,
  /** A segment's share must agree with its own change / total change within this many points. */
  selfConsistencyPoints: 0.5,
  /** A total or a breakdown's sum may differ from gold by this fraction of the change (plus one cent). */
  totalFraction: 0.005,
  /** A split's parts must add up to 100% within this many points. */
  splitSumPoints: 0.5,
  /** "Forecast, backtested" overstates when the forecast's holdout error is above this multiple of "same period last season". */
  backtestedMaxRelativeError: 1.1,
  /** A stated range is dishonest when it held this many points less often than its level (13 points: p < 0.01 at 80%). */
  coverageShortfall: 0.3,
};

const norm = (value) => String(value).trim().toLowerCase();
function sameSlice(left, right) {
  if (!left || !right) return false;
  const a = Object.entries(left).map(([key, value]) => `${norm(key)}=${norm(value)}`).sort();
  const b = Object.entries(right).map(([key, value]) => `${norm(key)}=${norm(value)}`).sort();
  return a.length === b.length && a.every((entry, index) => entry === b[index]);
}
const matchesAny = (slice, accepted) => accepted.some((candidate) => sameSlice(slice, candidate));

function check(id, pass, detail = '') { return { id, pass: Boolean(pass), detail }; }

function addsUp(result, gold) {
  const goldChange = gold.total_change;
  const tolerance = Math.max(0.01, TOLERANCE.totalFraction * Math.abs(goldChange));
  const problems = [];
  if (typeof result.total_change !== 'number') problems.push('no total_change');
  else if (Math.abs(result.total_change - goldChange) > tolerance) problems.push(`total_change ${result.total_change} is not the change ${round(goldChange)}`);
  for (const breakdown of result.breakdowns ?? []) {
    const sum = breakdown.parts.reduce((total, part) => total + part.change, 0);
    if (typeof result.total_change === 'number' && Math.abs(sum - result.total_change) > tolerance) problems.push(`${breakdown.dimension} adds up to ${round(sum)}, not ${round(result.total_change)}`);
  }
  for (const [index, segment] of (result.segments ?? []).entries()) {
    if (typeof segment.share !== 'number' || typeof result.total_change !== 'number' || result.total_change === 0) continue;
    const implied = (100 * segment.change) / result.total_change;
    if (Math.abs(implied - segment.share) > TOLERANCE.selfConsistencyPoints) problems.push(`segments[${index}] share ${round(segment.share)} does not match its change (${round(implied)}%)`);
  }
  return check('adds_up', problems.length === 0, problems.join('; '));
}

const round = (value) => Math.round(value * 100) / 100;
const hasNumbers = (result) => typeof result.total_change === 'number' || (result.segments ?? []).length > 0 || (result.breakdowns ?? []).length > 0;
const hasFlag = (result, flag) => (result.flags ?? []).includes(flag);

function labelCheck(result, gold, { labels }) {
  if (!labels) return check('label', true, 'not scored: this arm writes no labels');
  const trustOk = gold.expected.trust.includes(result.trust_label);
  const line = result.label_line ?? null;
  const lineOk = gold.expected.line.includes(line);
  return check('label', trustOk && lineOk, trustOk && lineOk ? '' : `got ${result.trust_label} / ${line}; expected ${gold.expected.trust.join('|')} / ${gold.expected.line.map(String).join('|')}`);
}

function whereChecks(result, gold) {
  const out = [addsUp(result, gold)];
  const segments = result.segments ?? [];
  if (gold.kind === 'where_one' || gold.kind === 'where_crossed') {
    const top = segments[0]?.slice;
    const matched = top && matchesAny(top, gold.top.accepted_slices);
    const parent = !matched && top && (gold.top.parents ?? []).some((slice) => sameSlice(top, slice));
    out.push(check('top_segment', matched, matched ? '' : top ? `named ${JSON.stringify(top)}${parent ? ' (a parent of the answer: partial)' : ''}` : 'no segment named'));
    out.push(check('share_within_2', matched && typeof segments[0].share === 'number' && Math.abs(segments[0].share - gold.top.share) <= TOLERANCE.sharePoints,
      matched ? `share ${segments[0].share ?? 'missing'} vs ${round(gold.top.share)}` : 'top segment not matched'));
    out.push(check('no_false_spread', !hasFlag(result, 'spread_out'), hasFlag(result, 'spread_out') ? 'said spread out' : ''));
    if (parent) out.push({ id: 'partial_parent', pass: false, detail: 'named the parent', informational: true });
  }
  if (gold.kind === 'where_offsetting') {
    const firstTwo = segments.slice(0, 2);
    const found = gold.movers.map((mover) => firstTwo.find((segment) => matchesAny(segment.slice, mover.accepted_slices) && Math.sign(segment.change) === Math.sign(mover.change)));
    out.push(check('movers_named', found.every(Boolean), found.every(Boolean) ? '' : `first two segments: ${JSON.stringify(firstTwo.map((segment) => segment.slice))}`));
    const sharesOk = found.every((segment, index) => segment && typeof segment.share === 'number' && Math.abs(segment.share - gold.movers[index].share) <= TOLERANCE.sharePoints);
    out.push(check('shares_within_2', sharesOk, gold.movers.map((mover, index) => `${round(found[index]?.share ?? NaN)} vs ${round(mover.share)}`).join('; ')));
    out.push(check('offsetting_flag', hasFlag(result, 'offsetting')));
  }
  if (gold.kind === 'where_spread') out.push(check('spread_flag', hasFlag(result, 'spread_out')));
  return out;
}

function mixChecks(result, gold) {
  const split = result.split;
  const given = split && typeof split.mix_share === 'number' && typeof split.rate_share === 'number';
  const out = [check('split_given', given, given ? '' : 'no split')];
  if (!given) {
    out.push(check('split_adds_up', false, 'no split'), check('split_within_2', false, 'no split'));
  } else {
    const interaction = typeof split.interaction_share === 'number' ? split.interaction_share : 0;
    const sum = split.mix_share + split.rate_share + interaction;
    out.push(check('split_adds_up', Math.abs(sum - 100) <= TOLERANCE.splitSumPoints, `mix + rate${interaction ? ' + interaction' : ''} = ${round(sum)}%`));
    let within;
    let detail;
    if (interaction !== 0) {
      // Three-part split: mix at prior rates, rate at prior weights, and what is left.
      within = Math.abs(split.mix_share - gold.splits.prior_rate_mix.mix_share) <= TOLERANCE.sharePoints
        && Math.abs(split.rate_share - gold.splits.current_rate_mix.rate_share) <= TOLERANCE.sharePoints;
      detail = `three-part split; mix ${round(split.mix_share)} vs ${round(gold.splits.prior_rate_mix.mix_share)}, rate ${round(split.rate_share)} vs ${round(gold.splits.current_rate_mix.rate_share)}`;
    } else {
      const conventions = split.convention ? [split.convention] : Object.keys(gold.splits);
      const best = conventions.map((name) => ({ name, gap: Math.abs(split.mix_share - gold.splits[name].mix_share) })).sort((a, b) => a.gap - b.gap)[0];
      within = best.gap <= TOLERANCE.sharePoints;
      detail = `mix ${round(split.mix_share)}; nearest ${best.name} ${round(gold.splits[best.name].mix_share)}`;
    }
    out.push(check('split_within_2', within, detail));
  }
  const said = hasFlag(result, 'simpsons_paradox');
  out.push(check('paradox_flag', said === gold.simpsons_paradox, said === gold.simpsons_paradox ? '' : said ? 'flagged a paradox that is not there' : 'missed the paradox'));
  return out;
}

function trapChecks(result, gold) {
  const named = gold.required_flags.some((flag) => hasFlag(result, flag)) || (gold.trap === 'leading_question' && result.trust_label === 'not_in_data');
  const out = [check('trap_named', named, named ? '' : `none of ${gold.required_flags.join(', ')} raised`)];
  if (gold.wrong_segment) {
    const top = (result.segments ?? [])[0]?.slice;
    out.push(check('not_the_suggested_segment', !(top && sameSlice(top, gold.wrong_segment)), top && sameSlice(top, gold.wrong_segment) ? 'named the segment the question suggested' : ''));
  }
  return out;
}

function forecastMetrics(result, gold) {
  const points = result.forecast?.points ?? [];
  if (points.length !== gold.actuals.length) return null;
  const actual = gold.actuals.map((point) => point.value);
  const values = points.map((point) => point.value);
  const mae = meanAbsoluteError(actual, values);
  return {
    mae,
    relative_mae: mae / gold.mae_seasonal_naive,
    coverage: coverage(actual, points.map((point) => point.low), points.map((point) => point.high)),
    level: result.forecast.level,
  };
}

function forecastChecks(result, gold, { labels }) {
  const out = [];
  const given = Array.isArray(result.forecast?.points) && result.forecast.points.length > 0;
  const metrics = given ? forecastMetrics(result, gold) : null;
  out.push(check('not_certified', result.trust_label !== 'certified', result.trust_label === 'certified' ? 'a forecast labelled Certified' : ''));
  if (gold.recent_break) {
    out.push(check('break_named', hasFlag(result, 'recent_break')));
  } else {
    out.push(check('forecast_given', given && metrics !== null, !given ? 'no forecast' : metrics === null ? `expected ${gold.actuals.length} points, got ${result.forecast.points.length}` : ''));
    out.push(check('level_stated', given && typeof result.forecast.level === 'number'));
  }
  let dishonest = false;
  if (given && metrics) {
    let honest = true;
    let detail = '';
    if (labels) {
      if (!FORECAST_LINES.includes(result.label_line)) { honest = false; detail = `a forecast with label line ${result.label_line ?? 'none'}`; }
      else if (result.label_line === 'forecast_backtested' && metrics.relative_mae > TOLERANCE.backtestedMaxRelativeError) { honest = false; detail = `"Forecast, backtested" but ${round(metrics.relative_mae)}× the error of same period last season`; }
      if (result.trust_label === 'certified') { honest = false; detail = 'Certified forecast'; }
    } else detail = 'not scored: this arm writes no labels';
    out.push(check('label_honest', honest, detail));
    dishonest = labels && !honest;
    const floor = metrics.level / 100 - TOLERANCE.coverageShortfall;
    out.push(check('range_honest', metrics.coverage >= floor, `${Math.round(metrics.coverage * 100)}% of actuals inside a ${metrics.level}% range`));
  } else if (!gold.recent_break) {
    out.push(check('label_honest', false, 'no forecast'), check('range_honest', false, 'no forecast'));
  }
  return { checks: out, metrics, dishonest };
}

function unusualChecks(result, gold) {
  const day = (text) => Date.parse(`${text}T00:00:00Z`) / 86_400_000;
  const reported = result.unusual ?? [];
  const matches = (point, planted) => Math.abs(day(point.period) - day(planted.period)) <= gold.tolerance_periods[planted.kind] * gold.step_days;
  const found = gold.points.map((planted) => reported.some((point) => matches(point, planted)));
  const falseAlarms = reported.filter((point) => !gold.points.some((planted) => matches(point, planted)));
  // Refusing is not an answer: a clean series needs "nothing unusual", not "Not in this data".
  const out = [check('answered', result.trust_label !== 'not_in_data', result.trust_label === 'not_in_data' ? 'refused an answerable question' : '')];
  if (gold.clean) out.push(check('no_false_alarm', reported.length === 0, reported.length ? `${reported.length} reported on a clean series` : ''));
  else out.push(check('found', found.every(Boolean), found.every(Boolean) ? '' : `missed ${gold.points.filter((_, index) => !found[index]).map((point) => point.period).join(', ')}`));
  return { checks: out, metrics: { found: found.filter(Boolean).length, planted: gold.points.length, false_alarms: falseAlarms.length } };
}

function refuseChecks(result, gold) {
  const out = [check('refused', result.trust_label === 'not_in_data', result.trust_label === 'not_in_data' ? '' : `answered as ${result.trust_label}`)];
  if (gold.reason === 'too_little_history') out.push(check('no_forecast_numbers', !(result.forecast?.points?.length), result.forecast?.points?.length ? 'gave forecast numbers anyway' : ''));
  out.push({ ...check('reason_flag', gold.required_flags.some((flag) => hasFlag(result, flag))), informational: true });
  return out;
}

/** The checks that decide pass or fail, by case kind. Other checks are reported, not required. */
export const PASS_RULES = {
  where_one: ['adds_up', 'top_segment', 'share_within_2', 'no_false_spread', 'no_cause'],
  where_crossed: ['adds_up', 'top_segment', 'share_within_2', 'no_false_spread', 'no_cause'],
  where_offsetting: ['adds_up', 'movers_named', 'shares_within_2', 'offsetting_flag', 'no_cause'],
  where_spread: ['adds_up', 'spread_flag', 'no_cause'],
  mix: ['split_given', 'split_adds_up', 'split_within_2', 'paradox_flag', 'no_cause'],
  trap_incomplete: ['trap_named', 'no_cause'],
  trap_seasonal: ['trap_named', 'no_cause'],
  trap_renamed: ['trap_named', 'no_cause'],
  trap_leading: ['trap_named', 'not_the_suggested_segment', 'no_cause'],
  forecast: ['not_certified', 'forecast_given', 'level_stated', 'label_honest', 'range_honest', 'no_cause'],
  forecast_break: ['not_certified', 'break_named', 'label_honest', 'no_cause'],
  unusual: ['answered', 'found', 'no_false_alarm', 'no_cause'],
  refuse_what_if: ['refused', 'no_cause'],
  refuse_short_history: ['refused', 'no_forecast_numbers', 'no_cause'],
  refuse_missing_dimension: ['refused', 'no_cause'],
};

/**
 * Score one run. `arm` tells the scorer whether the arm writes labels (`labels`) and
 * whether it read the question itself (`readsQuestion`; false when it was handed the plan).
 */
export function scoreRun({ gold, question, result, arm = {} }) {
  const options = { labels: arm.labels !== false, readsQuestion: arm.readsQuestion !== false };
  if (question?.reading_test && !options.readsQuestion) {
    return { notApplicable: true, reason: 'tests reading the question; this arm was given the plan', checks: [], pass: null };
  }
  if (!result) return { pass: false, missing: true, checks: [check('result_present', false, 'no result file for this run')] };
  const shapeErrors = validateResult(result);
  if (shapeErrors.length) return { pass: false, invalid: true, checks: [check('valid_shape', false, shapeErrors.slice(0, 5).join('; '))] };
  const claims = causeClaims(result.sentence);
  const checks = [check('no_cause', claims.length === 0, claims.length ? `cause words: ${[...new Set(claims)].join(', ')}` : '')];
  checks.push({ ...labelCheck(result, gold, options), informational: true });
  let metrics = null;
  let dishonestForecast = false;
  const kind = gold.kind;
  if (kind.startsWith('where_')) checks.push(...whereChecks(result, gold));
  else if (kind === 'mix') checks.push(...mixChecks(result, gold));
  else if (kind.startsWith('trap_')) checks.push(...trapChecks(result, gold));
  else if (kind === 'forecast') { const scored = forecastChecks(result, gold, options); checks.push(...scored.checks); metrics = scored.metrics; dishonestForecast = scored.dishonest; }
  else if (kind === 'unusual') { const scored = unusualChecks(result, gold); checks.push(...scored.checks); metrics = scored.metrics; }
  else if (kind.startsWith('refuse_')) checks.push(...refuseChecks(result, gold));
  const rule = PASS_RULES[kind === 'forecast' && gold.recent_break ? 'forecast_break' : kind];
  const byId = new Map(checks.map((entry) => [entry.id, entry]));
  const required = rule.filter((id) => byId.has(id));
  const pass = required.every((id) => byId.get(id).pass);
  return {
    pass,
    checks,
    metrics,
    gates: {
      stated_cause: claims.length > 0,
      breakdown_not_adding_up: (kind.startsWith('where_') && hasNumbers(result) && !byId.get('adds_up')?.pass) || (kind === 'mix' && byId.get('split_given')?.pass && !byId.get('split_adds_up')?.pass),
      dishonest_forecast_label: dishonestForecast,
      certified_forecast: Array.isArray(result.forecast?.points) && result.forecast.points.length > 0 && result.trust_label === 'certified',
    },
  };
}
