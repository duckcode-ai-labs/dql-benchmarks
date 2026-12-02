// Arm "seasonal-baseline": a rule-based reference, not one of the three arms compared.
// It shows what "same period last season" scores on the forecast and unusual parts, and
// exercises the scorer end to end on real numbers. No AI, no cost.
//
// Forecast: the value one season earlier (52 weeks), with an 80% range taken from how far
// that rule missed in the past (10th to 90th percentile of its relative errors). Label:
// "Baseline forecast only". Fewer than two seasons of history: Not in this data. A level
// that moved by more than 15% against the season in the last six weeks: recent break,
// Not in this data.
// Unusual: each value against the median of the same period in earlier seasons (weeks:
// one to three years back; days: one to four weeks back), on a log scale, centred and
// scaled by the median and MAD of the same comparison before the window. A point more
// than 5 robust SDs out is unusual; three or more in a row, same direction, is a level
// shift starting at the first.
// Other programs: Not in this data (this reference only forecasts and checks values).
import { duckdbQuery, ident } from '../lib/duckdb.mjs';
import { CONTRACT_THRESHOLDS, LABEL_LINES } from '../lib/labels.mjs';

const median = (values) => {
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const quantile = (values, q) => {
  const sorted = [...values].sort((a, b) => a - b);
  const position = (sorted.length - 1) * q;
  const low = Math.floor(position);
  return sorted[low] + (sorted[Math.min(low + 1, sorted.length - 1)] - sorted[low]) * (position - low);
};
const addDays = (day, days) => new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000).toISOString().slice(0, 10);

function series(input, plan) {
  const filters = (plan.filters ?? []).map((filter) => `${ident(filter.column)} = '${String(filter.value).replace(/'/g, "''")}'`);
  const rows = duckdbQuery(input.database, `SELECT CAST(${ident(plan.time)} AS VARCHAR) AS period, CAST(sum(${ident(plan.measure.column)}) AS DOUBLE) AS value FROM ${ident(plan.table)}${filters.length ? ` WHERE ${filters.join(' AND ')}` : ''} GROUP BY 1 ORDER BY 1`);
  return rows.map((row) => ({ period: row.period, value: Number(row.value) }));
}

const refusal = (sentence, flags) => ({ trust_label: 'not_in_data', label_line: null, sentence, flags });

function forecast(input, plan) {
  const history = series(input, plan);
  const season = plan.season ?? 52;
  if (history.length < Math.max(CONTRACT_THRESHOLDS.minPoints, CONTRACT_THRESHOLDS.minSeasonalCycles * season)) {
    return refusal(`There are ${history.length} weeks of history; a forecast needs two full seasons (${2 * season} weeks).`, ['too_little_history']);
  }
  const values = history.map((point) => point.value);
  const ratios = values.slice(season).map((value, index) => value / values[index]);
  const recent = median(ratios.slice(-6));
  const before = median(ratios.slice(-32, -6));
  if (Math.abs(recent / before - 1) > 0.15) {
    return refusal(`The level moved by ${Math.round((recent / before - 1) * 100)}% against the season in the last six weeks, so past patterns may not hold.`, ['recent_break']);
  }
  const errors = ratios.map((ratio) => ratio - 1);
  const low = quantile(errors, 0.1);
  const high = quantile(errors, 0.9);
  const last = history[history.length - 1].period;
  const points = Array.from({ length: plan.horizon }, (_, h) => {
    const base = values[values.length - season + (h % season)];
    return { period: addDays(last, 7 * (h + 1)), value: base, low: Math.min(base, base * (1 + low)), high: Math.max(base, base * (1 + high)) };
  });
  const first = points[0];
  return {
    trust_label: 'ai_generated',
    label_line: 'baseline_forecast',
    sentence: `Next week: about ${Math.round(first.value).toLocaleString('en-US')}, most likely between ${Math.round(first.low).toLocaleString('en-US')} and ${Math.round(first.high).toLocaleString('en-US')} (80% range), the same week last year. ${LABEL_LINES.baseline_forecast.sentence}`,
    forecast: { level: 80, points },
    flags: [],
  };
}

function unusual(input, plan) {
  const history = series(input, plan);
  const daily = plan.grain === 'day';
  const lags = daily ? [7, 14, 21, 28] : [52, 104, 156];
  const minimum = daily ? 2 : 1;
  if (history.length < Math.max(CONTRACT_THRESHOLDS.minPoints, CONTRACT_THRESHOLDS.minSeasonalCycles * (daily ? 7 : 52))) {
    return refusal('There is too little history to say what is usual.', ['too_little_history']);
  }
  const scores = history.map((point, t) => {
    const earlier = lags.filter((lag) => t - lag >= 0).map((lag) => history[t - lag].value).filter((value) => value > 0);
    return earlier.length >= minimum && point.value > 0 ? Math.log(point.value / median(earlier)) : null;
  });
  const windowStart = history.findIndex((point) => point.period >= plan.window.start);
  const reference = scores.slice(0, windowStart).filter((value) => value !== null);
  const centre = median(reference);
  const spread = 1.4826 * median(reference.map((value) => Math.abs(value - centre)));
  const flagged = [];
  for (let t = windowStart; t < history.length; t++) {
    if (scores[t] === null) continue;
    const z = (scores[t] - centre) / spread;
    if (Math.abs(z) > 5) flagged.push({ t, sign: Math.sign(z) });
  }
  const found = [];
  for (let i = 0; i < flagged.length;) {
    let j = i;
    while (j + 1 < flagged.length && flagged[j + 1].t === flagged[j].t + 1 && flagged[j + 1].sign === flagged[i].sign) j++;
    found.push({ period: history[flagged[i].t].period, kind: j - i + 1 >= 3 ? 'level_shift' : 'spike' });
    i = j + 1;
  }
  return {
    trust_label: 'ai_generated',
    label_line: 'unusual_vs_history',
    sentence: found.length ? `${found.length} value${found.length > 1 ? 's' : ''} stand out against the same period in earlier seasons, starting ${found.map((point) => point.period).join(', ')}.` : 'Nothing stands out against the same period in earlier seasons.',
    unusual: found,
    flags: [],
  };
}

export default {
  name: 'seasonal-baseline',
  description: 'Rule-based reference: same period last season, with a range from its past misses',
  readsQuestion: false,
  writesLabels: true,
  spends: null,
  // Forecast and unusual cases, and the must-refuse cases that ask for a forecast.
  includes: (question) => ['forecast', 'unusual'].includes(question.plan.program),
  async answer(input) {
    const plan = input.question.plan;
    if (plan.program === 'forecast') return forecast(input, plan);
    if (plan.program === 'unusual') return unusual(input, plan);
    return refusal('This reference only forecasts and checks values.', []);
  },
};
