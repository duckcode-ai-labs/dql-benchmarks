# Runners: the arms behind one interface

A runner is a module whose default export is:

```js
export default {
  name: 'my-arm',            // written into every result as "arm"
  description: '...',
  readsQuestion: true,       // false when the arm is handed question.json "plan" instead of reading the question
  writesLabels: true,        // false when the arm has no trust label or label line (label checks become not applicable)
  spends: null,              // or a sentence saying what it spends; run.mjs then refuses to start without --allow-paid
  parts: ['forecast'],       // optional: only these parts (or `includes(question)` for a finer choice)
  async setup({ args, casesFolder }) { return context; },          // optional; args are run.mjs's extra --flags
  async answer(input, { run, context }) { return resultFields; },  // one case, one run
};
```

`input` is `{ id, question, database, folder }`: the parsed `question.json`, the path of the case's read-only `data.duckdb`, and the case folder (with the CSVs). A runner never gets `gold.json`. `answer` returns the result fields of RESULT-SHAPE.md (`trust_label`, `label_line`, `sentence`, `flags`, and whichever of `total_change`, `segments`, `breakdowns`, `split`, `forecast`, `unusual` apply, plus optional `meta`). `run.mjs` adds `schema`, `case_id`, `arm`, `run` and `meta.reads_question`, `meta.writes_labels`, `meta.seconds`, checks the shape, and writes the file. An error thrown by `answer` is written as an empty answer with `meta.error`, so it scores as a failed run.

## zlens-engine

Today's ZLens Research engine, locally, with no AI call. Set `ZLENS_SRC` (or `--zlens-src`) to a ZLens source checkout; the runner reads it and changes nothing. Node 22.18 strips TypeScript types itself, and `zlens/ts-hooks.mjs` maps ZLens's `./x.js` imports to `./x.ts`, so no build is needed.

What comes from ZLens, unchanged: `contributionTable`, `mixRateSplit`, `memberKey`, `memberLabel` (contribution.ts); `dimensionVerdict`, `drillTarget`, `globalShare`, `seasonalityCheck` (verdicts.ts); exact decimals (analytical-execution-graph.ts); and the constants `MATERIAL_CHANGE_PCT`, `MAX_DRIVERS_PER_DIMENSION`, `MAX_OFFSETS_PER_DIMENSION` (report.ts) and the dimension cap (dimensions.ts), read from the source text.

What the runner does in place of the product (each is written down so a reader can disagree):

- **The plan is given.** In the product an AI call reads the question into a plan; here the case's `plan` is used, so reading tests are not applicable to this arm.
- **SQL.** The runner writes the period sums, the member sums by field and the coverage counts as plain DuckDB SQL, instead of the Ask pipeline's governed queries. Sums are exact decimals in both.
- **Programs.** The order of `driver-stage.ts`: contribution by each field in the plan's order (up to the governed cap of 6; `--lane column` uses the cap of 4), one drill into the first field with a drill target, through the next two fields, then the year-earlier check. Coverage is checked except for a daily grain, as `checkCoverage` does.
- **Mapping to the result.** `trust_label` is `ai_generated` (no metric in these cases is certified); `label_line` is `exact_breakdown` for every measured breakdown or split (the second line is the Phase 1 design; today's screen has no such line). Segments are the report's driver rows: supported before partial, larger share first, then offsets. A drilled member is listed first only when its excess inside the parent is at least 0.3 (twice the engine's supported-driver excess) and it holds at least 80% of the parent's share. `spread_out` is raised when every field is "ruled out"; `offsetting` when a field is inconclusive because members moved in opposite directions; `incomplete_period` for a coverage gap or a period the data ends inside; `seasonal_pattern` from `seasonalityCheck`; `renamed_member` from the contribution table's relabel check.
- **Forecast and unusual, switch off (the default).** The standard version has neither, so these come back as Not in this data. That passes the two must-refuse cases about short history for the wrong reason; read those two with that in mind.
- **`--advanced`: the ZLens app for Snowflake.** The product turns these on with its `advancedAnalytics` switch, which is on only in the app for Snowflake (ZLens main from e30fe0e1; Ask wiring in the `forecast-in-ask` change). With `--advanced`:
  - **Breakdowns** use the switch-on checks in `verdicts.ts`: the drill starts from the most concentrated member (`strongestDrillParent`) and looks at every measured field, two members that move hard in opposite directions are named first (`offsettingMovers`), and Simpson's paradox is flagged on a ratio split (`simpsonsParadox`). (First written by the `why-in-ask` session in a local copy of this runner.)
  - **Forecast** cases run the real `forecastSeries` (research/investigation/series/) on the series this runner reads with SQL (the plan's measure summed by its period, its filters kept), at the plan's horizon, level and season. The program's own checks choose `forecast_backtested`, `baseline_forecast` or a refusal; a refusal for short history carries `too_little_history`, and one for a recent or unlabelled level shift carries `recent_break`. The figures are the rounded ones the product's answer states. The engine's checks always choose a line and its sentence (since 3 Dec 2026 the contract has one for a model whose range too few tests could check); on an older checkout without it, `label_line` is null.
  - **Unusual** cases call the product's own window scan, `scanUnusualWindow` (ZLens from the engine-honesty change of 3 Dec 2026): every period of the plan's window against the range its own history expects, at the product's 99% range, kept only after the Benjamini-Hochberg correction for the number of periods checked (1% false findings), and one shift test (`sinceWhen`) over the series, a shift in the window reported once. The product answers a question about a window the same way. On an older checkout without it, the runner checks each period on its own at 99% with no correction, as the first wave 2 run did, which gives a false alarm many more chances.
  - `trust_label` stays `ai_generated`: these cases read raw tables, as the product's AI-written SQL lane does. A forecast is never Certified in the product either.
- **Sentences** are written by the runner from the computed facts, in the report's words ("accounted for … of the change"), with the fixed breakdown sentence. They are not the product's report text.

## model-sql

The same AI model on its own: it reads the question and the table columns, runs read-only DuckDB queries through a `run_sql` tool (up to 25), and ends with `submit_answer`. It is told the label words, the flags and the result fields, not how they are scored. Calls the Anthropic Messages API with plain `fetch` (`ANTHROPIC_API_KEY`; `--model`, `--effort`). No server-side fallback: a refusal is recorded as a failed answer. Not run (paid). For the comparison in the proposal, set `--model` to the model ZLens uses in the Snowflake app; a Cortex route is not written.

## snowflake-forecast

Snowflake `SNOWFLAKE.ML.FORECAST` as shipped, on the 15 forecast cases, at `prediction_interval` 0.8. Two steps (`--emit-sql`, then `--ingest`), because it needs an account and credits. No labels. Not run.

## seasonal-baseline

A rule-based yardstick for the forecast and unusual parts, not one of the compared arms: the same week last year with a range from its past misses, labelled "Baseline forecast only"; and a robust check of each value against the same period in earlier seasons. It refuses short histories and recent level shifts.
