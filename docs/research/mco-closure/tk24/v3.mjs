// Corrected policy + money model (per-call proportional attribution, no global BPT).
import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const MIN = 500, PH = 20, G = 1e6;
const R = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 },
  'manifest/auto': { in: 0, cr: 0, out: 0 },
  'solheim/qwen3.8-27b': { in: 0, cr: 0, out: 0 },
};
const rt = (k) => R[k] ?? { in: 0.15, cr: 0.003, out: 0.60 };

function build(policy) {
  const acc = {};
  const evs = [];
  let prompt = 0;
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const live = []; let n = 0;
      const total = seg.filter((m) => m.k === 'a').length;
      for (const m of seg) {
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        const b = m.inp + m.cr;
        const raw = live.reduce((a, p) => a + p.chars, 0);
        const msgTok = Math.max(0, b - m.nonMsg);
        const f = raw > 0 ? msgTok / raw : 0;
        const tk = (p) => p.chars * f;
        const newest = new Map();
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool' && p.key) { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool' && p.hash) { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        const cands = [];
        for (let i = 0; i < live.length; i++) {
          const p = live[i]; if (p.kind !== 'tool') continue;
          const t = tk(p); if (t < MIN) continue;
          if (policy(p, n)) cands.push([i, t]);
        }
        let suffix = 0;
        if (cands.length) for (let i = cands[0][0]; i < live.length; i++) suffix += tk(live[i]);
        let newCut = 0;
        for (const [i, t] of cands) if (!live[i].m) { live[i].m = true; newCut += t - PH; }
        const maskedTotal = live.reduce((a, p) => a + (p.kind === 'tool' && p.m ? tk(p) - PH : 0), 0);
        const rk = m.prov + '/' + m.model;
        const a = acc[rk] ??= { calls: 0, base: 0, cut: 0, ev: 0, inv: 0, usd: 0, usdNew: 0, out: 0 };
        const k = rt(rk);
        a.calls++; a.base += b; a.cut += maskedTotal; a.usd += m.cost; a.out += m.out;
        a.usdNew += m.cost - (maskedTotal * k.cr) / G;
        if (newCut > 0) { a.ev++; a.inv += suffix; a.usdNew += (suffix * Math.max(0, k.in - k.cr)) / G; }
        prompt += b;
        if (newCut > 0) evs.push({ rk, newCut, suffix, left: total - n, base: b });
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return { acc, evs, prompt };
}
const POLS = {
  'P1 rolling age>=10': (p, n) => n - p.birth >= 10,
  'P1 rolling age>=20': (p, n) => n - p.birth >= 20,
  'P1 rolling age>=40': (p, n) => n - p.birth >= 40,
  'P2 superseded': (p) => p.sup === true,
  'P2 sup+dup': (p) => p.sup === true || p.dup === true,
};
const res = {};
for (const [label, f] of Object.entries(POLS)) {
  const { acc, evs, prompt } = build(f);
  res[label] = { acc, evs, prompt };
  console.log(`\n### ${label}  prompt ${(prompt / 1e6).toFixed(0)}M`);
  let TB = 0, TC = 0, TE = 0, TI = 0, TU = 0, TUN = 0;
  for (const [r, a] of Object.entries(acc)) {
    if (a.base < 1e6) continue;
    const k = rt(r);
    console.log(`  ${r.padEnd(32)} calls ${String(a.calls).padStart(6)} cut ${(a.cut / a.base * 100).toFixed(2).padStart(5)}% ev ${String(a.ev).padStart(4)} inv ${(a.inv / 1e6).toFixed(1).padStart(5)}M  usd ${a.usd.toFixed(2)} -> ${a.usdNew.toFixed(2)} (${(a.usdNew - a.usd >= 0 ? '+' : '')}${(a.usdNew - a.usd).toFixed(2)})`);
    TB += a.base; TC += a.cut; TE += a.ev; TI += a.inv;
    if (k.in > 0) { TU += a.usd; TUN += a.usdNew; }
  }
  console.log(`  TOTAL prompt cut ${(TC / TB * 100).toFixed(2)}%  events ${TE}  inval ${(TI / 1e6).toFixed(1)}M inv/cut ${(TI / TC).toFixed(2)}  paid-usd ${TU.toFixed(2)} -> ${TUN.toFixed(2)} (${((TUN - TU) >= 0 ? '+' : '')}${(TUN - TU).toFixed(2)}, ${((TUN - TU) / TU * 100).toFixed(1)}%)`);
}
