import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const PAID = Object.keys(RATE);

// --- corpus baseline per route
const B = {};
for (const s of C) for (const m of s.msgs) {
  if (m.k !== 'a') continue;
  const r = m.prov + '/' + m.model;
  const a = B[r] ??= { calls: 0, prompt: 0, out: 0, cost: 0, comps: 0, sessions: new Set() };
  a.calls++; a.prompt += m.inp + m.cr; a.out += m.out; a.cost += m.cost;
}
for (const s of C) { const rs = new Set(s.msgs.filter((m) => m.k === 'a').map((m) => m.prov + '/' + m.model));
  for (const r of rs) if (B[r]) { B[r].sessions.add(s.file); B[r].comps += s.comps.length; } }

function batch(trig, K) {
  const evs = [];
  for (const s of C) {
    const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
    for (let e = 0; e < bounds.length - 1; e++) {
      const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
      const calls = seg.filter((m) => m.k === 'a');
      const ti = calls.findIndex((m) => m.inp + m.cr >= trig);
      if (ti < 0) continue;
      const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
      if (!RATE[rk]) continue;
      const live = [];
      for (const m of seg) { if (m === m0) break;
        if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
        live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
        for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0, key: c.key });
      }
      const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m0.nonMsg) / raw : 0;
      const tk = (p) => p.chars * f;
      const tIdx = live.map((p, i) => (p.kind === 'tool' ? i : -1)).filter((i) => i >= 0);
      let acc = 0; const keep = new Set();
      for (let j = tIdx.length - 1; j >= 0; j--) { acc += tk(live[tIdx[j]]); keep.add(tIdx[j]); if (acc >= K) break; }
      let cut = 0, first = null; const masked = [];
      for (const i of tIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue; cut += t - PH; masked.push(live[i]); if (first === null) first = i; }
      if (cut <= 0) continue;
      let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
      const later = new Set();
      for (const mm of seg.slice(seg.indexOf(m0) + 1)) if (mm.k === 'a') for (const cc of mm.calls) later.add(cc.key.split('|')[0]);
      let touched = 0;
      for (const p of masked) if (later.has(p.key.split('|')[0])) touched++;
      evs.push({ file: s.file, cwd: s.cwd, rk, cut, suffix, rest: calls.length - ti - 1, cutN: masked.length, touched, base: b });
    }
  }
  return evs;
}

const evs = batch(100000, 8000);
console.log('=== EVENTS ===');
const byFile = {};
for (const e of evs) { const k = e.cwd + '|' + e.rk; byFile[k] ??= { n: 0, cut: 0, files: new Set() }; byFile[k].n++; byFile[k].cut += e.cut; byFile[k].files.add(e.file); }
for (const [k, v] of Object.entries(byFile).sort((a, b) => b[1].cut - a[1].cut)) console.log(' ', k, 'events', v.n, 'files', v.files.size, 'cutTok', (v.cut / 1e3).toFixed(0) + 'k');
console.log('events', evs.length, 'distinct cwd', new Set(evs.map((e) => e.cwd)).size, 'distinct files', new Set(evs.map((e) => e.file)).size);
console.log('masked results', evs.reduce((a, e) => a + e.cutN, 0), 'path re-touched', evs.reduce((a, e) => a + e.touched, 0));
console.log('rest p10/p50/p90', [0.1, 0.5, 0.9].map((p) => evs.map((e) => e.rest).sort((a, b) => a - b)[Math.floor(evs.length * p)]));

console.log('\n=== PER-ROUTE, OBSERVED PRICES ===');
for (const r of PAID) {
  const es = evs.filter((e) => e.rk === r);
  const b = B[r];
  let g = 0, l = 0, gt = 0, lt = 0;
  for (const e of es) { g += (e.cut * e.rest * CR[r]) / G; l += (e.suffix * (RATE[r].in - CR[r])) / G; gt += e.cut * e.rest; lt += e.suffix; }
  console.log(` ${r}`);
  console.log(`   calls ${b.calls} sessions ${b.sessions.size} comps ${b.comps} prompt ${(b.prompt / 1e6).toFixed(0)}M out ${(b.out / 1e6).toFixed(1)}M bill $${b.cost.toFixed(2)}`);
  console.log(`   events ${es.length} masked ${es.reduce((a, e) => a + e.cutN, 0)}  tokenVol +${(gt / 1e6).toFixed(0)}M -${(lt / 1e6).toFixed(0)}M = +${((gt - lt) / b.prompt * 100).toFixed(1)}% of its prompt`);
  console.log(`   usd +$${g.toFixed(3)} -$${l.toFixed(3)} = ${(g - l >= 0 ? '+' : '')}$${(g - l).toFixed(3)} = ${((g - l) / b.cost * 100).toFixed(2)}% of its bill`);
}
// totals
let G0 = 0, L0 = 0, GT = 0, LT = 0, BILL = 0, PROMPT = 0;
for (const r of PAID) {
  BILL += B[r].cost; PROMPT += B[r].prompt;
  for (const e of evs.filter((x) => x.rk === r)) { G0 += (e.cut * e.rest * CR[r]) / G; L0 += (e.suffix * (RATE[r].in - CR[r])) / G; GT += e.cut * e.rest; LT += e.suffix; }
}
console.log(` TOTAL bill $${BILL.toFixed(2)} prompt ${(PROMPT / 1e6).toFixed(0)}M | net $${(G0 - L0).toFixed(3)} = ${((G0 - L0) / BILL * 100).toFixed(2)}% | tokenVol +${((GT - LT) / 1e6).toFixed(0)}M = ${((GT - LT) / PROMPT * 100).toFixed(1)}% of paid prompt, ${((GT - LT) / 7713e6 * 100).toFixed(1)}% of all prompt`);

console.log('\n=== SENSITIVITY (baseline recomputed at each cache-read price) ===');
for (const mult of [2, 10, 50, 100]) {
  let base = 0, g = 0, l = 0;
  for (const r of PAID) {
    const crP = (RATE[r].in * mult) / 100;
    base += (B[r].prompt * crP + B[r].out * RATE[r].out) / G;
    for (const e of evs.filter((x) => x.rk === r)) { g += (e.cut * e.rest * crP) / G; l += (e.suffix * Math.max(0, RATE[r].in - crP)) / G; }
  }
  console.log(` cr=${String(mult).padStart(3)}% base $${base.toFixed(2)} gain $${g.toFixed(2)} loss $${l.toFixed(2)} net ${(g - l >= 0 ? '+' : '')}$${(g - l).toFixed(2)} = ${((g - l) / base * 100).toFixed(1)}%`);
}
console.log('\n=== BREAK-EVEN remaining calls (observed) ===');
const be = evs.map((e) => (e.suffix * (RATE[e.rk].in - CR[e.rk])) / (e.cut * CR[e.rk])).sort((a, b) => a - b);
console.log(' p10/p50/p90', [0.1, 0.5, 0.9].map((p) => be[Math.floor(be.length * p)].toFixed(1)).join(' / '), ' events profitable', be.filter((x) => x <= 1).length, 'of', be.length);
