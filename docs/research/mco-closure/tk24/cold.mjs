import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const PAID = new Set(Object.keys(RATE));
const evs = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    const ti = calls.findIndex((m) => m.inp + m.cr >= 100000);
    if (ti < 0) continue;
    const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
    if (!PAID.has(rk)) continue;
    const prev = calls[ti - 1];
    const gapS = prev ? (Date.parse(m0.ts) - Date.parse(prev.ts)) / 1000 : null;
    const live = [];
    for (const m of seg) { if (m === m0) break;
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
    const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
    const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
    const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
    let acc = 0; const keep = new Set();
    for (let j = tIdx.length - 1; j >= 0; j--) { acc += live[tIdx[j]].chars * f; keep.add(tIdx[j]); if (acc >= 8000) break; }
    let cut = 0, first = null;
    for (const i of tIdx) { if (keep.has(i)) continue; const t = live[i].chars * f; if (t < MIN) continue; cut += t - PH; if (first === null) first = i; }
    if (cut <= 0) continue;
    let suffix = 0; for (let i = first; i < live.length; i++) suffix += live[i].chars * f;
    evs.push({ rk, cut, suffix, rest: calls.length - ti - 1, gapS, cold: m0.cr < 0.05 * b, ts: m0.ts });
  }
}
console.log('events', evs.length);
const gaps = evs.map((e) => e.gapS).filter((x) => x !== null).sort((a, b) => a - b);
console.log('gap to previous call (s): p10', gaps[Math.floor(gaps.length * 0.1)], 'p50', gaps[Math.floor(gaps.length * 0.5)], 'p90', gaps[Math.floor(gaps.length * 0.9)], 'max', gaps[gaps.length - 1]);
console.log('gaps > 300s (cache expired):', gaps.filter((g) => g > 300).length, '/', gaps.length);
console.log('events with cacheRead <10% of prompt at trigger:', evs.filter((e) => e.cold).length);
for (const e of evs.filter((x) => x.gapS > 300)) {
  const gain = (e.cut * e.rest * CR[e.rk]) / G;
  console.log(`  gap ${e.gapS.toFixed(0)}s cold ${e.cold} gain $${gain.toFixed(3)} cut ${e.cut.toFixed(0)} rest ${e.rest}`);
}
