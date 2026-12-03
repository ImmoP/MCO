import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;
let prompt = 0, nonMsg = 0, accounted = 0, unacct = 0, zeroRaw = 0, zeroRawTok = 0, calls = 0;
const cls = { u: 0, at: 0, ak: 0, tool: 0 };
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr; const raw = live.reduce((a, p) => a + p.chars, 0);
      const msgTok = Math.max(0, b - m.nonMsg);
      prompt += b; nonMsg += m.nonMsg; calls++;
      if (raw === 0) { zeroRaw++; zeroRawTok += msgTok; }
      const f = raw > 0 ? msgTok / raw : 0;
      let sum = 0;
      for (const p of live) { const t = p.chars * f / BPT; sum += t; cls[p.kind] += t; }
      accounted += sum; unacct += msgTok - sum;
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
  }
}
console.log('calls', calls, 'prompt', (prompt / 1e6).toFixed(0) + 'M', 'nonMsg', (nonMsg / 1e6).toFixed(0) + 'M');
console.log('classes', Object.entries(cls).map(([k, v]) => `${k} ${(v / 1e6).toFixed(0)}M ${(v / prompt * 100).toFixed(1)}%`).join('  '));
console.log('unaccounted', (unacct / 1e6).toFixed(0) + 'M', 'zeroRaw calls', zeroRaw, 'zeroRawTok', (zeroRawTok / 1e6).toFixed(0) + 'M');
