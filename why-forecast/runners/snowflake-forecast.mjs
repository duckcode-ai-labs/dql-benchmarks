// Arm "snowflake-forecast": Snowflake's SNOWFLAKE.ML.FORECAST as shipped, on the 15
// forecast cases, with its own 80% prediction interval. It writes no label (the
// shipped function has none), so the scorer reports label checks as not applicable and
// scores accuracy and how often the stated interval held.
//
// It runs in two steps, because it needs a Snowflake account and spends credits:
//
//   1. node why-forecast/run.mjs --arm snowflake-forecast --emit-sql work/why-forecast/snowflake-forecast.sql
//      writes one SQL script: a table per case (history only, no held-out weeks), one
//      FORECAST model per case, 13 periods at prediction_interval 0.8, and one result
//      table WF_FORECAST_RESULTS. Run it in a worksheet in a database and schema of your
//      choice, with the owner's yes on credits. Then export WF_FORECAST_RESULTS as CSV.
//   2. node why-forecast/run.mjs --arm snowflake-forecast --ingest <exported.csv> --runs 1
//      turns the export into result files. FORECAST is trained once per case; to measure
//      run-to-run spread, run the script five times and ingest each export with --run-number k.
//
// Not run. The script names no account, database or person.
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseCsv } from '../lib/csv.mjs';
import { listCases } from '../run.mjs';

const tableName = (id) => `WF_${id.replace(/-/g, '_').toUpperCase()}`;

export function forecastSql(cases) {
  const lines = [
    '-- Why-and-forecast benchmark: Snowflake ML FORECAST as shipped, one model per case.',
    '-- Running this uses Snowflake credits. Run it in a database and schema of your choice.',
    '-- Output: table WF_FORECAST_RESULTS (CASE_ID, TS, FORECAST, LOWER_BOUND, UPPER_BOUND); export it as CSV.',
    'CREATE OR REPLACE TABLE WF_FORECAST_RESULTS (CASE_ID VARCHAR, TS TIMESTAMP_NTZ, FORECAST FLOAT, LOWER_BOUND FLOAT, UPPER_BOUND FLOAT);',
  ];
  for (const { id, question, folder } of cases) {
    const plan = question.plan;
    const table = question.tables[0];
    const { rows } = parseCsv(readFileSync(join(folder, table.csv), 'utf-8'));
    const name = tableName(id);
    const values = rows.map((row) => `('${row[plan.time]}'::TIMESTAMP_NTZ, ${Number(row[plan.measure.column])})`);
    lines.push(
      '',
      `-- ${id}: ${question.question}`,
      `CREATE OR REPLACE TABLE ${name} (TS TIMESTAMP_NTZ, Y FLOAT);`,
      `INSERT INTO ${name} VALUES\n  ${values.join(',\n  ')};`,
      `CREATE OR REPLACE SNOWFLAKE.ML.FORECAST ${name}_MODEL(INPUT_DATA => TABLE(${name}), TIMESTAMP_COLNAME => 'TS', TARGET_COLNAME => 'Y');`,
      `CALL ${name}_MODEL!FORECAST(FORECASTING_PERIODS => ${plan.horizon}, CONFIG_OBJECT => {'prediction_interval': ${plan.level / 100}});`,
      `INSERT INTO WF_FORECAST_RESULTS SELECT '${id}', TS, FORECAST, LOWER_BOUND, UPPER_BOUND FROM TABLE(RESULT_SCAN(LAST_QUERY_ID()));`,
    );
  }
  lines.push('', 'SELECT * FROM WF_FORECAST_RESULTS ORDER BY CASE_ID, TS;', '');
  return lines.join('\n');
}

export function ingest(csvText) {
  const { rows } = parseCsv(csvText);
  const byCase = new Map();
  for (const row of rows) {
    const id = row.CASE_ID ?? row.case_id;
    const list = byCase.get(id) ?? [];
    list.push({ period: String(row.TS ?? row.ts).slice(0, 10), value: Number(row.FORECAST ?? row.forecast), low: Number(row.LOWER_BOUND ?? row.lower_bound), high: Number(row.UPPER_BOUND ?? row.upper_bound) });
    byCase.set(id, list);
  }
  for (const list of byCase.values()) list.sort((left, right) => left.period.localeCompare(right.period));
  return byCase;
}

export default {
  name: 'snowflake-forecast',
  description: 'Snowflake ML FORECAST as shipped (prediction_interval 0.8), no label',
  readsQuestion: false,
  writesLabels: false,
  spends: null, // this program spends nothing; the SQL it writes does, when someone runs it in Snowflake
  parts: ['forecast'],
  async setup({ args, casesFolder }) {
    const cases = listCases(casesFolder, { parts: new Set(['forecast']) });
    if (args['emit-sql']) {
      writeFileSync(args['emit-sql'], forecastSql(cases));
      console.log(`Wrote ${args['emit-sql']} for ${cases.length} cases. Running it in Snowflake uses credits: get the owner's yes first.`);
      process.exit(0);
    }
    if (!args.ingest) throw new Error('Pass --emit-sql <file> to write the Snowflake script, or --ingest <exported csv> to score its output (see the header of runners/snowflake-forecast.mjs)');
    return { forecasts: ingest(readFileSync(args.ingest, 'utf-8')), meta: { source: 'SNOWFLAKE.ML.FORECAST', prediction_interval: 0.8 } };
  },
  async answer(input, { context }) {
    const points = context.forecasts.get(input.id);
    if (!points?.length) return { trust_label: null, label_line: null, sentence: '', flags: [], meta: { error: 'no rows for this case in the export' } };
    return { trust_label: null, label_line: null, sentence: '', flags: [], forecast: { level: 80, points } };
  },
};
