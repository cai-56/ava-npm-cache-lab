import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { resolve, join } from 'node:path';
import { AVA } from '@antv/ava';
import { loadRows, render, summarize } from '../scripts/report.mjs';

const dir = resolve(process.argv[2] ?? 'results');
const rows = loadRows(dir);
const path = join(dir, 'pairs.csv');
assert.equal(readFileSync(path, 'utf8'), render(rows)['pairs.csv'], 'CSV does not match raw pairs');
const expected = summarize(rows).map(s => ({
  fixture: s.name, n: s.n, distinct_pairs: s.n, verified: s.n,
  install_faster: s.fasterInstall, reversals: s.reversals, slower: s.slower, min_ns: s.minDelta,
  median_ns: s.medianDelta, cold_first_ns: s.coldFirst, warm_first_ns: s.warmFirst,
}));
const ava = new AVA({ engine: { type: 'duckdb' }, llm: { model: 'unused' } });
try {
  await ava.source({ type: 'csv-file', options: { path } });
  const result = await ava.query(readFileSync(new URL('check.sql', import.meta.url), 'utf8'));
  assert(!result.truncated);
  const actual = result.data.map(row => Object.fromEntries(Object.entries(row)
    .map(([k, v]) => [k, typeof v === 'bigint' ? Number(v) : v])));
  assert.deepEqual(actual, expected);
  console.log('AVA / DuckDB agrees with all raw pairs');
  const count = col => actual.reduce((n, row) => n + row[col], 0);
  console.log(`共 ${count('n')} 对，单看安装更快 ${count('install_faster')} 对，其中加上恢复后反而更慢 ${count('reversals')} 对。合计 ${count('slower')} 对缓存更慢。`);
  console.table(actual);
} finally {
  await ava.dispose();
}
