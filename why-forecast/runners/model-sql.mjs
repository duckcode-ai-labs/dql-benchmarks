// Arm "model-sql": the same AI model on its own, with read-only SQL access to the case's
// DuckDB file. It reads the question itself (no plan), may run up to 25 queries, and ends
// by calling submit_answer with the result fields. It is told the label words and flags
// (the output vocabulary both arms share), not how the benchmark scores them.
//
// This arm makes paid model calls, so run.mjs refuses it without --allow-paid. It has
// NOT been run. To run it:
//
//   ANTHROPIC_API_KEY=... node why-forecast/run.mjs --arm model-sql --allow-paid --model <model id> [--effort high]
//
// For the comparison in the proposal, set --model to the model ZLens uses in the Snowflake
// app, so the only difference between the arms is ZLens. The Messages API is called with
// plain fetch, as insurance/baseline-agent.mjs does (this repository has no npm
// dependencies). A Snowflake Cortex route (the same model through SNOWFLAKE.CORTEX) would
// sit beside callAnthropic below; it is not written.
//
// No server-side model fallback is used: a refusal ends the run as a failed answer and is
// recorded, because an answer from a different model would not belong to this arm.
import { duckdbQuery } from '../lib/duckdb.mjs';
import { FLAGS, LABEL_LINES, TRUST_LABELS } from '../lib/labels.mjs';
import { validateResult, RESULT_SCHEMA_ID } from '../lib/result-shape.mjs';

export const LIMITS = { maxTurns: 30, maxQueries: 25, maxRowsShown: 200, maxShapeRetries: 2 };
const DEFAULT_MODEL = 'claude-opus-5-5';

export function systemPrompt() {
  const lines = Object.entries(LABEL_LINES).map(([id, line]) => `- ${id} ("${line.words}")${line.sentence ? `: always add the sentence "${line.sentence}"` : ''}`);
  const flags = Object.entries(FLAGS).map(([id, meaning]) => `- ${id}: ${meaning}`);
  return [
    'You are a data analyst answering one business question from a DuckDB database you can query with run_sql (read-only, DuckDB SQL).',
    'Work out the answer from the data, then call submit_answer once with your answer. Every number you give must come from a query you ran.',
    '',
    `trust_label says who vouches for the number: one of ${TRUST_LABELS.join(', ')}. Use not_in_data when the data cannot answer the question.`,
    'label_line says what the answer proves; use null when none applies:',
    ...lines,
    '',
    'flags name what you noticed (use only these ids):',
    ...flags,
    '',
    'submit_answer fields:',
    '- sentence: your answer in plain words, as you would show it to the person who asked.',
    '- total_change: for a change between two periods, the later period minus the earlier one.',
    '- segments: the parts that account for the change, most important first; slice is {column: value} using the table\'s column names (two columns for a combination), change is that part\'s change, share is change / total_change × 100.',
    '- breakdowns: optional, a full breakdown of the change by one column: {dimension, parts: [{value, change}]}.',
    '- split: for a ratio, {mix_share, rate_share} in percent of the change (optional interaction_share and convention: prior_rate_mix, current_rate_mix or midpoint).',
    '- forecast: {level (percent, 80 by default), points: [{period (YYYY-MM-DD, the period\'s first day), value, low, high}]} with one point per future period asked for.',
    '- unusual: [{period (YYYY-MM-DD), kind (spike or level_shift)}] for values that are out of line; an empty list when nothing is.',
    '- flags: a list of ids from above.',
  ].join('\n');
}

const TOOLS = [
  {
    name: 'run_sql',
    description: `Run one read-only DuckDB SELECT against the case database. Returns up to ${LIMITS.maxRowsShown} rows as JSON.`,
    input_schema: { type: 'object', properties: { sql: { type: 'string', description: 'One SELECT or WITH statement.' } }, required: ['sql'], additionalProperties: false },
  },
  {
    name: 'submit_answer',
    description: 'Submit the final answer. Call it once, at the end.',
    input_schema: {
      type: 'object',
      properties: {
        trust_label: { type: ['string', 'null'], enum: [...TRUST_LABELS, null] },
        label_line: { type: ['string', 'null'], enum: [...Object.keys(LABEL_LINES), null] },
        sentence: { type: 'string' },
        total_change: { type: ['number', 'null'] },
        segments: { type: 'array', items: { type: 'object' } },
        breakdowns: { type: 'array', items: { type: 'object' } },
        split: { type: ['object', 'null'] },
        forecast: { type: ['object', 'null'] },
        unusual: { type: 'array', items: { type: 'object' } },
        flags: { type: 'array', items: { type: 'string', enum: Object.keys(FLAGS) } },
      },
      required: ['trust_label', 'label_line', 'sentence', 'flags'],
    },
  },
];

function questionText(input) {
  const tables = input.question.tables.map((table) => `${table.name}(${table.columns.map((column) => `${column.name} ${column.type}`).join(', ')}) — ${table.row_count} rows`);
  return `Tables:\n${tables.join('\n')}\n\nQuestion: ${input.question.question}`;
}

/** One Messages API call. `fetchImpl` is injectable so the loop can be tested without a network call. */
export async function callAnthropic({ model, effort, messages, fetchImpl = fetch }) {
  const response = await fetchImpl(`${process.env.ANTHROPIC_BASE_URL ?? 'https://api.anthropic.com'}/v1/messages`, {
    method: 'POST',
    headers: { 'x-api-key': process.env.ANTHROPIC_API_KEY ?? '', 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({
      model,
      max_tokens: 16000,
      system: systemPrompt(),
      tools: TOOLS,
      tool_choice: { type: 'auto' },
      ...(effort ? { output_config: { effort } } : {}),
      messages,
    }),
  });
  if (!response.ok) throw new Error(`Messages API ${response.status}: ${(await response.text()).slice(0, 300)}`);
  return response.json();
}

/** The tool loop for one case and one run. */
export async function answerWithModel(input, { model = DEFAULT_MODEL, effort = 'high', call = callAnthropic, fetchImpl } = {}) {
  const messages = [{ role: 'user', content: questionText(input) }];
  const usage = { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0 };
  let queries = 0;
  let shapeRetries = 0;
  for (let turn = 0; turn < LIMITS.maxTurns; turn++) {
    const reply = await call({ model, effort, messages, ...(fetchImpl ? { fetchImpl } : {}) });
    for (const key of Object.keys(usage)) usage[key] += reply.usage?.[key] ?? 0;
    const meta = { model, effort, turns: turn + 1, queries, usage, stop_reason: reply.stop_reason };
    if (reply.stop_reason === 'refusal') return { trust_label: null, label_line: null, sentence: '', flags: [], meta: { ...meta, refusal: reply.stop_details ?? true } };
    // Thinking and tool-use blocks go back unchanged, as the API requires.
    messages.push({ role: 'assistant', content: reply.content });
    const calls = reply.content.filter((block) => block.type === 'tool_use');
    if (calls.length === 0) {
      if (reply.stop_reason === 'max_tokens') return { trust_label: null, label_line: null, sentence: '', flags: [], meta: { ...meta, error: 'ran out of output tokens' } };
      messages.push({ role: 'user', content: 'Call submit_answer with your answer.' });
      continue;
    }
    const results = [];
    for (const block of calls) {
      if (block.name === 'submit_answer') {
        const candidate = { schema: RESULT_SCHEMA_ID, case_id: input.id, arm: 'model-sql', run: 1, ...block.input };
        const errors = validateResult(candidate);
        if (errors.length && shapeRetries < LIMITS.maxShapeRetries) {
          shapeRetries += 1;
          results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `The answer does not fit the format: ${errors.join('; ')}. Call submit_answer again.` });
          continue;
        }
        const { schema: _schema, case_id: _case, arm: _arm, run: _run, ...fields } = candidate;
        return { ...fields, meta: { ...meta, shape_retries: shapeRetries } };
      }
      if (block.name === 'run_sql') {
        queries += 1;
        if (queries > LIMITS.maxQueries) {
          results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `Query budget of ${LIMITS.maxQueries} used up; call submit_answer now.` });
          continue;
        }
        try {
          const rows = duckdbQuery(input.database, String(block.input?.sql ?? ''));
          results.push({ type: 'tool_result', tool_use_id: block.id, content: JSON.stringify({ row_count: rows.length, rows: rows.slice(0, LIMITS.maxRowsShown) }) });
        } catch (error) {
          results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: String(error.stderr ?? error.message).slice(0, 2000) });
        }
        continue;
      }
      results.push({ type: 'tool_result', tool_use_id: block.id, is_error: true, content: `Unknown tool ${block.name}.` });
    }
    // Every tool result of one assistant turn goes back in a single user message.
    messages.push({ role: 'user', content: results });
  }
  return { trust_label: null, label_line: null, sentence: '', flags: [], meta: { model, error: `no answer in ${LIMITS.maxTurns} turns`, queries, usage } };
}

export default {
  name: 'model-sql',
  description: 'The same AI model alone, with read-only SQL on the case database',
  readsQuestion: true,
  writesLabels: true,
  spends: 'makes paid model calls (one conversation per case per run)',
  async setup({ args }) {
    if (!process.env.ANTHROPIC_API_KEY) throw new Error('Set ANTHROPIC_API_KEY to run the model-sql arm');
    return { model: args.model ?? DEFAULT_MODEL, effort: args.effort ?? 'high' };
  },
  async answer(input, { context }) {
    return answerWithModel(input, { model: context.model, effort: context.effort });
  },
};
