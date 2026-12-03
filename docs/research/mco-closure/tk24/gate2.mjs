import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const trig = 100000, K = 8000;
// Full ledger at observed prices, with re-fetch penalty modelled per event.
const evs = [];
let nCalls = 0, promptTot = 0, costTot = 0, outTot = 0;
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    for (const m of calls) if (RATE[m.prov + '/' + m.model]) { nCalls++; promptTot += m.inp + m.cr; costTot += m.cost; outTot += m.out; }
    const ti = calls.findIndex((m) => m.inp + m.cr >= trig);
    if (ti < 0) continue;
    const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
    if (!RATE[rk]) continue;
    const live = [];
    for (const m of seg) { if (m === m0) break;
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, key: c.key });
    }
    const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
    const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
    const tk = (p) => p.chars * f;
    const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
    let acc = 0; const keep = new Set();
    for (let j = tIdx.length - 1; j >= 0; j--) { acc += tk(live[tIdx[j]]); keep.add(tIdx[j]); if (acc >= K) break; }
    let cut = 0, first = null; const masked = [];
    for (const i of tIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue; cut += t - PH; masked.push(live[i]); if (first === null) first = i; }
    if (cut <= 0) continue;
    let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
    evs.push({ rk, cut, suffix, rest: calls.length - ti - 1, base: b, masked });
  }
}
// re-fetch: p(touch) from measured exact-key 0.6%, same-path 3.1%. Cost of a wrong mask = one extra call
// (retrieve turn), mean $1.77m deepseek / $4.39m minimax.
const MARG = { 'ollama-cloud/deepseek-v4.1-flash': 0.001769, 'minimax/MiniMax-M3.1-Flash': 0.004387 };
let gainUsd = 0, lossUsd = 0, refetchUsd = 0, refetchN = 0;
for (const e of evs) {
  const cr = CR[e.rk];
  gainUsd += (e.cut * e.rest * cr) / G;
  lossUsd += (e.suffix * (RATE[e.rk].in - cr)) / G;
}
let gainTok = 0, lossTok = 0;
for (const e of evs) { gainTok += e.cut * e.rest; lossTok += e.suffix; }
console.log(`paid baseline: calls ${nCalls} prompt ${(promptTot / 1e6).toFixed(0)}M out ${(outTot / 1e6).toFixed(1)}M cost $${costTot.toFixed(2)}`);
console.log(`events ${evs.length} (of ${C.reduce((a, s) => a + s.comps.length, 0)} compactions, ${nCalls} paid calls)`);
console.log(`token volume: +${(gainTok / 1e6).toFixed(0)}M / -${(lossTok / 1e6).toFixed(0)}M = net ${((gainTok - lossTok) / promptTot * 100).toFixed(1)}% of paid prompt`);
console.log(`usd at observed rates: gain $${gainUsd.toFixed(3)} loss $${lossUsd.toFixed(3)} net $${(gainUsd - lossUsd).toFixed(3)} = ${((gainUsd - lossUsd) / costTot * 100).toFixed(1)}% of bill`);
// refetch sensitivity: assume every event where >=1 masked path is re-touched costs ONE extra call
let worst = 0;
for (const e of evs) {
  const later = new Set();
  worst += 0.031 * e.masked.length * MARG[e.rk];
}
console.log(`re-fetch exposure (3.1% path touch × mean marginal call): −$${worst.toFixed(3)}`);
console.log(`net after re-fetch: $${(gainUsd - lossUsd - worst).toFixed(3)} = ${((gainUsd - lossUsd - worst) / costTot * 100).toFixed(1)}%`);
console.log(`gate 5% of $${costTot.toFixed(2)} = $${(costTot * 0.05).toFixed(2)}  → ${(gainUsd - lossUsd - worst) >= costTot * 0.05 ? 'PASS' : 'FAIL'}`);
