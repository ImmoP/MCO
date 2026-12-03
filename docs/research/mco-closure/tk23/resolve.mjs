// False-positive test: after the no-progress repeat's next edit, does that same failure return?
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);

let ev = 0, recur = 0, resolved = 0, endedAtWindow = 0, laterOk = 0;
const rec = [];
for (const s of C) {
  const calls = flat(s); const sigs = new Map(); let editN = 0;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const prev = sigs.get(k.hash);
      if (prev && prev.editN < editN) {
        ev++;
        // find the next edit after i (window end)
        let j = i + 1; while (j < calls.length && !isEdit(calls[j])) j++;
        if (j >= calls.length) { endedAtWindow++; }
        else {
          const later = calls.slice(j);
          const same = later.some((x) => x.err && x.hash === k.hash);
          if (same) recur++; else resolved++;
          const ok = later.some((x) => !x.err && /^(test:run|build:run|lint:run)$/.test(x.intent || ''));
          if (ok) laterOk++;
        }
        rec.push({ s, i, j });
      }
      sigs.set(k.hash, { i, editN });
    }
  });
}
console.log(`no-progress repeat events: ${ev}`);
console.log(`  session ended at the window (no later edit): ${endedAtWindow}`);
console.log(`  same failure returned after later edits: ${recur} (${(100 * recur / Math.max(1, recur + resolved)).toFixed(0)}% of those that continued) → genuinely stuck`);
console.log(`  same failure did NOT return: ${resolved} (${(100 * resolved / Math.max(1, recur + resolved)).toFixed(0)}%) → self-resolved, intervention is a false positive`);
console.log(`  a verification passed later in the transcript: ${laterOk}`);
// cost of windows that self-resolved (i.e. savings a nudge would NOT have produced)
const selfTok = sum(rec.filter((r) => { const later = flat(r.s).slice(r.j); return !later.some((x) => x.err && x.hash === flat(r.s)[r.i].hash); }), (r) => { let t = 0; for (let z = r.i; z <= r.j && z < flat(r.s).length; z++) t += TOK(flat(r.s)[z].msg); return t; });
console.log(`  window tokens on self-resolved events: ${(selfTok / 1e6).toFixed(1)}M (would be a false positive)`);
// TE-like: how long does a no-progress loop persist (edits between repeats)?
const gaps = rec.map((r) => {
  const calls = flat(r.s); let n = 0; for (let z = r.i; z < r.j; z++) if (isEdit(calls[z])) n++; return n;
});
console.log(`  edits between the repeat and the next edit boundary: p50=${gaps.sort((a, b) => a - b)[Math.floor(gaps.length / 2)]} (1 means the very next edit resumed work)`);
