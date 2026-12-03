import { readFileSync } from 'node:fs';
const C = JSON.parse(readFileSync('corpus7.json', 'utf8'));
// Correct post-compaction view: retained context = msgs[firstKeptEntryId .. currentCall]
const rows = [];
for (const s of C) {
  for (let ci = 0; ci < s.comps.length; ci++) {
    const c = s.comps[ci];
    const hi = ci + 1 < s.comps.length ? s.comps[ci + 1].at : s.msgs.length;
    const kept = c.kept ?? c.at;
    // first assistant call after the record
    let idx = -1;
    for (let i = c.at; i < hi; i++) if (s.msgs[i].k === 'a') { idx = i; break; }
    if (idx < 0) continue;
    const m = s.msgs[idx];
    const live = [];
    for (let i = kept; i < idx; i++) {
      const x = s.msgs[i];
      if (x.k === 'u') live.push({ kind: 'u', chars: x.chars });
      else { live.push({ kind: 'at', chars: x.txt }, { kind: 'ak', chars: x.think });
        for (const cc of x.calls) live.push({ kind: 'tool', chars: cc.chars || 0, key: cc.key, hash: cc.hash }); }
    }
    const b = m.inp + m.cr;
    const raw = live.reduce((a, p) => a + p.chars, 0);
    const f = raw > 0 ? Math.max(0, b - m.nonMsg) / raw : 0;
    let tool = 0, other = 0, nTool = 0, sup = 0, dup = 0;
    const newest = new Map();
    for (let i = live.length - 1; i >= 0; i--) { const p = live[i]; if (p.kind === 'tool') { if (newest.has(p.key)) p.s = true; else newest.set(p.key, i); } }
    const seen = new Set();
    for (const p of live) if (p.kind === 'tool') { if (seen.has(p.hash)) p.d = true; seen.add(p.hash); }
    for (const p of live) {
      const t = p.chars * f;
      if (p.kind === 'tool') { tool += t; nTool++; if (p.s) sup += t; if (p.d) dup += t; } else other += t;
    }
    rows.push({ prov: m.prov, model: m.model, method: c.method, prompt: b, tool, other, nTool, sup, dup,
      keptMsgs: idx - kept, cr: m.cr, inp: m.inp, nonMsg: m.nonMsg });
  }
}
const q = (a, p) => a.slice().sort((x, y) => x - y)[Math.floor(a.length * p)] ?? null;
console.log('n', rows.length);
console.log('post-compaction prompt p50', q(rows.map((r) => r.prompt), 0.5), 'toolTokens p50', q(rows.map((r) => r.tool), 0.5), 'toolShare%', (rows.reduce((a, r) => a + r.tool, 0) / rows.reduce((a, r) => a + r.prompt, 0) * 100).toFixed(1));
console.log('tool results retained p50', q(rows.map((r) => r.nTool), 0.5));
console.log('redundant at boundary: superseded', (rows.reduce((a, r) => a + r.sup, 0) / 1e3).toFixed(0) + 'k tok', 'dup', (rows.reduce((a, r) => a + r.dup, 0) / 1e3).toFixed(0) + 'k tok');
console.log('as share of post-compaction prompt', ((rows.reduce((a, r) => a + r.sup + r.dup, 0) / rows.reduce((a, r) => a + r.prompt, 0)) * 100).toFixed(2) + '%');
const byM = {};
for (const r of rows) { const a = byM[r.method] ??= { n: 0, p: 0, t: 0, s: 0 }; a.n++; a.p += r.prompt; a.t += r.tool; a.s += r.sup + r.dup; }
for (const [k, a] of Object.entries(byM)) console.log(' ', k, 'n', a.n, 'meanPrompt', (a.p / a.n).toFixed(0), 'toolShare%', (a.t / a.p * 100).toFixed(1), 'redundantShare%', (a.s / a.p * 100).toFixed(2));
// cache state at the boundary
console.log('cold boundary (cr<5% prompt)', rows.filter((r) => r.cr < 0.05 * r.prompt).length, '/', rows.length);
