import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0, MIN = 500, PH = 20;

// Policy 3: masks only at compaction boundaries, where the provider cache is already cold.
// Measure what is redundant in the FIRST context after each compaction, and how long it survives.
let events = 0, cutFirstCall = 0, cutCum = 0, postCtx = 0, callsAfter = 0;
const detail = { sup: 0, dup: 0, aged: 0 };
for (const s of C) {
  for (let ci = 0; ci < s.comps.length; ci++) {
    const at = s.comps[ci].at;
    const hi = ci + 1 < s.comps.length ? s.comps[ci + 1].at : s.msgs.length;
    const seg = s.msgs.slice(at, hi);
    const live = []; let n = 0;
    let firstCall = true;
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
      if (firstCall) {
        postCtx += b;
        for (const p of live) {
          if (p.kind !== 'tool') continue;
          const t = tk(p); if (t < MIN) continue;
          if (p.sup) { cutFirstCall += t - PH; detail.sup += t; }
          if (p.dup) { cutFirstCall += t - PH; detail.dup += t; }
        }
        if (cutFirstCall > 0) events++;
        firstCall = false;
      }
      callsAfter++;
      n++;
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: n });
    }
  }
}
const prompt = C.flatMap((s) => s.msgs).filter((m) => m.k === 'a').reduce((a, m) => a + m.inp + m.cr, 0);
console.log('compactions', C.reduce((a, s) => a + s.comps.length, 0));
console.log('post-compaction first-call context total', (postCtx / 1e6).toFixed(1) + 'M tok');
console.log('redundant in first post-compaction call', (cutFirstCall / 1e6).toFixed(2) + 'M tok', (cutFirstCall / postCtx * 100).toFixed(2) + '% of post-compaction context');
console.log('  superseded', (detail.sup / 1e6).toFixed(2) + 'M  duplicate', (detail.dup / 1e6).toFixed(2) + 'M');
console.log('as share of total prompt', (cutFirstCall / prompt * 100).toFixed(3) + '%');
console.log('calls after compaction', callsAfter);
