import { readFileSync, writeFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 },
};
const rt = (k) => RATE[k] ?? { in: 0, cr: 0, out: 0 };
const PAID = new Set(Object.keys(RATE));

// marginal cost of one extra model call per route (from observed calls): mean(cost)/call
const marg = {};
for (const s of C) for (const m of s.msgs) {
  if (m.k !== 'a') continue;
  const k = m.prov + '/' + m.model; const a = marg[k] ??= { n: 0, cost: 0, prompt: 0, out: 0 };
  a.n++; a.cost += m.cost; a.prompt += m.inp + m.cr; a.out += m.out;
}

function policy(name, pred, opts = {}) {
  const per = {};
  const events = [];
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
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool') { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool') { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        const cand = [];
        for (let i = 0; i < live.length; i++) {
          const p = live[i]; if (p.kind !== 'tool') continue;
          const t = tk(p); if (t < MIN) continue;
          if (pred(p, n)) cand.push([i, t]);
        }
        let suffix = 0;
        if (cand.length) for (let i = cand[0][0]; i < live.length; i++) suffix += tk(live[i]);
        const blocked = opts.guard && suffix > opts.guard;
        let newCut = 0;
        if (cand.length && !blocked) for (const [i, t] of cand) if (!live[i].m) { live[i].m = true; newCut += t - PH; }
        const maskedTotal = live.reduce((a, p) => a + (p.kind === 'tool' && p.m ? tk(p) - PH : 0), 0);
        const rk = m.prov + '/' + m.model;
        const a = per[rk] ??= { calls: 0, base: 0, cut: 0, ev: 0, inv: 0, usd: 0, out: 0, nEvPay: 0, nEv: 0 };
        a.calls++; a.base += b; a.cut += maskedTotal; a.usd += m.cost; a.out += m.out;
        if (newCut > 0) { a.ev++; a.inv += suffix; events.push({ rk, newCut, suffix, left: total - n, base: b }); }
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return { per, events };
}
const POLS = {
  'P1-rolling-age10': (p, n) => n - p.birth >= 10,
  'P1-rolling-age20': (p, n) => n - p.birth >= 20,
  'P2-superseded': (p) => p.sup === true,
  'P2-sup+dup': (p) => p.sup === true || p.dup === true,
};
const outT = {};
for (const [name, pred] of Object.entries(POLS)) {
  for (const guard of [0, 8000]) {
    const { per, events } = policy(name, pred, { guard });
    const label = name + (guard ? '+host8k' : '');
    const row = { label, prompt: 0, cut: 0, usd: {}, ev: 0, inv: 0, be: {} };
    for (const [r, a] of Object.entries(per)) { row.prompt += a.base; row.cut += a.cut; row.ev += a.ev; row.inv += a.inv; }
    // sensitivity on cache-read price for paid routes
    for (const mult of [0.02, 0.10, 0.50, 1.00]) {
      let usd0 = 0, usd1 = 0;
      for (const [r, a] of Object.entries(per)) {
        const k = rt(r);
        if (!PAID.has(r)) continue;
        const crP = k.in * mult;
        // baseline: every prompt token billed as cache read (98% true), output as observed
        usd0 += (a.base * crP + a.out * k.out) / G;
        usd1 += (a.base * crP + a.out * k.out) / G - (a.cut * crP) / G + (a.inv * Math.max(0, k.in - crP)) / G;
      }
      row.usd[mult] = { base: usd0, neu: usd1, delta: usd1 - usd0, pct: (usd1 - usd0) / usd0 * 100 };
    }
    // break-even in remaining calls
    const beAll = [];
    for (const e of events) {
      const k = rt(e.rk); if (!PAID.has(e.rk)) continue;
      beAll.push((e.suffix * (k.in - k.cr)) / (e.newCut * k.cr));
    }
    beAll.sort((a, b) => a - b);
    row.be = { n: beAll.length, p50: beAll[Math.floor(beAll.length * 0.5)], p90: beAll[Math.floor(beAll.length * 0.9)] };
    outT[label] = row;
    console.log(`\n### ${row.label}  prompt ${(row.prompt / 1e6).toFixed(0)}M  cut ${(row.cut / row.prompt * 100).toFixed(2)}%  events ${row.ev}  inval ${(row.inv / 1e6).toFixed(1)}M (${(row.inv / row.cut * 100).toFixed(0)}% of cut)`);
    console.log(`  break-even calls p50 ${row.be.p50?.toFixed(1)} p90 ${row.be.p90?.toFixed(1)} (n=${row.be.n})`);
    for (const mult of [0.02, 0.10, 0.50, 1.00]) {
      const u = row.usd[mult];
      console.log(`  crPrice=${(mult * 100).toFixed(0)}% of input: $${u.base.toFixed(2)} -> $${u.neu.toFixed(2)}  delta ${(u.delta >= 0 ? '+' : '')}${u.delta.toFixed(2)} (${(u.pct >= 0 ? '+' : '')}${u.pct.toFixed(1)}%)`);
    }
  }
}
console.log('\n--- marginal call cost ---');
for (const [k, a] of Object.entries(marg)) if (PAID.has(k)) console.log(` ${k} n ${a.n} mean $/call ${(a.cost / a.n * 1000).toFixed(3)}m  meanPrompt ${(a.prompt / a.n).toFixed(0)} meanOut ${(a.out / a.n).toFixed(0)}`);
writeFileSync('final.json', JSON.stringify({ outT, marg }, null, 1));
