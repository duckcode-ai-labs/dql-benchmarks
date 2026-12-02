# How to run the why-and-forecast benchmark

Everything runs from the repository root. You need Node 22.18 or later and the `duckdb` command-line program (any 1.x; set `DUCKDB_BIN` to use a particular build). Downloading the public data also needs `curl`, `unzip` and `shasum` or `sha256sum`.

## 1. Get the public data

```bash
bash why-forecast/scripts/download.sh
```

Downloads UCI Online Retail II (45 MB) into `data/why-forecast/downloads/`, checks the spreadsheet's hash, and writes `data/why-forecast/bases/online_retail.csv` (about 1 million sale lines). DuckDB installs its `excel` extension the first time. Nothing here is committed.

## 2. Build the cases

```bash
node why-forecast/generate.mjs
```

Builds all 80 cases into `work/why-forecast/cases/<id>/` in about 15 seconds:

- `question.json`: what a system under test may read (the question, the tables and columns, and a structured plan for arms that are handed one);
- `gold.json`: the answer, for the scorer only;
- one CSV per table and `data.duckdb` with the same tables.

It then compares every case with `why-forecast/cases.lock.json` and says whether the build is the published benchmark. Useful options:

- `--only where-01,mix-10` builds some cases.
- `--no-db` skips the DuckDB files.
- `--variant <name>` makes fresh numbers from the same recipes (a private copy no model can have seen). Scores on a variant are not comparable with the published set.
- `--update-lock` rewrites the lock file and `cases/questions.json`, after a deliberate change to a recipe.

The 57 generated cases need no download; the 23 Online Retail cases need step 1.

## 3. Run an arm

```bash
node why-forecast/run.mjs --arm <arm> [--runs 5] [--only ids] [--parts where,mix] [--out folder]
```

Writes `work/why-forecast/results/<arm>-<time>/<case>/run-<k>.json` (RESULT-SHAPE.md). A runner never sees `gold.json`. Arms (details in runners/README.md):

| Arm | Command | Cost |
|---|---|---|
| ZLens engine | `ZLENS_SRC=<path to a ZLens checkout> node why-forecast/run.mjs --arm zlens-engine` | None. Loads ZLens's Research modules from the checkout (read only) and runs them on DuckDB. About 10 seconds for 5 runs of 80 cases. Add `--advanced` for the ZLens app for Snowflake (its `advancedAnalytics` switch: breakdown checks, forecast, "unusual"; runners/README.md); about 40 seconds. |
| Same model alone, with SQL | `ANTHROPIC_API_KEY=... node why-forecast/run.mjs --arm model-sql --allow-paid --model <id>` | Paid model calls: 400 conversations for 5 runs of 80 cases. Refuses to start without `--allow-paid`. |
| Snowflake FORECAST | `node why-forecast/run.mjs --arm snowflake-forecast --emit-sql forecast.sql`, run the script in Snowflake, export `WF_FORECAST_RESULTS` as CSV, then `--arm snowflake-forecast --ingest <csv>` | Snowflake credits when the script runs (15 small models). |
| Seasonal baseline | `node why-forecast/run.mjs --arm seasonal-baseline` | None. A yardstick for the forecast and unusual parts. |

To score your own system, write one result file per case per run in the shape of RESULT-SHAPE.md; you do not need run.mjs.

## 4. Score

```bash
node why-forecast/score.mjs --results work/why-forecast/results/<folder> --runs 5 --md scorecard.md --json scorecard.json
```

Prints a Markdown scorecard per arm: pass rate by part, cases passing every run, cases where runs disagree, the spread across runs, the four ship gates (stated causes, breakdowns that do not add up, overstated forecast labels, Certified forecasts), label accuracy, forecast error against "same period last season" and range coverage, and unusual-point recall and false alarms, then every case with its most common failure. `--note "<text>"` adds a line at the top (for example, that a run is preliminary). Several `--results` folders can be scored side by side.

## 5. Tests

```bash
node --test why-forecast/tests/*.test.mjs
```

The scorer tests use hand-written gold answers with perfect, wrong and over-claiming results; the generator tests rebuild every generated case twice and check that it is identical, that the arithmetic is exact, and that an answer written from the gold passes. They need no download, no DuckDB and no network, and run in CI.

## Before publishing results

- Run `node lib/check-public.mjs`: no home folder, email or account id may be in a tracked file. `run.mjs` already writes the home folder as `~`.
- Say which arm, which model and effort, which ZLens commit (`meta.zlens_commit` in every engine result), which variant, and how many runs.
- Publish the misses with the scores.
