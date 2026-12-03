import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;
const tk = (c) => (c || 0) / BPT;
const MIN = 500;         // tokens floor: a masked observation must be worth masking
const PH = 20;           // placeholder tokens

function run(policy) {
  let base = 0, post = 0, invalidated = 0, events = 0, calls = 0;
  let firstMaskAt = 0;
  const perEvent = [];
  const byRoute = {};
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const live = [];
      let n = 0;
      const total = seg.filter((m) => m.k === 'a').length;
      for (const m of seg) {
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        const b = m.inp + m.cr;
        const raw = live.reduce((a, p) => a + p.chars, 0);
        const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
        const toksOf = (p) => p.chars * f / BPT;
        // supersession flags from the live set alone (a newer same-key copy exists)
        const newest = new Map();
        for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool' && p.key) { p.sup = newest.has(p.key); newest.set(p.key, i); } }
        // duplicate flags
        const seen = new Set();
        for (const p of live) if (p.kind === 'tool' && p.hash) { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
        let masked = 0, newly = 0, firstNew = -1;
        for (let i = 0; i < live.length; i++) {
          const p = live[i];
          if (p.kind !== 'tool') continue;
          const t = toksOf(p);
          if (t < MIN) continue;
          if (policy(p, n)) { masked += t - PH; if (!p.m && firstNew < 0) firstNew = i; p.m = true; }
        }
        if (firstNew >= 0) {
          let suffix = 0;
          for (let i = firstNew; i < live.length; i++) suffix += toksOf(live[i]);
          invalidated += suffix; events++; firstMaskAt++;
          perEvent.push({ removed: masked, suffix, left: total - n, route: m.prov + '/' + m.model, e });
        }
        base += b; post += b - masked; calls++;
        const r = byRoute[m.prov + '/' + m.model] ??= { base: 0, post: 0, inv: 0 };
        r.base += b; r.post += b - masked;
        n++;
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: n, m: false });
      }
    }
  }
  return { base, post, invalidated, events, calls, perEvent, byRoute };
}

const pols = {
  'P1 age>=10': (p, n) => n - p.birth >= 10,
  'P1 age>=20': (p, n) => n - p.birth >= 20,
  'P1 age>=40': (p, n) => n - p.birth >= 40,
  'P2 superseded': (p) => p.sup === true,
  'P2 superseded+dup': (p) => p.sup === true || p.dup === true,
};
for (const [label, f] of Object.entries(pols)) {
  const r = run(f);
  const cut = r.base - r.post;
  console.log(label.padEnd(20), 'events', String(r.events).padStart(6),
    'promptCut', (cut / 1e6).toFixed(1).padStart(7) + 'M', (cut / r.base * 100).toFixed(2) + '%',
    'invalidated', (r.invalidated / 1e6).toFixed(1).padStart(7) + 'M',
    'ratio inv/cut', (r.invalidated / cut).toFixed(2));
}
