import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const T = sum(all, TOK), DOL = sum(all, (m) => m.cost || 0);
const PR = all.filter((m) => (m.cost || 0) > 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);
const R_OUT = sum(PR, (m) => m.costOutput || 0) / sum(PR, (m) => m.outTokens || 0);

// L5 with carry + redirect cost (redirect = 60 tok added to every remaining call in the window)
let win = 0, carry = 0, redir = 0, eps = 0, pricedWin = 0, pricedCarry = 0, pricedDol = 0, pricedRedirDol = 0;
const dur = [];
for (const s of C) {
  const calls = flat(s); const sigs = new Map(); let editN = 0;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const p = sigs.get(k.hash);
      if (p && p.editN < editN) {
        eps++;
        let j = i;
        while (j < calls.length && (j === i || !isEdit(calls[j]))) {
          win += TOK(calls[j].msg);
          if ((calls[j].msg.cost || 0) > 0) { pricedWin += TOK(calls[j].msg); pricedDol += calls[j].msg.cost || 0; }
          carry += Math.round((calls[j].chars || 0) / 3.57) * Math.max(0, calls.length - j - 1);
          j++;
        }
        redir += 60 * Math.max(0, j - i - 1);
        const a = Date.parse(calls[i].msg.ts), b = Date.parse(calls[Math.max(i, j - 1)].msg.ts);
        if (!isNaN(a) && !isNaN(b)) dur.push((b - a) / 60000);
      }
      sigs.set(k.hash, { i, editN });
    }
  });
}
const tot = win + carry;
console.log(`L5 spiral windows: ${eps} events, own ${(win / 1e6).toFixed(1)}M tok, carry ${(carry / 1e6).toFixed(2)}M, redirect cost ${(redir / 1e6).toFixed(2)}M`);
console.log(`  gross upper bound ${(tot / 1e6).toFixed(1)}M = ${(100 * tot / T).toFixed(2)}% of all tokens`);
console.log(`  priced subset: own ${(pricedWin / 1e6).toFixed(2)}M tok $${pricedDol.toFixed(4)} + carry at cache-read $${(pricedWin ? carry * R_CR * (pricedWin / win) : 0).toFixed(4)}`);
console.log(`  duration: p50 ${dur.sort((a, b) => a - b)[Math.floor(dur.length / 2)]?.toFixed(1)}m, p90 ${dur[Math.floor(dur.length * 0.1)]?.toFixed(1)}m, max ${dur.at(-1)?.toFixed(1)}m, total ${dur.reduce((a, b) => a + b, 0).toFixed(0)}m (${(dur.reduce((a, b) => a + b, 0) / 60).toFixed(1)}h)`);
console.log(`  net if all windows eliminated: ${((tot - redir) / 1e6).toFixed(1)}M = ${(100 * (tot - redir) / T).toFixed(2)}% of tokens; 5% gate = ${(0.05 * T / 1e6).toFixed(0)}M`);
console.log(`  conservative (52% recur, 50% of the window genuinely redundant, redirect paid): ${(((win * 0.52 * 0.5) + (carry * 0.52 * 0.5) - redir) / 1e6).toFixed(1)}M = ${(100 * ((win * 0.52 * 0.5) + (carry * 0.52 * 0.5) - redir) / T).toFixed(2)}%`);
console.log(`  gross as % of gate: ${(100 * tot / (0.05 * T)).toFixed(0)}%; conservative as % of gate: ${(100 * ((win * 0.52 * 0.5) + (carry * 0.52 * 0.5) - redir) / (0.05 * T)).toFixed(1)}%`);

// how many sessions/tokens would a trigger touch, and what fraction of a session
const per = [];
for (const s of C) {
  const calls = flat(s); const sigs = new Map(); let editN = 0, t = 0;
  calls.forEach((k, i) => { if (isEdit(k)) editN++; if (k.err && k.hash) { const p = sigs.get(k.hash); if (p && p.editN < editN) { let j = i; while (j < calls.length && (j === i || !isEdit(calls[j]))) { t += TOK(calls[j].msg); j++; } } sigs.set(k.hash, { i, editN }); } });
  if (t) per.push(t / sum(s.msgs, TOK));
}
per.sort((a, b) => b - a);
console.log(`\ntriggering sessions: ${per.length}/440 (${(100 * per.length / 440).toFixed(0)}%); window share of the session: p50 ${(100 * per[Math.floor(per.length / 2)]).toFixed(1)}%, p90 ${(100 * per[Math.floor(per.length * 0.1)]).toFixed(1)}%, max ${(100 * per[0]).toFixed(1)}%`);
console.log(`sessions where windows are >=5% of their own tokens: ${per.filter((x) => x >= 0.05).length}`);
