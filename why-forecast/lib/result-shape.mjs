// The result file every arm writes: one JSON object per case per run. RESULT-SHAPE.md
// describes it in words and result.schema.json as a JSON Schema; this is the check the
// scorer runs. A result that fails it scores as a failed run, with the reasons listed.
import { FLAGS, LABEL_LINES, TRUST_LABELS } from './labels.mjs';

export const RESULT_SCHEMA_ID = 'why-forecast-result/1';
export const SPLIT_CONVENTIONS = ['prior_rate_mix', 'current_rate_mix', 'midpoint'];
export const UNUSUAL_KINDS = ['spike', 'level_shift'];

const isNumber = (value) => typeof value === 'number' && Number.isFinite(value);
const isDay = (value) => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(value);

function checkSlice(slice, where, errors) {
  if (!slice || typeof slice !== 'object' || Array.isArray(slice)) { errors.push(`${where}.slice must be an object of column: value`); return; }
  if (Object.keys(slice).length === 0) errors.push(`${where}.slice is empty`);
  for (const [key, value] of Object.entries(slice)) if (typeof value !== 'string' && typeof value !== 'number' && typeof value !== 'boolean') errors.push(`${where}.slice.${key} must be a string, number or boolean`);
}

/** Shape errors; an empty list means the result can be scored. */
export function validateResult(result) {
  const errors = [];
  if (!result || typeof result !== 'object' || Array.isArray(result)) return ['the result is not a JSON object'];
  if (result.schema !== RESULT_SCHEMA_ID) errors.push(`schema must be "${RESULT_SCHEMA_ID}"`);
  if (typeof result.case_id !== 'string' || !result.case_id) errors.push('case_id is required');
  if (typeof result.arm !== 'string' || !result.arm) errors.push('arm is required');
  if (!Number.isInteger(result.run) || result.run < 1) errors.push('run must be a whole number from 1');
  if (result.trust_label !== null && !TRUST_LABELS.includes(result.trust_label)) errors.push(`trust_label must be one of ${TRUST_LABELS.join(', ')} or null`);
  if (result.label_line !== null && result.label_line !== undefined && !(result.label_line in LABEL_LINES)) errors.push(`label_line must be one of ${Object.keys(LABEL_LINES).join(', ')} or null`);
  if (typeof result.sentence !== 'string') errors.push('sentence must be a string (empty when the arm writes none)');
  if (result.total_change !== undefined && result.total_change !== null && !isNumber(result.total_change)) errors.push('total_change must be a number or null');
  if (result.segments !== undefined && result.segments !== null) {
    if (!Array.isArray(result.segments)) errors.push('segments must be a list');
    else result.segments.forEach((segment, index) => {
      checkSlice(segment?.slice, `segments[${index}]`, errors);
      if (!isNumber(segment?.change)) errors.push(`segments[${index}].change must be a number`);
      if (segment?.share !== null && segment?.share !== undefined && !isNumber(segment.share)) errors.push(`segments[${index}].share must be a number (percent of the total change) or null`);
    });
  }
  if (result.breakdowns !== undefined && result.breakdowns !== null) {
    if (!Array.isArray(result.breakdowns)) errors.push('breakdowns must be a list');
    else result.breakdowns.forEach((breakdown, index) => {
      if (typeof breakdown?.dimension !== 'string') errors.push(`breakdowns[${index}].dimension must be a column name`);
      if (!Array.isArray(breakdown?.parts)) errors.push(`breakdowns[${index}].parts must be a list`);
      else breakdown.parts.forEach((part, partIndex) => { if (!isNumber(part?.change)) errors.push(`breakdowns[${index}].parts[${partIndex}].change must be a number`); });
    });
  }
  if (result.split !== undefined && result.split !== null) {
    const split = result.split;
    if (!isNumber(split.mix_share) || !isNumber(split.rate_share)) errors.push('split.mix_share and split.rate_share must be numbers (percent of the change)');
    if (split.interaction_share !== undefined && split.interaction_share !== null && !isNumber(split.interaction_share)) errors.push('split.interaction_share must be a number or null');
    if (split.convention !== undefined && split.convention !== null && !SPLIT_CONVENTIONS.includes(split.convention)) errors.push(`split.convention must be one of ${SPLIT_CONVENTIONS.join(', ')} or null`);
  }
  if (result.forecast !== undefined && result.forecast !== null) {
    const forecast = result.forecast;
    if (!isNumber(forecast.level)) errors.push('forecast.level must be the range level in percent (80 by default)');
    if (!Array.isArray(forecast.points) || forecast.points.length === 0) errors.push('forecast.points must be a non-empty list');
    else forecast.points.forEach((point, index) => {
      if (!isNumber(point?.value) || !isNumber(point?.low) || !isNumber(point?.high)) errors.push(`forecast.points[${index}] needs value, low and high`);
      else if (!(point.low <= point.value && point.value <= point.high)) errors.push(`forecast.points[${index}] must have low <= value <= high`);
      if (point?.period !== undefined && !isDay(point.period)) errors.push(`forecast.points[${index}].period must be YYYY-MM-DD`);
    });
  }
  if (result.unusual !== undefined && result.unusual !== null) {
    if (!Array.isArray(result.unusual)) errors.push('unusual must be a list');
    else result.unusual.forEach((point, index) => {
      if (!isDay(point?.period)) errors.push(`unusual[${index}].period must be YYYY-MM-DD (the period's first day)`);
      if (point?.kind !== undefined && point.kind !== null && !UNUSUAL_KINDS.includes(point.kind)) errors.push(`unusual[${index}].kind must be one of ${UNUSUAL_KINDS.join(', ')}`);
    });
  }
  if (!Array.isArray(result.flags)) errors.push('flags must be a list (empty when none)');
  else for (const flag of result.flags) if (!(flag in FLAGS)) errors.push(`unknown flag "${flag}" (known: ${Object.keys(FLAGS).join(', ')})`);
  return errors;
}
