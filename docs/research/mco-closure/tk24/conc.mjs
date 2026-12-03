import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const G = 1e6, MIN = 500, PH = 20;
const RATE = { 'ollama-cloud/deepseek-v4.1-flash': { in: 0.15, cr: 0.003 }, 'minimax/MiniMax-M3.1-Flash': { in: 0.15, cr: 0.015 } };
const PAID = new Set(Object.keys(RATE));
const trig = 100000, K = 8000;
const evs = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    const ti = calls.findIndex((m) => m.inp + m.cr >= trig);
    if (ti < 0) continue;
    const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
    if (!PAID.has(rk)) continue;
    const live = [];
    for (const m of seg) { if (m === m0) break;
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars || 0 });
    }
    const b = m0.inp + m0.cr, raw = live.reduce((a, p) => a + p.chars, 0);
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
    const k = RATE[rk];
    evs.push({ repo: s.repo, file: s.file.split(/[\\/]/).pop().slice(0, 24), rk, cut, suffix, rest,
      netUsd: (cut * rest * k.cr - suffix * (k.in - k.cr)) / G,
      gainUsd: (cut * rest * k.cr) / G, lossUsd: (suffix * (k.in - k.cr)) / G });
  }
}
evs.sort((a, b) => b.netUsd - a.netUsd);
const net = evs.reduce((a, e) => a + e.netUsd, 0);
console.log('events', evs.length, 'net $', net.toFixed(3));
console.log('net excluding top 1:', (net - evs[0].netUsd).toFixed(3), 'top3:', (net - evs.slice(0, 3).reduce((a, e) => a + e.netUsd, 0)).toFixed(3));
console.log('positive events', evs.filter((e) => e.netUsd > 0).length, 'negative', evs.filter((e) => e.netUsd <= 0).length);
for (const e of evs.slice(0, 6)) console.log(` +${e.netUsd.toFixed(3)} ${e.rk.split('/')[1]} rest ${e.rest} cut ${e.cut.toFixed(0)} suffix ${e.suffix.toFixed(0)} ${e.repo}/${e.file}`);
for (const e of evs.slice(-4)) console.log(` ${e.netUsd.toFixed(3)} ${e.rk.split('/')[1]} rest ${e.rest} cut ${e.cut.toFixed(0)} suffix ${e.suffix.toFixed(0)} ${e.repo}/${e.file}`);
// session count
console.log('distinct files', new Set(evs.map((e) => e.file)).size, 'repos', new Set(evs.map((e) => e.repo)).size);
