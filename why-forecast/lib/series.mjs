// Generated time series with a known structure: level, trend, yearly season, an optional
// holiday lift, weekday pattern (daily series), promotions, a random walk, a level
// shift, and noise. Clean series can cut their noise at a fixed number of SDs, so a
// planted anomaly is the only point far outside the usual range.
import { addDays, dayOfYear, weekday } from './dates.mjs';
import { round2 } from './rng.mjs';

function seasonFactor(day, { amplitude = 0, amplitudeGrowth = 0, years = 0, peakDay = 0, holiday = null }) {
  const doy = dayOfYear(day);
  let factor = 1 + (amplitude + amplitudeGrowth * years) * Math.cos((2 * Math.PI * (doy - peakDay)) / 365.25);
  if (holiday && doy >= holiday.from && doy <= holiday.to) factor *= 1 + holiday.lift;
  return factor;
}

/**
 * One value per period. `step` is 7 for weekly (period = week start, season read at
 * mid-week) or 1 for daily. Returns [{ period, value, noise }] where noise is the
 * standard normal draw used, so a recipe can check how far a point sits.
 */
export function makeSeries(rng, options) {
  const {
    start, count, step = 7, level, trend = 0, noise = 0.05, noiseLimit = null, integer = false,
    weekdayFactors = null, promos = null, randomWalk = 0, levelShift = null,
  } = options;
  const out = [];
  let walk = 1;
  for (let t = 0; t < count; t++) {
    const period = addDays(start, t * step);
    const seasonDay = step === 7 ? addDays(period, 3) : period;
    const years = (t * step) / 365.25;
    let value = level * (1 + trend) ** years * seasonFactor(seasonDay, { ...options, years });
    if (weekdayFactors) value *= weekdayFactors[weekday(period)];
    if (randomWalk) { walk *= Math.exp(randomWalk * rng.normal()); value *= walk; }
    if (levelShift && t >= levelShift.at) value *= levelShift.factor;
    if (promos && rng.uniform() < promos.rate) value *= rng.between(promos.lift[0], promos.lift[1]);
    const z = noiseLimit === null ? rng.normal() : rng.truncatedNormal(noiseLimit);
    value *= Math.exp(noise * z - (noise * noise) / 2);
    out.push({ period, value: integer ? Math.max(0, Math.round(value)) : round2(value), z });
  }
  return out;
}
