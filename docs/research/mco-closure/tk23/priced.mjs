// Money, strictly on priced sessions, for the two real loop populations.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const pricedSess = C.filter((s) => s.msgs.some((m) => m.cost > 0));
const pMsgs = pricedSess.flatMap((s) => s.msgs);
const PTOK = sum(pMsgs, TOK), P$ = sum(pMsgs, (m) => m.cost || 0);
console.log(`priced sessions ${pricedSess.length}, ${(PTOK / 1e6).toFixed(0)}M tok, $${P$.toFixed(2)}, blended $${(1e6 * P$ / PTOK).toFixed(4)}/M`);

let pCalls = 0, pTok = 0, pUSD = 0, n = 0;
for (const s of pricedSess) {
  const calls = flat(s); const sigs = new Map(); let editN = 0;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const prev = sigs.get(k.hash);
      if (prev && prev.editN < editN) {
        let j = i; n++;
        while (j < calls.length && (j === i || !isEdit(calls[j]))) { pCalls++; pTok += TOK(calls[j].msg); pUSD += calls[j].msg.cost || 0; j++; }
      }
      sigs.set(k.hash, { i, editN });
    }
  });
}
console.log(`spiral windows inside priced sessions: ${n} events, ${pCalls} calls, ${(pTok / 1e6).toFixed(1)}M tok (${(100 * pTok / PTOK).toFixed(2)}% of priced tokens), $${pUSD.toFixed(4)} billed (${(100 * pUSD / P$).toFixed(2)}% of spend)`);

// read-repeat tail inside priced sessions
const isReadish = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool);
let rCalls = 0, rTok = 0, rUSD = 0;
for (const s of pricedSess) {
  const calls = flat(s); const seen = new Map();
  calls.forEach((k, i) => {
    if (!isReadish(k) || !k.hash) return;
    const key = `${k.tool}|${k.arg}|${k.hash}`;
    if (!seen.has(key)) { seen.set(key, i); return; }
    let j = i;
    while (j < calls.length && (j === i || (!isEdit(calls[j]) && `${calls[j].tool}|${calls[j].arg}` === `${k.tool}|${k.arg}`))) { rCalls++; rTok += TOK(calls[j].msg); rUSD += calls[j].msg.cost || 0; j++; }
  });
}
console.log(`read-repeat tails in priced sessions: ${rCalls} calls, ${(rTok / 1e6).toFixed(2)}M tok (${(100 * rTok / PTOK).toFixed(2)}%), $${rUSD.toFixed(4)} (${(100 * rUSD / P$).toFixed(2)}%)`);
console.log(`5% gate on priced spend = $${(0.05 * P$).toFixed(2)}`);
