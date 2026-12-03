import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 } };
const PAID = Object.keys(RATE);
const trig = 100000, K = 8000;

function events() {
  const evs = [];
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const calls = seg.filter((m) => m.k === 'a');
      const ti = calls.findIndex((m) => m.inp + m.cr >= trig);
      if (ti < 0) continue;
      const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
      if (!RATE[rk]) continue;
      const live = [];
      for (const m of seg) { if (m === m0) break;
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
      }
      const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
      const tk = (p) => p.chars * f;
      const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
      let acc = 0; const keep = new Set();
      for (let j = tIdx.length - 1; j >= 0; j--) { acc += tk(live[tIdx[j]]); keep.add(tIdx[j]); if (acc >= K) break; }
      let cut = 0, first = null;
      for (const i of tIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue; cut += t - PH; if (first === null) first = i; }
      if (cut <= 0) continue;
      let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
      evs.push({ rk, cut, suffix, rest: calls.length - ti - 1 });
    }
  }
  return evs;
}
const evs = events();
const baseCost = (() => { let c = 0; for (const s of C) for (const m of s.msgs) if (m.k === 'a' && RATE[m.prov + '/' + m.model]) c += m.cost; return c; })();
const basePrompt = (() => { let p = 0; for (const s of C) for (const m of s.msgs) if (m.k === 'a' && RATE[m.prov + '/' + m.model]) p += m.inp + m.cr; return p; })();
console.log(`events ${evs.length}, baseline paid cost $${baseCost.toFixed(2)}, paid prompt ${(basePrompt / 1e6).toFixed(0)}M`);
console.log('\ncacheRead price as % of input | gainUSDb | lossUSDb | netUSDb | net% of bill');
for (const mult of [2, 10, 50, 100]) {
  let g = 0, l = 0;
  for (const e of evs) {
    const k = RATE[e.rk];
    // scale the observed cache-read price relative to that route's own input price
    const obsMult = k.cr / k.in;              // 2% for deepseek, 10% for minimax
    const crP = k.in * (mult / 100);
    g += (e.cut * e.rest * crP) / G;
    l += (e.suffix * Math.max(0, k.in - crP)) / G;
  }
  console.log(`${String(mult).padStart(3)}% | +${g.toFixed(3)} | -${l.toFixed(3)} | ${(g - l >= 0 ? '+' : '')}${(g - l).toFixed(3)} | ${((g - l) / baseCost * 100).toFixed(1)}%`);
}
// token volume
let gainTok = 0, lossTok = 0;
for (const e of evs) { gainTok += e.cut * e.rest; lossTok += e.suffix; }
console.log(`\ntoken volume: gain ${(gainTok / 1e6).toFixed(0)}M  loss ${(lossTok / 1e6).toFixed(0)}M  net ${((gainTok - lossTok) / 1e6).toFixed(0)}M = ${((gainTok - lossTok) / basePrompt * 100).toFixed(1)}% of paid prompt`);
// break-even remaining calls at observed prices
const be = evs.map((e) => { const k = RATE[e.rk]; return (e.suffix * (k.in - k.cr)) / (e.cut * k.cr); }).sort((a, b) => a - b);
const q = (p) => be[Math.floor(be.length * p)];
console.log(`break-even remaining calls: p10 ${q(0.1).toFixed(1)} p50 ${q(0.5).toFixed(1)} p90 ${q(0.9).toFixed(1)}`);
console.log(`actual remaining calls: p10 ${evs.map((e) => e.rest).sort((a, b) => a - b)[Math.floor(evs.length * 0.1)]} p50 ${evs.map((e) => e.rest).sort((a, b) => a - b)[Math.floor(evs.length * 0.5)]} p90 ${evs.map((e) => e.rest).sort((a, b) => a - b)[Math.floor(evs.length * 0.9)]}`);
