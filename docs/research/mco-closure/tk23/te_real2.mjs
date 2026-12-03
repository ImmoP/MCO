// For each TE is_stuck trip: what happened afterwards? (resolved task? further green? how far?)
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
const C = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const ERR_RE = new RegExp(String.raw`(Traceback \(most recent call last\)|\b\w*Error\b|\bFAILED\b|\bassert\b|Exception|errors during collection|^# fail [1-9]|^not ok \d|\b[1-9]\d* (?:failing|failures?)\b|Failures: [1-9]|^(?-i:--- FAIL: |FAIL\t|FAIL$))`, 'im');
const EDIT = new Set(['edit', 'write', 'str_replace', 'create']);
const CONTENT = new Set(['read', 'grep', 'glob', 'view']);
const base = (p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
const fsig = (t) => { if (!t) return null; for (const ln of t.split('\n')) if (ERR_RE.test(ln)) return createHash('md5').update(ln.replace(/0x[0-9a-f]+|\d+|\/\S+/g, '').trim()).digest('hex').slice(0, 10); return null; };
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const THR = { min_turns: 20, edit_churn: 4, distinct_edit_files: 3, error_outputs: 6, stagnation: 0.20, gate_min_turns: 18, gate_error_outputs: 8 };

const T = sum(C.flatMap((s) => s.msgs), TOK);
const rows = [];
for (const s of C) {
  for (const m of s.msgs) for (const k of m.calls) k.msg = m;
  const calls = s.msgs.flatMap((m) => m.calls);
  let turns = 0, edits = new Map(), errs = 0, reps = 0, sigs = new Map(), trip = -1;
  for (let i = 0; i < calls.length; i++) {
    const k = calls[i]; turns++;
    if (EDIT.has(k.tool)) { const b = base(k.args?.path || k.args?.filePath); if (b) edits.set(b, (edits.get(b) || 0) + 1); }
    const canFail = CONTENT.has(k.tool) ? k.isError === true : k.isError !== false;
    if (k.resultText && canFail && ERR_RE.test(k.resultText)) { errs++; const f = fsig(k.resultText); if (f) { if (sigs.has(f)) reps++; sigs.set(f, (sigs.get(f) || 0) + 1); } }
    const churn = Math.max(0, ...edits.values()), distinct = edits.size, stag = errs ? reps / errs : 0;
    if (trip < 0 && turns >= THR.min_turns && (churn >= THR.edit_churn || distinct >= THR.distinct_edit_files) && errs >= THR.error_outputs && stag >= THR.stagnation) trip = i;
  }
  if (trip < 0) continue;
  const tail = calls.slice(trip + 1);
  const tailTok = sum(tail, (k) => TOK(k.msg));
  const tailCalls = tail.length;
  const tailEdits = tail.filter((k) => EDIT.has(k.tool)).length;
  const tailGreen = tail.filter((k) => isVerify(k) && k.isError === false).length;
  const tailFail = tail.filter((k) => k.isError === true).length;
  // last-quarter activity: is the transcript still doing new work at the end?
  const q = tail.slice(Math.floor(tail.length * 0.75));
  const stillWorking = q.filter((k) => EDIT.has(k.tool) || isVerify(k)).length;
  rows.push({ f: s.file, trip, tailCalls, tailTok, tailEdits, tailGreen, tailFail, stillWorking, usd: sum(tail, (k) => k.msg.cost || 0), priced: tail.some((k) => (k.msg.cost || 0) > 0) });
}
rows.sort((a, b) => b.tailTok - a.tailTok);
console.log(`trip sessions ${rows.length}; tail tokens ${(sum(rows, (x) => x.tailTok) / 1e6).toFixed(0)}M (${(100 * sum(rows, (x) => x.tailTok) / T).toFixed(2)}%)`);
console.log(`| session | trip@call | tail calls | tail tok (M) | edits | green verifies | fails | activity in last 25% |`);
console.log(`|---|---:|---:|---:|---:|---:|---:|---:|`);
for (const r of rows) console.log(`| ${r.f.slice(0, 26)} | ${r.trip + 1} | ${r.tailCalls} | ${(r.tailTok / 1e6).toFixed(1)} | ${r.tailEdits} | ${r.tailGreen} | ${r.tailFail} | ${r.stillWorking} |`);
// how many are "short tail" (loop truly ended) vs "long tail with edits/green" (productive continuation)
const dead = rows.filter((r) => r.tailGreen === 0 && r.tailEdits <= 2);
const prod = rows.filter((r) => r.tailGreen > 0 || r.tailEdits > 2);
console.log(`\nafter trip: no green verify and <=2 edits (likely truly dead): ${dead.length} sessions, ${(sum(dead, (x) => x.tailTok) / 1e6).toFixed(1)}M tok`);
console.log(`after trip: further edits or a green verify (intervention would risk correctness): ${prod.length} sessions, ${(sum(prod, (x) => x.tailTok) / 1e6).toFixed(1)}M tok`);
console.log(`  of those, a green verify came after: ${rows.filter((r) => r.tailGreen > 0).length} sessions / ${(sum(rows.filter((r) => r.tailGreen > 0), (x) => x.tailTok) / 1e6).toFixed(0)}M tok`);
console.log(`priced tails: ${rows.filter((r) => r.priced).length} sessions, $${sum(rows.filter((r) => r.priced), (x) => x.usd).toFixed(4)}`);
