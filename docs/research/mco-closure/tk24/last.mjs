import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
function batch(trig, K) {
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
const evs = batch(100000, 8000);
for (const r of Object.keys(RATE)) {
  const es = evs.filter((e) => e.rk === r);
  const prof = es.filter((e) => (e.cut * e.rest * CR[r]) > (e.suffix * (RATE[r].in - CR[r])));
  const be = es.map((e) => (e.suffix * (RATE[r].in - CR[r])) / (e.cut * CR[r]));
  console.log(`${r}: events ${es.length} profitable ${prof.length}  BE calls p50 ${be.sort((a, b) => a - b)[Math.floor(be.length / 2)]?.toFixed(1)}  rest p50 ${es.map((e) => e.rest).sort((a, b) => a - b)[Math.floor(es.length / 2)]}`);
}
// "minimax only" scenario
const mm = evs.filter((e) => e.rk.includes('minimax'));
const g = mm.reduce((a, e) => a + (e.cut * e.rest * 0.015) / G, 0);
const l = mm.reduce((a, e) => a + (e.suffix * (0.15 - 0.015)) / G, 0);
console.log(`minimax-only: $${g.toFixed(3)} - $${l.toFixed(3)} = $${(g - l).toFixed(3)} of $6.94 = ${((g - l) / 6.94 * 100).toFixed(2)}%`);
