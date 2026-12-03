import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const PAID = new Set(Object.keys(RATE));
const BASE = { bill: 14.56, prompt: 7713e6, paidPrompt: 1099e6 };

function policy(name, pred, guard) {
  const per = {}; let ev = 0;
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const live = []; let n = 0;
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
        const cand = [];
        for (let i = 0; i < live.length; i++) { const p = live[i]; if (p.kind !== 'tool') continue; const t = tk(p); if (t < MIN) continue; if (pred(p, n)) cand.push([i, t]); }
        let suffix = 0; if (cand.length) for (let i = cand[0][0]; i < live.length; i++) suffix += tk(live[i]);
        const blocked = guard && suffix > guard;
        let newCut = 0;
        if (cand.length && !blocked) for (const [i, t] of cand) if (!live[i].m) { live[i].m = true; newCut += t - PH; }
        const maskedTotal = live.reduce((a, p) => a + (p.kind === 'tool' && p.m ? tk(p) - PH : 0), 0);
        const rk = m.prov + '/' + m.model;
        const a = per[rk] ??= { calls: 0, base: 0, cut: 0, ev: 0, inv: 0, bill: 0, prompt: 0 };
        a.calls++; a.base += b; a.cut += maskedTotal; a.bill += m.cost; a.prompt += b;
        if (newCut > 0) { a.ev++; a.inv += suffix; ev++; }
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  let cutT = 0, invT = 0, usd = 0, promptT = 0, billT = 0, evp = 0;
  for (const [r, a] of Object.entries(per)) {
    cutT += a.cut; invT += a.inv; promptT += a.prompt;
    if (!PAID.has(r)) continue;
    billT += a.bill; evp += a.ev;
    usd += (a.cut * CR[r] - a.inv * (RATE[r].in - CR[r])) / G;
  }
  return { name, cutT, invT, ev: evp, usd, promptT, billT };
}
const P = [
  policy('P1 rolling mask age>=10', (p, n) => n - p.birth >= 10, 0),
  policy('P1 rolling mask age>=10 + host 8k guard', (p, n) => n - p.birth >= 10, 8000),
  policy('P2 superseded only', (p) => p.sup === true, 0),
  policy('P2 superseded only + host 8k guard', (p) => p.sup === true, 8000),
];
console.log('policy | events | cutTok | as % of all prompt | invalidatedTok | inv/cut | netUSD | % of $14.56 bill | tokenVol gate');
for (const r of P) {
  console.log([
    r.name.padEnd(42),
    String(r.ev).padStart(5),
    (r.cutT / 1e6).toFixed(1).padStart(7) + 'M',
    (r.cutT / BASE.prompt * 100).toFixed(2).padStart(6) + '%',
    (r.invT / 1e6).toFixed(1).padStart(7) + 'M',
    (r.invT / Math.max(1, r.cutT)).toFixed(2).padStart(5),
    (r.usd >= 0 ? '+' : '') + r.usd.toFixed(3),
    ((r.usd / BASE.bill) * 100).toFixed(2).padStart(6) + '%',
  ].join(' | '));
}
