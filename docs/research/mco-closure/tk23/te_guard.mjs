// Would TE's loopguard (default thresholds) fire on this corpus, and what would it save?
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const base = (p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const ERR = /Traceback|\b\w*Error\b|\bFAILED\b|\bassert\b|Exception|^# fail [1-9]|\b[1-9]\d* (?:failing|failures?)\b/;
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const TOTALTOK = sum(all, TOK);

const THR = { min_turns: 20, edit_churn: 4, distinct_edit_files: 3, error_outputs: 6, stagnation: 0.20, gate_min_turns: 18, gate_error_outputs: 8 };
let fired = [], gateFired = [];
for (const s of C) {
  const edits = new Map(); let errs = 0, fails = 0, seen = new Set(), tests = 0, turns = 0, trip = -1, gated = -1;
  const calls = flat(s);
  for (let i = 0; i < calls.length; i++) {
    const k = calls[i]; turns++;
    if (isEdit(k)) edits.set(base(k.arg), (edits.get(base(k.arg)) || 0) + 1);
    if (isVerify(k)) tests++;
    const err = k.err === true || (k.tool === 'bash' && ERR.test('') && false) || k.err === true;
    if (k.err) { errs++; fails++; const h = k.hash || ''; if (h && seen.has(h)) {} else if (h) seen.add(h); }
    // repeated fail sigs: count second+ occurrences of the same (cmd,output) failure
    let rep = 0; if (k.err && k.hash) { const id = `${k.tool}|${k.arg}|${k.hash}`; rep = seen.has(id) ? 1 : 0; seen.add(id); }
    const churn = Math.max(0, ...edits.values());
    const distinct = edits.size;
    const stagnation = errs ? rep / errs : 0;   // TE: repeated_fail_sigs / error_outputs
    const churny = churn >= THR.edit_churn || distinct >= THR.distinct_edit_files;
    const noisy = errs >= THR.error_outputs;
    if (trip < 0 && turns >= THR.min_turns && churny && noisy && stagnation >= THR.stagnation) trip = i;
    if (gated < 0 && turns >= THR.gate_min_turns && errs >= THR.gate_error_outputs) gated = i;
  }
  const st = { s, trip, gated, turns: calls.length, tok: sum(s.msgs, TOK) };
  if (trip >= 0) fired.push(st);
  if (gated >= 0) gateFired.push(st);
}
const tailTok = (list) => sum(list, (x) => sum(flat(x.s).slice(x.trip >= 0 ? x.trip : x.gated), (k) => TOK(k.msg)));
console.log(`TE is_stuck (default thr) fires in ${fired.length}/${C.length} transcripts`);
console.log(`  tokens in those transcripts: ${(sum(fired, (x) => x.tok) / 1e6).toFixed(0)}M (${(100 * sum(fired, (x) => x.tok) / TOTALTOK).toFixed(1)}%)`);
console.log(`  everything AFTER the first trip: ${(tailTok(fired) / 1e6).toFixed(1)}M tok (${(100 * tailTok(fired) / TOTALTOK).toFixed(2)}%) — an upper bound on what abort/nudge could touch`);
console.log(`  median trip at call ${fired.map((x) => x.trip + 1).sort((a, b) => a - b)[Math.floor(fired.length / 2)] ?? '-'} of ${fired.length ? Math.round(sum(fired, (x) => x.turns) / fired.length) : '-'} (mean transcript length)`);
console.log(`TE tier-0 gate (turns>=18 & errors>=8) opens in ${gateFired.length} transcripts; after the gate ${(tailTok(gateFired.map((x) => ({ ...x, trip: -1 }))) / 1e6).toFixed(1)}M tok (${(100 * tailTok(gateFired.map((x) => ({ ...x, trip: -1 }))) / TOTALTOK).toFixed(2)}%)`);
// sessions where trips would fire: 5% gate comparison
console.log(`gate = 387M tok; TE-stuck tail = ${(tailTok(fired) / 1e6).toFixed(1)}M = ${(100 * tailTok(fired) / (0.05 * TOTALTOK)).toFixed(0)}% of the gate`);
