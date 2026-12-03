import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const PAID = new Set(Object.keys(RATE));
let ALL = 0, PPAID = 0, BILL = 0;
for (const s of C) for (const m of s.msgs) if (m.k === 'a') { ALL += m.inp + m.cr; if (PAID.has(m.prov + '/' + m.model)) { PPAID += m.inp + m.cr; BILL += m.cost; } }
console.log('allPrompt', (ALL / 1e6).toFixed(0) + 'M', 'paidPrompt', (PPAID / 1e6).toFixed(0) + 'M', 'bill', BILL.toFixed(2));
function run(K) {
  let gain = 0, loss = 0, ev = 0, gainP = 0, lossP = 0, evP = 0, gUsd = 0, lUsd = 0;
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const calls = seg.filter((m) => m.k === 'a');
      const ti = calls.findIndex((m) => m.inp + m.cr >= 100000);
      if (ti < 0) continue;
      const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
      const live = [];
      for (const m of seg) { if (m === m0) break;
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 }); }
      const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
      const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
      let acc = 0; const keep = new Set();
      for (let j = tIdx.length - 1; j >= 0; j--) { acc += live[tIdx[j]].chars * f; keep.add(tIdx[j]); if (acc >= K) break; }
      let cut = 0, first = null;
      for (const i of tIdx) { if (keep.has(i)) continue; const t = live[i].chars * f; if (t < MIN) continue; cut += t - PH; if (first === null) first = i; }
      if (cut <= 0) continue;
      let suffix = 0; for (let i = first; i < live.length; i++) suffix += live[i].chars * f;
      const rest = calls.length - ti - 1;
      gain += cut * rest; loss += suffix; ev++;
      if (PAID.has(rk)) { gainP += cut * rest; lossP += suffix; evP++; gUsd += cut * rest * CR[rk] / G; lUsd += suffix * (RATE[rk].in - CR[rk]) / G; }
    }
  }
  return { gain, loss, ev, gainP, lossP, evP, gUsd, lUsd };
}
console.log('\nK(protect)|events|allTok%|paidTok%|netUSD|bill%');
for (const K of [8000, 20000, 40000, 60000]) {
  const r = run(K);
  console.log(`${String(K / 1000).padStart(3)}k | ${String(r.ev).padStart(3)} | ${((r.gain - r.loss) / ALL * 100).toFixed(1)}% | ${((r.gainP - r.lossP) / PPAID * 100).toFixed(1)}% | +$${(r.gUsd - r.lUsd).toFixed(2)} | ${((r.gUsd - r.lUsd) / BILL * 100).toFixed(1)}%`);
}
