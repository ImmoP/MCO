import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus5.json', 'utf8'));
const all = C.flatMap((s) => s.msgs);
const g = {};
for (const m of all) {
  const k = m.prov + '/' + m.model;
  if (!g[k]) g[k] = { n: 0, priced: 0, inp: 0, cr: 0, out: 0, cIn: 0, cCr: 0, cOut: 0, cwTok: 0, cost: 0 };
  const r = g[k];
  r.n++; r.inp += m.inp; r.cr += m.cr; r.out += m.out; r.cwTok += m.cw; r.cost += m.cost;
  r.cIn += m.cIn; r.cCr += m.cCr; r.cOut += m.cOut;
  if (m.cost > 0) r.priced++;
}
console.log(['route', 'calls', 'priced', 'inTok', 'crTok', 'crShare%', 'in$/Mt', 'cr$/Mt', 'out$/Mt', 'usd'].join('\t'));
for (const k of Object.keys(g).sort((a, b) => g[b].cost - g[a].cost)) {
  const r = g[k];
  const pi = r.inp ? (r.cIn / r.inp) * 1e6 : 0;
  const pc = r.cr ? (r.cCr / r.cr) * 1e6 : 0;
  const po = r.out ? (r.cOut / r.out) * 1e6 : 0;
  const sh = ((r.cr / (r.inp + r.cr)) * 100).toFixed(1);
  console.log([k, r.n, r.priced, r.inp, r.cr, sh, pi.toFixed(4), pc.toFixed(5), po.toFixed(3), r.cost.toFixed(4)].join('\t'));
}
const tot = all.reduce((a, m) => a + m.cost, 0);
const pIn = (all.reduce((a, m) => a + m.cIn, 0) / all.reduce((a, m) => a + m.inp, 0)) * 1e6;
const pCr = (all.reduce((a, m) => a + m.cCr, 0) / all.reduce((a, m) => a + m.cr, 0)) * 1e6;
console.log('TOTAL usd', tot.toFixed(4), 'calls', all.length, 'priced', all.filter((m) => m.cost > 0).length);
console.log('pooled in$/Mt', pIn.toFixed(4), 'cr$/Mt', pCr.toFixed(5), 'ratio', (pIn / pCr).toFixed(1));
console.log('cacheWrite tokens', all.reduce((a, m) => a + m.cw, 0));
