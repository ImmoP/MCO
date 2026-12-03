import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;           // bytes/token from large-call calibration (2.8-3.7)
const tok = (chars) => (chars || 0) / BPT;

// ---------- 1. composition ----------
const comp = {};
let calls = 0, prompt = 0;
const perClass = {};
for (const s of C) {
  for (const m of s.msgs) {
    if (m.k !== 'a') continue;
    calls++; prompt += m.inp + m.cr;
  }
}
// Composition at sampled calls: reconstruct epoch-local context using recorded prompt as total,
// and allocate by class with prefix arithmetic.
const shares = { nonMsg: 0, asstText: 0, asstThink: 0, user: 0, tool: 0 };
const byTool = {};
for (const s of C) {
  const present = [];
  let cut = 0; // index in present from which context is live
  let cp = 0;
  for (const m of s.msgs) {
    if (m.k === 'u') { present.push({ c: m.chars, k: 'u' }); continue; }
    // drop everything before a compaction boundary
    while (cp < s.comps.length && s.comps[cp].at <= m.i + 0) { /* handled below */ break; }
    const t = m.inp + m.cr;
    let u = 0, at = 0, ak = 0, tl = 0;
    for (const p of present) {
      if (p.k === 'u') u += p.c; else if (p.k === 'at') at += p.c; else if (p.k === 'ak') ak += p.c; else tl += p.c;
    }
    // scale the message-attributable part so classes sum to (prompt - nonMsg)
    const msgTok = Math.max(0, t - m.nonMsg);
    const raw = tok(u + at + ak + tl);
    const f = raw > 0 ? msgTok / raw : 0;
    shares.nonMsg += m.nonMsg; shares.user += tok(u) * f; shares.asstText += tok(at) * f;
    shares.asstThink += tok(ak) * f; shares.tool += tok(tl) * f;
    for (const p of present) if (p.k === 'tool') byTool[p.cl] = (byTool[p.cl] || 0) + tok(p.c) * f;
    present.push({ c: m.txt, k: 'at' }); present.push({ c: m.think, k: 'ak' });
    for (const c of m.calls) present.push({ c: c.chars, k: 'tool', cl: c.cl, hash: c.hash, key: c.key });
  }
}
const tot = Object.values(shares).reduce((a, b) => a + b, 0);
console.log('=== composition (token-weighted, n=' + calls + ' calls, prompt ' + (prompt / 1e6).toFixed(0) + 'M) ===');
for (const [k, v] of Object.entries(shares).sort((a, b) => b[1] - a[1]))
  console.log(k.padEnd(10), (v / 1e6).toFixed(1).padStart(8) + 'M', (v / tot * 100).toFixed(1) + '%');
console.log('--- tool classes ---');
for (const [k, v] of Object.entries(byTool).sort((a, b) => b[1] - a[1]).slice(0, 14))
  console.log(k.padEnd(12), (v / 1e6).toFixed(1).padStart(8) + 'M', (v / tot * 100).toFixed(1) + '%');
