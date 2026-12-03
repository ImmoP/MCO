import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0, MIN = 500, PH = 20;
let cutNoFloor = 0, cutFloor = 0, base = 0, smallTok = 0, nSmall = 0, nBig = 0;
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const seg = s.msgs.slice(bounds[e], bounds[e + 1]);
    const live = []; let n = 0;
    for (const m of seg) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const b = m.inp + m.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
      for (const p of live) {
        if (p.kind !== 'tool') continue;
        const age = n - p.birth; if (age < 10) continue;
        const t = p.chars * f / BPT;
        cutNoFloor += t; if (t >= MIN) cutFloor += t - PH;
        if (t < MIN) { smallTok += t; nSmall++; } else nBig++;
      }
      base += b; n++;
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, birth: n });
    }
  }
}
console.log('base', (base / 1e6).toFixed(0), 'cut(all age>=10, no floor)', (cutNoFloor / 1e6).toFixed(1), (cutNoFloor / base * 100).toFixed(2) + '%');
console.log('cut(with 500-tok floor)', (cutFloor / 1e6).toFixed(1), (cutFloor / base * 100).toFixed(2) + '%');
console.log('small-result tokens in exposure', (smallTok / 1e6).toFixed(1), 'instances', nSmall, 'big instances', nBig);
