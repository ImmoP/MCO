import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const MIN = 500, PH = 20;
// All-route token accounting for the batch policy (token volume gate is route-agnostic).
function batchAll(triggerTok, K) {
  const per = {}; let totalPrompt = 0;
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const calls = seg.filter((m) => m.k === 'a');
      for (const m of calls) totalPrompt += m.inp + m.cr;
      const ti = calls.findIndex((m) => m.inp + m.cr >= triggerTok);
      if (ti < 0) continue;
      const m0 = calls[ti];
      const live = [];
      for (const m of seg) { if (m === m0) break;
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
      }
      const b = m0.inp + m0.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
      const tk = (p) => p.chars * f;
      const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
      let acc = 0; const keep = new Set();
      for (let j = tIdx.length - 1; j >= 0; j--) { acc += tk(live[tIdx[j]]); keep.add(tIdx[j]); if (acc >= K) break; }
      let cut = 0, first = null;
      for (const i of tIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue; cut += t - PH; if (first === null) first = i; }
      if (cut <= 0) continue;
      let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
      const rest = calls.length - ti - 1;
      const r = m0.prov + '/' + m0.model;
      const a = per[r] ??= { n: 0, gain: 0, loss: 0, prompt: 0, calls: 0 };
      a.n++; a.gain += cut * rest; a.loss += suffix; a.prompt += calls.reduce((x, mm) => x + mm.inp + mm.cr, 0); a.calls += calls.length;
    }
  }
  return { per, totalPrompt };
}
for (const [trig, K] of [[100000, 8000], [100000, 20000], [60000, 8000], [150000, 8000]]) {
  const { per, totalPrompt } = batchAll(trig, K);
  let gain = 0, loss = 0;
  for (const a of Object.values(per)) { gain += a.gain; loss += a.loss; }
  console.log(`trigger ${trig / 1000}k protect ${K / 1000}k: totalPrompt ${(totalPrompt / 1e6).toFixed(0)}M  gain ${(gain / 1e6).toFixed(0)}M loss ${(loss / 1e6).toFixed(1)}M  net ${((gain - loss) / totalPrompt * 100).toFixed(1)}% of ALL prompt tokens`);
  for (const [r, a] of Object.entries(per).sort((x, y) => y[1].gain - x[1].gain)) console.log(`   ${r.padEnd(34)} ev ${String(a.n).padStart(3)} gain ${(a.gain / 1e6).toFixed(0).padStart(5)}M loss ${(a.loss / 1e6).toFixed(1).padStart(5)}M  net% of its prompt ${((a.gain - a.loss) / a.prompt * 100).toFixed(1)}`);
}
