// Corrected: tokens = chars * (msgTokens / totalChars) per call — no global bytes/token assumption.
import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const MIN = 500, PH = 20;

const comp = { u: 0, at: 0, ak: 0, tool: 0, nonMsg: 0 };
const byCl = {};
let prompt = 0, calls = 0, msgTokTotal = 0;
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const msgTok = Math.max(0, b - m.nonMsg);
      const f = raw > 0 ? msgTok / raw : 0;
      for (const p of live) {
        const t = p.chars * f;
        if (p.kind === 'tool') { comp.tool += t; byCl[p.cl] = (byCl[p.cl] || 0) + t; }
        else comp[p.kind] += t;
      }
      comp.nonMsg += Math.min(m.nonMsg, b);
      prompt += b; calls++; msgTokTotal += msgTok;
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, cl: c.cl, hash: c.hash, key: c.key });
    }
  }
}
console.log('calls', calls, 'prompt', (prompt / 1e6).toFixed(0) + 'M');
const tot = Object.values(comp).reduce((a, b) => a + b, 0);
console.log('sum classes', (tot / 1e6).toFixed(0) + 'M', 'vs prompt', (prompt / 1e6).toFixed(0) + 'M');
for (const [k, v] of Object.entries(comp).sort((a, b) => b[1] - a[1]))
  console.log(' ', k.padEnd(7), (v / 1e6).toFixed(0).padStart(6) + 'M', (v / tot * 100).toFixed(1).padStart(5) + '% of classes', (v / prompt * 100).toFixed(1) + '% of prompt');
console.log('--- tool classes ---');
for (const [k, v] of Object.entries(byCl).sort((a, b) => b[1] - a[1]).slice(0, 10))
  console.log(' ', k.padEnd(12), (v / 1e6).toFixed(0).padStart(6) + 'M', (v / prompt * 100).toFixed(1) + '% of prompt');
