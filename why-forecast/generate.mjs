#!/usr/bin/env node
// Build every case: its data (CSV and a DuckDB file), the question a system sees, and
// the gold answer the scorer reads. Output goes to work/why-forecast/cases/<id>/.
//
//   node why-forecast/generate.mjs                 # all 80 cases, checked against cases.lock.json
//   node why-forecast/generate.mjs --only where-01,mix-10
//   node why-forecast/generate.mjs --variant private-2026-12   # fresh numbers, same recipes (for leak-free private runs)
//   node why-forecast/generate.mjs --update-lock   # rewrite cases.lock.json and cases/questions.json after a deliberate change
//   node why-forecast/generate.mjs --no-db         # CSV and JSON only (no duckdb program needed)
//
// Each case folder holds question.json (all a system under test may read), gold.json
// (for the scorer only), one CSV per table and data.duckdb.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { CASES } from './cases/catalog.mjs';
import { toCsv } from './lib/csv.mjs';
import { duckdbExec, duckdbVersion, ident, literal } from './lib/duckdb.mjs';
import { buildCase, GENERATOR_VERSION } from './lib/recipes.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
export const REPO_ROOT = resolve(HERE, '..');
export const DEFAULT_OUT = join(REPO_ROOT, 'work', 'why-forecast');
export const RETAIL_PATH = join(REPO_ROOT, 'data', 'why-forecast', 'bases', 'online_retail.csv');
const LOCK_PATH = join(HERE, 'cases.lock.json');
const QUESTIONS_PATH = join(HERE, 'cases', 'questions.json');
const DEFAULT_VARIANT = 'v1';

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const json = (value) => `${JSON.stringify(value, null, 2)}\n`;

function parseArgs(argv) {
  const args = { only: null, variant: DEFAULT_VARIANT, out: DEFAULT_OUT, db: true, updateLock: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--only') args.only = new Set(argv[++i].split(',').map((id) => id.trim()));
    else if (arg === '--variant') args.variant = argv[++i];
    else if (arg === '--out') args.out = resolve(argv[++i]);
    else if (arg === '--no-db') args.db = false;
    else if (arg === '--update-lock') args.updateLock = true;
    else throw new Error(`unknown argument ${arg}`);
  }
  return args;
}

/** The gold file's content and the hashes the lock file records for one built case. */
export function caseFiles(spec, built, variant) {
  const gold = { id: spec.id, part: spec.part, kind: spec.kind, base: spec.base, attempt: built.attempt, variant, ...built.gold };
  const goldText = json(gold);
  const dataHash = createHash('sha256');
  const csv = built.tables.map((table) => {
    const text = toCsv(table.columns, table.rows);
    dataHash.update(`${table.name}\n${text}`);
    return { name: table.name, text };
  });
  return { goldText, csv, hashes: { attempt: built.attempt, data_sha256: dataHash.digest('hex'), gold_sha256: sha256(goldText) } };
}

/** What a system under test may read: the question, the structured plan, and the tables' shapes. */
function questionFile(spec, built) {
  return {
    id: spec.id,
    part: spec.part,
    question: built.question,
    reading_test: Boolean(built.readingTest),
    plan: built.plan,
    database: 'data.duckdb',
    tables: built.tables.map((table) => ({
      name: table.name,
      csv: `${table.name}.csv`,
      columns: table.columns.map((name) => ({ name, type: table.types[name] })),
      row_count: table.rows.length,
    })),
  };
}

function writeDatabase(folder, tables) {
  const path = join(folder, 'data.duckdb');
  rmSync(path, { force: true });
  const statements = tables.map((table) => {
    const columns = table.columns.map((name) => `${ident(name)} ${table.types[name]}`).join(', ');
    return `CREATE TABLE ${ident(table.name)} (${columns}); COPY ${ident(table.name)} FROM ${literal(join(folder, `${table.name}.csv`))} (HEADER);`;
  });
  duckdbExec(path, statements.join('\n'));
}

export function generate(options = {}) {
  const args = { only: null, variant: DEFAULT_VARIANT, out: DEFAULT_OUT, db: true, updateLock: false, quiet: false, ...options };
  const cases = CASES.filter((spec) => !args.only || args.only.has(spec.id));
  if (args.only && cases.length !== args.only.size) throw new Error(`unknown case id in --only: ${[...args.only].filter((id) => !CASES.some((spec) => spec.id === id)).join(', ')}`);
  if (args.db && !duckdbVersion()) throw new Error('the duckdb program was not found (set DUCKDB_BIN, or pass --no-db)');
  const needsRetail = cases.some((spec) => spec.base === 'retail');
  if (needsRetail && !existsSync(RETAIL_PATH)) throw new Error(`${RETAIL_PATH} is missing: run bash why-forecast/scripts/download.sh first (or --only generated cases)`);
  const context = { variant: args.variant, retailPath: RETAIL_PATH };
  const manifest = { generator_version: GENERATOR_VERSION, variant: args.variant, bases: {}, cases: {} };
  if (needsRetail) manifest.bases.online_retail_csv_sha256 = sha256(readFileSync(RETAIL_PATH));
  const questions = [];
  for (const spec of cases) {
    const started = Date.now();
    const built = buildCase(spec, context);
    const folder = join(args.out, 'cases', spec.id);
    rmSync(folder, { recursive: true, force: true });
    mkdirSync(folder, { recursive: true });
    const question = questionFile(spec, built);
    const { goldText, csv, hashes } = caseFiles(spec, built, args.variant);
    for (const { name, text } of csv) writeFileSync(join(folder, `${name}.csv`), text);
    writeFileSync(join(folder, 'question.json'), json(question));
    writeFileSync(join(folder, 'gold.json'), goldText);
    if (args.db) writeDatabase(folder, built.tables);
    manifest.cases[spec.id] = hashes;
    questions.push({ id: spec.id, part: spec.part, kind: spec.kind, base: spec.base, question: question.question, reading_test: question.reading_test, plan: question.plan, tables: question.tables.map(({ name, columns, row_count }) => ({ name, columns, row_count })) });
    if (!args.quiet) console.log(`${spec.id.padEnd(12)} ${spec.kind.padEnd(26)} attempt ${built.attempt}  ${question.tables.map((table) => `${table.name}: ${table.row_count} rows`).join(', ')}  ${Date.now() - started} ms`);
  }
  writeFileSync(join(args.out, 'manifest.json'), json(manifest));
  return { manifest, questions, args };
}

function compareWithLock(manifest) {
  if (!existsSync(LOCK_PATH)) return { missing: true, mismatches: [] };
  const lock = JSON.parse(readFileSync(LOCK_PATH, 'utf-8'));
  const mismatches = [];
  if (lock.generator_version !== manifest.generator_version) mismatches.push(`generator version ${manifest.generator_version} (lock has ${lock.generator_version})`);
  for (const [key, value] of Object.entries(manifest.bases)) if (lock.bases?.[key] && lock.bases[key] !== value) mismatches.push(`base ${key} differs from the lock`);
  for (const [id, entry] of Object.entries(manifest.cases)) {
    const locked = lock.cases?.[id];
    if (!locked) { mismatches.push(`${id} is not in the lock`); continue; }
    if (locked.data_sha256 !== entry.data_sha256) mismatches.push(`${id}: data differs from the lock`);
    if (locked.gold_sha256 !== entry.gold_sha256) mismatches.push(`${id}: gold differs from the lock`);
  }
  return { missing: false, mismatches };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const args = parseArgs(process.argv.slice(2));
  const { manifest, questions } = generate(args);
  console.log(`\n${Object.keys(manifest.cases).length} cases in ${join(args.out, 'cases')}`);
  if (args.variant !== DEFAULT_VARIANT) {
    console.log(`Variant "${args.variant}": fresh numbers, not comparable with the lock.`);
  } else if (args.updateLock) {
    if (args.only) throw new Error('--update-lock needs every case (drop --only)');
    writeFileSync(LOCK_PATH, json(manifest));
    writeFileSync(QUESTIONS_PATH, json(questions));
    console.log(`Wrote ${LOCK_PATH} and ${QUESTIONS_PATH}`);
  } else {
    const { missing, mismatches } = compareWithLock(manifest);
    if (missing) console.log('No cases.lock.json yet; run with --update-lock to create it.');
    else if (mismatches.length) {
      console.error(`Not the locked benchmark (${mismatches.length}):\n${mismatches.slice(0, 20).join('\n')}`);
      process.exit(1);
    } else console.log('Every case matches cases.lock.json.');
  }
}
