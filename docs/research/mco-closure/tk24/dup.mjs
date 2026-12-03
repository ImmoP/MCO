import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;
const tok = (c) => (c || 0) / BPT;

// Per epoch: identify context-carrying repeats.
// (a) exact duplicates: identical result hash already present in the live context
// (b) superseded reads: same read/write path key later re-read (earlier copy superseded)
const R = { calls: 0, dupTokens: 0, dupEvents: 0, supTokens: 0, supEvents: 0, toolTokens: 0, exactDupBytes: 0, supBytes: 0 };
const byRoute = {};
for (const s of C) {
  // epoch boundaries: compaction record index `at` refers to count of msgs parsed so far
  const bounds = [0, ...s.comps.map((c) => c.at), Infinity];
  for (let e = 0; e < bounds.length - 1; e++) {
    const lo = bounds[e], hi = bounds[e + 1];
    const live = new Map();      // hash -> count
    const lastRead = new Map();  // key -> msg idx
    const toolItems = [];        // { hash, key, chars, from }
    for (const m of s.msgs.slice(lo, hi)) {
      if (m.k !== 'a') continue;
      const rk = m.prov + '/' + m.model;
      const r = byRoute[rk] ??= { calls: 0, prompt: 0, toolTok: 0, dupTok: 0, supTok: 0, dupEv: 0, supEv: 0 };
      r.calls++; r.prompt += m.inp + m.cr;
      // current carried tool tokens in this epoch
      let carried = 0;
      for (const it of toolItems) { carried += tok(it.chars); }
      r.toolTok += carried;
      for (const c of m.calls) { toolItems.push({ hash: c.hash, key: c.key, chars: c.chars, from: m.i }); }
    }
    // after epoch: duplicates are copies 2..n of same hash
    for (const it of toolItems) {
      R.toolTokens += tok(it.chars);
      if (live.has(it.hash)) { R.dupTokens += tok(it.chars); R.dupEvents++; R.exactDupBytes += it.chars || 0; }
      live.set(it.hash, (live.get(it.hash) || 0) + 1);
    }
  }
}
console.log('prompt', (C.flatMap(s=>s.msgs).filter(m=>m.k==='a').reduce((a,m)=>a+m.inp+m.cr,0)/1e6).toFixed(0)+'M');
console.log('carried tool tokens (epoch-sum)', (R.toolTokens/1e6).toFixed(1)+'M', 'of prompt');
console.log('exact duplicate result copies', R.dupEvents, (R.dupTokens/1e6).toFixed(1)+'M tok =', (R.dupTokens/7713e6*100).toFixed(2)+'% of prompt');
