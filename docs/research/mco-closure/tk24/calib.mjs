import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
// Regress (prompt - nonMsg) on cumulative chars of message content, first epoch only, no compaction.
const pts = {};
for (const s of C) {
  if (s.comps.length) continue;
  let cum = 0;
  for (const m of s.msgs) {
    if (m.k === 'u') { cum += m.chars; continue; }
    const y = (m.inp + m.cr) - m.nonMsg;
    (pts[m.prov + '/' + m.model] ??= []).push([cum, y]);
    cum += m.txt + m.think + m.calls.reduce((a, c) => a + (c.chars || 0), 0);
  }
}
for (const [k, p] of Object.entries(pts)) {
  if (p.length < 30) continue;
  const n = p.length; const sx = p.reduce((a, [x]) => a + x, 0), sy = p.reduce((a, [, y]) => a + y, 0);
  const sxx = p.reduce((a, [x]) => a + x * x, 0), sxy = p.reduce((a, [x, y]) => a + x * y, 0);
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx);
  const a = (sy - b * sx) / n;
  console.log(k, 'n', n, 'slope tok/B', (1 / b).toFixed(3), 'intercept', a.toFixed(0));
}
