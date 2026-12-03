// Faithful port of TE SpiralState + is_stuck + gate_for_judge (DEFAULT_THRESHOLDS) over TK22's
// main-session corpus (resultText retained), so the guard is evaluated as shipped.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
import { createHash } from 'node:crypto';
const C = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const ERR_RE = new RegExp(String.raw`(Traceback \(most recent call last\)|\b\w*Error\b|\bFAILED\b|\bassert\b|Exception|errors during collection|^# fail [1-9]|^not ok \d|\b[1-9]\d* (?:failing|failures?)\b|Failures: [1-9]|^(?-i:--- FAIL: |FAIL\t|FAIL$))`, 'im');
const EDIT = new Set(['edit', 'write', 'str_replace', 'create']);
const CONTENT = new Set(['read', 'grep', 'glob', 'view']);
const base = (p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
const fsig = (t) => { if (!t) return null; for (const ln of t.split('\n')) if (ERR_RE.test(ln)) return createHash('md5').update(ln.replace(/0x[0-9a-f]+|\d+|\/\S+/g, '').trim()).digest('hex').slice(0, 10); return null; };
const THR = { min_turns: 20, edit_churn: 4, distinct_edit_files: 3, error_outputs: 6, stagnation: 0.20, gate_min_turns: 18, gate_error_outputs: 8 };

let stuck = 0, gated = 0, stuckTail = 0, gatedTail = 0, stuckSess = [];
const T = sum(C.flatMap((s) => s.msgs), TOK);
for (const s of C) {
  for (const m of s.msgs) for (const k of m.calls) k.msg = m;
  const calls = s.msgs.flatMap((m) => m.calls);
  let turns = 0, edits = new Map(), errs = 0, reps = 0, sigs = new Map();
  let trip = -1, gate = -1;
  for (let i = 0; i < calls.length; i++) {
    const k = calls[i]; turns++;
    if (EDIT.has(k.tool)) { const b = base(k.args?.path || k.args?.filePath); if (b) edits.set(b, (edits.get(b) || 0) + 1); }
    const canFail = CONTENT.has(k.tool) ? k.isError === true : k.isError !== false;
    if (k.resultText && canFail && ERR_RE.test(k.resultText)) {
      errs++; const f = fsig(k.resultText);
      if (f) { if (sigs.has(f)) reps++; sigs.set(f, (sigs.get(f) || 0) + 1); }
    }
    const churn = Math.max(0, ...edits.values()); const distinct = edits.size;
    const stag = errs ? reps / errs : 0;
    if (trip < 0 && turns >= THR.min_turns && (churn >= THR.edit_churn || distinct >= THR.distinct_edit_files) && errs >= THR.error_outputs && stag >= THR.stagnation) trip = i;
    if (gate < 0 && turns >= THR.gate_min_turns && (reps >= 1 || errs >= THR.gate_error_outputs)) gate = i;
  }
  if (trip >= 0) { stuck++; stuckSess.push(s); stuckTail += sum(calls.slice(trip), (k) => TOK(k.msg)); }
  if (gate >= 0) { gated++; gatedTail += sum(calls.slice(gate), (k) => TOK(k.msg)); }
}
console.log(`TE is_stuck (DEFAULT_THRESHOLDS, faithful port): fires in ${stuck}/${C.length} sessions`);
console.log(`  tokens after the first trip: ${(stuckTail / 1e6).toFixed(1)}M = ${(100 * stuckTail / T).toFixed(2)}% of corpus; ${(100 * stuckTail / (0.05 * T)).toFixed(0)}% of the 5% gate`);
console.log(`  their sessions' total tokens: ${(sum(stuckSess, (s) => sum(s.msgs, TOK)) / 1e6).toFixed(1)}M (${(100 * sum(stuckSess, (s) => sum(s.msgs, TOK)) / T).toFixed(1)}%)`);
console.log(`TE tier-0 gate opens in ${gated}/${C.length}; tokens after gate ${(gatedTail / 1e6).toFixed(0)}M = ${(100 * gatedTail / T).toFixed(1)}% (too loose to act on)`);
