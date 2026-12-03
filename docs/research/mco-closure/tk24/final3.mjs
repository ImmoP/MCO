import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const B = {};
for (const s of C) for (const m of s.msgs) { if (m.k !== 'a') continue;
  const r = m.prov + '/' + m.model; const a = B[r] ??= { calls: 0, prompt: 0, out: 0, cost: 0 };
  a.calls++; a.prompt += m.inp + m.cr; a.out += m.out; a.cost += m.cost; }
const evs = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    const ti = calls.findIndex((m) => m.inp + m.cr >= 100000);
    if (ti < 0) continue;
    const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
    if (!RATE[rk]) continue;
    const live = [];
    for (const m of seg) { if (m === m0) break;
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 }); }
    const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
    const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
    const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
    let acc = 0; const keep = new Set();
    for (let j = tIdx.length - 1; j >= 0; j--) { acc += live[tIdx[j]].chars * f; keep.add(tIdx[j]); if (acc >= 8000) break; }
    let cut = 0, first = null;
    for (const i of tIdx) { if (keep.has(i)) continue; const t = live[i].chars * f; if (t < MIN) continue; cut += t - PH; if (first === null) first = i; }
    if (cut <= 0) continue;
    let suffix = 0; for (let i = first; i < live.length; i++) suffix += live[i].chars * f;
    evs.push({ rk, cut, suffix, rest: calls.length - ti - 1 });
  }
}
console.log('=== token-volume vs money by route ===');
let TP = 0, TB = 0;
for (const [r, a] of Object.entries(B)) { TP += a.prompt; TB += a.cost; }
console.log(['route', 'calls', 'promptM', 'tokShare', 'billUSD', 'billShare'].join('\t'));
for (const [r, a] of Object.entries(B).sort((x, y) => y[1].prompt - x[1].prompt))
  console.log([r, a.calls, (a.prompt / 1e6).toFixed(0), (a.prompt / TP * 100).toFixed(1) + '%', a.cost.toFixed(2), (a.cost / TB * 100).toFixed(1) + '%'].join('\t'));
console.log('\n=== per-route net at cache-read multiplier k (route own input price) ===');
console.log(['route', 'k=2%', 'k=10%', 'k=50%', 'k=100%'].join('\t'));
for (const r of Object.keys(RATE)) {
  const es = evs.filter((e) => e.rk === r);
  const row = [2, 10, 50, 100].map((k) => {
    const crP = RATE[r].in * k / 100;
    let g = 0, l = 0;
    for (const e of es) { g += e.cut * e.rest * crP / G; l += e.suffix * Math.max(0, RATE[r].in - crP) / G; }
    const base = (B[r].prompt * crP + B[r].out * RATE[r].out) / G;
    return `${(g - l >= 0 ? '+' : '')}$${(g - l).toFixed(3)} (${((g - l) / base * 100).toFixed(1)}%)`;
  });
  console.log([r].concat(row).join('\t'));
}
console.log('\n=== best-case targeting ===');
const mm = evs.filter((e) => e.rk.includes('minimax'));
let g = 0, l = 0; for (const e of mm) { g += e.cut * e.rest * 0.015 / G; l += e.suffix * 0.135 / G; }
console.log(`minimax-only net $${(g - l).toFixed(3)} = ${((g - l) / 14.56 * 100).toFixed(2)}% of the total $14.56 bill`);
console.log(`deepseek-only net $${(evs.filter(e=>e.rk.includes('deepseek')).reduce((a,e)=>a+e.cut*e.rest*0.003/G-e.suffix*0.147/G,0)).toFixed(3)}`);
