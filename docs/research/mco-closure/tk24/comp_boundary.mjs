import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const R = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015 },
  'manifest/auto': { in: 0, cr: 0 },
  'solheim/qwen3.8-27b': { in: 0, cr: 0 },
};
const G = 1e6, PH = 20;
// For each compaction boundary: cold? then mask tool results beyond newest K tokens.
// Saving = cut tokens * remaining epoch calls at cr price. Invalidation = 0 if cold.
// Re-fetch proxy: fraction of masked keys called again within the same epoch.
for (const K of [0, 4000, 8000, 20000, 40000]) {
  let cut = 0, save = 0, usd = 0, refetch = 0, maskedN = 0, calls = 0, coldN = 0;
  for (const s of C) {
    for (let ci = 0; ci < s.comps.length; ci++) {
      const c = s.comps[ci];
      const hi = ci + 1 < s.comps.length ? s.comps[ci + 1].at : s.msgs.length;
      let idx = -1;
      for (let i = c.at; i < hi; i++) if (s.msgs[i].k === 'a') { idx = i; break; }
      if (idx < 0) continue;
      const m = s.msgs[idx];
      const kept = c.kept ?? c.at;
      const cold = m.cr < 0.05 * (m.inp + m.cr);
      // live tool results at the boundary
      const items = [];
      for (let i = kept; i < idx; i++) { const x = s.msgs[i]; if (x.k === 'a') for (const cc of x.calls) items.push({ key: cc.key, chars: cc.chars || 0, at: i }); }
      const b = m.inp + m.cr;
      const raw = items.reduce((a, p) => a + p.chars, 0) + 1;
      const f = Math.max(0, b - m.nonMsg) / raw;
      // newest-K protection: walk backwards accumulating tokens
      let acc = 0; const keep = new Set();
      for (let i = items.length - 1; i >= 0; i--) { acc += items[i].chars * f; keep.add(i); if (acc >= K) break; }
      const maskedKeys = [];
      for (let i = 0; i < items.length; i++) {
        if (keep.has(i)) continue;
        const t = items[i].chars * f; if (t < 500) continue;
        cut += t - PH; maskedKeys.push(items[i].key); maskedN++;
      }
      // remaining calls in epoch
      const rest = s.msgs.slice(idx, hi).filter((x) => x.k === 'a').length;
      calls += rest;
      if (cold) coldN++;
      save += 0; // computed below per route
      const k = R[m.prov + '/' + m.model] ?? { cr: 0.003, in: 0.15 };
      const cutHere = maskedKeys.length ? maskedKeys.reduce((a, key) => { const it = items.find((x) => x.key === key); return a + (it.chars * f - PH); }, 0) : 0;
      usd += (cutHere * rest * k.cr) / G;
      // re-fetch proxy
      const laterKeys = new Set();
      for (let i = idx; i < hi; i++) { const x = s.msgs[i]; if (x.k === 'a') for (const cc of x.calls) laterKeys.add(cc.key); }
      for (const key of maskedKeys) if (laterKeys.has(key)) refetch++;
    }
  }
  console.log(`K=${String(K).padStart(5)} tok protected | masked results ${String(maskedN).padStart(4)} | cut ${(cut / 1e6).toFixed(2)}M tok | saved-USD ${usd.toFixed(3)} | re-touched ${maskedN ? (refetch / maskedN * 100).toFixed(0) : 0}% | calls after ${calls} | cold boundaries ${coldN}/80`);
}
