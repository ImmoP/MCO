import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const PAID = new Set(Object.keys(RATE));
// Free-window masking: at a call whose predecessor is > 300 s old, the provider cache has lapsed,
// so a rewrite costs no invalidation. Measure the opportunity there.
const evs = [];
let boundaries = 0, coldBoundaries = 0;
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    for (let k = 1; k < calls.length; k++) {
      const m = calls[k], prev = calls[k - 1];
      if (!PAID.has(m.prov + '/' + m.model)) continue;
      const gap = (Date.parse(m.ts) - Date.parse(prev.ts)) / 1000;
      if (!(gap > 300)) continue;
      boundaries++;
      const b = m.inp + m.cr;
      if (m.cr > 0.1 * b) continue;   // not actually cold
      coldBoundaries++;
    }
  }
}
console.log('paid call boundaries with >300s idle:', boundaries, 'of which actually cold (cacheRead<10%):', coldBoundaries);
// how many paid calls happen after such a gap and what their prompt is
let n = 0, promptSum = 0, costSum = 0;
for (const s of C) {
  const calls = s.msgs.filter((m) => m.k === 'a');
  for (let k = 1; k < calls.length; k++) {
    const m = calls[k], prev = calls[k - 1];
    if (!PAID.has(m.prov + '/' + m.model)) continue;
    const gap = (Date.parse(m.ts) - Date.parse(prev.ts)) / 1000;
    if (gap > 300 && m.cr > 0.1 * (m.inp + m.cr)) { /* warmed back */ }
    if (gap > 300) { n++; promptSum += m.inp + m.cr; costSum += m.cost; }
  }
}
console.log(`paid calls after >300s idle: ${n}  mean prompt ${(promptSum / Math.max(1, n)).toFixed(0)}  cost $${costSum.toFixed(2)}`);
// Distribution of gaps across all paid calls
const gaps = [];
for (const s of C) { const calls = s.msgs.filter((m) => m.k === 'a'); for (let k = 1; k < calls.length; k++) { const a = calls[k], p = calls[k - 1]; if (!PAID.has(a.prov + '/' + a.model)) continue; gaps.push((Date.parse(a.ts) - Date.parse(p.ts)) / 1000); } }
gaps.sort((a, b) => a - b);
const q = (p) => gaps[Math.floor(gaps.length * p)];
console.log(`paid gap p50 ${q(0.5).toFixed(1)}s p90 ${q(0.9).toFixed(0)}s p99 ${q(0.99).toFixed(0)}s max ${gaps[gaps.length - 1].toFixed(0)}s  >300s: ${gaps.filter((g) => g > 300).length}/${gaps.length}`);
