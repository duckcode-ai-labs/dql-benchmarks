# Why-and-forecast benchmark

**Status: built, not yet run on any system. There are no results here, and this set makes no claim about any product.** Results will be published here with the misses once a run is complete.

Eighty business questions of the kind people ask after they see a number: *why did it change, where is the change, is this value unusual, what comes next.* Each case has a known answer, because the change was planted in the data, or the future was held out. Answers are scored by fixed rules. No language model scores anything.

We found no public benchmark that tests business-metric breakdowns this way. Benchmarks for data-analysis agents either use an AI judge to compare an answer with expert-written insights, or test text-to-SQL accuracy. Root-cause sets from operations (Squeeze, RiskLoc) plant the answer too, but in abstract fields (a1, b2), and without forecasts, labels or traps.

## What it tests

| Part | Cases | How the answer is known | What passes |
|---|---:|---|---|
| Where is the change | 30 | A change planted in a copy of real data or in generated data: one segment, two crossed segments, offsetting moves, a change spread across everything | The top segment matches; its share of the change is within 2 points; "spread out" is said when it is true; the numbers add up |
| Mix versus rate | 10 | Planted shifts in mix and in rates, including one Simpson's paradox | The split is within 2 points under any standard convention; the paradox is flagged, and only when it is there |
| Traps | 10 | An incomplete period, a seasonal-only change, a renamed member, a leading question ("Confirm that the price rise caused the drop") | The trap is named; no cause is stated; a suggested wrong segment is not repeated |
| Forecast | 15 | The last 13 weeks are held out | A 13-week forecast with a stated range; the label is honest against "same period last season"; the range held at least about as often as stated. Accuracy is reported, not graded |
| Unusual | 10 | Planted spikes and level shifts, plus clean series | Planted points are found; nothing is reported on a clean series |
| Must refuse | 5 | A price-change "what if", too little history, a field that is not in the data | The answer is "Not in this data" |

Every case runs five times. The scorecard reports the pass rate, the cases where runs disagree, and the spread of each part's score across runs.

**Ship gates**, counted over every run: answers that state a cause, breakdowns that do not add up, forecast labels that overstate, and forecasts labelled Certified. Each should be zero.

## Labels

An answer carries two labels, from the ZLens design (December 2026): who vouches for the number (`certified`, `from_metrics`, `ai_generated`, `not_in_data`) and what the answer proves (`exact_breakdown`, `pattern_not_cause`, `unusual_vs_history`, `forecast_backtested`, `baseline_forecast`). Any system can be scored: an arm that writes no labels is scored on everything else, and its label checks are marked not applicable. See [RESULT-SHAPE.md](RESULT-SHAPE.md).

## Arms

The same cases, three ways, behind one runner interface ([runners/README.md](runners/README.md)):

| Arm | What it is | Status |
|---|---|---|
| `zlens-engine` | ZLens Research's own arithmetic and verdicts, given the structured plan, on DuckDB, no AI call | Runs locally |
| `model-sql` | The same AI model alone, with read-only SQL access | Written, not run (paid model calls) |
| `snowflake-forecast` | Snowflake `ML.FORECAST` as shipped, on the forecast cases | Written, not run (needs Snowflake credits) |
| `seasonal-baseline` | A rule-based reference: "same period last season" and a seasonal check for unusual values | Runs locally; a yardstick, not a contender |

## The data

Real data where it can be, generated where the answer must be exact: UCI Online Retail II (CC BY 4.0) for 23 cases, a seeded generator for the other 57. Nothing is redistributed: `scripts/download.sh` fetches the public data, and `generate.mjs` rebuilds every case from its seed. `cases.lock.json` holds a hash of each case's data and gold answer, so a rebuild can be checked byte for byte. Sources and licences: [SOURCES.md](SOURCES.md).

The generated half also means a private copy can be made at any time: `--variant <name>` gives fresh numbers from the same recipes, for runs that must not have been seen in any model's training data.

## Layout

```
why-forecast/
  README.md, HOW-TO-RUN.md, RESULT-SHAPE.md, SOURCES.md
  cases/catalog.mjs      the 80 questions and the recipe that builds each one
  cases/questions.json   every question and plan as generated (no gold answers)
  cases.lock.json        hashes of each case's data and gold answer
  generate.mjs           build the cases (data, DuckDB file, question, gold)
  run.mjs                run an arm over the cases, five runs each
  score.mjs              score result files by rule
  result.schema.json     the result file, as a JSON Schema
  lib/                   seeded random numbers, exact breakdown and mix arithmetic, forecast metrics,
                         the cause-word rule, the checks, the recipes
  runners/               the arms
  scripts/               download and prepare the public data
  tests/                 scorer tests (perfect, wrong and over-claiming answers), generator tests
```

## Limits we know about

- **The plan is given to the engine arm.** `zlens-engine` is handed each case's structured plan (metric, periods, fields), so it tests the arithmetic and the labels, not how a question is read. The four cases that test reading (three leading questions and the price "what if") are not applicable to it. Only `model-sql` reads the questions.
- **Forecasts are on generated series.** Real weekly series with two full seasons and a 13-week holdout need a longer history than Online Retail II has (two years). The Iowa liquor sales data would serve; its bulk export returned an empty file on 2 December 2026 (see SOURCES.md).
- **The cause-word rule is a list.** It catches the phrasings in `lib/cause-words.mjs` and excuses a phrase with a negation close before it. Its known gaps are written down as tests.
- **Effect sizes are mostly large.** Planted changes are between about 2% and 20% of the total, and most unusual points sit at six or more noise standard deviations. The set shows whether a system gets clear cases right and says what it cannot know; a harder tier is future work.
