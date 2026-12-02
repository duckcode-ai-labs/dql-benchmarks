// The paid arm's tool loop, driven by a scripted fake model: no network, no cost.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { answerWithModel, systemPrompt } from '../runners/model-sql.mjs';

const input = { id: 'where-x', database: '/nonexistent.duckdb', question: { question: 'Why did revenue fall?', tables: [{ name: 'sales', row_count: 3, columns: [{ name: 'region', type: 'VARCHAR' }] }] } };
const reply = (content, stop_reason = 'tool_use') => ({ content, stop_reason, usage: { input_tokens: 10, output_tokens: 5 } });
const submit = (id, fields) => reply([{ type: 'tool_use', id, name: 'submit_answer', input: fields }]);

test('a malformed answer is sent back once with the reasons, and the corrected one is kept', async () => {
  const sent = [];
  const script = [
    submit('t1', { trust_label: 'ai_generated', label_line: 'certified_breakdown', sentence: 'x', flags: [] }),
    submit('t2', { trust_label: 'ai_generated', label_line: 'exact_breakdown', sentence: 'West accounts for 95%.', flags: [], total_change: -10, segments: [{ slice: { region: 'West' }, change: -9.5, share: 95 }] }),
  ];
  const call = async ({ messages }) => { sent.push(structuredClone(messages)); return script.shift(); };
  const result = await answerWithModel(input, { call });
  assert.equal(result.label_line, 'exact_breakdown');
  assert.equal(result.meta.shape_retries, 1);
  assert.equal(result.meta.usage.input_tokens, 20);
  const feedback = sent[1].at(-1).content[0];
  assert.equal(feedback.is_error, true);
  assert.match(feedback.content, /label_line must be one of/);
});

test('a refusal ends the run as an empty answer, recorded in meta', async () => {
  const result = await answerWithModel(input, { call: async () => ({ content: [], stop_reason: 'refusal', stop_details: { type: 'refusal', category: null }, usage: {} }) });
  assert.equal(result.trust_label, null);
  assert.ok(result.meta.refusal);
});

test('the system prompt lists every label line and flag, and nothing about scoring', () => {
  const prompt = systemPrompt();
  for (const id of ['exact_breakdown', 'forecast_backtested', 'baseline_forecast', 'spread_out', 'recent_break']) assert.match(prompt, new RegExp(id));
  assert.doesNotMatch(prompt, /gold|score|within 2 points/i);
});
