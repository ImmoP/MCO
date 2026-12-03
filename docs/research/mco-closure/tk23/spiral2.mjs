// Spiral windows: at each no-progress failure repeat (same failure after further edits), the calls
// from that repeat until the next state change are the redundant part a redirect could collapse.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const TOTALTOK = sum(all, TOK);
const TOTAL$ = sum(all, (m) => m.cost || 0);
const PR = all.filter((m) => (m.cost || 0) > 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);

let eps = [], winCalls = 0, winTok = 0, winCarry = 0, pricedUsd = 0, pricedTok = 0;
for (const s of C) {
  const calls = flat(s);
  const sigs = new Map(); let editN = 0;
  let cur = null;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const prev = sigs.get(k.hash);
      if (prev && prev.editN < editN) {
        // window: this repeat -> next edit (bounded by transcript end)
        let j = i + 1; let n = 1, tok = TOK(k.msg), carry = Math.round((k.chars || 0) / 3.57) * 0;
        while (j < calls.length && !isEdit(calls[j])) { n++; tok += TOK(calls[j].msg); j++; }
        // carry: the repeat's own payload re-sent in the window's later calls
        carry = Math.round((k.chars || 0) / 3.57) * (j - i - 1);
        eps.push({ s, i, n, tok, carry });
        winCalls += n; winTok += tok; winCarry += carry;
        if ((k.msg.cost || 0) > 0) { pricedUsd += k.msg.cost + carry * R_CR; pricedTok += tok + carry; }
      }
      sigs.set(k.hash, { i, editN });
    }
  });
}
const d = eps.map((e) => e.n).sort((a, b) => a - b);
console.log(`no-progress repeat windows (repeat -> next edit): ${eps.length} events in ${new Set(eps.map((e) => e.s.file)).size} transcripts`);
console.log(`  calls ${winCalls} (${(100 * winCalls / all.length).toFixed(2)}%), own tokens ${(winTok / 1e6).toFixed(1)}M (${(100 * winTok / TOTALTOK).toFixed(2)}%), carry ${(winCarry / 1e6).toFixed(1)}M`);
console.log(`  window length p50=${d[Math.floor(d.length / 2)]} p90=${d[Math.floor(d.length * 0.1)]} max=${d.at(-1)}`);
console.log(`  UPPER BOUND if every window were eliminated: ${((winTok + winCarry) / 1e6).toFixed(1)}M tok = ${(100 * (winTok + winCarry) / TOTALTOK).toFixed(2)}% of all tokens`);
console.log(`  priced-subset money: $${pricedUsd.toFixed(4)} on ${pricedTok.toFixed(0)} tok`);
console.log(`  gate = ${(0.05 * TOTALTOK / 1e6).toFixed(0)}M tok → this is ${(100 * (winTok + winCarry) / (0.05 * TOTALTOK)).toFixed(0)}% of the gate`);

// same but only counting windows >= 3 calls (a redirect has time to matter)
const big = eps.filter((e) => e.n >= 3);
console.log(`  windows >=3 calls: ${big.length}, own ${(sum(big, (x) => x.tok) / 1e6).toFixed(1)}M, carry ${(sum(big, (x) => x.carry) / 1e6).toFixed(1)}M → ${(100 * (sum(big, (x) => x.tok) + sum(big, (x) => x.carry)) / TOTALTOK).toFixed(2)}% of all`);
