import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const tot = { u: 0, at: 0, ak: 0, tool: 0, nonMsg: 0 };
const byCl = {}; let prompt = 0, calls = 0, toolResults = 0;
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
      for (const p of live) { const t = p.chars * f; if (p.kind === 'tool') { tot.tool += t; byCl[p.cl] = (byCl[p.cl] || 0) + t; } else tot[p.kind] += t; }
      tot.nonMsg += Math.min(m.nonMsg, b); prompt += b; calls++; toolResults += m.calls.length;
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, cl: c.cl });
    }
  }
}
const S = Object.values(tot).reduce((a, b) => a + b, 0);
console.log(`calls ${calls} prompt ${(prompt / 1e6).toFixed(0)}M toolResults ${toolResults} (${(toolResults / calls).toFixed(1)}/call)`);
for (const [k, v] of Object.entries(tot).sort((a, b) => b[1] - a[1])) console.log(` ${k.padEnd(7)} ${(v / 1e6).toFixed(0).padStart(5)}M ${(v / S * 100).toFixed(1).padStart(5)}%`);
console.log('--- tool classes (% of prompt) ---');
for (const [k, v] of Object.entries(byCl).sort((a, b) => b[1] - a[1])) if (v / prompt > 0.001) console.log(` ${k.padEnd(12)} ${(v / 1e6).toFixed(0).padStart(5)}M ${(v / prompt * 100).toFixed(2).padStart(5)}%`);
// exact duplicates and superseded, exposure-weighted
let dupTok = 0, supTok = 0;
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
      const newest = new Map();
      for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool') { if (newest.has(p.key)) p.sup = true; newest.set(p.key, i); } }
      const seen = new Set();
      for (const p of live) if (p.kind === 'tool') { if (seen.has(p.hash)) p.dup = true; seen.add(p.hash); }
      for (const p of live) if (p.kind === 'tool') { const t = p.chars * f; if (p.dup) dupTok += t; if (p.sup) supTok += t; }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, key: c.key, hash: c.hash });
    }
  }
}
console.log(`exact-duplicate observations: ${(dupTok / 1e6).toFixed(1)}M = ${(dupTok / prompt * 100).toFixed(2)}% of prompt`);
console.log(`superseded observations:      ${(supTok / 1e6).toFixed(1)}M = ${(supTok / prompt * 100).toFixed(2)}% of prompt`);
console.log(`both:                          ${((dupTok + supTok) / prompt * 100).toFixed(2)}%`);
