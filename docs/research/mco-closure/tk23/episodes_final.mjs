// Episode definition: one (transcript, failure signature) with >=1 recurrence after further edits.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const eps = [];
for (const s of C) {
  const c = flat(s);
  const bySig = new Map();
  let en = 0;
  c.forEach((k, i) => {
    if (isEdit(k)) en++;
    if (!k.err || !k.hash) return;
    const rec = bySig.get(k.hash) ?? { occ: [], editsAt: [] };
    rec.occ.push(i); rec.editsAt.push(en); bySig.set(k.hash, rec);
  });
  for (const [h, rec] of bySig) {
    if (rec.occ.length < 2) continue;
    const progress = rec.editsAt.some((e, j) => j > 0 && e > rec.editsAt[0]);
    if (!progress) continue;
    const first = rec.occ[0], last = rec.occ.at(-1);
    const dur = (Date.parse(c[last].msg.ts) - Date.parse(c[first].msg.ts)) / 60000;
    eps.push({ f: s.file, sig: h, n: rec.occ.length, first, last, span: last - first + 1, dur, tok: sum(c.slice(first, last + 1), (k) => TOK(k.msg)), sub: !!s.parent });
  }
}
console.log(`episodes: ${eps.length} in ${new Set(eps.map((e) => e.f)).size} transcripts (${eps.filter((e) => e.sub).length} in subagents)`);
console.log(`recurrences per episode: p50=${eps.map((e) => e.n).sort((a, b) => a - b)[Math.floor(eps.length / 2)]} max=${Math.max(...eps.map((e) => e.n))}`);
console.log(`span calls: p50=${eps.map((e) => e.span).sort((a, b) => a - b)[Math.floor(eps.length / 2)]} p90=${eps.map((e) => e.span).sort((a, b) => a - b)[Math.floor(eps.length * 0.1)]} max=${Math.max(...eps.map((e) => e.span))}`);
const d = eps.map((e) => e.dur).sort((a, b) => a - b);
console.log(`duration: p50=${d[Math.floor(d.length / 2)].toFixed(1)}m p90=${d[Math.floor(d.length * 0.1)].toFixed(1)}m max=${d.at(-1).toFixed(1)}m total=${d.reduce((a, b) => a + b, 0).toFixed(0)}m`);
console.log(`tokens inside episode spans: ${(sum(eps, (e) => e.tok) / 1e6).toFixed(1)}M`);
const T = sum(C.flatMap((s) => s.msgs), TOK);
console.log(`  = ${(100 * sum(eps, (e) => e.tok) / T).toFixed(2)}% of all tokens (span includes intervening productive work)`);
// episodes with >=3 recurrences = unambiguous loops
const hard = eps.filter((e) => e.n >= 3);
console.log(`\nunambiguous loops (>=3 recurrences of the same failure after edits): ${hard.length} episodes in ${new Set(hard.map((e) => e.f)).size} transcripts`);
console.log(`  span calls ${hard.reduce((a, e) => a + e.span, 0)}, tokens ${(sum(hard, (e) => e.tok) / 1e6).toFixed(1)}M (${(100 * sum(hard, (e) => e.tok) / T).toFixed(2)}%)`);
console.log(`  duration total ${(sum(hard, (e) => e.dur) / 60).toFixed(1)}h, max ${Math.max(...hard.map((e) => e.dur)).toFixed(0)}m`);
