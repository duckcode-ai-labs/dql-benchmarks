// DuckDB through its command-line program, so the benchmark needs no npm package.
// Set DUCKDB_BIN to use a particular build; the default is `duckdb` on PATH.
import { execFileSync } from 'node:child_process';

export const duckdbBin = () => process.env.DUCKDB_BIN || 'duckdb';

export function duckdbVersion() {
  try {
    return execFileSync(duckdbBin(), ['--version'], { encoding: 'utf-8' }).trim();
  } catch {
    return null;
  }
}

/** Run statements that change a database (building it). */
export function duckdbExec(database, sql) {
  execFileSync(duckdbBin(), [database, '-c', sql], { encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
}

/**
 * One read-only SELECT; rows come back as objects. File access from SQL is switched off,
 * so a query can read only the tables already in the database.
 */
export function duckdbQuery(database, sql) {
  const statement = `SET enable_external_access = false; ${sql}`;
  const out = execFileSync(duckdbBin(), ['-readonly', '-json', database, '-c', statement], {
    encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024,
  }).trim();
  if (!out) return [];
  // The CLI prints one JSON array per statement that returns rows; the SET returns none.
  // An empty result prints as "[{]", which is not JSON.
  const arrays = out.split(/\n(?=\[)/);
  const last = arrays[arrays.length - 1].trim();
  return last === '[{]' ? [] : JSON.parse(last);
}

/** Several read-only SELECTs in one call; returns one row list per statement, in order. */
export function duckdbQueries(database, statements) {
  if (!statements.length) return [];
  const sql = `SET enable_external_access = false; ${statements.map((statement) => `${statement.trim().replace(/;$/, '')};`).join('\n')}`;
  const out = execFileSync(duckdbBin(), ['-readonly', '-json', database, '-c', sql], {
    encoding: 'utf-8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024,
  }).trim();
  // Each statement prints one array whose first line starts with "["; rows follow one per line.
  const arrays = out ? out.split(/\n(?=\[)/).map((text) => text.trim()) : [];
  if (arrays.length !== statements.length) throw new Error(`expected ${statements.length} results from duckdb, got ${arrays.length}`);
  return arrays.map((text) => (text === '[{]' ? [] : JSON.parse(text)));
}

/** Quote an identifier. */
export const ident = (name) => `"${String(name).replace(/"/g, '""')}"`;
/** Quote a string literal. */
export const literal = (value) => `'${String(value).replace(/'/g, "''")}'`;
