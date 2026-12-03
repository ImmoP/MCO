import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus6.json', 'utf8'));
const BPT = 3.0;
const tok = (c) => (c || 0) / BPT;

// ---------- per-call state machine ----------
// live[] entries: {kind:'u'|'at'|'ak'|'tool', chars, cl, hash, key, birth}
const rows = []; // per assistant call
for (const s of C) {
  const bounds = [0, ...s.comps.map((c) => c.at), s.msgs.length];
  for (let e = 0; e < bounds.length - 1; e++) {
    const lo = bounds[e], hi = bounds[e + 1];
    let live = [];
    for (const m of s.msgs.slice(lo, hi)) {
      if (m.k === 'u') { live.push({ kind: 'u', chars: m.chars }); continue; }
      const t = m.inp + m.cr;
      const raw = live.reduce((a, p) => a + p.chars, 0);
      const msgTok = Math.max(0, t - m.nonMsg);
      const f = raw > 0 ? msgTok / raw : 0;
      // class sums
      const cls = { u: 0, at: 0, ak: 0, tool: 0 };
      const byCl = {};
      let dupCopies = 0, dupTok = 0;
      const seenHash = new Map();
      for (const p of live) {
        const tk = p.chars * f / BPT;
        if (p.kind === 'tool') { cls.tool += tk; byCl[p.cl] = (byCl[p.cl] || 0) + tk; }
        else cls[p.kind] += tk;
        if (p.kind === 'tool' && p.hash) {
          if (seenHash.has(p.hash)) { dupCopies++; dupTok += tk; }
          seenHash.set(p.hash, 1);
        }
      }
      // superseded: earlier read of path key that a later read/write in live context replaced
      let supTok = 0, supN = 0;
      const lastByKey = new Map();
      for (let i = live.length - 1; i >= 0; i--) {
        const p = live[i]; if (p.kind !== 'tool' || !p.key) continue;
        if (lastByKey.has(p.key)) { supTok += p.chars * f / BPT; supN++; } else lastByKey.set(p.key, i);
      }
      rows.push({ repo: s.repo, prov: m.prov, model: m.model, i: m.i, e, t, nonMsg: m.nonMsg,
        schema: m.schema, inp: m.inp, cr: m.cr, cost: m.cost, epoch: m.epoch,
        cls, byCl, dupCopies, dupTok, supTok, supN, liveN: live.length,
        liveChars: raw, ctxTok: t });
      live.push({ kind: 'at', chars: m.txt }, { kind: 'ak', chars: m.think });
      for (const c of m.calls) live.push({ kind: 'tool', chars: c.chars, cl: c.cl, hash: c.hash, key: c.key, birth: rows.length - 1 });
    }
  }
}
console.log('calls', rows.length);
const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
const prompt = sum((r) => r.t);
console.log('prompt', (prompt / 1e6).toFixed(0) + 'M');
const classTot = { u: 0, at: 0, ak: 0, tool: 0 };
for (const r of rows) for (const k of Object.keys(classTot)) classTot[k] += r.cls[k];
console.log('nonMsg', (sum((r) => r.nonMsg) / 1e6).toFixed(0) + 'M', (sum((r) => r.nonMsg) / prompt * 100).toFixed(1) + '%');
for (const [k, v] of Object.entries(classTot).sort((a, b) => b[1] - a[1]))
  console.log(' ', k.padEnd(5), (v / 1e6).toFixed(0).padStart(6) + 'M', (v / prompt * 100).toFixed(1) + '%');
console.log('dup exposure', (sum((r) => r.dupTok) / 1e6).toFixed(2) + 'M', (sum((r) => r.dupTok) / sum((r) => r.cls.tool) * 100).toFixed(2) + '% of tool');
console.log('superseded exposure', (sum((r) => r.supTok) / 1e6).toFixed(2) + 'M', (sum((r) => r.supTok) / sum((r) => r.cls.tool) * 100).toFixed(2) + '% of tool');
console.log('tool exposure', (sum((r) => r.cls.tool) / 1e6).toFixed(0) + 'M');
console.log('priced rows', rows.filter((r) => r.cost > 0).length);
// route split
const routes = {};
for (const r of rows) {
  const k = (r.prov || '?') + '/' + (r.model || '?');
  const a = routes[k] ??= { n: 0, prompt: 0, tool: 0, dup: 0, sup: 0, cost: 0 };
  a.n++; a.prompt += r.t; a.tool += r.cls.tool; a.dup += r.dupTok; a.sup += r.supTok; a.cost += r.cost;
}
for (const [k, a] of Object.entries(routes).sort((x, y) => y[1].prompt - x[1].prompt))
  console.log(k.padEnd(46), 'prompt', (a.prompt / 1e6).toFixed(0).padStart(6) + 'M', 'tool%', (a.tool / a.prompt * 100).toFixed(1), 'dup%', (a.dup / a.tool * 100).toFixed(2), 'sup%', (a.sup / a.tool * 100).toFixed(2), 'usd', a.cost.toFixed(2));
