import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const PAID = new Set(['ollama-cloud/deepseek-v4.1-flash', 'minimax/MiniMax-M3.1-Flash']);
const acc = {};
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
      for (const p of live) { const t = p.chars * f; if (p.kind === 'tool') acc.tool = (acc.tool || 0) + t; else acc[p.kind] = (acc[p.kind] || 0) + t; }
      acc.nonMsg = (acc.nonMsg || 0) + Math.min(m.nonMsg, b);
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
  }
}
const R = {};
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = [];
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const rk = m.prov + '/' + m.model;
      const b = m.inp + m.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
      if (PAID.has(rk)) {
        const a = R[rk] ??= { prompt: 0, tool: 0, ak: 0, at: 0, u: 0, nonMsg: 0, calls: 0 };
        a.prompt += b; a.calls++;
        for (const p of live) { const t = p.chars * f; if (p.kind === 'tool') a.tool += t; else a[p.kind] += t; }
        a.nonMsg += Math.min(m.nonMsg, b);
      }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
  }
}
for (const [r, a] of Object.entries(R)) {
  console.log(`${r}  calls ${a.calls}  prompt ${(a.prompt / 1e6).toFixed(0)}M`);
  for (const k of ['tool', 'ak', 'nonMsg', 'at', 'u']) console.log(`   ${k.padEnd(7)} ${(a[k] / 1e6).toFixed(0).padStart(5)}M ${(a[k] / a.prompt * 100).toFixed(1)}%`);
}
