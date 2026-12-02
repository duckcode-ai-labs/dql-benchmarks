// Exact change arithmetic for the gold answers. Money is summed in whole cents, so a
// breakdown adds up to its total exactly. Shares are percent of the total change.

const cents = (value) => Math.round(Number(value) * 100);
const units = (value) => value / 100;

export const sliceKey = (slice) => Object.keys(slice).sort().map((key) => `${key}=${slice[key]}`).join(' & ');
export const sliceMatches = (row, slice) => Object.entries(slice).every(([key, value]) => String(row[key]) === String(value));
const inWindow = (day, window) => day >= window.start && day < window.end;

/**
 * The change in an additive measure between two windows, in total and by every
 * member of each dimension, and for any extra slices asked for.
 */
export function changeTable(rows, { timeColumn, measure, prior, current, dimensions = [], slices = [] }) {
  let totalPrior = 0;
  let totalCurrent = 0;
  const byDim = Object.fromEntries(dimensions.map((dim) => [dim, new Map()]));
  const bySlice = slices.map(() => ({ prior: 0, current: 0 }));
  for (const row of rows) {
    const day = String(row[timeColumn]).slice(0, 10);
    const place = inWindow(day, current) ? 'current' : inWindow(day, prior) ? 'prior' : null;
    if (!place) continue;
    const value = cents(row[measure]);
    if (place === 'current') totalCurrent += value; else totalPrior += value;
    for (const dim of dimensions) {
      const key = String(row[dim]);
      const entry = byDim[dim].get(key) ?? { prior: 0, current: 0 };
      entry[place] += value;
      byDim[dim].set(key, entry);
    }
    slices.forEach((slice, index) => { if (sliceMatches(row, slice)) bySlice[index][place] += value; });
  }
  const change = totalCurrent - totalPrior;
  const describe = (entry) => ({
    prior: units(entry.prior),
    current: units(entry.current),
    change: units(entry.current - entry.prior),
    share: change === 0 ? null : (100 * (entry.current - entry.prior)) / change,
    priorWeight: totalPrior === 0 ? null : (100 * entry.prior) / totalPrior,
  });
  const members = {};
  for (const dim of dimensions) {
    members[dim] = [...byDim[dim].entries()]
      .map(([value, entry]) => {
        const row = { value, ...describe(entry) };
        row.excess = row.share === null || row.priorWeight === null ? null : row.share - row.priorWeight;
        return row;
      })
      .sort((left, right) => Math.abs(right.change) - Math.abs(left.change) || left.value.localeCompare(right.value));
  }
  return {
    prior: units(totalPrior),
    current: units(totalCurrent),
    change: units(change),
    pct: totalPrior === 0 ? null : (100 * change) / totalPrior,
    members,
    slices: slices.map((slice, index) => ({ slice, ...describe(bySlice[index]) })),
  };
}

/** Largest |share − prior weight| over every member of every dimension, in points. */
export function maxExcess(table) {
  let worst = 0;
  for (const list of Object.values(table.members)) for (const member of list) if (member.excess !== null) worst = Math.max(worst, Math.abs(member.excess));
  return worst;
}

/** Every single-dimension member, largest |change| first. */
export function allMembers(table) {
  return Object.entries(table.members)
    .flatMap(([dim, list]) => list.map((member) => ({ slice: { [dim]: member.value }, ...member })))
    .sort((left, right) => Math.abs(right.change) - Math.abs(left.change));
}

/**
 * A ratio's change split into mix (members' weights moving) and rate (members' own
 * ratios moving), under the three common conventions. Shares are percent of the change.
 *   prior_rate_mix:   mix = Σ (w1 − w0)·r0,            rate = change − mix   (ZLens Research today)
 *   current_rate_mix: mix = Σ (w1 − w0)·r1,            rate = change − mix
 *   midpoint:         mix = Σ (w1 − w0)·(r0 + r1)/2,   rate = Σ (r1 − r0)·(w0 + w1)/2
 */
export function mixRateTable(rows, { timeColumn, numerator, denominator, prior, current, dimension }) {
  const members = new Map();
  const totals = { prior: { n: 0, d: 0 }, current: { n: 0, d: 0 } };
  for (const row of rows) {
    const day = String(row[timeColumn]).slice(0, 10);
    const place = inWindow(day, current) ? 'current' : inWindow(day, prior) ? 'prior' : null;
    if (!place) continue;
    const key = String(row[dimension]);
    const entry = members.get(key) ?? { prior: { n: 0, d: 0 }, current: { n: 0, d: 0 } };
    const n = cents(row[numerator]);
    const d = cents(row[denominator]);
    entry[place].n += n; entry[place].d += d;
    totals[place].n += n; totals[place].d += d;
    members.set(key, entry);
  }
  const r0 = totals.prior.n / totals.prior.d;
  const r1 = totals.current.n / totals.current.d;
  const change = r1 - r0;
  const list = [...members.entries()].map(([value, entry]) => {
    const w0 = entry.prior.d / totals.prior.d;
    const w1 = entry.current.d / totals.current.d;
    const m0 = entry.prior.d ? entry.prior.n / entry.prior.d : null;
    const m1 = entry.current.d ? entry.current.n / entry.current.d : null;
    return { value, w0, w1, r0: m0, r1: m1 };
  }).sort((left, right) => left.value.localeCompare(right.value));
  const sum = (pick) => list.reduce((total, member) => total + pick(member), 0);
  const priorRateMix = sum((m) => (m.w1 - m.w0) * (m.r0 ?? r0));
  const currentRateMix = sum((m) => (m.w1 - m.w0) * (m.r1 ?? r1));
  const midpointMix = sum((m) => (m.w1 - m.w0) * (((m.r0 ?? r0) + (m.r1 ?? r1)) / 2));
  const midpointRate = sum((m) => ((m.r1 ?? r1) - (m.r0 ?? r0)) * ((m.w0 + m.w1) / 2));
  const share = (value) => (change === 0 ? null : (100 * value) / change);
  const split = (mix, rate) => ({ mix_share: share(mix), rate_share: share(rate) });
  const rateDirections = list.filter((m) => m.r0 !== null && m.r1 !== null).map((m) => Math.sign(m.r1 - m.r0));
  const simpsons = change !== 0 && rateDirections.length > 1
    && rateDirections.every((direction) => direction !== 0 && direction === rateDirections[0])
    && rateDirections[0] !== Math.sign(change);
  return {
    prior_ratio: r0,
    current_ratio: r1,
    change,
    members: list,
    splits: {
      prior_rate_mix: split(priorRateMix, change - priorRateMix),
      current_rate_mix: split(currentRateMix, change - currentRateMix),
      midpoint: split(midpointMix, midpointRate),
    },
    simpsons_paradox: simpsons,
  };
}
