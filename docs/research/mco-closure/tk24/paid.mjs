import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 } };
const PAID = new Set(Object.keys(RATE));

// paid-only prompt totals and per-policy cut, plus re-fetch expected cost
function run(pred) {
  const per = {}; let maskedKeys = 0, refetchHits = 0;
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const live = []; let n = 0; const remaining = [];
      const calls = seg.filter((m) => m.k === 'a');
      // future keys per call index
      for (const m of seg) {
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        const b = m.inp + m.cr;
        const raw = live.reduce((a, p) => a + p.chars, 0);
        const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
        const tk = (p) => p.chars * f;
        const newest = new Map();
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool') { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool') { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        const futureKeys = new Set();
        for (const mm of seg.slice(seg.indexOf(m) + 1)) if (mm.k === 'a') for (const cc of mm.calls) futureKeys.add(cc.key);
        let cut = 0, newC = 0;
        for (let i = 0; i < live.length; i++) {
          const p = live[i]; if (p.kind !== 'tool') continue;
          const t = tk(p); if (t < MIN) continue;
          if (!pred(p, n)) continue;
          cut += t - PH;
          if (!p.m) { p.m = true; newC++; maskedKeys++; if (futureKeys.has(p.key)) refetchHits++; }
        }
        const rk = m.prov + '/' + m.model;
        const a = per[rk] ??= { calls: 0, base: 0, cut: 0, cost: 0, out: 0 };
        a.calls++; a.base += b; a.cut += cut; a.cost += m.cost; a.out += m.out;
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return { per, maskedKeys, refetchHits };
}
const POLS = { 'P1 age>=10': (p, n) => n - p.birth >= 10, 'P1 age>=20': (p, n) => n - p.birth >= 20, 'P1 age>=40': (p, n) => n - p.birth >= 40,
  'P2 superseded': (p) => p.sup === true, 'P2 sup+dup': (p) => p.sup === true || p.dup === true };
for (const [label, pred] of Object.entries(POLS)) {
  const { per, maskedKeys, refetchHits } = run(pred);
  let B = 0, CU = 0, COST = 0, calls = 0;
  for (const r of PAID) { const a = per[r]; if (!a) continue; B += a.base; CU += a.cut; COST += a.cost; calls += a.calls; }
  const margCost = COST / calls;
  const refetchCost = (refetchHits / Math.max(1, maskedKeys)) * margCost;
  const reCalls = refetchHits / Math.max(1, maskedKeys);
  console.log(`${label.padEnd(16)} paidPrompt ${(B / 1e6).toFixed(0)}M cut ${(CU / B * 100).toFixed(2)}%  calls ${calls}  masked ${maskedKeys}  refetch ${refetchHits} (${(reCalls * 100).toFixed(1)}%)  expected extra-call cost/call ${(refetchCost * 1000).toFixed(3)}m  marginalCall ${(margCost * 1000).toFixed(3)}m`);
}
// paid prompt total for reference
let PB = 0, PC = 0, PN = 0, PW = 0;
for (const s of C) for (const m of s.msgs) if (m.k === 'a' && PAID.has(m.prov + '/' + m.model)) { PB += m.inp + m.cr; PC += m.cost; PN++; if (m.cw) PW++; }
console.log(`\npaid routes: calls ${PN} prompt ${(PB / 1e6).toFixed(0)}M cost $${PC.toFixed(2)}  cacheWrite>0 calls ${PW}`);
console.log(`all routes: calls 49235 prompt 7713M cost $14.56`);
