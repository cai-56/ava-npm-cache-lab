import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

export const fixtures = ['csv', 'g2'];
const ms = ns => (ns / 1e6).toFixed(3);
const orderOf = pair => pair % 2 ? 'cold-first' : 'warm-first';
const slow = d => d.delta > 0;
export function median(values) {
  assert(values.length, 'No observations');
  const s = [...values].sort((a, b) => a - b);
  return (s[Math.floor((s.length - 1) / 2)] + s[Math.floor(s.length / 2)]) / 2;
}

export function validate(records, locks) {
  assert.equal(records.length, 12, 'Expected exactly 12 pairs');
  const [ref] = records;
  assert.match(ref.sha, /^[a-f0-9]{40}$/);
  for (const val of [ref.run, ref.attempt]) assert.match(val, /^[1-9][0-9]*$/);
  const fields = ['sha', 'run', 'attempt', 'runner', 'image', 'imageVersion', 'cores', 'node', 'npm'];
  const seen = new Set();
  const trees = new Map();
  return records.map(row => {
    const { fixture, pair, run, attempt, sha, order, cold, warm, restoreNs } = row;
    assert(fixtures.includes(fixture) && Number.isInteger(pair) && pair >= 1 && pair <= 6);
    assert(!seen.has(fixture + pair), 'Duplicate pair');
    seen.add(fixture + pair);
    for (const k of fields) {
      assert(row[k] && row[k] === ref[k], 'Missing or mixed ' + k);
    }
    assert.equal(order, orderOf(pair), 'Unbalanced trial order');
    assert.equal(row.lockHash, locks[fixture].hash, 'Lockfile changed');
    assert.equal(row.packages, locks[fixture].packages);
    assert.equal(row.exactHit, true, 'Cache miss');
    assert.equal(row.key, `npm-${run}-${attempt}-${fixture}-${sha}`);
    assert.equal(cold.tree, warm.tree, 'Different installed files');
    assert.match(cold.tree, /^[a-f0-9]{64}$/);
    if (trees.has(fixture)) assert.equal(cold.tree, trees.get(fixture), 'Tree changed between pairs');
    trees.set(fixture, cold.tree);
    for (const n of [cold.ciNs, warm.ciNs, restoreNs]) assert(Number.isSafeInteger(n) && n > 0, 'Invalid timing');
    const start = BigInt(row.restoreStartNs), end = BigInt(row.restoreEndNs);
    assert.equal(end - start, BigInt(restoreNs), 'Incorrect restore duration');
    const at = x => BigInt(Date.parse(x.started)) * 1_000_000n;
    assert(end <= at(warm), 'Warm install preceded restore');
    assert(pair % 2 ? at(cold) < start : at(cold) > at(warm), 'Incorrect timestamps');
    const total = restoreNs + warm.ciNs;
    return { ...row, total, delta: total - cold.ciNs };
  }).sort((a, b) => a.fixture.localeCompare(b.fixture) || a.pair - b.pair);
}

export function summarize(rows) {
  return fixtures.map(name => {
    const group = rows.filter(row => row.fixture === name);
    const fasterInstall = group.filter(r => r.warm.ciNs < r.cold.ciNs);
    const byOrder = order => median(group.filter(r => r.order === order).map(r => r.delta));
    return {
      name, n: group.length, slower: group.filter(slow).length,
      fasterInstall: fasterInstall.length, reversals: fasterInstall.filter(slow).length,
      minDelta: Math.min(...group.map(r => r.delta)),
      medianDelta: median(group.map(r => r.delta)),
      coldFirst: byOrder('cold-first'), warmFirst: byOrder('warm-first'),
    };
  });
}

export function loadRows(dir) {
  const locks = Object.fromEntries(fixtures.map(name => {
    const buf = readFileSync(new URL(`../fixtures/${name}/package-lock.json`, import.meta.url));
    return [name, { hash: createHash('sha256').update(buf).digest('hex'), packages: Object.keys(JSON.parse(buf).packages).length - 1 }];
  }));
  const raw = join(dir, 'raw');
  const records = readdirSync(raw).filter(f => f.endsWith('.json')).map(f => {
    const record = JSON.parse(readFileSync(join(raw, f), 'utf8'));
    assert.equal(f, `pair-${record.fixture}-${record.pair}.json`);
    return record;
  });
  return validate(records, locks);
}

export function render(rows) {
  // Keep integer nanoseconds in the CSV. Only round when displaying the report.
  const csv = ['fixture,pair_id,install_order,restore_ns,warm_ci_ns,cold_ci_ns,warm_total_ns,delta_ns'];
  const table = [
    '## 恢复缓存到底省了多少时间？', '',
    '单位为毫秒。差值 = 恢复 + 命中后安装 − 空缓存安装。正值表示缓存更慢。', '',
    '| 锁文件 | 对数 | 缓存更慢 | 差值中位数 | 先跑空缓存 | 先跑命中 |',
    '|---|---:|---:|---:|---:|---:|',
  ];
  for (const s of summarize(rows)) {
    table.push(`| ${s.name} | ${s.n} | ${s.slower} | ${ms(s.medianDelta)} | ${ms(s.coldFirst)} | ${ms(s.warmFirst)} |`);
  }
  table.push('', '后两列为按先后顺序分组的配对差值中位数。', '',
    '| 锁文件 | 对号 | 先跑 | 恢复 | 命中后安装 | 两项合计 | 空缓存安装 | 差值 |',
    '|---|---:|---|---:|---:|---:|---:|---:|');
  for (const r of rows) {
    const { fixture, pair, order, restoreNs, warm, cold, total, delta } = r;
    csv.push([fixture, pair, order, restoreNs, warm.ciNs, cold.ciNs, total, delta].join(','));
    table.push(`| ${fixture} | ${pair} | ${pair % 2 ? '空缓存' : '命中'} | ${[restoreNs, warm.ciNs, total, cold.ciNs, delta].map(ms).join(' | ')} |`);
  }
  const r = rows[0];
  table.push('', `Node ${r.node} · npm ${r.npm} · ${r.image} ${r.imageVersion} · ${r.runner} · ${r.cores} CPU`,
    '', `提交 ` + r.sha + ` · 运行 ${r.run} · 第 ${r.attempt} 次尝试`, '');
  return { 'pairs.csv': csv.join('\n') + '\n', 'summary.md': table.join('\n') };
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const dir = process.argv[2] ?? 'results';
  const files = render(loadRows(dir));
  for (const [name, text] of Object.entries(files)) {
    const dest = join(dir, name);
    if (process.argv.includes('--check')) assert.equal(readFileSync(dest, 'utf8'), text, name + ' differs');
    else writeFileSync(dest, text);
  }
  console.log(files['summary.md']);
}
