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
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, key: c.key });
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
      evs.push({ rk, cut, suffix, rest: calls.length - ti - 1, callIdx: ti, total: calls.length });
    }
  }
  return evs;
}
const BILL = 14.56;
for (const trig of [60000, 80000, 100000, 120000, 150000]) {
  const evs = batch(trig, 8000);
  let g = 0, l = 0, prof = 0;
  for (const e of evs) {
    const gain = (e.cut * e.rest * CR[e.rk]) / G, loss = (e.suffix * (RATE[e.rk].in - CR[e.rk])) / G;
    g += gain; l += loss; if (gain > loss) prof++;
  }
  const refetch = evs.length * 0.001769; // one extra deepseek-priced call per event, worst case
  console.log(`trigger ${String(trig / 1000).padStart(3)}k: ev ${String(evs.length).padStart(2)} profitable ${String(prof).padStart(2)} usd +${g.toFixed(3)} -${l.toFixed(3)} = ${(g - l).toFixed(3)} (${((g - l) / BILL * 100).toFixed(2)}%)  minus-1call ${((g - l - evs.length * 0.001769) / BILL * 100).toFixed(2)}%`);
}
console.log('\nper-event profitability (trigger 100k):');
const evs = batch(100000, 8000);
const rows = evs.map((e) => ({ ...e, gain: (e.cut * e.rest * CR[e.rk]) / G, loss: (e.suffix * (RATE[e.rk].in - CR[e.rk])) / G }));
rows.sort((a, b) => (b.gain - b.loss) - (a.gain - a.loss));
for (const r of rows) console.log(` ${(r.gain - r.loss >= 0 ? '+' : '')}${(r.gain - r.loss).toFixed(3)} ${r.rk.split('/')[1].padEnd(20)} call ${String(r.callIdx).padStart(3)}/${String(r.total).padStart(3)} rest ${String(r.rest).padStart(3)} cut ${(r.cut / 1e3).toFixed(0)}k suff ${(r.suffix / 1e3).toFixed(0)}k`);
console.log(`top-1 share of net: ${(rows[0].gain - rows[0].loss) / (g - l) * 100}`);
