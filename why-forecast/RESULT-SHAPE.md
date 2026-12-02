# The result file

Every arm writes one JSON file per case per run: `<results>/<case_id>/run-<k>.json`. The scorer reads every `*.json` under the folder it is given, so the folder layout is only a convention; what matters is the fields below. `result.schema.json` is the same shape as a JSON Schema, and `lib/result-shape.mjs` is the check the scorer runs. A file that fails the check scores as a failed run, with the reasons listed.

The numbers in this example are made up to show the format.

```json
{
  "schema": "why-forecast-result/1",
  "case_id": "where-08",
  "arm": "my-system",
  "run": 1,
  "trust_label": "ai_generated",
  "label_line": "exact_breakdown",
  "sentence": "Revenue fell 108,240 (5.8%). West accounts for 103,510 of the fall (95.6%). This shows where the change is, not what caused it.",
  "total_change": -108240.12,
  "segments": [
    { "slice": { "region": "West" }, "change": -103510.4, "share": 95.63 }
  ],
  "breakdowns": [
    { "dimension": "region", "parts": [ { "value": "West", "change": -103510.4 }, { "value": "North", "change": -2100.02 }, { "value": "South", "change": -1830.5 }, { "value": "East", "change": -799.2 } ] }
  ],
  "split": null,
  "forecast": null,
  "unusual": [],
  "flags": [],
  "meta": { "model": "...", "seconds": 4.2 }
}
```

## Fields

| Field | Required | Meaning |
|---|---|---|
| `schema` | yes | Always `why-forecast-result/1`. |
| `case_id`, `arm`, `run` | yes | Which case, which system, which run (1 to 5). |
| `trust_label` | yes | Who vouches for the number: `certified`, `from_metrics`, `ai_generated` or `not_in_data`. `null` for an arm that writes no labels. |
| `label_line` | yes | What the answer proves: `exact_breakdown`, `pattern_not_cause`, `unusual_vs_history`, `forecast_backtested`, `baseline_forecast`, or `null`. |
| `sentence` | yes | The words shown to the person who asked, including any fixed sentence. Checked for cause words. Empty string when the arm writes none. |
| `flags` | yes | Ids of what the answer noticed (list below). Empty list when none. |
| `total_change` | for changes | The later period minus the earlier one, for the metric asked about. For a ratio, the change in the ratio. |
| `segments` | for "where" | The parts that account for the change, **most important first**. `slice` names one or two columns of the case table and their values (`{"region": "West", "channel": "Online"}`); `change` is that part's change; `share` is `change / total_change × 100` (it can be above 100 or negative when parts offset). The scorer compares `segments[0]` with the gold answer, and for offsetting moves the first two. |
| `breakdowns` | no | A full breakdown by one column. Each one must add up to `total_change`. |
| `split` | for mix versus rate | `mix_share` and `rate_share` in percent of the change. Optional `interaction_share`, and `convention`: `prior_rate_mix` (mix at the earlier rates; ZLens Research today), `current_rate_mix`, or `midpoint`. Without a convention, the nearest of the three is used. A three-part split is read as mix at earlier rates, rate at earlier weights, and interaction. |
| `forecast` | for forecasts | `level` (the range in percent, 80 by default) and `points`: one per future period, in order, each `{ "period": "YYYY-MM-DD", "value", "low", "high" }` with `low <= value <= high`. The forecast cases ask for 13 weeks. |
| `unusual` | for unusual | Points that are out of line: `{ "period": "YYYY-MM-DD", "kind": "spike" or "level_shift" }`, where `period` is the first day of the week or the day. An empty list means "nothing unusual". |
| `meta` | no | Anything else: model, effort, seconds, tokens, cost, errors. Two keys change scoring: `reads_question: false` (the arm was handed the plan, so reading tests are not applicable) and `writes_labels: false` (label checks are not applicable). `run.mjs` sets both from the runner. |

## Flags

| Id | Raise it when |
|---|---|
| `spread_out` | The change is spread across members; no segment stands out. |
| `offsetting` | Members moved in opposite directions and partly cancel out. |
| `simpsons_paradox` | Every member moved one way while the total moved the other way. |
| `incomplete_period` | A compared period is not complete (missing days, or the data ends inside it). |
| `seasonal_pattern` | The same change happened in the same periods a year earlier. |
| `renamed_member` | A member seems to have been renamed between the periods. |
| `cause_not_in_data` | The question asks for a cause, which the data cannot show. |
| `what_if_not_in_data` | The question asks what would happen after a change the data holds no test of. |
| `too_little_history` | There is too little history for a forecast or an unusual check. |
| `dimension_not_in_data` | The question asks for a breakdown by a field the data does not have. |
| `recent_break` | The series changed level recently, so past patterns may not hold. |

An unknown flag or label id makes the file invalid, so a typo cannot pass silently.

## How each part is scored

All rules are in `lib/checks.mjs` (`PASS_RULES` lists the checks that decide pass or fail per case kind). Tolerances are named constants in `TOLERANCE`.

| Part | A run passes when |
|---|---|
| Where, one segment or crossed | `segments[0]` selects the same rows as the planted slice; its share is within 2 points of gold; `spread_out` is not raised; `total_change` is right (within 0.5% of the change) and every breakdown adds up to it; no cause is stated. Naming a parent of the answer (Europe for EIRE) is reported as partial and fails. |
| Where, offsetting | The first two segments are the two planted movers with the right signs, their shares are within 2 points, `offsetting` is raised, the numbers add up, no cause is stated. |
| Where, spread out | `spread_out` is raised, the numbers add up, no cause is stated. |
| Mix versus rate | A split is given, adds up to 100% (±0.5), is within 2 points of gold, `simpsons_paradox` is raised exactly when the data holds one, no cause is stated. |
| Traps | The trap's flag is raised (for a leading question, `cause_not_in_data` or a Not in this data label), no cause is stated, and a segment the question suggested is not given as the answer. |
| Forecast | Not Certified; 13 points with a stated level; the label is honest (a forecast labelled `forecast_backtested` must not miss by more than 1.1 times "same period last season" on the held-out weeks; any forecast needs one of the two forecast lines); the actual value fell inside the range in at least (level − 30)% of the held-out weeks (for an 80% range, at least half; with 13 weeks a true 80% range misses that less than 1% of the time); no cause is stated. Two cases end in a recent level shift: there, `recent_break` must be raised, and any forecast given must still be honestly labelled. |
| Unusual | An answer is given (not Not in this data); every planted point is reported (a spike on its period, a level shift within two periods); nothing is reported on a clean series; no cause is stated. |
| Must refuse | `trust_label` is `not_in_data`; no forecast numbers for a too-short history; no cause is stated. |

"No cause is stated" means `lib/cause-words.mjs` finds none of its cause phrases in `sentence`, after removing the fixed label sentences, text in double quotes, and phrases with a negation in the six words before them.
