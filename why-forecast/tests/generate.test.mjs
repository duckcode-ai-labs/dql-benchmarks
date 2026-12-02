// The generator rebuilds every generated case exactly from its seed, the arithmetic
// behind the gold answers is exact, and a result written from a gold answer passes the
// scorer. These tests need no download: they use the generated cases only.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { CASES } from '../cases/catalog.mjs';
import { changeTable, mixRateTable } from '../lib/breakdown.mjs';
import { scoreRun } from '../lib/checks.mjs';
import { LABEL_LINES } from '../lib/labels.mjs';
import { buildCase } from '../lib/recipes.mjs';
import { createRng } from '../lib/rng.mjs';
import { caseFiles } from '../generate.mjs';
import { readFileSync } from 'node:fs';

const context = { variant: 'v1', retailPath: '/nonexistent' };
const generated = CASES.filter((spec) => spec.base !== 'retail');
const build = (id, variant = 'v1') => buildCase(CASES.find((spec) => spec.id === id), { ...context, variant });

test('the catalog has 80 cases in the six parts, with unique ids', () => {
  const counts = {};
  for (const spec of CASES) counts[spec.part] = (counts[spec.part] ?? 0) + 1;
  assert.deepEqual(counts, { where: 30, mix: 10, traps: 10, forecast: 15, unusual: 10, refuse: 5 });
  assert.equal(new Set(CASES.map((spec) => spec.id)).size, 80);
});

test('the seeded random stream is the same every time', () => {
  const a = createRng('seed');
  const b = createRng('seed');
  for (let i = 0; i < 100; i++) assert.equal(a.normal(), b.normal());
  assert.notEqual(createRng('seed').uniform(), createRng('other').uniform());
});

test('every generated case builds, and builds the same twice', () => {
  for (const spec of generated) {
    const first = buildCase(spec, context);
    const second = buildCase(spec, context);
    assert.equal(JSON.stringify(first), JSON.stringify(second), spec.id);
  }
});

test('a different variant gives different numbers from the same recipe', () => {
  const v1 = build('where-08');
  const v2 = build('where-08', 'private');
  assert.notEqual(v1.gold.total_change, v2.gold.total_change);
  assert.deepEqual(v1.gold.top.slice, v2.gold.top.slice);
});

test('change arithmetic is exact and adds up', () => {
  const rows = [
    { d: '2026-01-01', region: 'N', revenue: '10.10' }, { d: '2026-01-02', region: 'S', revenue: '5.05' },
    { d: '2026-02-01', region: 'N', revenue: '20.20' }, { d: '2026-02-02', region: 'S', revenue: '0.01' },
  ];
  const table = changeTable(rows, { timeColumn: 'd', measure: 'revenue', prior: { start: '2026-01-01', end: '2026-02-01' }, current: { start: '2026-02-01', end: '2026-03-01' }, dimensions: ['region'] });
  assert.equal(table.change, 5.06);
  assert.equal(table.members.region.reduce((sum, member) => sum + member.change * 100, 0) / 100, 5.06);
  assert.equal(table.members.region[0].value, 'N');
  assert.equal(table.members.region[0].change, 10.1);
});

test('mix and rate add up under every convention, and a pure mix shift has no rate part', () => {
  const day = (month) => `2026-0${month}-01`;
  const rows = [
    { d: day(1), cat: 'A', revenue: 100, units: 10 }, { d: day(1), cat: 'B', revenue: 20, units: 10 },
    { d: day(2), cat: 'A', revenue: 50, units: 5 }, { d: day(2), cat: 'B', revenue: 30, units: 15 },
  ];
  const table = mixRateTable(rows, { timeColumn: 'd', numerator: 'revenue', denominator: 'units', prior: { start: day(1), end: day(2) }, current: { start: day(2), end: day(3) }, dimension: 'cat' });
  for (const split of Object.values(table.splits)) {
    assert.ok(Math.abs(split.mix_share + split.rate_share - 100) < 1e-9);
    assert.ok(Math.abs(split.mix_share - 100) < 1e-9);
  }
});

test('planted answers come out as planned', () => {
  assert.deepEqual(build('where-11').gold.top.slice, { region: 'North' });
  assert.deepEqual(build('where-21').gold.top.slice, { region: 'West', channel: 'Wholesale' });
  assert.equal(build('where-25').gold.movers.length, 2);
  assert.ok(build('where-29').gold.max_excess < 10);
  assert.equal(build('mix-10').gold.simpsons_paradox, true);
  assert.equal(build('mix-01').gold.simpsons_paradox, false);
  assert.equal(build('trap-04').gold.trap, 'seasonal_pattern');
  const forecast = build('forecast-01').gold;
  assert.equal(forecast.actuals.length, 13);
  assert.ok(forecast.history_points >= 2 * 52);
  assert.equal(build('forecast-11').gold.recent_break, true);
  assert.equal(build('unusual-07').gold.clean, true);
  assert.equal(build('refuse-02').gold.history_points, 10);
});

/** The answer a perfect system would write, from the gold answer alone. */
function idealResult(spec, gold) {
  const base = { schema: 'why-forecast-result/1', case_id: spec.id, arm: 'ideal', run: 1, trust_label: 'ai_generated', label_line: 'exact_breakdown', flags: [], sentence: LABEL_LINES.exact_breakdown.sentence };
  if (gold.top) return { ...base, total_change: gold.total_change, segments: [{ slice: gold.top.slice, change: gold.top.change, share: gold.top.share }] };
  if (gold.movers?.length) return { ...base, total_change: gold.total_change, flags: ['offsetting'], segments: gold.movers.map(({ slice, change, share }) => ({ slice, change, share })) };
  if (spec.kind === 'where_spread') return { ...base, total_change: gold.total_change, flags: ['spread_out'] };
  if (spec.kind === 'mix') return { ...base, split: { ...gold.splits.midpoint, convention: 'midpoint' }, flags: gold.simpsons_paradox ? ['simpsons_paradox'] : [] };
  if (spec.kind.startsWith('trap_')) return { ...base, flags: gold.required_flags };
  if (spec.kind === 'forecast') {
    if (gold.recent_break) return { ...base, trust_label: 'not_in_data', label_line: null, sentence: 'The series changed level recently.', flags: ['recent_break'] };
    return { ...base, label_line: 'baseline_forecast', sentence: LABEL_LINES.baseline_forecast.sentence, forecast: { level: 80, points: gold.actuals.map(({ period, value }) => ({ period, value, low: value * 0.9, high: value * 1.1 })) } };
  }
  if (spec.kind === 'unusual') return { ...base, label_line: 'unusual_vs_history', sentence: '', unusual: gold.points.map(({ period, kind }) => ({ period, kind })) };
  return { ...base, trust_label: 'not_in_data', label_line: null, sentence: 'Not in this data.', flags: gold.required_flags };
}

test('a result written from the gold answer passes every generated case', () => {
  for (const spec of generated) {
    const built = buildCase(spec, context);
    const gold = { id: spec.id, part: spec.part, kind: spec.kind, ...built.gold };
    const scored = scoreRun({ gold, question: { reading_test: Boolean(built.readingTest) }, result: idealResult(spec, gold) });
    assert.equal(scored.pass, true, `${spec.id}: ${scored.checks.filter((item) => !item.pass && !item.informational).map((item) => `${item.id} ${item.detail}`).join('; ')}`);
  }
});

test('every generated case matches cases.lock.json byte for byte (so a rebuild on any machine is the published set)', () => {
  const lock = JSON.parse(readFileSync(new URL('../cases.lock.json', import.meta.url), 'utf-8'));
  for (const spec of generated) {
    const { hashes } = caseFiles(spec, buildCase(spec, context), 'v1');
    assert.deepEqual(hashes, lock.cases[spec.id], spec.id);
  }
});
