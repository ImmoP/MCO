// Looser, TE-style failure signature (normalized first error line), on the TK22 main-only corpus
// (resultText available). Tests whether byte-identical detection undercounts spirals.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
import { createHash } from 'node:crypto';
const C = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const ERR = /Traceback \(most recent call last\)|\b\w*Error\b|\bFAILED\b|\bassert\b|Exception|^# fail [1-9]|\b[1-9]\d* (?:failing|failures?)\b|not ok \d|Failures: [1-9]/m;
const fsig = (t) => { if (!t) return null; for (const ln of t.split('\n')) if (ERR.test(ln)) return createHash('md5').update(ln.replace(/0x[0-9a-f]+|\d+|\/\S+/g, '').trim()).digest('hex').slice(0, 10); return null; };
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.args?.command || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.args?.command || '')); }
const all = C.flatMap((s) => s.msgs);
const T = sum(all, TOK), DOL = sum(all, (m) => m.cost || 0);

let ev = 0, win = 0, carry = 0, sessions = new Set(), recur = 0, resolved = 0;
for (const s of C) {
  const calls = s.msgs.flatMap((m) => m.calls);
  const sigs = new Map(); let editN = 0;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    const f = k.isError ? fsig(k.resultText) : null;
    if (f) {
      const p = sigs.get(f);
      if (p && p.editN < editN) {
        ev++; sessions.add(s.file);
        let j = i; while (j < calls.length && (j === i || !isEdit(calls[j]))) { win += TOK(calls[j].msg); carry += Math.round((calls[j].resultChars || 0) / 3.57) * Math.max(0, calls.length - j - 1); j++; }
        const later = calls.slice(j);
        if (later.some((x) => x.isError && fsig(x.resultText) === f)) recur++; else resolved++;
      }
      sigs.set(f, { i, editN });
    }
  });
}
console.log(`TE-style normalized failure signature, main-session corpus (${C.length} sess, ${all.length} calls, ${(T / 1e6).toFixed(0)}M tok, $${DOL.toFixed(2)})`);
console.log(`no-progress repeats: ${ev} events in ${sessions.size}/${C.length} sessions`);
console.log(`window own ${(win / 1e6).toFixed(1)}M (${(100 * win / T).toFixed(2)}%), carry ${(carry / 1e6).toFixed(1)}M → gross ${((win + carry) / 1e6).toFixed(1)}M = ${(100 * (win + carry) / T).toFixed(2)}% of tokens`);
console.log(`  as % of the 5% gate: ${(100 * (win + carry) / (0.05 * T)).toFixed(0)}%`);
console.log(`  recurred later ${recur} / self-resolved ${resolved} (${(100 * recur / Math.max(1, recur + resolved)).toFixed(0)}% genuinely stuck)`);
console.log(`  conservative (recur x 50% x windows): ${((win + carry) * (recur / Math.max(1, recur + resolved)) * 0.5 / 1e6).toFixed(1)}M = ${(100 * (win + carry) * (recur / Math.max(1, recur + resolved)) * 0.5 / T).toFixed(2)}% of tokens`);
