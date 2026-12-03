import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const R = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015 },
  'manifest/auto': { in: 0, cr: 0 }, 'solheim/qwen3.8-27b': { in: 0, cr: 0 } };
const G = 1e6, PH = 20;
for (const K of [0, 8000, 20000]) {
  const agg = {};
  for (const s of C) {
    for (let ci = 0; ci < s.comps.length; ci++) {
      const c = s.comps[ci];
      const hi = ci + 1 < s.comps.length ? s.comps[ci + 1].at : s.msgs.length;
      let idx = -1; for (let i = c.at; i < hi; i++) if (s.msgs[i].k === 'a') { idx = i; break; }
      if (idx < 0) continue;
      const m = s.msgs[idx]; const kept = c.kept ?? c.at;
      const items = [];
      for (let i = kept; i < idx; i++) { const x = s.msgs[i]; if (x.k === 'a') for (const cc of x.calls) items.push({ key: cc.key, chars: cc.chars || 0, t: cc.t }); }
      const b = m.inp + m.cr; const raw = items.reduce((a, p) => a + p.chars, 0) + 1;
      const f = Math.max(0, b - m.nonMsg) / raw;
      let acc = 0; const keep = new Set();
      for (let i = items.length - 1; i >= 0; i--) { acc += items[i].chars * f; keep.add(i); if (acc >= K) break; }
      let cut = 0;
      for (let i = 0; i < items.length; i++) if (!keep.has(i)) { const t = items[i].chars * f; if (t >= 500) cut += t - PH; }
      const rest = s.msgs.slice(idx, hi).filter((x) => x.k === 'a').length;
      const rk = m.prov + '/' + m.model; const k = R[rk] ?? { cr: 0.003 };
      const a = agg[rk] ??= { boundaries: 0, cut: 0, tokCalls: 0, usd: 0, cold: 0 };
      a.boundaries++; a.cut += cut; a.tokCalls += cut * rest; a.usd += (cut * rest * k.cr) / G;
      if (m.cr < 0.05 * b) a.cold++;
    }
  }
  console.log(`\n=== protect newest ${K} tokens ===`);
  for (const [r, a] of Object.entries(agg)) {
    if (!a.cut) continue;
    console.log(` ${r.padEnd(32)} boundaries ${a.boundaries} cold ${a.cold} cut ${(a.cut / 1e3).toFixed(0)}k tok  tokenCalls ${(a.tokCalls / 1e6).toFixed(2)}M  usd ${a.usd.toFixed(4)}  (cut/call ${(a.cut / a.boundaries).toFixed(0)})`);
  }
}
