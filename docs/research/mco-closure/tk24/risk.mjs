import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
const MIN = 500, trig = 100000, K = 8000;
const RATE = new Set(['ollama-cloud/deepseek-v4.1-flash', 'minimax/MiniMax-M3.1-Flash']);
const pathOf = (key) => key.replace(/^(read|edit|write|grep|find|glob):/, '').split('|')[0];
let nMask = 0, touchedPath = 0, touchedExact = 0, touchedRead = 0, nEvents = 0;
const examples = [];
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const calls = seg.filter((m) => m.k === 'a');
    const ti = calls.findIndex((m) => m.inp + m.cr >= trig);
    if (ti < 0) continue;
    const m0 = calls[ti]; const rk = m0.prov + '/' + m0.model;
    if (!RATE.has(rk)) continue;
    nEvents++;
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
    const masked = [];
    for (const i of tIdx) { if (keep.has(i)) continue; if (tk(live[i]) < MIN) continue; masked.push(live[i]); }
    // future actions in this epoch after the trigger
    const laterKeys = new Set(), laterPaths = new Set();
    for (const mm of seg.slice(seg.indexOf(m0) + 1)) if (mm.k === 'a') for (const cc of mm.calls) { laterKeys.add(cc.key); laterPaths.add(pathOf(cc.key)); }
    let tEx = 0, tPath = 0;
    for (const p of masked) { nMask++; if (laterKeys.has(p.key)) { touchedExact++; tEx++; }
      const pp = pathOf(p.key); if (pp && pp.length > 2 && laterPaths.has(pp)) { touchedPath++; tPath++; } }
    if (tPath > 0) examples.push({ rk: rk.split('/')[1], n: masked.length, tPath });
  }
}
console.log(`events ${nEvents} masked results ${nMask}`);
console.log(`re-touched exact key: ${touchedExact} (${(touchedExact / nMask * 100).toFixed(1)}%)`);
console.log(`re-touched same path: ${touchedPath} (${(touchedPath / nMask * 100).toFixed(1)}%)`);
console.log('events with >=1 path re-touch:', examples.length, '/', nEvents);
for (const e of examples) console.log(' ', e.rk, 'masked', e.n, 'touched', e.tPath);
