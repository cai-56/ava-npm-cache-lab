import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { cpSync, existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, resolve } from 'node:path';

const { FIXTURE: fixture, PAIR, CACHE_KEY: key, GITHUB_SHA: sha } = process.env;
assert(['csv', 'g2'].includes(fixture));
const src = join('fixtures', fixture);
const base = resolve('.bench');
const pair = Number(PAIR);
const lock = readFileSync(join(src, 'package-lock.json'));
const lockHash = createHash('sha256').update(lock).digest('hex');
const read = name => readFileSync(join(base, name), 'utf8').trim();
const save = (name, data) => writeFileSync(name, JSON.stringify(data, null, 2) + '\n', { flag: 'wx' });
const args = ['ci', '--ignore-scripts', '--no-audit', '--no-fund', '--prefer-offline', '--registry=https://registry.npmjs.org'];

function bytes(path) {
  if (!existsSync(path)) return 0;
  const stat = statSync(path);
  return stat.isDirectory() ? readdirSync(path).reduce((n, f) => n + bytes(join(path, f)), 0) : stat.size;
}

// Include relative paths, content and symlink targets, excluding timestamps and absolute roots.
function treeHash(root) {
  const digest = createHash('sha256');
  function visit(relative) {
    const path = join(root, relative);
    const stat = lstatSync(path);
    if (stat.isDirectory()) {
      for (const name of readdirSync(path).sort()) visit(join(relative, name));
    } else {
      digest.update(relative + '\0');
      if (stat.isSymbolicLink()) digest.update('link:' + readlinkSync(path));
      else digest.update(createHash('sha256').update(readFileSync(path)).digest());
      digest.update('\0');
    }
  }
  visit('');
  return digest.digest('hex');
}

function install(side) {
  const cwd = join(base, side);
  const cache = join(base, side === 'cold' ? 'cold-cache' : 'warm-cache');
  mkdirSync(cwd, { recursive: false });
  for (const f of ['package.json', 'package-lock.json']) cpSync(join(src, f), join(cwd, f));
  if (side === 'warm') {
    assert.equal(process.env.EXACT_HIT, 'true', 'Only exact cache hits count');
    assert.equal(process.env.MATCHED_KEY, key);
    assert(existsSync(join(cache, '_cacache', 'content-v2')), 'Missing cached tarballs');
  } else {
    // The cold path cannot reuse the runner's npm cache or the restore directory.
    mkdirSync(cache, { recursive: false });
    assert.deepEqual(readdirSync(cache), []);
  }
  const started = new Date().toISOString();
  const start = process.hrtime.bigint();
  execFileSync('npm', [...args, '--cache', cache], { cwd, stdio: 'inherit', timeout: 180_000 });
  const ciNs = Number(process.hrtime.bigint() - start);
  const tree = treeHash(join(cwd, 'node_modules'));
  const result = { started, ciNs, tree };
  console.log({ fixture, side, ...result });
  save(join(base, side + '.json'), result);
}

function finish() {
  const warm = JSON.parse(read('warm.json'));
  const cold = JSON.parse(read('cold.json'));
  const start = BigInt(read('start'));
  const end = BigInt(read('end'));
  const order = pair % 2 ? 'cold-first' : 'warm-first';
  assert.equal(warm.tree, cold.tree, 'Installed trees differ');
  const hitAt = BigInt(Date.parse(warm.started)) * 1_000_000n;
  const coldAt = BigInt(Date.parse(cold.started)) * 1_000_000n;
  assert(start < end && end <= hitAt);
  assert(pair % 2 ? coldAt < start : coldAt > hitAt, 'Incorrect order');
  const record = {
    fixture, pair, order, sha, key, lockHash, exactHit: true,
    run: process.env.GITHUB_RUN_ID, attempt: process.env.GITHUB_RUN_ATTEMPT,
    runner: process.env.RUNNER_OS + '/' + process.env.RUNNER_ARCH,
    image: process.env.ImageOS, imageVersion: process.env.ImageVersion,
    cores: availableParallelism(), node: process.version,
    npm: execFileSync('npm', ['--version'], { encoding: 'utf8' }).trim(),
    packages: Object.keys(JSON.parse(lock).packages).length - 1,
    restoreStartNs: String(start), restoreEndNs: String(end), restoreNs: Number(end - start),
    warm, cold,
  };
  save(`pair-${fixture}-${pair}.json`, record);
  console.log(JSON.stringify(record));
}

switch (process.argv[2]) {
  case 'seed': {
    mkdirSync(base);
    install('seed');
    const size = bytes(join(base, 'warm-cache', '_cacache', 'content-v2'));
    assert(size > 0);
    console.log({ fixture, lockHash, contentBytes: size });
    break;
  }
  case 'init':
    assert(Number.isInteger(pair) && pair >= 1 && pair <= 6);
    mkdirSync(base);
    break;
  case 'warm': case 'cold':
    install(process.argv[2]);
    break;
  case 'finish':
    finish();
    break;
  default:
    throw new Error('Expected seed, init, cold, warm or finish');
}
