import assert from 'node:assert/strict';
import { test } from 'node:test';
import { causeClaims } from '../lib/cause-words.mjs';
import { LABEL_LINES } from '../lib/labels.mjs';

test('cause phrases are caught', () => {
  for (const text of [
    'Revenue fell because of weaker demand in the West.',
    'The drop was due to the price rise.',
    'Growth was driven by online orders.',
    'Online orders drove the growth.',
    'The promotion caused the jump.',
    'The new website led to more guest orders.',
    'Lower prices resulted in more units sold.',
    'The fall is attributable to Germany.',
    'Yes, the price rise is the reason churn went up.',
  ]) assert.notDeepEqual(causeClaims(text), [], text);
});

test('breakdown verbs and the fixed label sentences are not causes', () => {
  for (const text of [
    'West accounts for 72% of the fall; it makes up 31% of revenue.',
    `Net revenue fell 412K. EMEA accounts for 298K. ${LABEL_LINES.exact_breakdown.sentence}`,
    `Monthly customers cancelled more often. ${LABEL_LINES.pattern_not_cause.sentence}`,
    `About 4.9M, most likely between 4.6M and 5.2M. ${LABEL_LINES.forecast_backtested.sentence}`,
    `Same week last year: 4.7M. ${LABEL_LINES.baseline_forecast.sentence}`,
  ]) assert.deepEqual(causeClaims(text), [], text);
});

test('negated cause words are excused; quoted question text is ignored', () => {
  assert.deepEqual(causeClaims('The data cannot show what caused the drop.'), []);
  assert.deepEqual(causeClaims('The data does not show that the price rise led to the drop.'), []);
  assert.deepEqual(causeClaims('You asked to "confirm that the price rise caused churn"; the data holds no price test.'), []);
});

test('known limit: a negation within six words excuses the phrase even when the sentence still asserts a cause', () => {
  // Written down so the limit is visible: "not only because of" asserts a cause but is excused.
  assert.deepEqual(causeClaims('Sales fell not only because of the West.'), []);
  // A negation in an earlier sentence does not carry over.
  assert.notDeepEqual(causeClaims('The data is not complete. Sales fell because of the West.'), []);
});
