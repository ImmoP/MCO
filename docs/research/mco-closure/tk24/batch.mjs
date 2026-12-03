import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 } };
const rt = (r) => RATE[r] ?? { in: 0, cr: 0, out: 0 };
const PAID = new Set(Object.keys(RATE));

// Batch policy: ONE mask decision per epoch, at the first call where prompt >= triggerTok.
// Protect newest K tokens. After masking, freeze for the rest of the epoch (one prefix break).
function batch(triggerTok, K) {
  const per = {}; const evs = [];
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const calls = seg.filter((m) => m.k === 'a');
      if (!calls.length) continue;
      // find trigger call
      let ti = calls.findIndex((m) => m.inp + m.cr >= triggerTok);
      if (ti < 0) continue;
      const m0 = calls[ti];
      // build live set up to m0
      const live = [];
      for (const m of seg) {
        if (m === m0) break;
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, key: c.key, hash: c.hash });
      }
      const b = m0.inp + m0.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
      const tk = (p) => p.chars * f;
      // protect newest K tokens of tool output
      let acc = 0; const keep = new Set();
      const toolIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
      for (let j = toolIdx.length - 1; j >= 0; j--) { acc += tk(live[toolIdx[j]]); keep.add(toolIdx[j]); if (acc >= K) break; }
      let cut = 0; let firstMasked = null; const maskedKeys = new Set();
      for (const i of toolIdx) {
        if (keep.has(i)) continue;
        const t = tk(live[i]); if (t < MIN) continue;
        cut += t - PH; maskedKeys.add(live[i].key); if (firstMasked === null) firstMasked = i;
      }
      if (cut <= 0) continue;
      // invalidated suffix = everything from first masked position to end of context
      let suffix = 0;
      for (let i = firstMasked; i < live.length; i++) suffix += tk(live[i]);
      // remaining calls in epoch after the trigger call
      const rest = calls.length - ti - 1;
      const rk = m0.prov + '/' + m0.model;
      if (!PAID.has(rk)) continue;
      const k = rt(rk);
      const gainTok = cut * rest;
      const lossTok = suffix;              // billed once at input instead of cache
      const a = per[rk] ??= { n: 0, cut: 0, gainTok: 0, lossTok: 0, suffix: 0, rest: 0, calls: 0, prompt: 0, cost: 0, out: 0 };
      a.n++; a.cut += cut; a.gainTok += gainTok; a.lossTok += lossTok; a.suffix += suffix; a.rest += rest;
      a.calls += calls.length; a.prompt += calls.reduce((x, mm) => x + mm.inp + mm.cr, 0); a.cost += calls.reduce((x, mm) => x + mm.cost, 0); a.out += calls.reduce((x, mm) => x + mm.out, 0);
      evs.push({ rk, cut, suffix, rest });
    }
  }
  return { per, evs };
}
const allPaid = (() => {
  let n = 0, p = 0, c = 0, o = 0;
  for (const s of C) for (const m of s.msgs) if (m.k === 'a' && PAID.has(m.prov + '/' + m.model)) { n++; p += m.inp + m.cr; c += m.cost; o += m.out; }
  return { n, p, c, o };
})();
console.log(`paid base: calls ${allPaid.n} prompt ${(allPaid.p / 1e6).toFixed(0)}M cost $${allPaid.c.toFixed(2)}`);
for (const trigger of [60000, 100000, 150000]) {
  for (const K of [8000, 20000, 40000]) {
    const { per, evs } = batch(trigger, K);
    let cut = 0, gain = 0, loss = 0, n = 0, covCalls = 0, covPrompt = 0;
    for (const a of Object.values(per)) { cut += a.cut; gain += a.gainTok; loss += a.lossTok; n += a.n; covCalls += a.calls; covPrompt += a.prompt; }
    const results = {};
    for (const mult of [0.02, 0.1, 0.5, 1.0]) {
      let d = 0;
      for (const [r, a] of Object.entries(per)) {
        const k = rt(r); const crP = k.in * mult;
        const gainUsd = (a.gainTok * crP) / G;
        const lossUsd = (a.lossTok * Math.max(0, k.in - crP)) / G;
        d += gainUsd - lossUsd;
      }
      results[mult] = d;
    }
    const baseUsd = (() => { let s = 0; for (const [r, a] of Object.entries(per)) s += a.cost; return s; })();
    console.log(`trigger ${String(trigger / 1000).padStart(4)}k protect ${String(K / 1000).padStart(2)}k | events ${String(n).padStart(3)} cut ${(cut / 1e6).toFixed(1)}M tok-calls-gain ${(gain / 1e6).toFixed(0)}M loss ${(loss / 1e6).toFixed(1)}M | refetchless | cr2% ${(results[0.02] >= 0 ? '+' : '')}${results[0.02].toFixed(2)} cr10% ${(results[0.1] >= 0 ? '+' : '')}${results[0.1].toFixed(2)} cr50% ${(results[0.5] >= 0 ? '+' : '')}${results[0.5].toFixed(2)} cr100% ${(results[1] >= 0 ? '+' : '')}${results[1].toFixed(2)} | base$${baseUsd.toFixed(2)}`);
  }
}
