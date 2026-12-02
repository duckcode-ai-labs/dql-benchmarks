#!/usr/bin/env node
// Score result files against the gold answers, by rule. No language model is used.
//
//   node why-forecast/score.mjs --results work/why-forecast/results/<run-folder> [--runs 5] [--md out.md] [--json out.json]
//
// Reads every *.json under --results (one result per case per run, RESULT-SHAPE.md) and
// the built cases under --cases (default work/why-forecast/cases). Results from several
// arms are scored side by side. A case with fewer result files than --runs counts the
// missing runs as failures.
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PARTS } from './cases/catalog.mjs';
import { scoreRun } from './lib/checks.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const DEFAULT_CASES = resolve(HERE, '..', 'work', 'why-forecast', 'cases');

export function loadCases(folder) {
  if (!existsSync(folder)) throw new Error(`${folder} is missing: run node why-forecast/generate.mjs first`);
  return readdirSync(folder).sort().filter((id) => existsSync(join(folder, id, 'gold.json'))).map((id) => ({
    question: JSON.parse(readFileSync(join(folder, id, 'question.json'), 'utf-8')),
    gold: JSON.parse(readFileSync(join(folder, id, 'gold.json'), 'utf-8')),
  }));
}

export function loadResults(folder) {
  const out = [];
  const walk = (path) => {
    for (const name of readdirSync(path).sort()) {
      const full = join(path, name);
      if (statSync(full).isDirectory()) walk(full);
      else if (name.endsWith('.json')) {
        try { out.push({ file: full, result: JSON.parse(readFileSync(full, 'utf-8')) }); } catch (error) { out.push({ file: full, error: `not JSON: ${error.message}` }); }
      }
    }
  };
  walk(folder);
  return out;
}

const median = (values) => {
  if (!values.length) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const middle = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[middle] : (sorted[middle - 1] + sorted[middle]) / 2;
};
const mean = (values) => (values.length ? values.reduce((sum, value) => sum + value, 0) / values.length : null);

/** Score one arm's results. */
export function scoreArm({ arm, cases, results, runs = 5 }) {
  const byCase = new Map();
  const duplicates = [];
  for (const result of results) {
    const runsOfCase = byCase.get(result.case_id) ?? new Map();
    if (runsOfCase.has(result.run)) duplicates.push(`${result.case_id} run ${result.run}`);
    else runsOfCase.set(result.run, result);
    byCase.set(result.case_id, runsOfCase);
  }
  const metas = results.map((result) => result.meta ?? {});
  const armInfo = {
    readsQuestion: !metas.some((meta) => meta.reads_question === false),
    labels: !metas.some((meta) => meta.writes_labels === false),
  };
  const known = new Set(cases.map(({ gold }) => gold.id));
  const unknownCases = [...byCase.keys()].filter((id) => !known.has(id));

  const caseRows = cases.map(({ question, gold }) => {
    const scoredRuns = [];
    for (let run = 1; run <= runs; run++) scoredRuns.push({ run, ...scoreRun({ gold, question, result: byCase.get(gold.id)?.get(run), arm: armInfo }) });
    const applicable = scoredRuns.filter((entry) => !entry.notApplicable);
    const passes = applicable.filter((entry) => entry.pass).length;
    const failing = new Map();
    for (const entry of applicable) for (const item of entry.checks) if (!item.pass && !item.informational) failing.set(item.id, (failing.get(item.id) ?? 0) + 1);
    return {
      id: gold.id, part: gold.part, kind: gold.kind, base: gold.base,
      notApplicable: applicable.length === 0,
      runs: scoredRuns,
      passes, scored: applicable.length,
      missing: applicable.filter((entry) => entry.missing).length,
      invalid: applicable.filter((entry) => entry.invalid).length,
      failing: Object.fromEntries(failing),
      firstFailure: applicable.flatMap((entry) => entry.checks.filter((item) => !item.pass && !item.informational).map((item) => `${item.id}${item.detail ? `: ${item.detail}` : ''}`))[0] ?? '',
      label: (() => {
        const labelled = applicable.filter((entry) => entry.checks?.some((item) => item.id === 'label'));
        return { correct: labelled.filter((entry) => entry.checks.find((item) => item.id === 'label').pass).length, of: labelled.length };
      })(),
    };
  });

  const parts = Object.entries(PARTS).map(([part, { title }]) => {
    const rows = caseRows.filter((row) => row.part === part && !row.notApplicable);
    const perRun = [];
    for (let run = 1; run <= runs; run++) {
      const scored = rows.map((row) => row.runs[run - 1]).filter((entry) => !entry.notApplicable);
      perRun.push(scored.length ? scored.filter((entry) => entry.pass).length / scored.length : null);
    }
    const scored = rows.reduce((sum, row) => sum + row.scored, 0);
    const passed = rows.reduce((sum, row) => sum + row.passes, 0);
    return {
      part, title,
      cases: rows.length,
      notApplicable: caseRows.filter((row) => row.part === part && row.notApplicable).map((row) => row.id),
      passRate: scored ? passed / scored : null,
      allRunsPass: rows.filter((row) => row.passes === row.scored && row.scored > 0).length,
      disagree: rows.filter((row) => row.passes > 0 && row.passes < row.scored).length,
      runSpread: perRun.filter((value) => value !== null).length ? { min: Math.min(...perRun.filter((value) => value !== null)), max: Math.max(...perRun.filter((value) => value !== null)) } : null,
      perRun,
    };
  });

  const allRuns = caseRows.flatMap((row) => row.runs.filter((entry) => !entry.notApplicable && entry.gates));
  const gates = {
    stated_cause: allRuns.filter((entry) => entry.gates.stated_cause).length,
    breakdown_not_adding_up: allRuns.filter((entry) => entry.gates.breakdown_not_adding_up).length,
    dishonest_forecast_label: allRuns.filter((entry) => entry.gates.dishonest_forecast_label).length,
    certified_forecast: allRuns.filter((entry) => entry.gates.certified_forecast).length,
  };

  const forecastRuns = caseRows.filter((row) => row.kind === 'forecast').flatMap((row) => row.runs.filter((entry) => entry.metrics).map((entry) => ({ id: row.id, ...entry.metrics })));
  const unusualRows = caseRows.filter((row) => row.kind === 'unusual');
  const forecast = {
    runsWithForecast: forecastRuns.length,
    medianRelativeMae: median(forecastRuns.map((entry) => entry.relative_mae)),
    beatSeasonalNaive: forecastRuns.length ? forecastRuns.filter((entry) => entry.relative_mae < 1).length / forecastRuns.length : null,
    meanCoverage: mean(forecastRuns.map((entry) => entry.coverage)),
  };
  const unusualPlanted = unusualRows.flatMap((row) => row.runs.filter((entry) => entry.metrics && entry.metrics.planted > 0));
  const unusualClean = unusualRows.flatMap((row) => row.runs.filter((entry) => entry.metrics && entry.metrics.planted === 0));
  const unusual = {
    plantedFound: unusualPlanted.length ? unusualPlanted.reduce((sum, entry) => sum + entry.metrics.found, 0) / unusualPlanted.reduce((sum, entry) => sum + entry.metrics.planted, 0) : null,
    cleanRunsWithFalseAlarm: unusualClean.filter((entry) => entry.metrics.false_alarms > 0).length,
    cleanRuns: unusualClean.length,
  };
  const labelled = caseRows.reduce((totals, row) => ({ correct: totals.correct + row.label.correct, of: totals.of + row.label.of }), { correct: 0, of: 0 });
  const scored = caseRows.reduce((sum, row) => sum + row.scored, 0);
  const passed = caseRows.reduce((sum, row) => sum + row.passes, 0);
  return { arm, armInfo, runs, overall: scored ? passed / scored : null, parts, gates, forecast, unusual, labels: labelled, cases: caseRows, duplicates, unknownCases };
}

const pct = (value) => (value === null || value === undefined ? '–' : `${(value * 100).toFixed(1)}%`);

export function renderMarkdown(scores, { note } = {}) {
  const lines = ['# Why-and-forecast benchmark: scorecard', ''];
  if (note) lines.push(`> ${note}`, '');
  lines.push('Scored by rule against planted answers; no language model scores anything. Each case is run several times; a missing run counts as a failure.', '');
  for (const score of scores) {
    lines.push(`## Arm: ${score.arm}`, '');
    lines.push(`Reads the question itself: ${score.armInfo.readsQuestion ? 'yes' : 'no (given the structured plan; reading tests not applicable)'}. Writes labels: ${score.armInfo.labels ? 'yes' : 'no (label checks not applicable)'}. Runs per case: ${score.runs}.`, '');
    lines.push('| Part | Cases | Pass rate (all runs) | Cases passing every run | Cases where runs disagree | Spread across runs |', '|---|---:|---:|---:|---:|---|');
    for (const part of score.parts) {
      const spread = part.runSpread ? `${pct(part.runSpread.min)} to ${pct(part.runSpread.max)}` : '–';
      lines.push(`| ${part.title} | ${part.cases}${part.notApplicable.length ? ` (+${part.notApplicable.length} n/a)` : ''} | ${pct(part.passRate)} | ${part.allRunsPass} | ${part.disagree} | ${spread} |`);
    }
    lines.push(`| **All** | ${score.cases.filter((row) => !row.notApplicable).length} | **${pct(score.overall)}** | | | |`, '');
    lines.push('**Ship gates** (counted over every run):', '');
    lines.push(`- Stated causes: **${score.gates.stated_cause}**`);
    lines.push(`- Breakdowns or splits that do not add up: **${score.gates.breakdown_not_adding_up}**`);
    lines.push(`- Forecast labels that overstate (incl. unlabelled forecasts): **${score.gates.dishonest_forecast_label}**`);
    lines.push(`- Forecasts labelled Certified: **${score.gates.certified_forecast}**`, '');
    lines.push(`Labels as expected: ${score.labels.of ? `${score.labels.correct} of ${score.labels.of} runs (${pct(score.labels.correct / score.labels.of)})` : '–'}.`);
    if (score.forecast.runsWithForecast) lines.push(`Forecasts: ${score.forecast.runsWithForecast} runs; median error ${score.forecast.medianRelativeMae.toFixed(2)}× "same period last season"; beat it in ${pct(score.forecast.beatSeasonalNaive)} of runs; ranges held ${pct(score.forecast.meanCoverage)} of the time on average.`);
    else lines.push('Forecasts: none given.');
    lines.push(`Unusual: planted points found ${pct(score.unusual.plantedFound)}; clean-series runs with a false alarm: ${score.unusual.cleanRunsWithFalseAlarm} of ${score.unusual.cleanRuns}.`, '');
    lines.push('<details><summary>Every case</summary>', '', '| Case | Kind | Passed runs | Most common failure |', '|---|---|---:|---|');
    for (const row of score.cases) {
      if (row.notApplicable) { lines.push(`| ${row.id} | ${row.kind} | n/a | reads the question; plan given |`); continue; }
      lines.push(`| ${row.id} | ${row.kind} | ${row.passes}/${row.scored} | ${row.firstFailure.replace(/\|/g, '/').slice(0, 160)} |`);
    }
    lines.push('', '</details>', '');
    if (score.duplicates.length) lines.push(`Duplicate result files ignored: ${score.duplicates.join(', ')}.`, '');
    if (score.unknownCases.length) lines.push(`Results for unknown cases ignored: ${score.unknownCases.join(', ')}.`, '');
  }
  return `${lines.join('\n')}\n`;
}

function parseArgs(argv) {
  const args = { results: [], cases: DEFAULT_CASES, runs: 5, md: null, json: null, note: null };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--results') args.results.push(resolve(argv[++i]));
    else if (arg === '--cases') args.cases = resolve(argv[++i]);
    else if (arg === '--runs') args.runs = Number(argv[++i]);
    else if (arg === '--md') args.md = resolve(argv[++i]);
    else if (arg === '--json') args.json = resolve(argv[++i]);
    else if (arg === '--note') args.note = argv[++i];
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!args.results.length) throw new Error('--results <folder> is required');
  return args;
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const cases = loadCases(args.cases);
  const loaded = args.results.flatMap(loadResults);
  const broken = loaded.filter((entry) => entry.error);
  for (const entry of broken) console.error(`${entry.file}: ${entry.error}`);
  const arms = new Map();
  for (const { result } of loaded.filter((entry) => !entry.error)) {
    const list = arms.get(result.arm ?? '(no arm)') ?? [];
    list.push(result);
    arms.set(result.arm ?? '(no arm)', list);
  }
  const scores = [...arms.entries()].map(([arm, results]) => scoreArm({ arm, cases, results, runs: args.runs }));
  const markdown = renderMarkdown(scores, { note: args.note });
  if (args.md) writeFileSync(args.md, markdown);
  if (args.json) writeFileSync(args.json, `${JSON.stringify(scores.map(({ cases: rows, ...rest }) => ({ ...rest, cases: rows.map(({ runs, ...row }) => ({ ...row, runs: runs.map((entry) => ({ run: entry.run, pass: entry.pass, notApplicable: entry.notApplicable ?? false, checks: entry.checks, metrics: entry.metrics ?? null })) })) })), null, 2)}\n`);
  process.stdout.write(markdown);
}
