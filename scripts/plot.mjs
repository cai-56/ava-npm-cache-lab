import assert from 'node:assert/strict';
import { readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { loadRows } from './report.mjs';

const dir = process.argv[2] ?? 'results';
const rows = loadRows(dir);
const start = r => (r.warm.ciNs - r.cold.ciNs) / 1e6;
const end = r => r.delta / 1e6;
const span = Math.max(1, ...rows.map(start).map(Math.abs), ...rows.map(end).map(Math.abs));
const step = Math.ceil(span / 4 / 50) * 50;
const x = value => (596 + 393 * value / (4 * step)).toFixed(1);
const sign = ms => (ms > 0 ? '+' : '') + Math.round(ms);
const svg = [
  '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1140 722" role="img" aria-labelledby="title desc">',
  '<title id="title">恢复缓存前后的耗时差，单位毫秒</title>',
  '<desc id="desc">每行对应一对实测，蓝色圆点只计安装，橙色方块加上恢复时间。零线右侧表示比空缓存慢。</desc>',
  '<rect width="1140" height="722" rx="14" fill="#f8fafc"/>',
  '<g font-family="Inter, system-ui, sans-serif" fill="#142f42">',
  '<text x="32" y="51" font-size="30" font-weight="700">把恢复缓存的时间算进去</text>',
  '<text x="32" y="85" font-size="19">与同一台 runner 上的空缓存安装相比，耗时相差多少毫秒？</text>',
  '<circle cx="699" cy="49" r="7" fill="#007481"/><text x="715" y="56" font-size="18">只计安装</text>',
  '<rect x="853" y="42" width="14" height="14" fill="#bd4d1b"/><text x="879" y="56" font-size="18">恢复 + 安装</text>',
  '<rect x="24" y="147" width="1092" height="250" rx="8" fill="white"/>',
  '<rect x="24" y="411" width="1092" height="250" rx="8" fill="white"/>',
  '<g font-size="16" fill="#4b6474" text-anchor="middle">',
];
for (let i = -4; i <= 4; i++) {
  const p = x(i * step);
  svg.push(`<path d="M${p} 147V661" stroke="${i ? '#dee6eb' : '#4d6576'}" stroke-width="${i ? 1 : 2}"/>`);
  svg.push(`<text x="${p}" y="132">${sign(i * step)}</text>`);
}
svg.push('</g><g font-variant-numeric="tabular-nums" font-size="17">');
rows.forEach((r, i) => {
  const cy = 172 + i * 40 + (i >= 6 ? 24 : 0);
  const a = x(start(r)), b = x(end(r));
  const label = (r.fixture === 'csv' ? 'd3-dsv' : 'G2') + '  /  ' + r.pair;
  svg.push(`<text x="40" y="${cy + 6}" font-weight="600">${label}</text>`);
  svg.push(`<path d="M${a} ${cy}H${b}" stroke="#a3b4c1" stroke-width="3"/>`);
  svg.push(`<circle cx="${a}" cy="${cy}" r="6" fill="#007481"/><rect x="${+b - 6}" y="${cy - 6}" width="12" height="12" fill="#bd4d1b"/>`);
  svg.push(`<text x="${+a - 12}" y="${cy + 6}" text-anchor="end" fill="#006873">${sign(start(r))}</text>`);
  svg.push(`<text x="${+b + 12}" y="${cy + 6}" fill="#a03d15" font-weight="600">${sign(end(r))}</text>`);
});
svg.push('</g><text x="32" y="698" font-size="16" fill="#425d6f">负值表示省时，正值表示更慢。奇数对先跑空缓存，偶数对先跑命中。图中数值四舍五入到毫秒。</text>', '</g></svg>', '');
const file = join(dir, 'pairs.svg');
if (process.argv.includes('--check')) assert.equal(readFileSync(file, 'utf8'), svg.join('\n'));
else writeFileSync(file, svg.join('\n'));
