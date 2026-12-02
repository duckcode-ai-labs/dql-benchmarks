#!/usr/bin/env node
// Run one arm over the built cases and write one result file per case per run.
//
//   node why-forecast/run.mjs --arm zlens-engine            # 5 runs of every case
//   node why-forecast/run.mjs --arm model-sql --only where-01 --runs 1 --allow-paid
//   node why-forecast/run.mjs --arm snowflake-forecast --emit-sql out.sql   (see runners/README.md)
//
// Results go to work/why-forecast/results/<arm>-<UTC time>/<case>/run-<k>.json unless
// --out is given. Then: node why-forecast/score.mjs --results <that folder>.
// An arm that spends money (a paid model, Snowflake credits) refuses to start without
// --allow-paid; the default for every arm is to spend nothing.
import { mkdirSync, readFileSync, readdirSync, existsSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { forPublic } from '../lib/public.mjs';
import { RESULT_SCHEMA_ID, validateResult } from './lib/result-shape.mjs';

const HERE = resolve(fileURLToPath(import.meta.url), '..');
const DEFAULT_CASES = resolve(HERE, '..', 'work', 'why-forecast', 'cases');
export const ARMS = ['zlens-engine', 'model-sql', 'snowflake-forecast', 'seasonal-baseline'];

function parseArgs(argv) {
  const args = { arm: null, runs: 5, only: null, parts: null, cases: DEFAULT_CASES, out: null, allowPaid: false, extra: {} };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--arm') args.arm = argv[++i];
    else if (arg === '--runs') args.runs = Number(argv[++i]);
    else if (arg === '--only') args.only = new Set(argv[++i].split(','));
    else if (arg === '--parts') args.parts = new Set(argv[++i].split(','));
    else if (arg === '--cases') args.cases = resolve(argv[++i]);
    else if (arg === '--out') args.out = resolve(argv[++i]);
    else if (arg === '--allow-paid') args.allowPaid = true;
    else if (arg.startsWith('--')) args.extra[arg.slice(2)] = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : true;
    else throw new Error(`unknown argument ${arg}`);
  }
  if (!ARMS.includes(args.arm)) throw new Error(`--arm must be one of ${ARMS.join(', ')}`);
  return args;
}

export async function loadRunner(arm) {
  const module = await import(pathToFileURL(join(HERE, 'runners', `${arm}.mjs`)).href);
  const runner = module.default;
  for (const field of ['name', 'readsQuestion', 'writesLabels', 'spends', 'answer']) if (!(field in runner)) throw new Error(`runner ${arm} lacks ${field}`);
  return runner;
}

export function listCases(folder, { only, parts } = {}) {
  if (!existsSync(folder)) throw new Error(`${folder} is missing: run node why-forecast/generate.mjs first`);
  return readdirSync(folder).sort()
    .filter((id) => existsSync(join(folder, id, 'question.json')))
    .map((id) => ({ id, folder: join(folder, id), question: JSON.parse(readFileSync(join(folder, id, 'question.json'), 'utf-8')) }))
    .filter((entry) => (!only || only.has(entry.id)) && (!parts || parts.has(entry.question.part)));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const runner = await loadRunner(args.arm);
  if (runner.spends && !args.allowPaid) {
    console.error(`The ${runner.name} arm ${runner.spends}. It will not start without --allow-paid.`);
    process.exit(2);
  }
  const cases = listCases(args.cases, args).filter((entry) => (runner.includes ? runner.includes(entry.question) : !runner.parts || runner.parts.includes(entry.question.part)));
  const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
  const out = args.out ?? resolve(HERE, '..', 'work', 'why-forecast', 'results', `${args.arm}-${stamp}`);
  const context = runner.setup ? await runner.setup({ args: args.extra, casesFolder: args.cases }) : {};
  let invalid = 0;
  for (const entry of cases) {
    // The question a runner sees never includes the gold answer: gold.json is not passed.
    const input = { id: entry.id, question: entry.question, database: join(entry.folder, entry.question.database), folder: entry.folder };
    for (let run = 1; run <= args.runs; run++) {
      const started = Date.now();
      let fields;
      try {
        fields = await runner.answer(input, { run, context });
      } catch (error) {
        fields = { trust_label: null, label_line: null, sentence: '', flags: [], meta: { error: error instanceof Error ? error.message : String(error) } };
      }
      const result = {
        schema: RESULT_SCHEMA_ID, case_id: entry.id, arm: runner.name, run,
        ...fields,
        meta: { ...(fields.meta ?? {}), reads_question: runner.readsQuestion, writes_labels: runner.writesLabels, seconds: (Date.now() - started) / 1000, ...(context.meta ?? {}) },
      };
      const errors = validateResult(result);
      if (errors.length) { invalid += 1; result.meta.shape_errors = errors; }
      mkdirSync(join(out, entry.id), { recursive: true });
      writeFileSync(join(out, entry.id, `run-${run}.json`), forPublic(`${JSON.stringify(result, null, 2)}\n`));
    }
    process.stdout.write(`${entry.id} `);
  }
  console.log(`\n${cases.length} cases × ${args.runs} runs written to ${out}${invalid ? ` (${invalid} results fail the shape check)` : ''}`);
  console.log(`Score: node why-forecast/score.mjs --results ${out}`);
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
