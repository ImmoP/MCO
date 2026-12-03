import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, out: 0.60 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, out: 0.60 } };
const CR = { 'ollama-cloud/deepseek-v4.1-flash': 0.003, 'minimax/MiniMax-M3.1-Flash': 0.015 };
const B = {};
for (const s of C) for (const m of s.msgs) {
  if (m.k !== 'a') continue;
  const r = m.prov + '/' + m.model; const a = B[r] ??= { calls: 0, prompt: 0, out: 0, cost: 0, sess: new Set(), comps: 0 };
  a.calls++; a.prompt += m.inp + m.cr; a.out += m.out; a.cost += m.cost;
}
for (const s of C) { const rs = new Set(s.msgs.filter((m) => m.k === 'a').map((m) => m.prov + '/' + m.model)); for (const r of rs) if (B[r]) { B[r].sess.add(s.file); B[r].comps += s.comps.length; } }
const evs = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    const ti = calls.findIndex((m) => m.inp + m.cr >= 100000);
    if (ti < 0) continue;
    const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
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
    for (let j = tIdx.length - 1; j >= 0; j--) { acc += tk(live[tIdx[j]]); keep.add(tIdx[j]); if (acc >= 8000) break; }
    let cut = 0, first = null; const masked = [];
    for (const i of tIdx) { if (keep.has(i)) continue; const t = tk(live[i]); if (t < MIN) continue; cut += t - PH; masked.push(live[i]); if (first === null) first = i; }
    if (cut <= 0) continue;
    let suffix = 0; for (let i = first; i < live.length; i++) suffix += tk(live[i]);
    evs.push({ rk, cut, suffix, rest: calls.length - ti - 1, base: b, cutN: masked.length, ti, total: calls.length });
  }
}
console.log('route'.padEnd(34), 'calls', 'sess', 'comps', 'promptM', 'events', 'cutK', 'restP50', 'gainM', 'lossM', 'netTok%', 'netUSD', 'bill%');
let TG = 0, TL = 0, TP = 0, TB = 0;
for (const r of Object.keys(B).sort((a, b) => B[b].prompt - B[a].prompt)) {
  const b = B[r]; const es = evs.filter((e) => e.rk === r);
  const cut = es.reduce((a, e) => a + e.cut, 0), gain = es.reduce((a, e) => a + e.cut * e.rest, 0), loss = es.reduce((a, e) => a + e.suffix, 0);
  const restP50 = es.length ? es.map((e) => e.rest).sort((x, y) => x - y)[Math.floor(es.length / 2)] : '-';
  let usd = 0;
  if (RATE[r]) usd = (gain * CR[r] - loss * (RATE[r].in - CR[r])) / G;
  console.log(r.padEnd(34), String(b.calls).padStart(5), String(b.sess.size).padStart(4), String(b.comps).padStart(5),
    (b.prompt / 1e6).toFixed(0).padStart(7), String(es.length).padStart(6), (cut / 1e3).toFixed(0).padStart(5), String(restP50).padStart(7),
    (gain / 1e6).toFixed(0).padStart(6), (loss / 1e6).toFixed(0).padStart(6),
    ((gain - loss) / b.prompt * 100).toFixed(1).padStart(6), (RATE[r] ? usd.toFixed(3) : '-').padStart(8),
    (RATE[r] && b.cost ? (usd / b.cost * 100).toFixed(2) : '-').padStart(5));
  TG += gain; TL += loss; TP += b.prompt; TB += b.cost;
}
console.log('TOTAL'.padEnd(34), String(Object.values(B).reduce((a, b) => a + b.calls, 0)).padStart(5), '', '',
  (TP / 1e6).toFixed(0).padStart(7), String(evs.length).padStart(6), '', '', (TG / 1e6).toFixed(0).padStart(6),
  (TL / 1e6).toFixed(0).padStart(6), ((TG - TL) / TP * 100).toFixed(1).padStart(6),
  ((TG - TL) / 1e6).toFixed(0) + 'M', '');
console.log('\nGATE on tokens: net ' + ((TG - TL) / 1e6).toFixed(0) + 'M of ' + (TP / 1e6).toFixed(0) + 'M = ' + ((TG - TL) / TP * 100).toFixed(1) + '%');
