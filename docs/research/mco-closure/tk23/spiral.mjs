// TE-shaped spiral: same failure signature recurring AFTER further edits (no progress), plus
// edit churn per file. This is what a loop guard is built to detect.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const base = (p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const TOTALTOK = sum(all, TOK);

let ep = [], epTok = 0, epCalls = 0;
for (const s of C) {
  const calls = flat(s);
  const sigs = new Map();      // fail hash -> {first, afterEdit count}
  const editsAfter = [];
  let editN = 0;
  const rec = [];
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const prev = sigs.get(k.hash);
      if (prev && prev.editN < editN) {
        // same failure returned after ≥1 more edit: no progress
        rec.push({ s, first: prev.i, i, editsBetween: editN - prev.editN });
        epTok += TOK(k.msg);
        epCalls++;
      }
      sigs.set(k.hash, { i, editN });
    }
  });
  if (rec.length) {
    // collapse to one episode per transcript, spanning first no-progress repeat to its last
    const first = Math.min(...rec.map((r) => r.first)), last = Math.max(...rec.map((r) => r.i));
    let tok = 0; for (let i = first; i <= last; i++) tok += TOK(calls[i].msg);
    ep.push({ s, first, last, n: rec.length, tok, span: last - first + 1 });
  }
}
console.log(`TE-shaped spirals (same failure after further edits): ${ep.length} transcripts, ${epCalls} no-progress failures`);
console.log(`  tokens in the first..last repeat span: ${(sum(ep, (x) => x.tok) / 1e6).toFixed(1)}M (${(100 * sum(ep, (x) => x.tok) / TOTALTOK).toFixed(2)}% of all)`);
console.log(`  repeats per transcript: p50=${ep.map((x) => x.n).sort((a, b) => a - b)[Math.floor(ep.length / 2)]} max=${Math.max(...ep.map((x) => x.n))}`);
console.log(`  span in calls: p50=${ep.map((x) => x.span).sort((a, b) => a - b)[Math.floor(ep.length / 2)]} max=${Math.max(...ep.map((x) => x.span))}`);
for (const x of ep.sort((a, b) => b.tok - a.tok).slice(0, 8)) console.log(`   ${x.s.file.split(/[\\/]/).pop().slice(0, 34).padEnd(34)} repeats ${String(x.n).padStart(2)} span ${String(x.span).padStart(3)} calls ${(x.tok / 1e6).toFixed(2)}M tok`);
const dur = ep.map((x) => { const a = Date.parse(flat(x.s)[x.first].msg.ts), b = Date.parse(flat(x.s)[x.last].msg.ts); return isNaN(a) || isNaN(b) ? 0 : (b - a) / 60000; }).sort((a, b) => a - b);
console.log(`  duration p50=${dur[Math.floor(dur.length / 2)]?.toFixed(1)}m max=${dur.at(-1)?.toFixed(1)}m total=${dur.reduce((a, b) => a + b, 0).toFixed(0)}m`);
// per-file edit churn >= 4 (TE's churn signal) — how often, and does it co-occur with no-progress?
let churn = 0;
for (const s of C) { const m = new Map(); for (const k of flat(s)) if (isEdit(k)) m.set(base(k.arg), (m.get(base(k.arg)) || 0) + 1); if ([...m.values()].some((v) => v >= 4)) churn++; }
console.log(`\ntranscripts with >=4 edits to one file (TE churn): ${churn}/${C.length}`);
