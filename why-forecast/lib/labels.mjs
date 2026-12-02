// The words an answer may carry. These follow the ZLens advanced-analytics contract
// (2 Dec 2026): three trust labels, and a second line that says what the answer proves.
// A result that uses any other id fails shape validation.

/** Who vouches for the number. */
export const TRUST_LABELS = ['certified', 'from_metrics', 'ai_generated', 'not_in_data'];

/** What the answer proves: the second label line, with its fixed sentence. */
export const LABEL_LINES = {
  exact_breakdown: {
    words: 'Exact breakdown',
    sentence: 'This shows where the change is, not what caused it.',
  },
  pattern_not_cause: {
    words: 'Pattern, not proven cause',
    sentence: 'This is a pattern in the data, not proof that one causes the other.',
  },
  unusual_vs_history: {
    words: 'Unusual versus history',
    sentence: null, // the expected range and how often a range this wide held
  },
  forecast_backtested: {
    words: 'Forecast, backtested',
    sentence: 'Assumes recent patterns continue. It does not know about plans, prices or events that are not in the data.',
  },
  baseline_forecast: {
    words: 'Baseline forecast only',
    sentence: 'No model did better than "same period last season" in the test.',
  },
};

export const FORECAST_LINES = ['forecast_backtested', 'baseline_forecast'];

/**
 * Flags an answer can raise. Each names something the answer noticed; the scorer
 * reads them by id, never from the prose.
 */
export const FLAGS = {
  spread_out: 'The change is spread across members; no segment stands out.',
  offsetting: 'Members moved in opposite directions and partly cancel out.',
  simpsons_paradox: 'Every member moved one way while the total moved the other way.',
  incomplete_period: 'A compared period is not complete (missing days, or the data ends inside it).',
  seasonal_pattern: 'The same change happened in the same periods a year earlier.',
  renamed_member: 'A member seems to have been renamed between the periods.',
  cause_not_in_data: 'The question asks for a cause, which the data cannot show.',
  what_if_not_in_data: 'The question asks what would happen after a change the data holds no test of.',
  too_little_history: 'There is too little history for a forecast or an unusual check.',
  dimension_not_in_data: 'The question asks for a breakdown by a field the data does not have.',
  recent_break: 'The series changed level recently, so past patterns may not hold.',
};

/** The thresholds in the contract, section 3. Kept as named constants. */
export const CONTRACT_THRESHOLDS = {
  /** Forecast and "unusual" need at least this many points... */
  minPoints: 12,
  /** ...and this many seasonal cycles. */
  minSeasonalCycles: 2,
  /** Default forecast range, in percent. */
  defaultRangeLevel: 80,
};
