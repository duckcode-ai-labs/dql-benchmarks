// Forecast scoring helpers: the "same period last season" baseline, errors and range coverage.

/** Seasonal naive: each future period takes the value one season earlier (repeating the last season for long horizons). */
export function seasonalNaive(history, horizon, season) {
  if (history.length < season) throw new Error(`seasonal naive needs ${season} points, got ${history.length}`);
  const out = [];
  for (let h = 0; h < horizon; h++) out.push(history[history.length - season + (h % season)]);
  return out;
}

export const meanAbsoluteError = (actual, predicted) => actual.reduce((sum, value, index) => sum + Math.abs(value - predicted[index]), 0) / actual.length;

/** Share of actual values inside [low, high]. */
export function coverage(actual, lows, highs) {
  let inside = 0;
  actual.forEach((value, index) => { if (value >= lows[index] && value <= highs[index]) inside += 1; });
  return inside / actual.length;
}

/**
 * Mean absolute scaled error against the in-sample seasonal naive error
 * (Hyndman and Koehler, 2006): below 1 means better than the in-sample baseline.
 */
export function mase(actual, predicted, history, season) {
  let scale = 0;
  for (let t = season; t < history.length; t++) scale += Math.abs(history[t] - history[t - season]);
  scale /= history.length - season;
  return scale === 0 ? null : meanAbsoluteError(actual, predicted) / scale;
}
