import { readFileSync, writeFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0, MIN = 500, PH = 20;

// observed rates per route ($/Mtok) from this corpus
const RATE = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 },
  'manifest/auto': { in: 0, cr: 0, out: 0 },
};
const rate = (k) => RATE[k] ?? { in: 0.15, cr: 0.003, out: 0.60 };

// Simulate one policy; return per-call ledger rows.
function sim(policy, opts = {}) {
  const ledger = []; // {route, base, cut, suffixNew, newMask, out, cost}
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const live = []; let n = 0; const total = seg.filter((m) => m.k === 'a').length;
      for (const m of seg) {
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        const base = m.inp + m.cr;
        const raw = live.reduce((a, p) => a + p.chars, 0);
        const f = raw > 0 ? Math.max(0, base - m.nonMsg) / raw : 0;
        const toksOf = (p) => p.chars * f / BPT;
        const newest = new Map();
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool' && p.key) { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool' && p.hash) { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        let masked = 0, firstNew = -1;
        for (let i = 0; i < live.length; i++) {
          const p = live[i];
          if (p.kind !== 'tool') continue;
          const t = toksOf(p);
          if (t < MIN && !opts.noFloor) continue;
          if (policy(p, n, total, e)) {
            masked += t - PH;
            if (!p.m) { p.m = true; if (firstNew < 0) firstNew = i; }
          }
        }
        let suffix = 0;
        if (firstNew >= 0) {
          for (let i = firstNew; i < live.length; i++) suffix += toksOf(live[i]);
          if (opts.maxSuffix && suffix > opts.maxSuffix) {
            // host guard rejects the mask: revert this call's new masks
            for (let i = firstNew; i < live.length; i++) if (live[i].m && !live[i].wasM) live[i].m = false;
            masked = 0; suffix = 0; firstNew = -1;
          } else {
            for (const p of live) if (p.m) p.wasM = true;
          }
        }
        ledger.push({ route: m.prov + '/' + m.model, base, cut: masked, suffix, newMask: firstNew >= 0 ? 1 : 0, out: m.out, epoch: e, left: total - n });
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return ledger;
}

const POLS = {
  'P1 rolling mask, age>=10': (p, n) => n - p.birth >= 10,
  'P1 rolling mask, age>=20': (p, n) => n - p.birth >= 20,
  'P1 rolling mask, age>=40': (p, n) => n - p.birth >= 40,
  'P2 superseded only': (p) => p.sup === true,
  'P2 superseded+dup': (p) => p.sup === true || p.dup === true,
};
const G = 1e6;
function report(label, ledger, sensitivity) {
  const tot = { base: 0, cut: 0, inv: 0, out: 0, baseUsd: 0, newUsd: 0, events: 0, calls: ledger.length };
  const byRoute = {};
  for (const r of ledger) {
    const k = rate(r.route);
    const crMult = sensitivity;               // cache-read price multiplier vs observed
    const crPrice = k.cr * crMult, inPrice = k.in;
    // baseline: cacheRead ≈ base (all cached after the first call); use route's blended reality:
    const baseIn = Math.min(r.base, k.in === 0 ? r.base : 0); // unused
    const baseUsd = (r.base * crPrice + r.out * k.out) / G;   // worst case: assume whole prompt was cached
    const newUsd = ((r.base - r.cut - r.inv) * crPrice + r.inv * inPrice + r.cut * 0 + r.out * k.out) / G;
    tot.base += r.base; tot.cut += r.cut; tot.inv += r.inv; tot.out += r.out;
    tot.baseUsd += baseUsd; tot.newUsd += newUsd;
    if (r.newMask) tot.events++;
    const a = byRoute[r.route] ??= { base: 0, cut: 0, inv: 0, baseUsd: 0, newUsd: 0, n: 0 };
    a.base += r.base; a.cut += r.cut; a.inv += r.inv; a.baseUsd += baseUsd; a.newUsd += newUsd; a.n++;
  }
  return { tot, byRoute };
}
for (const [label, p] of Object.entries(POLS)) {
  const L = sim(p);
  const inv = L.reduce((a, r) => a + r.suffix * (r.newMask ? 1 : 0), 0);
  for (const r of L) r.inv = 0;
  // distribute invalidation into the calls that caused it
  let i = 0;
  const L2 = L.map((r) => ({ ...r, inv: r.newMask ? r.suffix : 0 }));
  const base = L2.reduce((a, r) => a + r.base, 0), cut = L2.reduce((a, r) => a + r.cut, 0), invt = L2.reduce((a, r) => a + r.inv, 0);
  const { byRoute } = report(label, L2, 1);
  console.log(`\n### ${label}`);
  console.log(`prompt ${(base / 1e6).toFixed(0)}M  cut ${(cut / 1e6).toFixed(1)}M (${(cut / base * 100).toFixed(2)}%)  invalidated ${(invt / 1e6).toFixed(1)}M  inv/cut ${(invt / cut).toFixed(3)}  events ${L2.filter((r) => r.newMask).length}`);
  for (const [k, a] of Object.entries(byRoute).sort((x, y) => y[1].base - x[1].base)) {
    if (a.base < 1e6) continue;
    const rateK = rate(k);
    console.log(`  ${k.padEnd(36)} prompt ${(a.base / 1e6).toFixed(0).padStart(5)}M cut% ${(a.cut / a.base * 100).toFixed(1).padStart(5)} inv% ${(a.inv / a.base * 100).toFixed(2)} usdBase ${a.baseUsd.toFixed(2)} usdNew ${a.newUsd.toFixed(2)}`);
  }
}
