import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0, MIN = 500, PH = 20;
const R = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 },
  'manifest/auto': { in: 0, cr: 0, out: 0 },
  'solheim/qwen3.8-27b': { in: 0, cr: 0, out: 0 },
};
const rt = (k) => R[k] ?? { in: 0.15, cr: 0.003, out: 0.60 };
const G = 1e6;

function sim(policy, guard) {
  const acc = {}; // route -> ledger
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const live = []; let n = 0; const total = seg.filter((m) => m.k === 'a').length;
      for (const m of seg) {
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        const b = m.inp + m.cr;
        const raw = live.reduce((a, p) => a + p.chars, 0);
        const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
        const tk = (p) => p.chars * f / BPT;
        const newest = new Map();
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool' && p.key) { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool' && p.hash) { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        let newCut = 0, first = -1;
        const cand = [];
        for (let i = 0; i < live.length; i++) {
          const p = live[i]; if (p.kind !== 'tool') continue;
          const t = tk(p); if (t < MIN) continue;
          if (policy(p, n)) cand.push([i, t]);
        }
        let suffix = 0;
        if (cand.length) {
          first = cand[0][0];
          for (let i = first; i < live.length; i++) suffix += tk(live[i]);
        }
        const blocked = guard && suffix > guard;
        if (cand.length && !blocked) {
          for (const [i, t] of cand) { if (!live[i].m) { live[i].m = true; newCut += t - PH; } }
        }
        const maskedTotal = live.reduce((a, p) => a + (p.kind === 'tool' && p.m ? tk(p) - PH : 0), 0);
        const rk = m.prov + '/' + m.model, k = rt(rk);
        const a = acc[rk] ??= { calls: 0, base: 0, masked: 0, usdBase: 0, usdNew: 0, ev: 0, invTok: 0, invUsd: 0, blockedN: 0 };
        // observed cost = truth. counterfactual: reduce cacheRead part by maskedTotal; add invalidation cost on event calls.
        const crPrice = k.cr, inPrice = k.in;
        a.calls++; a.base += b; a.masked += maskedTotal;
        a.usdBase += m.cost;
        let usdNew = m.cost - maskedTotal * crPrice / G;
        if (cand.length && !blocked && newCut > 0) { usdNew += suffix * Math.max(0, inPrice - crPrice) / G; a.ev++; a.invTok += suffix; a.invUsd += suffix * Math.max(0, inPrice - crPrice) / G; }
        else if (blocked) a.blockedN++;
        a.usdNew += usdNew;
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return acc;
}
const POLS = {
  'P1 age>=10': (p, n) => n - p.birth >= 10,
  'P1 age>=20': (p, n) => n - p.birth >= 20,
  'P1 age>=40': (p, n) => n - p.birth >= 40,
  'P2 superseded': (p) => p.sup === true,
};
for (const guard of [0, 8000]) {
  console.log(`\n########## host suffix guard: ${guard ? '<=8000 tok' : 'none'} ##########`);
  for (const [label, f] of Object.entries(POLS)) {
    const acc = sim(f, guard);
    console.log(`\n### ${label}`);
    for (const [r, a] of Object.entries(acc)) {
      if (a.base < 1e6) continue;
      console.log(` ${r.padEnd(34)} calls ${String(a.calls).padStart(6)} base ${(a.base / 1e6).toFixed(0).padStart(5)}M cut ${(a.masked / a.base * 100).toFixed(2).padStart(5)}% ev ${String(a.ev).padStart(5)} blk ${String(a.blockedN).padStart(5)} invTok ${(a.invTok / 1e6).toFixed(1).padStart(5)}M  $base ${a.usdBase.toFixed(2)} $new ${a.usdNew.toFixed(2)} delta ${(a.usdNew - a.usdBase).toFixed(2)}`);
    }
  }
}
