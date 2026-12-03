// Missed-population check: long no-edit spans, same-path re-reads, failure density.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const norm = (c) => String(c || '').replace(/\s+/g, ' ').replace(/^(?:cd [^&;]+ && )+/, '').trim();
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch|Set-Content|Out-File/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const TOTALTOK = sum(all, TOK);

// 1. no-edit spans
const spans = [];
for (const s of C) {
  const calls = flat(s); let start = 0;
  for (let i = 0; i <= calls.length; i++) {
    if (i === calls.length || isEdit(calls[i])) {
      const n = i - start;
      if (n >= 15) spans.push({ s, start, n, tok: sum(calls.slice(start, i), (k) => TOK(k.msg)) });
      start = i + 1;
    }
  }
}
spans.sort((a, b) => b.n - a.n);
console.log(`no-edit spans >=15 calls: ${spans.length}, ${sum(spans, (x) => x.n)} calls (${(100 * sum(spans, (x) => x.n) / all.length * 0 + 100 * sum(spans, (x) => x.n) / C.flatMap((s) => flat(s)).length).toFixed(1)}% of calls), ${(sum(spans, (x) => x.tok) / 1e6).toFixed(0)}M tok (${(100 * sum(spans, (x) => x.tok) / TOTALTOK).toFixed(1)}%)`);
console.log(`  top spans (calls, tokensM): ${spans.slice(0, 8).map((x) => `${x.n}/${(x.tok / 1e6).toFixed(1)}`).join(', ')}`);

// 2. same-path re-read regardless of selector
let pathRep = 0, pathRepTok = 0, pathEp = new Set();
for (const s of C) {
  const seen = new Map();
  for (const k of flat(s)) {
    if (!['read', 'grep', 'find', 'glob'].includes(k.tool) || !k.arg) continue;
    const p = k.tool + '|' + norm(k.arg).replace(/:\d+(-\d+)?$|:raw|:conflicts$/, '');
    if (seen.has(p)) { pathRep++; pathRepTok += TOK(k.msg); pathEp.add(`${s.file}|${p}`); }
    else seen.set(p, 1);
  }
}
console.log(`same-path re-reads (any selector): ${pathRep} calls, ${(pathRepTok / 1e6).toFixed(1)}M tok (${(100 * pathRepTok / TOTALTOK).toFixed(2)}%)`);

// 3. failure density & run lengths
const calls = C.flatMap((s) => flat(s));
const errs = calls.filter((k) => k.err);
console.log(`failing calls: ${errs.length} (${(100 * errs.length / calls.length).toFixed(1)}% of 44k calls), ${(sum(errs, (k) => TOK(k.msg)) / 1e6).toFixed(0)}M tok (${(100 * sum(errs, (k) => TOK(k.msg)) / TOTALTOK).toFixed(2)}%)`);
let runs = [];
for (const s of C) {
  const c = flat(s); let n = 0;
  for (const k of c) { if (k.err) n++; else { if (n) runs.push(n); n = 0; } }
  if (n) runs.push(n);
}
runs.sort((a, b) => b - a);
console.log(`failure runs: ${runs.length}, mean ${(runs.reduce((a, b) => a + b, 0) / runs.length).toFixed(1)}, p95 ${runs[Math.floor(runs.length * 0.05)]}, max ${runs[0]}, runs>=5: ${runs.filter((x) => x >= 5).length}, runs>=10: ${runs.filter((x) => x >= 10).length}`);

// 4. "one call = how many tokens"
const PERCALL = sum(all, (m) => (m.promptTokens || 0) + (m.cacheRead || 0)) / all.length;
console.log(`avg prompt per call ${(PERCALL / 1000).toFixed(0)}k tokens; 5% gate = ${(0.05 * TOTALTOK / PERCALL).toFixed(0)} calls`);
