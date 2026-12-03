import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
// Prefix reuse: cacheRead at call k vs total prompt at call k-1 (same session, same epoch).
const bins = {};
const per = {};
for (const s of C) {
  let prev = null;
  for (const m of s.msgs) {
    if (m.k !== 'a') continue;
    const t = m.inp + m.cr;
    if (prev && prev.epoch === m.epoch && prev.t > 2000) {
      const ratio = m.cr / prev.t;
      const k = m.prov + '/' + m.model;
      const a = per[k] ??= { n: 0, full: 0, r: [], missTok: 0, promptTok: 0 };
      a.n++; a.r.push(ratio); a.promptTok += t; a.missTok += Math.max(0, prev.t - m.cr);
      if (ratio >= 0.995) a.full++;
    }
    prev = { t, epoch: m.epoch };
  }
}
for (const [k, a] of Object.entries(per)) {
  if (a.n < 50) continue;
  const r = a.r.slice().sort((x, y) => x - y);
  const q = (p) => r[Math.floor(r.length * p)].toFixed(3);
  console.log(k.padEnd(44), 'n', a.n, 'p10', q(0.1), 'p50', q(0.5), 'p90', q(0.9),
    'fullReuse%', (a.full / a.n * 100).toFixed(1),
    'uncached%ofPrompt', (a.missTok / a.promptTok * 100).toFixed(2));
}
