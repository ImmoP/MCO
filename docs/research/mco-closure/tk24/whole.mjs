import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
// Full corpus bill, including unpriced manifest route valued at the SAME observed $/Mtok rates?
// No: manifest is subscription (cost 0). Report both "billed" and "all tokens" denominators.
let allPrompt = 0, allOut = 0, allCalls = 0, paidPrompt = 0, paidCost = 0, paidOut = 0, paidCalls = 0;
for (const s of C) for (const m of s.msgs) {
  if (m.k !== 'a') continue;
  allPrompt += m.inp + m.cr; allOut += m.out; allCalls++;
  if (RATE[m.prov + '/' + m.model]) { paidPrompt += m.inp + m.cr; paidOut += m.out; paidCost += m.cost; paidCalls++; }
}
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
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
    const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
    const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
    const tk = (p) => p.chars * f;
    const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
    let acc = 0; const keep = new Set();
    for (let j = tIdx.length - 1; j >= 0; j--) { acc += tk(live[tIdx[j]]); keep.add(tIdx[j]); if (acc >= 8000) break; }
    let cut = 0, first = null;
    for (const i of tIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue; cut += t - PH; if (first === null) first = i; }
    if (cut <= 0) continue;
    let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
    evs.push({ rk, cut, suffix, rest: calls.length - ti - 1 });
  }
}
let g = 0, l = 0, gt = 0, lt = 0;
for (const e of evs) { g += (e.cut * e.rest * CR[e.rk]) / G; l += (e.suffix * (RATE[e.rk].in - CR[e.rk])) / G; gt += e.cut * e.rest; lt += e.suffix; }
console.log(`all-token denominator: prompt ${(allPrompt / 1e6).toFixed(0)}M calls ${allCalls}`);
console.log(`paid denominator: prompt ${(paidPrompt / 1e6).toFixed(0)}M calls ${paidCalls} bill $${paidCost.toFixed(2)}`);
console.log(`policy token volume: net ${((gt - lt) / 1e6).toFixed(0)}M = ${((gt - lt) / allPrompt * 100).toFixed(1)}% of ALL provider tokens, ${((gt - lt) / paidPrompt * 100).toFixed(1)}% of paid prompt`);
console.log(`usd: net $${(g - l).toFixed(3)} = ${((g - l) / paidCost * 100).toFixed(2)}% of bill`);
console.log(`token-volume gate 5% of ALL: ${((gt - lt) / allPrompt * 100) >= 5 ? 'PASS' : 'FAIL'}`);
