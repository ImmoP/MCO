import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
// For each compaction: route of session, tokensBefore/After, and composition of first post call.
const rows = [];
for (const s of C) {
  for (let ci = 0; ci < s.comps.length; ci++) {
    const c = s.comps[ci];
    const hi = ci + 1 < s.comps.length ? s.comps[ci + 1].at : s.msgs.length;
    const seg = s.msgs.slice(c.at, hi);
    const first = seg.find((m) => m.k === 'a');
    if (!first) continue;
    // composition of that call
    const live = []; let tool = 0, at = 0, ak = 0, u = 0;
    for (const m of seg) {
      if (m.k === 'u') { live.push({ k: 'u', c: m.chars }); continue; }
      if (m === first) break;
      live.push({ k: 'x', c: m.chars });
      for (const cc of m.calls) live.push({ k: 't', c: cc.chars || 0 });
    }
    const prompt = first.inp + first.cr;
    rows.push({ repo: s.repo, prov: first.prov, model: first.model, before: c.before, after: c.after,
      method: c.method, prompt, inp: first.inp, cr: first.cr, nonMsg: first.nonMsg, schema: first.schema,
      epoch: first.epoch, nMsg: seg.length });
  }
}
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)];
console.log('compactions with a following call', rows.length);
console.log('routes', [...new Set(rows.map((r) => r.prov + '/' + r.model))]);
console.log('tokensBefore p10/p50/p90', q(rows.map((r) => r.before), 0.1), q(rows.map((r) => r.before), 0.5), q(rows.map((r) => r.before), 0.9));
console.log('tokensAfter  p10/p50/p90', q(rows.map((r) => r.after), 0.1), q(rows.map((r) => r.after), 0.5), q(rows.map((r) => r.after), 0.9));
console.log('first post call prompt p50', q(rows.map((r) => r.prompt), 0.5), 'cacheRead p50', q(rows.map((r) => r.cr), 0.5), 'input p50', q(rows.map((r) => r.inp), 0.5));
console.log('cold (cr<5% of prompt) count', rows.filter((r) => r.cr < 0.05 * r.prompt).length, '/', rows.length);
console.log('before/after ratio median', q(rows.map((r) => r.after / r.before), 0.5).toFixed(3));
const byMethod = {};
for (const r of rows) { const a = byMethod[r.method] ??= { n: 0, b: 0, a: 0 }; a.n++; a.b += r.before || 0; a.a += r.after || 0; }
for (const [m, a] of Object.entries(byMethod)) console.log(' method', m, 'n', a.n, 'meanBefore', (a.b / a.n).toFixed(0), 'meanAfter', (a.a / a.n).toFixed(0));
