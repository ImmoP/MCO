import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = {
  'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003, out: 0.60 },
  'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015, out: 0.60 },
};
const PAID = new Set(Object.keys(RATE));
// baseline per route
const base = {};
for (const s of C) for (const m of s.msgs) {
  if (m.k !== 'a') continue;
  const r = m.prov + '/' + m.model;
  const a = base[r] ??= { calls: 0, prompt: 0, cost: 0, out: 0, inp: 0, cr: 0, maxPrompt: 0 };
  a.calls++; a.prompt += m.inp + m.cr; a.cost += m.cost; a.out += m.out; a.inp += m.inp; a.cr += m.cr;
  a.maxPrompt = Math.max(a.maxPrompt, m.inp + m.cr);
}
console.log('route baseline');
for (const [r, a] of Object.entries(base)) if (PAID.has(r)) console.log(` ${r} calls ${a.calls} prompt ${(a.prompt / 1e6).toFixed(0)}M inp ${(a.inp / 1e6).toFixed(0)}M cr ${(a.cr / 1e6).toFixed(0)}M out ${(a.out / 1e6).toFixed(0)}M cost $${a.cost.toFixed(2)} maxPrompt ${a.maxPrompt}`);

// Batch policy with re-fetch measurement
function batch(triggerTok, K) {
  const per = {}; const evs = [];
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const calls = seg.filter((m) => m.k === 'a');
      const ti = calls.findIndex((m) => m.inp + m.cr >= triggerTok);
      if (ti < 0) continue;
      const m0 = calls[ti];
      const rk = m0.prov + '/' + m0.model;
      if (!PAID.has(rk)) continue;
      const live = [];
      for (const m of seg) { if (m === m0) break;
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, key: c.key, hash: c.hash });
      }
      const b = m0.inp + m0.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
      const tk = (p) => p.chars * f;
      const toolIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
      let acc = 0; const keep = new Set();
      for (let j = toolIdx.length - 1; j >= 0; j--) { acc += tk(live[toolIdx[j]]); keep.add(toolIdx[j]); if (acc >= K) break; }
      let cut = 0; let first = null; const masked = [];
      for (const i of toolIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue;
        cut += t - PH; masked.push(i); if (first === null) first = i; }
      if (cut <= 0) continue;
      let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
      const rest = calls.length - ti - 1;
      // re-touch: masked key called again after m0 in this epoch
      const later = new Set();
      for (const mm of seg.slice(seg.indexOf(m0) + 1)) if (mm.k === 'a') for (const cc of mm.calls) later.add(cc.key);
      let touched = 0;
      for (const i of masked) if (later.has(live[i].key)) touched++;
      const a = per[rk] ??= { n: 0, cut: 0, gain: 0, loss: 0, rest: 0, cutN: 0, touched: 0 };
      a.n++; a.cut += cut; a.cutN += masked.length; a.gain += cut * rest; a.loss += suffix; a.rest += rest; a.touched += touched;
      evs.push({ rk, cut, suffix, rest, touched, nMask: masked.length });
    }
  }
  return { per, evs };
}

const policies = [['100k/8k', 100000, 8000], ['100k/20k', 100000, 20000], ['100k/40k', 100000, 40000], ['60k/8k', 60000, 8000], ['150k/8k', 150000, 8000]];
console.log('\n=== batch policy at actual observed prices ===');
for (const [label, trig, K] of policies) {
  const { per, evs } = batch(trig, K);
  let totGainUsd = 0, totLossUsd = 0, totGainTok = 0, totLossTok = 0, n = 0;
  const parts = [];
  for (const [r, a] of Object.entries(per)) {
    const k = RATE[r];
    const gainUsd = (a.gain * k.cr) / G;
    const lossUsd = (a.loss * Math.max(0, k.in - k.cr)) / G;
    totGainUsd += gainUsd; totLossUsd += lossUsd; totGainTok += a.gain; totLossTok += a.loss; n += a.n;
    parts.push({ r, n: a.n, cut: a.cut, gain: a.gain, loss: a.loss, gainUsd, lossUsd, rest: a.rest / a.n,
      touched: a.touched, cutN: a.cutN });
  }
  const netUsd = totGainUsd - totLossUsd;
  const basePaid = 14.56;
  console.log(`\n[${label}] events ${n}  cut ${(parts.reduce((x, p) => x + p.cut, 0) / 1e6).toFixed(2)}M tok  tokenCalls +${(totGainTok / 1e6).toFixed(0)}M -${(totLossTok / 1e6).toFixed(1)}M  net tok ${((totGainTok - totLossTok) / 1099e6 * 100).toFixed(1)}% of paid prompt`);
  for (const p of parts) {
    const k = RATE[p.r];
    console.log(`   ${p.r.split('/')[1].padEnd(22)} ev ${String(p.n).padStart(2)} cut ${(p.cut / 1e3).toFixed(0)}k gain ${(p.gain / 1e6).toFixed(0)}M loss ${(p.loss / 1e6).toFixed(1)}M usd +${p.gainUsd.toFixed(2)} -${p.lossUsd.toFixed(2)} net ${(p.gainUsd - p.lossUsd).toFixed(2)} meanRest ${p.rest.toFixed(0)} reTouched ${p.touched}/${p.cutN}`);
  }
  console.log(`   NET $${netUsd.toFixed(2)} of $${basePaid.toFixed(2)} = ${(netUsd / basePaid * 100).toFixed(1)}%   (token volume ${((totGainTok - totLossTok) / 1099e6 * 100).toFixed(1)}%)`);
}
