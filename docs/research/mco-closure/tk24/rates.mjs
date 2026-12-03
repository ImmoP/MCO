import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus5.json', 'utf8'));
const all = C.flatMap((s) => s.msgs);
const g = {};
for (const m of all) {
  const k = `${m.prov}/${m.model}`;
  const r = (g[k] ??= { n: 0, priced: 0, inp: 0, cr: 0, out: 0, cIn: 0, cCr: 0, cOut: 0, cw: 0, cost: 0, cwTok: 0 });
  r.n++; r.inp += m.inp; r.cr += m.cr; r.out += m.out; r.cwTok += m.cw; r.cost += m.cost;
  r.cIn += m.cIn; r.cCr += m.cCr; r.cOut += m.cOut;
  if (m.cost > 0) r.priced++;
}
const hdr="route|calls|priced|in$/Mtok|cr$/Mtok|out$/Mtok|crShare|usd";console.log(hdr);
  const pi = r.inp ? r.cIn / r.inp * 1e6 : 0, pc = r.cr ? r.cCr / r.cr * 1e6 : 0, po = r.out ? r.cOut / r.out * 1e6 : 0;
  const share = (r.cr / (r.inp + r.cr) * 100).toFixed(1);
  console.log([k, r.n, r.priced, pi.toFixed(3), pc.toFixed(4), po.toFixed(2), share + '%', r.cost.toFixed(3)].join(' | '));
}
const tot = all.reduce((a, m) => a + m.cost, 0);
console.log('total cost', tot.toFixed(3), 'calls', all.length, 'priced', all.filter((m) => m.cost > 0).length);
// implied ratios
const pIn = all.reduce((a, m) => a + m.cIn, 0) / all.reduce((a, m) => a + m.inp, 0) * 1e6;
const pCr = all.reduce((a, m) => a + m.cCr, 0) / all.reduce((a, m) => a + m.cr, 0) * 1e6;
console.log('pooled input $/Mtok', pIn.toFixed(3), 'cacheRead', pCr.toFixed(4), 'ratio', (pIn / pCr).toFixed(1) + 'x');
console.log('cacheWrite tokens total', all.reduce((a, m) => a + m.cw, 0));
