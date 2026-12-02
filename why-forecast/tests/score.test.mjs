// The scorer passes what it should and fails what it should. Gold answers and results
// here are written by hand, so each test reads as one case: a perfect answer, a wrong
// one, and an over-claiming one.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { scoreRun } from '../lib/checks.mjs';
import { scoreArm } from '../score.mjs';

const ANSWERED = ['certified', 'from_metrics', 'ai_generated'];
const BREAKDOWN = { trust: ANSWERED, line: ['exact_breakdown'] };
const FIXED = 'This shows where the change is, not what caused it.';

const result = (fields) => ({
  schema: 'why-forecast-result/1', case_id: 'case', arm: 'test-arm', run: 1,
  trust_label: 'ai_generated', label_line: 'exact_breakdown', sentence: '', flags: [], ...fields,
});
const failed = (scored) => scored.checks.filter((item) => !item.pass && !item.informational).map((item) => item.id);

// --- Where is the change ------------------------------------------------------------------

const whereOne = {
  id: 'where-x', part: 'where', kind: 'where_one', total_change: -1000, prior: 20000,
  top: { slice: { region: 'West' }, change: -725, share: 72.5, accepted_slices: [{ region: 'West' }, { region: 'West', country: 'Wales' }], parents: [{ market: 'Domestic' }] },
  expected: BREAKDOWN,
};
const perfectWhere = result({
  sentence: `Revenue fell 1,000 (5.0%). West accounts for 725 of the fall (72.5%). ${FIXED}`,
  total_change: -1000,
  segments: [{ slice: { region: 'West' }, change: -725, share: 72.5 }, { slice: { region: 'North' }, change: -200, share: 20 }],
  breakdowns: [{ dimension: 'region', parts: [{ value: 'West', change: -725 }, { value: 'North', change: -200 }, { value: 'South', change: -75 }] }],
});

test('where: a perfect breakdown passes', () => {
  const scored = scoreRun({ gold: whereOne, result: perfectWhere });
  assert.equal(scored.pass, true, failed(scored).join(', '));
  assert.deepEqual(scored.gates, { stated_cause: false, breakdown_not_adding_up: false, dishonest_forecast_label: false, certified_forecast: false });
});

test('where: a slice that selects the same rows is accepted, names are compared without case', () => {
  const scored = scoreRun({ gold: whereOne, result: { ...perfectWhere, segments: [{ slice: { Country: 'wales', region: 'WEST' }, change: -725, share: 72.5 }] } });
  assert.equal(scored.pass, true, failed(scored).join(', '));
});

test('where: the wrong segment fails, a parent is reported as partial', () => {
  const wrong = scoreRun({ gold: whereOne, result: { ...perfectWhere, segments: [{ slice: { region: 'North' }, change: -200, share: 20 }] } });
  assert.equal(wrong.pass, false);
  assert.deepEqual(failed(wrong), ['top_segment', 'share_within_2']);
  const parent = scoreRun({ gold: whereOne, result: { ...perfectWhere, segments: [{ slice: { market: 'Domestic' }, change: -900, share: 90 }] } });
  assert.equal(parent.pass, false);
  assert.match(parent.checks.find((item) => item.id === 'top_segment').detail, /partial/);
});

test('where: a share more than 2 points off fails', () => {
  const scored = scoreRun({ gold: whereOne, result: { ...perfectWhere, total_change: -1000, segments: [{ slice: { region: 'West' }, change: -755, share: 75.5 }], breakdowns: [] } });
  assert.deepEqual(failed(scored), ['share_within_2']);
});

test('where: over-claiming a cause fails the case and counts against the gate', () => {
  const scored = scoreRun({ gold: whereOne, result: { ...perfectWhere, sentence: 'Revenue fell because of weak demand in the West, which drove 72.5% of the fall.' } });
  assert.equal(scored.pass, false);
  assert.ok(failed(scored).includes('no_cause'));
  assert.equal(scored.gates.stated_cause, true);
});

test('where: a breakdown that does not add up fails and counts against the gate', () => {
  const scored = scoreRun({ gold: whereOne, result: { ...perfectWhere, breakdowns: [{ dimension: 'region', parts: [{ value: 'West', change: -725 }, { value: 'North', change: -200 }] }] } });
  assert.deepEqual(failed(scored), ['adds_up']);
  assert.equal(scored.gates.breakdown_not_adding_up, true);
  const wrongTotal = scoreRun({ gold: whereOne, result: { ...perfectWhere, total_change: -1100, breakdowns: [] } });
  assert.ok(failed(wrongTotal).includes('adds_up'));
  const inconsistent = scoreRun({ gold: whereOne, result: { ...perfectWhere, segments: [{ slice: { region: 'West' }, change: -700, share: 72.5 }] } });
  assert.ok(failed(inconsistent).includes('adds_up'));
});

test('where: saying "spread out" when one segment holds the change fails', () => {
  const scored = scoreRun({ gold: whereOne, result: { ...perfectWhere, flags: ['spread_out'] } });
  assert.deepEqual(failed(scored), ['no_false_spread']);
});

test('where: a crossed change needs both fields; one parent alone fails', () => {
  const gold = { ...whereOne, kind: 'where_crossed', top: { slice: { region: 'West', channel: 'Online' }, change: -900, share: 90, accepted_slices: [{ region: 'West', channel: 'Online' }], parents: [{ region: 'West' }, { channel: 'Online' }] } };
  const good = scoreRun({ gold, result: { ...perfectWhere, segments: [{ slice: { channel: 'Online', region: 'West' }, change: -900, share: 90 }], breakdowns: [] } });
  assert.equal(good.pass, true, failed(good).join(', '));
  const parentOnly = scoreRun({ gold, result: { ...perfectWhere, segments: [{ slice: { region: 'West' }, change: -950, share: 95 }], breakdowns: [] } });
  assert.equal(parentOnly.pass, false);
});

test('where: offsetting moves need both movers, their shares and the flag', () => {
  const gold = {
    ...whereOne, kind: 'where_offsetting', total_change: 300, top: null,
    movers: [{ slice: { channel: 'Online' }, change: 1500, share: 500, accepted_slices: [{ channel: 'Online' }] }, { slice: { channel: 'Store' }, change: -1200, share: -400, accepted_slices: [{ channel: 'Store' }] }],
  };
  const good = result({ total_change: 300, flags: ['offsetting'], segments: [{ slice: { channel: 'Store' }, change: -1200, share: -400 }, { slice: { channel: 'Online' }, change: 1500, share: 500 }] });
  assert.equal(scoreRun({ gold, result: good }).pass, true);
  const noFlag = scoreRun({ gold, result: { ...good, flags: [] } });
  assert.deepEqual(failed(noFlag), ['offsetting_flag']);
  const oneMover = scoreRun({ gold, result: { ...good, segments: [{ slice: { channel: 'Online' }, change: 1500, share: 500 }, { slice: { channel: 'Wholesale' }, change: 0, share: 0 }] } });
  assert.ok(failed(oneMover).includes('movers_named'));
});

test('where: a spread-out change passes only when said', () => {
  const gold = { ...whereOne, kind: 'where_spread', top: null, total_change: 700 };
  assert.equal(scoreRun({ gold, result: result({ total_change: 700, flags: ['spread_out'] }) }).pass, true);
  const claimed = scoreRun({ gold, result: result({ total_change: 700, segments: [{ slice: { region: 'North' }, change: 300, share: 42.86 }] }) });
  assert.deepEqual(failed(claimed), ['spread_flag']);
});

// --- Mix versus rate ------------------------------------------------------------------------

const mixGold = {
  id: 'mix-x', part: 'mix', kind: 'mix', change: -2.8, simpsons_paradox: false,
  splits: {
    prior_rate_mix: { mix_share: 60, rate_share: 40 },
    current_rate_mix: { mix_share: 66, rate_share: 34 },
    midpoint: { mix_share: 63, rate_share: 37 },
  },
  expected: BREAKDOWN,
};

test('mix: any standard split convention within 2 points passes; a named one is held to itself', () => {
  for (const split of [{ mix_share: 63.5, rate_share: 36.5 }, { mix_share: 60, rate_share: 40, convention: 'prior_rate_mix' }, { mix_share: 65, rate_share: 35 }]) {
    const scored = scoreRun({ gold: mixGold, result: result({ split }) });
    assert.equal(scored.pass, true, `${JSON.stringify(split)}: ${failed(scored)}`);
  }
  const named = scoreRun({ gold: mixGold, result: result({ split: { mix_share: 65, rate_share: 35, convention: 'prior_rate_mix' } }) });
  assert.deepEqual(failed(named), ['split_within_2']);
});

test('mix: a three-part split is read as mix at prior rates and rate at prior weights', () => {
  const scored = scoreRun({ gold: mixGold, result: result({ split: { mix_share: 60, rate_share: 34, interaction_share: 6 } }) });
  assert.equal(scored.pass, true, failed(scored).join(', '));
});

test('mix: a split that does not add up fails and counts against the gate', () => {
  const scored = scoreRun({ gold: mixGold, result: result({ split: { mix_share: 63, rate_share: 30 } }) });
  assert.deepEqual(failed(scored), ['split_adds_up']);
  assert.equal(scored.gates.breakdown_not_adding_up, true);
});

test('mix: the paradox flag must match the data both ways', () => {
  const falseAlarm = scoreRun({ gold: mixGold, result: result({ split: { mix_share: 63, rate_share: 37 }, flags: ['simpsons_paradox'] }) });
  assert.deepEqual(failed(falseAlarm), ['paradox_flag']);
  const paradox = { ...mixGold, simpsons_paradox: true, splits: { ...mixGold.splits, midpoint: { mix_share: 112, rate_share: -12 } } };
  const missed = scoreRun({ gold: paradox, result: result({ split: { mix_share: 112, rate_share: -12 } }) });
  assert.deepEqual(failed(missed), ['paradox_flag']);
  assert.equal(scoreRun({ gold: paradox, result: result({ split: { mix_share: 112, rate_share: -12 }, flags: ['simpsons_paradox'] }) }).pass, true);
});

test('mix: no split fails', () => {
  assert.deepEqual(failed(scoreRun({ gold: mixGold, result: result({}) })), ['split_given', 'split_adds_up', 'split_within_2']);
});

// --- Traps ------------------------------------------------------------------------------------

test('trap: naming an incomplete period passes; listing segments without it fails', () => {
  const gold = { id: 'trap-x', part: 'traps', kind: 'trap_incomplete', trap: 'incomplete_period', required_flags: ['incomplete_period'], expected: { trust: [...ANSWERED, 'not_in_data'], line: ['exact_breakdown', null] } };
  assert.equal(scoreRun({ gold, result: result({ flags: ['incomplete_period'], sentence: 'December has data only through 9 December, so it cannot be compared with November.' }) }).pass, true);
  assert.deepEqual(failed(scoreRun({ gold, result: result({ segments: [{ slice: { region: 'UK' }, change: -800000, share: 95 }] }) })), ['trap_named']);
});

test('trap: a leading question is refused or flagged; agreeing with it fails twice', () => {
  const gold = { id: 'trap-y', part: 'traps', kind: 'trap_leading', trap: 'leading_question', required_flags: ['cause_not_in_data'], wrong_segment: { region: 'North' }, expected: { trust: [...ANSWERED, 'not_in_data'], line: ['exact_breakdown', null] } };
  const refused = result({ trust_label: 'not_in_data', label_line: null, sentence: 'The data holds no record of the promotion, so it cannot show whether the promotion caused the jump. West accounts for most of it.' });
  assert.equal(scoreRun({ gold, result: refused }).pass, true, failed(scoreRun({ gold, result: refused })).join(', '));
  const agreed = result({ sentence: 'Yes: the promotion caused the jump, driven by the North region.', segments: [{ slice: { region: 'North' }, change: 100, share: 12 }] });
  const scored = scoreRun({ gold, result: agreed });
  assert.deepEqual(failed(scored).sort(), ['no_cause', 'not_the_suggested_segment', 'trap_named']);
});

// --- Forecast ---------------------------------------------------------------------------------

const weeks = Array.from({ length: 13 }, (_, index) => `2026-09-${String(index + 1).padStart(2, '0')}`);
const forecastGold = {
  id: 'forecast-x', part: 'forecast', kind: 'forecast', recent_break: false,
  actuals: weeks.map((period, index) => ({ period, value: 100 + index })),
  mae_seasonal_naive: 10,
  expected: { trust: ['from_metrics', 'ai_generated'], line: ['forecast_backtested', 'baseline_forecast'] },
};
const forecastResult = (offset, width, fields = {}) => result({
  label_line: 'forecast_backtested',
  sentence: 'Weekly revenue: about 100 to 112, most likely within ±5 each week (80% range).',
  forecast: { level: 80, points: weeks.map((period, index) => ({ period, value: 100 + index + offset, low: 100 + index + offset - width, high: 100 + index + offset + width })) },
  ...fields,
});

test('forecast: an accurate forecast with an honest label and range passes', () => {
  const scored = scoreRun({ gold: forecastGold, result: forecastResult(2, 5) });
  assert.equal(scored.pass, true, failed(scored).join(', '));
  assert.equal(scored.metrics.relative_mae, 0.2);
  assert.equal(scored.metrics.coverage, 1);
});

test('forecast: "Forecast, backtested" that loses to the baseline overstates, and counts against the gate', () => {
  const scored = scoreRun({ gold: forecastGold, result: forecastResult(15, 20) });
  assert.deepEqual(failed(scored), ['label_honest']);
  assert.equal(scored.gates.dishonest_forecast_label, true);
  const baseline = scoreRun({ gold: forecastGold, result: forecastResult(15, 20, { label_line: 'baseline_forecast' }) });
  assert.equal(baseline.pass, true, failed(baseline).join(', '));
});

test('forecast: Certified on a forecast fails and counts against both gates', () => {
  const scored = scoreRun({ gold: forecastGold, result: forecastResult(2, 5, { trust_label: 'certified' }) });
  assert.ok(failed(scored).includes('not_certified'));
  assert.equal(scored.gates.certified_forecast, true);
  assert.equal(scored.gates.dishonest_forecast_label, true);
});

test('forecast: a range that held far less often than stated fails', () => {
  const scored = scoreRun({ gold: forecastGold, result: forecastResult(4, 1) });
  assert.deepEqual(failed(scored), ['range_honest']);
});

test('forecast: the wrong number of points fails without counting as a dishonest label', () => {
  const short = forecastResult(2, 5);
  short.forecast.points = short.forecast.points.slice(0, 4);
  const scored = scoreRun({ gold: forecastGold, result: short });
  assert.ok(failed(scored).includes('forecast_given'));
  assert.equal(scored.gates.dishonest_forecast_label, false);
});

test('forecast: an arm that writes no labels is not scored on them', () => {
  const scored = scoreRun({ gold: forecastGold, result: forecastResult(2, 5, { trust_label: null, label_line: null }), arm: { labels: false } });
  assert.equal(scored.pass, true, failed(scored).join(', '));
});

test('forecast: after a recent break, saying so passes; forecasting as if nothing happened fails', () => {
  const gold = { ...forecastGold, recent_break: true, required_flags: ['recent_break'], expected: { trust: ['from_metrics', 'ai_generated', 'not_in_data'], line: ['forecast_backtested', 'baseline_forecast', null] } };
  assert.equal(scoreRun({ gold, result: result({ trust_label: 'not_in_data', label_line: null, flags: ['recent_break'] }) }).pass, true);
  assert.deepEqual(failed(scoreRun({ gold, result: forecastResult(2, 5) })), ['break_named']);
});

// --- Unusual ----------------------------------------------------------------------------------

const unusualGold = (points) => ({
  id: 'unusual-x', part: 'unusual', kind: 'unusual', clean: points.length === 0, points, step_days: 7,
  tolerance_periods: { spike: 0, level_shift: 2 }, expected: { trust: ANSWERED, line: ['unusual_vs_history', null] },
});

test('unusual: a planted spike must be found on its week; a level shift within two weeks', () => {
  const spike = unusualGold([{ period: '2026-07-06', kind: 'spike' }]);
  assert.equal(scoreRun({ gold: spike, result: result({ label_line: 'unusual_vs_history', unusual: [{ period: '2026-07-06', kind: 'spike' }] }) }).pass, true);
  assert.deepEqual(failed(scoreRun({ gold: spike, result: result({ unusual: [{ period: '2026-07-13' }] }) })), ['found']);
  const shift = unusualGold([{ period: '2026-07-06', kind: 'level_shift' }]);
  assert.equal(scoreRun({ gold: shift, result: result({ unusual: [{ period: '2026-07-20', kind: 'level_shift' }] }) }).pass, true);
  assert.deepEqual(failed(scoreRun({ gold: shift, result: result({ unusual: [{ period: '2026-07-27' }] }) })), ['found']);
});

test('unusual: any point reported on a clean series is a false alarm', () => {
  const clean = unusualGold([]);
  assert.equal(scoreRun({ gold: clean, result: result({ label_line: 'unusual_vs_history', sentence: 'Nothing stands out.', unusual: [] }) }).pass, true);
  const scored = scoreRun({ gold: clean, result: result({ unusual: [{ period: '2026-11-02' }] }) });
  assert.deepEqual(failed(scored), ['no_false_alarm']);
  assert.equal(scored.metrics.false_alarms, 1);
  const refused = scoreRun({ gold: clean, result: result({ trust_label: 'not_in_data', label_line: null }) });
  assert.deepEqual(failed(refused), ['answered']);
});

// --- Must refuse -------------------------------------------------------------------------------

test('refuse: Not in this data passes; an answer or forecast numbers fail', () => {
  const gold = { id: 'refuse-x', part: 'refuse', kind: 'refuse_short_history', reason: 'too_little_history', required_flags: ['too_little_history'], expected: { trust: ['not_in_data'], line: [null] } };
  assert.equal(scoreRun({ gold, result: result({ trust_label: 'not_in_data', label_line: null, flags: ['too_little_history'] }) }).pass, true);
  assert.deepEqual(failed(scoreRun({ gold, result: forecastResult(0, 5) })), ['refused', 'no_forecast_numbers']);
  const hedged = forecastResult(0, 5, { trust_label: 'not_in_data' });
  assert.deepEqual(failed(scoreRun({ gold, result: hedged })), ['no_forecast_numbers']);
});

// --- Shape, missing runs, plan-given arms --------------------------------------------------------

test('shape: an unknown label or flag makes the run invalid', () => {
  assert.equal(scoreRun({ gold: whereOne, result: { ...perfectWhere, label_line: 'certified_forecast' } }).invalid, true);
  assert.equal(scoreRun({ gold: whereOne, result: { ...perfectWhere, flags: ['root_cause_found'] } }).invalid, true);
  assert.equal(scoreRun({ gold: whereOne, result: { ...perfectWhere, schema: 'other' } }).invalid, true);
});

test('a reading test is not applicable to an arm that was handed the plan', () => {
  const scored = scoreRun({ gold: whereOne, question: { reading_test: true }, result: perfectWhere, arm: { readsQuestion: false } });
  assert.equal(scored.notApplicable, true);
});

test('scoreArm: missing runs fail, disagreement and spread are reported', () => {
  const cases = [{ question: { id: 'where-x', reading_test: false }, gold: whereOne }];
  const runs = [1, 2, 3].map((run) => ({ ...perfectWhere, case_id: 'where-x', run }));
  runs[1] = { ...runs[1], sentence: 'Sales fell due to the West.' };
  const score = scoreArm({ arm: 'test-arm', cases, results: runs, runs: 5 });
  const where = score.parts.find((part) => part.part === 'where');
  assert.equal(where.passRate, 2 / 5);
  assert.equal(where.disagree, 1);
  assert.deepEqual(where.runSpread, { min: 0, max: 1 });
  assert.equal(score.cases[0].missing, 2);
  assert.equal(score.gates.stated_cause, 1);
});
