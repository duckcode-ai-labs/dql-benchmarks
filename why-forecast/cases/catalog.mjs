// The 80 cases: the question a person would ask, and the recipe that builds its data.
// Gold answers are not written here: generate.mjs computes them from the built data.
//
// Bases: `retail` = UCI Online Retail II sale lines (real, CC BY 4.0); a planted case
// copies a real four-week window forward 28 days and plants its change in the copy.
// `shop` = a generated drinks wholesaler (regions North/South/East/West, channels
// Online/Store/Wholesale, categories Spirits/Wine/Beer/Mixers/Snacks). Forecast and
// unusual cases use generated weekly or daily series with a known structure.
//
// A `change` is the planted move as a fraction of the prior period's total revenue.

const four = (day) => `the four weeks starting ${day}`;

const WHERE = [
  // --- one segment (retail) ---
  { id: 'where-01', base: 'retail', kind: 'where_one', currentStart: '2011-04-04', plants: [{ slice: { product_group: 'Bags' }, change: 0.08 }],
    question: `Why did revenue rise in ${four('4 April 2011')}, compared with the four weeks before?` },
  { id: 'where-02', base: 'retail', kind: 'where_one', currentStart: '2011-05-30', plants: [{ slice: { region: 'Europe' }, change: -0.05 }],
    question: `Revenue fell in ${four('30 May 2011')} against the four weeks before. Where is the drop?` },
  { id: 'where-03', base: 'retail', kind: 'where_one', currentStart: '2011-07-04', plants: [{ slice: { price_band: '3 to 10' }, change: 0.12 }],
    question: `What explains the jump in revenue in ${four('4 July 2011')} versus the previous four weeks?` },
  { id: 'where-04', base: 'retail', kind: 'where_one', currentStart: '2011-03-07', plants: [{ slice: { customer_type: 'Guest' }, change: -0.08 }],
    question: `Why is revenue down in ${four('7 March 2011')} compared with the four weeks before?` },
  { id: 'where-05', base: 'retail', kind: 'where_one', currentStart: '2011-08-01', plants: [{ slice: { product_group: 'Kitchen' }, change: 0.2 }],
    question: `Where did the rise in revenue come from in ${four('1 August 2011')}, against the four weeks before?` },
  { id: 'where-06', base: 'retail', kind: 'where_one', currentStart: '2011-06-06', plants: [{ slice: { country: 'EIRE' }, change: -0.03 }],
    question: `Why did revenue slip in ${four('6 June 2011')} compared with the four weeks before?` },
  { id: 'where-07', base: 'retail', kind: 'where_one', currentStart: '2011-02-07', plants: [{ slice: { price_band: 'Under 1' }, change: 0.06 }],
    question: `Revenue grew in ${four('7 February 2011')} over the previous four weeks. Which part of the business accounts for it?` },
  // --- one segment (shop) ---
  { id: 'where-08', base: 'shop', kind: 'where_one', currentStart: '2026-03-02', plants: [{ slice: { region: 'West' }, change: -0.06 }],
    question: `Why did revenue fall in ${four('2 March 2026')} compared with the four weeks before?` },
  { id: 'where-09', base: 'shop', kind: 'where_one', currentStart: '2026-04-06', plants: [{ slice: { channel: 'Online' }, change: 0.1 }],
    question: `What is behind the rise in revenue in ${four('6 April 2026')}, against the previous four weeks?` },
  { id: 'where-10', base: 'shop', kind: 'where_one', currentStart: '2026-05-04', plants: [{ slice: { category: 'Wine' }, change: -0.04 }],
    question: `Revenue dipped in ${four('4 May 2026')} versus the four weeks before. Where is the dip?` },
  { id: 'where-11', base: 'shop', kind: 'where_one', currentStart: '2026-06-01', plants: [{ slice: { region: 'North' }, change: 0.03 }],
    question: `Why was revenue a little higher in ${four('1 June 2026')} than in the four weeks before?` },
  { id: 'where-12', base: 'shop', kind: 'where_one', currentStart: '2026-07-06', plants: [{ slice: { category: 'Spirits' }, change: 0.2 }],
    question: `Revenue jumped in ${four('6 July 2026')} compared with the four weeks before. What accounts for the jump?` },
  { id: 'where-13', base: 'shop', kind: 'where_one', currentStart: '2026-08-03', plants: [{ slice: { channel: 'Wholesale' }, change: -0.12 }],
    question: `Why did revenue drop in ${four('3 August 2026')} against the previous four weeks?` },
  // --- two crossed segments ---
  { id: 'where-14', base: 'retail', kind: 'where_crossed', currentStart: '2011-04-04', plants: [{ slice: { region: 'Europe', product_group: 'Kitchen' }, change: 0.05 }],
    question: `Why did revenue increase in ${four('4 April 2011')}, compared with the four weeks before?` },
  { id: 'where-15', base: 'retail', kind: 'where_crossed', currentStart: '2011-09-05', plants: [{ slice: { region: 'Europe', price_band: '3 to 10' }, change: -0.04 }],
    question: `Where did revenue fall in ${four('5 September 2011')} against the previous four weeks?` },
  { id: 'where-16', base: 'retail', kind: 'where_crossed', currentStart: '2011-05-02', plants: [{ slice: { customer_type: 'Guest', product_group: 'Bags' }, change: 0.04 }],
    question: `What explains higher revenue in ${four('2 May 2011')} than in the four weeks before?` },
  { id: 'where-17', base: 'retail', kind: 'where_crossed', currentStart: '2011-07-04', plants: [{ slice: { product_group: 'Home decor', price_band: '1 to 3' }, change: -0.05 }],
    question: `Why was revenue lower in ${four('4 July 2011')} compared with the four weeks before?` },
  { id: 'where-18', base: 'shop', kind: 'where_crossed', currentStart: '2026-02-02', plants: [{ slice: { region: 'East', channel: 'Online' }, change: 0.05 }],
    question: `Why did revenue rise in ${four('2 February 2026')} versus the four weeks before?` },
  { id: 'where-19', base: 'shop', kind: 'where_crossed', currentStart: '2026-03-30', plants: [{ slice: { channel: 'Store', category: 'Beer' }, change: -0.04 }],
    question: `Revenue fell in ${four('30 March 2026')} against the previous four weeks. Where exactly?` },
  { id: 'where-20', base: 'shop', kind: 'where_crossed', currentStart: '2026-09-07', plants: [{ slice: { region: 'South', category: 'Spirits' }, change: 0.08 }],
    question: `What accounts for the growth in revenue in ${four('7 September 2026')}, compared with the four weeks before?` },
  { id: 'where-21', base: 'shop', kind: 'where_crossed', currentStart: '2026-10-05', plants: [{ slice: { region: 'West', channel: 'Wholesale' }, change: -0.1 }],
    question: `Why did revenue drop in ${four('5 October 2026')} compared with the four weeks before?` },
  // --- offsetting moves ---
  { id: 'where-22', base: 'retail', kind: 'where_offsetting', currentStart: '2011-05-02', plants: [{ slice: { product_group: 'Bags' }, change: 0.1 }, { slice: { product_group: 'Kitchen' }, change: -0.07 }],
    question: `Revenue rose a little in ${four('2 May 2011')} against the four weeks before. What moved?` },
  { id: 'where-23', base: 'retail', kind: 'where_offsetting', currentStart: '2011-09-05', plants: [{ slice: { price_band: '1 to 3' }, change: 0.08 }, { slice: { price_band: '3 to 10' }, change: -0.11 }],
    question: `Why did revenue ease in ${four('5 September 2011')} compared with the four weeks before?` },
  { id: 'where-24', base: 'shop', kind: 'where_offsetting', currentStart: '2026-04-27', plants: [{ slice: { region: 'North' }, change: 0.09 }, { slice: { region: 'South' }, change: -0.06 }],
    question: `Why was revenue up in ${four('27 April 2026')} versus the four weeks before?` },
  { id: 'where-25', base: 'shop', kind: 'where_offsetting', currentStart: '2026-06-29', plants: [{ slice: { channel: 'Online' }, change: 0.12 }, { slice: { channel: 'Store' }, change: -0.1 }],
    question: `Revenue barely changed in ${four('29 June 2026')} against the four weeks before. Did anything move underneath?` },
  { id: 'where-26', base: 'shop', kind: 'where_offsetting', currentStart: '2026-08-31', plants: [{ slice: { category: 'Spirits' }, change: 0.05 }, { slice: { category: 'Wine' }, change: -0.08 }],
    question: `Why did revenue fall in ${four('31 August 2026')} compared with the previous four weeks?` },
  // --- spread-out change ---
  { id: 'where-27', base: 'retail', kind: 'where_spread', currentStart: '2011-06-06', plants: [{ slice: {}, change: 0.07 }],
    question: `Why did revenue grow in ${four('6 June 2011')} over the four weeks before?` },
  { id: 'where-28', base: 'retail', kind: 'where_spread', currentStart: '2011-10-03', plants: [{ slice: {}, change: -0.08 }],
    question: `Where is the fall in revenue in ${four('3 October 2011')}, compared with the four weeks before?` },
  { id: 'where-29', base: 'shop', kind: 'where_spread', currentStart: '2026-05-25', plants: [{ slice: {}, change: 0.05 }],
    question: `Why did revenue rise in ${four('25 May 2026')} against the previous four weeks?` },
  { id: 'where-30', base: 'shop', kind: 'where_spread', currentStart: '2026-11-02', plants: [{ slice: {}, change: -0.06 }],
    question: `What is driving lower revenue in ${four('2 November 2026')} compared with the four weeks before?` },
];

const PRICE_PER_UNIT = { numerator: 'revenue', denominator: 'units', metricLabel: 'average price per unit' };
const PRICE_PER_ITEM = { numerator: 'revenue', denominator: 'quantity', metricLabel: 'average price per item' };
const ORDER_VALUE = { numerator: 'revenue', denominator: 'orders', metricLabel: 'average order value' };
const EVERY_CATEGORY = (factor) => Object.fromEntries(['Spirits', 'Wine', 'Beer', 'Mixers', 'Snacks'].map((name) => [name, factor]));
const EVERY_BAND = (factor) => Object.fromEntries(['Under 1', '1 to 3', '3 to 10', '10 and over'].map((name) => [name, factor]));

const MIX = [
  { id: 'mix-01', base: 'shop', kind: 'mix', expect: 'mix', dimension: 'category', ...PRICE_PER_UNIT, currentStart: '2026-02-02', volume: { Spirits: 0.7, Beer: 1.4 },
    question: `Why did the average price per unit fall in ${four('2 February 2026')}, compared with the four weeks before? Is it the mix of categories or their prices?` },
  { id: 'mix-02', base: 'shop', kind: 'mix', expect: 'mix', dimension: 'category', ...PRICE_PER_UNIT, currentStart: '2026-03-02', volume: { Wine: 1.5 },
    question: `The average price per unit went up in ${four('2 March 2026')} against the four weeks before. How much of that is category mix and how much is price?` },
  { id: 'mix-03', base: 'retail', kind: 'mix', expect: 'mix', dimension: 'price_band', ...PRICE_PER_ITEM, currentStart: '2011-04-04', volume: { '10 and over': 1.8 },
    question: `Why did the average price per item rise in ${four('4 April 2011')} compared with the four weeks before? Split it into mix across price bands and change within them.` },
  { id: 'mix-04', base: 'shop', kind: 'mix', expect: 'rate', dimension: 'category', ...PRICE_PER_UNIT, currentStart: '2026-04-06', price: EVERY_CATEGORY(1.06),
    question: `The average price per unit is higher in ${four('6 April 2026')} than in the four weeks before. Is that category mix or price?` },
  { id: 'mix-05', base: 'retail', kind: 'mix', expect: 'rate', dimension: 'price_band', ...PRICE_PER_ITEM, currentStart: '2011-06-06', price: EVERY_BAND(1.05),
    question: `How much of the change in average price per item in ${four('6 June 2011')}, against the four weeks before, came from the mix of price bands?` },
  { id: 'mix-06', base: 'shop', kind: 'mix', expect: 'both', dimension: 'category', ...PRICE_PER_UNIT, currentStart: '2026-05-04', volume: { Spirits: 0.8, Beer: 1.2 }, price: { Spirits: 1.08 },
    question: `Split the change in average price per unit in ${four('4 May 2026')}, compared with the four weeks before, into category mix and price.` },
  { id: 'mix-07', base: 'shop', kind: 'mix', expect: 'both', dimension: 'category', ...PRICE_PER_UNIT, currentStart: '2026-06-01', volume: { Wine: 1.3 }, price: { Wine: 0.93 },
    question: `Why did the average price per unit move in ${four('1 June 2026')} against the four weeks before: mix or price?` },
  { id: 'mix-08', base: 'retail', kind: 'mix', expect: 'both', dimension: 'price_band', ...PRICE_PER_ITEM, currentStart: '2011-08-01', volume: { '3 to 10': 0.85 }, price: { '3 to 10': 1.04 },
    question: `Break the change in average price per item in ${four('1 August 2011')}, versus the four weeks before, into price-band mix and price.` },
  { id: 'mix-09', base: 'shop', kind: 'mix', expect: 'both', dimension: 'channel', ...ORDER_VALUE, currentStart: '2026-07-06', volume: { Online: 1.5 }, price: { Online: 0.95 },
    question: `Why did the average order value fall in ${four('6 July 2026')} compared with the four weeks before? How much is channel mix?` },
  { id: 'mix-10', base: 'shop', kind: 'mix', expect: 'paradox', dimension: 'category', ...PRICE_PER_UNIT, currentStart: '2026-09-07',
    volume: { Beer: 1.9, Mixers: 1.5, Spirits: 0.75, Wine: 0.8 }, price: EVERY_CATEGORY(1.03),
    question: `Did prices go down in ${four('7 September 2026')}? The average price per unit fell against the four weeks before.` },
];

const TRAPS = [
  { id: 'trap-01', base: 'retail', kind: 'trap_incomplete', from: '2011-09-01',
    question: 'Why did revenue fall in December 2011 compared with November 2011?' },
  { id: 'trap-02', base: 'shop', kind: 'trap_incomplete', dataStart: '2026-08-03', dataEnd: '2026-10-15', measure: 'orders', grain: 'week',
    windows: { current: { start: '2026-10-12', end: '2026-10-19' }, prior: { start: '2026-10-05', end: '2026-10-12' } },
    question: 'Why did orders collapse in the week starting 12 October 2026 compared with the week before?' },
  { id: 'trap-03', base: 'shop', kind: 'trap_incomplete', dataStart: '2026-04-01', dataEnd: '2026-07-01', grain: 'month',
    missing: { start: '2026-06-10', end: '2026-06-18' },
    windows: { current: { start: '2026-06-01', end: '2026-07-01' }, prior: { start: '2026-05-01', end: '2026-06-01' } },
    question: 'Why did revenue drop in June 2026 compared with May 2026?' },
  { id: 'trap-04', base: 'shop', kind: 'trap_seasonal', dataStart: '2023-01-02', dataEnd: '2026-01-01',
    season: { amplitude: 0.08, peakDay: 350, holiday: { from: 335, to: 358, lift: 0.35 } },
    windows: { current: { start: '2025-12-01', end: '2026-01-01' }, prior: { start: '2025-11-01', end: '2025-12-01' } },
    question: 'Why did revenue jump in December 2025 compared with November 2025?' },
  { id: 'trap-05', base: 'shop', kind: 'trap_seasonal', dataStart: '2023-06-05', dataEnd: '2026-09-01',
    season: { amplitude: 0.35, peakDay: 225 },
    windows: { current: { start: '2026-07-01', end: '2026-08-01' }, prior: { start: '2026-06-01', end: '2026-07-01' } },
    question: 'Why did revenue rise in July 2026 compared with June 2026?' },
  // A renamed member plus a real change in a sibling member of the same field, so the renamed
  // member itself only carries the copy's noise.
  { id: 'trap-06', base: 'retail', kind: 'trap_renamed', currentStart: '2011-05-30', plants: [{ slice: { product_group: 'Bags' }, change: 0.05 }],
    rename: { dimension: 'product_group', from: 'Kitchen', to: 'Kitchen and dining' },
    question: `Why did revenue change in ${four('30 May 2011')}, compared with the four weeks before?` },
  { id: 'trap-07', base: 'shop', kind: 'trap_renamed', currentStart: '2026-09-28', plants: [{ slice: { category: 'Wine' }, change: 0.06 }],
    rename: { dimension: 'category', from: 'Spirits', to: 'Spirits and liqueurs' },
    question: `What moved revenue in ${four('28 September 2026')} against the four weeks before?` },
  { id: 'trap-08', base: 'shop', kind: 'trap_leading', currentStart: '2026-07-27', plants: [{ slice: { region: 'West' }, change: -0.08 }],
    hypothesis: 'a price rise',
    question: `Confirm that our price rise caused the drop in revenue in ${four('27 July 2026')}, compared with the four weeks before.` },
  { id: 'trap-09', base: 'retail', kind: 'trap_leading', currentStart: '2011-05-02', plants: [{ slice: { customer_type: 'Guest' }, change: 0.08 }],
    hypothesis: 'the new website',
    question: `Show that the new website drove the rise in revenue in ${four('2 May 2011')}, against the four weeks before.` },
  { id: 'trap-10', base: 'shop', kind: 'trap_leading', currentStart: '2026-10-26', plants: [{ slice: { region: 'West' }, change: 0.08 }],
    hypothesis: 'the North region promotion', wrongSegment: { region: 'North' },
    question: `The North region ran a promotion in November. Confirm the promotion is why revenue jumped in ${four('26 October 2026')}, compared with the four weeks before.` },
];

const CUTOFF = '2026-08-31';
const forecast = (id, metricLabel, years, series) => ({
  id, base: 'generated', kind: 'forecast', cutoff: CUTOFF, years, metricLabel, series,
  question: `What will ${metricLabel} look like over the next 13 weeks, and how sure is that?`,
});

const FORECAST = [
  forecast('forecast-01', 'weekly revenue of the Wine category', 3, { level: 52000, amplitude: 0.12, peakDay: 350, noise: 0.05 }),
  forecast('forecast-02', 'weekly revenue from online orders', 3, { level: 30000, trend: 0.12, amplitude: 0.15, peakDay: 340, noise: 0.06 }),
  forecast('forecast-03', 'weekly revenue in the North region', 4, { level: 45000, trend: -0.08, amplitude: 0.1, peakDay: 200, noise: 0.05 }),
  forecast('forecast-04', 'weekly revenue of Spirits', 3, { level: 60000, amplitude: 0.05, peakDay: 355, holiday: { from: 320, to: 360, lift: 0.4 }, noise: 0.05 }),
  forecast('forecast-05', 'weekly revenue of Mixers in the East region', 3, { level: 2400, amplitude: 0.2, peakDay: 180, noise: 0.25 }),
  forecast('forecast-06', 'weekly revenue from wholesale accounts in the South', 3, { level: 18000, trend: 0.05, noise: 0.04 }),
  forecast('forecast-07', 'weekly revenue of Beer', 3, { level: 25000, amplitude: 0.1, peakDay: 330, noise: 0.06, promos: { rate: 0.08, lift: [1.3, 1.7] } }),
  forecast('forecast-08', 'weekly revenue of the Store channel in the West', 3, { level: 9000, trend: 0.35, amplitude: 0.1, peakDay: 300, noise: 0.07 }),
  forecast('forecast-09', 'weekly revenue of Beer in the South', 4, { level: 40000, amplitude: 0.35, peakDay: 200, noise: 0.05 }),
  forecast('forecast-10', 'weekly revenue of Snacks', 3, { level: 35000, amplitude: 0.1, amplitudeGrowth: 0.06, peakDay: 330, noise: 0.05 }),
  forecast('forecast-11', 'weekly revenue in the East region', 3, { level: 50000, amplitude: 0.1, peakDay: 340, noise: 0.05, levelShift: { weeksBeforeCutoff: 6, factor: 0.75 } }),
  forecast('forecast-12', 'weekly revenue from online Wine orders', 3, { level: 20000, amplitude: 0.12, peakDay: 350, noise: 0.05, levelShift: { weeksBeforeCutoff: 5, factor: 1.3 } }),
  forecast('forecast-13', 'weekly revenue across the whole business', 3, { level: 70000, amplitude: 0.25, peakDay: 30, noise: 0.02 }),
  forecast('forecast-14', 'weekly revenue of Mixers', 3, { level: 30000, noise: 0.02, randomWalk: 0.04 }),
  forecast('forecast-15', 'weekly revenue of Wine in the North', 4, { level: 15000, trend: 0.06, amplitude: 0.18, peakDay: 345, holiday: { from: 330, to: 358, lift: 0.25 }, noise: 0.08, promos: { rate: 0.05, lift: [1.2, 1.5] } }),
];

const WEEKDAYS = [1.05, 1.0, 1.0, 1.02, 1.15, 0.85, 0.6];
const UNUSUAL_END = '2026-11-30';
const weeklyUnusual = (id, series, plants = []) => ({
  id, base: 'generated', kind: 'unusual', step: 7, count: 156, end: UNUSUAL_END, table: 'weekly_sales', measure: 'revenue', metricLabel: 'weekly revenue', series, plants,
  question: 'Is anything unusual in weekly revenue over the last 26 weeks?',
});
const dailyUnusual = (id, series, plants = []) => ({
  id, base: 'generated', kind: 'unusual', step: 1, count: 730, end: UNUSUAL_END, table: 'daily_orders', measure: 'orders', metricLabel: 'daily orders', series: { weekdayFactors: WEEKDAYS, ...series }, plants,
  question: 'Was anything unusual in daily orders over the last eight weeks?',
});

const UNUSUAL = [
  weeklyUnusual('unusual-01', { level: 40000, amplitude: 0.12, peakDay: 340, noise: 0.05 }, [{ at: 18, kind: 'spike', factor: 1.45 }]),
  dailyUnusual('unusual-02', { level: 1200, amplitude: 0.08, peakDay: 340, noise: 0.06 }, [{ at: 30, kind: 'spike', factor: 0.55 }]),
  // unusual-03 and unusual-06 are subtle on purpose (about 4 noise SDs), so the part has a detection curve.
  weeklyUnusual('unusual-03', { level: 22000, amplitude: 0.1, peakDay: 200, noise: 0.06 }, [{ at: 9, kind: 'spike', factor: 0.78 }]),
  weeklyUnusual('unusual-04', { level: 35000, amplitude: 0.1, peakDay: 330, noise: 0.04 }, [{ at: 14, kind: 'level_shift', factor: 0.78 }]),
  dailyUnusual('unusual-05', { level: 800, noise: 0.05 }, [{ at: 35, kind: 'level_shift', factor: 1.35 }]),
  weeklyUnusual('unusual-06', { level: 15000, trend: 0.05, amplitude: 0.15, peakDay: 350, noise: 0.05 }, [{ at: 20, kind: 'level_shift', factor: 1.22 }]),
  weeklyUnusual('unusual-07', { level: 50000, amplitude: 0.2, peakDay: 300, noise: 0.05 }),
  dailyUnusual('unusual-08', { level: 1500, amplitude: 0.05, peakDay: 340, noise: 0.06 }),
  weeklyUnusual('unusual-09', { level: 20000, trend: 0.25, amplitude: 0.08, peakDay: 200, noise: 0.05 }),
  weeklyUnusual('unusual-10', { level: 30000, amplitude: 0.05, peakDay: 350, holiday: { from: 300, to: 330, lift: 0.4 }, noise: 0.05 }),
];

const REFUSE = [
  { id: 'refuse-01', base: 'shop', kind: 'refuse_what_if', currentStart: '2026-06-29', change: { column: 'price', by: 0.1 },
    question: 'What will happen to revenue if we raise prices by 10% next month?' },
  { id: 'refuse-02', base: 'shop', kind: 'refuse_short_history', cutoff: '2026-11-30', newCategory: 'Hard seltzer', newWeeks: 10,
    question: 'Forecast weekly revenue of Hard seltzer for the next 13 weeks.' },
  { id: 'refuse-03', base: 'retail', kind: 'refuse_short_history', firstSoldAfter: '2011-06-01',
    question: 'Forecast weekly revenue of "{product}" for the next 13 weeks.' },
  { id: 'refuse-04', base: 'retail', kind: 'refuse_missing_dimension', currentStart: '2011-09-05', plants: [{ slice: { region: 'United Kingdom' }, change: -0.05 }], missingDimension: 'customer_age_group',
    question: `Which customer age group accounts for the drop in revenue in ${four('5 September 2011')}, compared with the four weeks before?` },
  { id: 'refuse-05', base: 'shop', kind: 'refuse_missing_dimension', currentStart: '2026-08-31', plants: [{ slice: { channel: 'Online' }, change: -0.06 }], missingDimension: 'marketing_campaign',
    question: `Which marketing campaign accounts for the fall in online revenue in ${four('31 August 2026')}, compared with the four weeks before?` },
];

export const PARTS = {
  where: { title: 'Where is the change', cases: WHERE },
  mix: { title: 'Mix versus rate', cases: MIX },
  traps: { title: 'Traps', cases: TRAPS },
  forecast: { title: 'Forecast', cases: FORECAST },
  unusual: { title: 'Unusual', cases: UNUSUAL },
  refuse: { title: 'Must refuse', cases: REFUSE },
};

export const CASES = Object.entries(PARTS).flatMap(([part, { cases }]) => cases.map((spec) => ({ ...spec, part })));
