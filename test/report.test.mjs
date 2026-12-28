import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadRows, median, render, summarize, validate } from '../scripts/report.mjs';

const sha = 'b'.repeat(40);
const locks = { csv: { hash: '01', packages: 5 }, g2: { hash: '02', packages: 86 } };
// Deliberately synthetic times. No generated test data is used in results/.
function sample() {
  return Array.from({ length: 12 }, (_, i) => {
    const fixture = i < 6 ? 'csv' : 'g2', pair = i % 6 + 1;
    const start = 1000000000;
    const tree = 'a'.repeat(64);
    return {
      sha, node: 'v22', npm: '10', cores: 2, runner: 'Linux/X64', image: 'test', imageVersion: 'v1',
      fixture, pair, order: pair % 2 ? 'cold-first' : 'warm-first', exactHit: true,
      key: `npm-51-1-${fixture}-${sha}`, run: '51', attempt: '1',
      lockHash: locks[fixture].hash, packages: locks[fixture].packages,
      restoreStartNs: String(start), restoreEndNs: String(start + 300000000), restoreNs: 300000000,
      warm: { ciNs: 200000000, started: new Date(1500).toISOString(), tree },
      cold: { ciNs: (i < 6 ? 400 : 800) * 1e6, started: new Date(pair % 2 ? 0 : 2000).toISOString(), tree },
    };
  });
}

test('count restore time even when the warm ci is faster', () => {
  const data = validate(sample().reverse(), locks);
  assert.deepEqual(summarize(data).map(s => [s.slower, s.medianDelta]), [[6, 100000000], [0, -300000000]]);
  const csv = render(data)['pairs.csv'].trim().split('\n');
  assert.equal(csv.length, 13);
  assert.equal(csv[1], 'csv,1,cold-first,300000000,200000000,400000000,500000000,100000000');
});

test('only count a reversal when a faster install becomes strictly slower with restore', () => {
  const data = sample();
  // With a 200 ms warm install and a 300 ms restore, only 201 and 499 reverse.
  // The 200 ms install tie and 500 ms total tie must both be excluded.
  [199, 200, 201, 499, 500, 501].forEach((ms, i) => { data[i].cold.ciNs = ms * 1e6; });
  const [a, b] = summarize(validate(data, locks));
  assert.deepEqual([a.fasterInstall, a.reversals, a.slower, a.minDelta], [4, 2, 4, -1e6]);
  assert.deepEqual([b.fasterInstall, b.reversals, b.slower, b.minDelta], [6, 0, 0, -300e6]);
});

test('reproduce the headline and smallest differences from the archived trials', () => {
  const rows = loadRows(fileURLToPath(new URL('../results/', import.meta.url)));
  assert.deepEqual(summarize(rows).map(r => [r.name, r.fasterInstall, r.reversals, r.slower, r.minDelta]),
    [['csv', 5, 5, 6, 188053588], ['g2', 6, 6, 6, 241475376]]);
});

test('use paired differences, including ties, before taking the median', () => {
  assert.equal(median([4, 0, 3, 9]), 3.5);
  const data = sample();
  for (let i = 0; i < 6; i++) {
    data[i].warm.ciNs = [200, 200, 200, 700, 700, 700][i] * 1e6;
    data[i].cold.ciNs = [500, 400, 400, 900, 900, 100][i] * 1e6;
  }
  const s = summarize(validate(data, locks))[0];
  assert.equal(s.medianDelta, 100e6);
  assert.equal(s.slower, 5);
});

for (const [name, change] of Object.entries({
  incomplete: r => r.pop(),
  duplicate: r => r[1] = r[0],
  missed: r => r[0].exactHit = false,
  wrongKey: r => r[0].key += '-fallback',
  differentLock: r => r[0].lockHash = 'x',
  mixedImage: r => r[0].imageVersion = 'v2',
  mixedRun: r => r[0].attempt = '2',
  differentFiles: r => r[0].warm.tree = 'b'.repeat(64),
  invalidTime: r => r[0].cold.ciNs = -1,
  changedClock: r => r[0].restoreNs += 1,
  wrongOrder: r => r[0].order = 'warm-first',
  wrongTimestamp: r => r[0].cold.started = r[1].cold.started,
})) {
  test('reject ' + name, () => {
    const data = sample();
    change(data);
    assert.throws(() => validate(data, locks));
  });
}
