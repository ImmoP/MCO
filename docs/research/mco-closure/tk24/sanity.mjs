import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const MIN = 500, PH = 20;
// Verify: (a) how much of the prompt is tool output at trigger calls; (b) what a mask would actually cover.
const calls = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
      let tool = 0, other = 0, nT = 0;
      for (const p of live) { const t = p.chars * f; if (p.kind === 'tool') { tool += t; nT++; } else other += t; }
      calls.push({ b, tool, other, nT, nonMsg: m.nonMsg, raw, f, prov: m.prov, model: m.model, e, i: m.i, ts: m.ts });
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
  }
}
const big = calls.filter((c) => c.b >= 100000);
console.log('calls >=100k prompt', big.length, 'of', calls.length);
console.log('mean tool share at >=100k', (big.reduce((a, c) => a + c.tool / (c.tool + c.other), 0) / big.length * 100).toFixed(1) + '%');
console.log('mean tool tokens at >=100k', (big.reduce((a, c) => a + c.tool, 0) / big.length).toFixed(0));
console.log('mean tool results', (big.reduce((a, c) => a + c.nT, 0) / big.length).toFixed(0));
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)];
console.log('prompt p50/p90/p99', q(calls.map((c) => c.b), 0.5), q(calls.map((c) => c.b), 0.9), q(calls.map((c) => c.b), 0.99));
console.log('tool tokens p50/p90', q(calls.map((c) => c.tool), 0.5).toFixed(0), q(calls.map((c) => c.tool), 0.9).toFixed(0));
