import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0, MIN = 500, PH = 20;
const RATE = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 },
  'manifest/auto': { in: 0, cr: 0, out: 0 },
  'solheim/qwen3.8-27b': { in: 0, cr: 0, out: 0 },
};
const base = (k) => RATE[k] ?? { in: 0.15, cr: 0.003, out: 0.60 };

// Event-level: each mask event at call n, with remaining calls r in epoch.
function events(policy) {
  const ev = [];
  const calls = [];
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
        const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
        const tk = (p) => p.chars * f / BPT;
        const newest = new Map();
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool' && p.key) { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool' && p.hash) { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        let cut = 0, first = -1;
        for (let i = 0; i < live.length; i++) {
          const p = live[i]; if (p.kind !== 'tool') continue;
          const t = tk(p); if (t < MIN) continue;
          if (policy(p, n)) { cut += t - PH; if (!p.m) { p.m = true; if (first < 0) first = i; } }
        }
        let suffix = 0;
        if (first >= 0) for (let i = first; i < live.length; i++) suffix += tk(live[i]);
        calls.push({ route: m.prov + '/' + m.model, base: b, inp: m.inp, cr: m.cr, cost: m.cost, cut, suffix, first: first >= 0, left: total - n, e });
        if (first >= 0) ev.push({ route: m.prov + '/' + m.model, cut, suffix, left: total - n, base: b });
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return { ev, calls };
}

const POLS = {
  'P1 age>=10': (p, n) => n - p.birth >= 10,
  'P1 age>=20': (p, n) => n - p.birth >= 20,
  'P1 age>=40': (p, n) => n - p.birth >= 40,
  'P2 superseded': (p) => p.sup === true,
  'P2 sup+dup': (p) => p.sup === true || p.dup === true,
};
for (const [label, f] of Object.entries(POLS)) {
  const { ev, calls } = events(f);
  // break-even in remaining calls: (suffix*(in-cr)) / (cut*cr) per route
  const agg = {};
  for (const e of ev) {
    const k = base(e.route);
    const a = agg[e.route] ??= { n: 0, cut: 0, suffix: 0, be: [], cutcalls: 0 };
    a.n++; a.cut += e.cut; a.suffix += e.suffix;
    a.be.push((e.suffix * (k.in - k.cr)) / (e.cut * Math.max(k.cr, 1e-9)));
  }
  console.log(`\n=== ${label} — ${ev.length} events ===`);
  for (const [r, a] of Object.entries(agg)) {
    const k = base(r);
    const be = a.be.slice().sort((x, y) => x - y);
    const q = (p) => be.length ? be[Math.floor(be.length * p)] : NaN;
    console.log(`  ${r.padEnd(34)} n ${String(a.n).padStart(5)} medCut ${(a.cut / a.n).toFixed(0).padStart(6)} tok  medSuffix ${(a.suffix / a.n).toFixed(0).padStart(7)}  BE p50 ${q(0.5).toFixed(1)} p90 ${q(0.9).toFixed(1)} calls  in/cr ${(k.in / k.cr).toFixed(0)}x`);
  }
}
