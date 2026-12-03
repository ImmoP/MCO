// Precision: within the tail a TE trip exposes, how many tokens sit inside a redundant lane?
import { readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const ERR_RE = new RegExp(String.raw`(Traceback \(most recent call last\)|\b\w*Error\b|\bFAILED\b|\bassert\b|Exception|errors during collection|^# fail [1-9]|^not ok \d|\b[1-9]\d* (?:failing|failures?)\b|Failures: [1-9]|^(?-i:--- FAIL: |FAIL\t|FAIL$))`, 'im');
const EDIT = new Set(['edit', 'write', 'str_replace', 'create']);
const CONTENT = new Set(['read', 'grep', 'glob', 'view']);
const base = (p) => String(p || '').replace(/\\/g, '/').split('/').pop().toLowerCase();
const isEdit = (k) => EDIT.has(k.tool) || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.args?.command || '')));
const fsig = (t) => { if (!t) return null; for (const ln of t.split('\n')) if (ERR_RE.test(ln)) return createHash('md5').update(ln.replace(/0x[0-9a-f]+|\d+|\/\S+/g, '').trim()).digest('hex').slice(0, 10); return null; };
const THR = { min_turns: 20, edit_churn: 4, distinct_edit_files: 3, error_outputs: 6, stagnation: 0.20 };
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.args?.command || '')); }
const T = sum(C.flatMap((s) => s.msgs), TOK);

let tailTok = 0, redundantTok = 0, trips = 0;
const per = [];
for (const s of C) {
  const calls = s.msgs.flatMap((m) => m.calls);
  // TE trip
  let turns = 0, edits = new Map(), errs = 0, reps = 0, sigs = new Map(), trip = -1;
  for (let i = 0; i < calls.length; i++) {
    const k = calls[i]; turns++;
    if (EDIT.has(k.tool)) { const b = base(k.args?.path); if (b) edits.set(b, (edits.get(b) || 0) + 1); }
    const canFail = CONTENT.has(k.tool) ? k.isError === true : k.isError !== false;
    if (k.resultText && canFail && ERR_RE.test(k.resultText)) { errs++; const f = fsig(k.resultText); if (f) { if (sigs.has(f)) reps++; sigs.set(f, (sigs.get(f) || 0) + 1); } }
    const stag = errs ? reps / errs : 0;
    if (trip < 0 && turns >= THR.min_turns && (Math.max(0, ...edits.values()) >= 4 || edits.size >= 3) && errs >= 6 && stag >= 0.2) trip = i;
  }
  if (trip < 0) continue;
  trips++;
  // redundant lanes inside the tail (spiral windows, exact read repeats, verify re-runs, fail repeats)
  const mark = new Set();
  { const sg = new Map(); let en = 0;
    calls.forEach((k, i) => { if (isEdit(k)) en++;
      const f = k.isError ? fsig(k.resultText) : null;
      if (f) { const p = sg.get(f); if (p && p.en < en) { let j = i; while (j < calls.length && (j === i || !isEdit(calls[j]))) { mark.add(j); j++; } } sg.set(f, { i, en }); }
    }); }
  { const seen = new Map();
    calls.forEach((k, i) => { if (!['read', 'grep', 'find', 'glob'].includes(k.tool) || !k.resultText) return;
      const key = `${k.tool}|${JSON.stringify(k.args)}|${createHash('md5').update(k.resultText).digest('hex')}`;
      const p = seen.get(key);
      if (p !== undefined && !calls.slice(p, i).some(isEdit)) mark.add(i);
      else seen.set(key, i); }); }
  let tt = 0, rr = 0;
  for (let i = trip; i < calls.length; i++) { tt += TOK(calls[i].msg); if (mark.has(i)) rr += TOK(calls[i].msg); }
  tailTok += tt; redundantTok += rr;
  per.push({ f: s.file, tt, rr, share: tt ? rr / tt : 0 });
}
per.sort((a, b) => b.tt - a.tt);
console.log(`TE trips: ${trips} sessions; tail ${(tailTok / 1e6).toFixed(0)}M tok (${(100 * tailTok / T).toFixed(2)}%)`);
console.log(`redundant (in a detected loop lane) inside those tails: ${(redundantTok / 1e6).toFixed(0)}M tok = ${(100 * redundantTok / tailTok).toFixed(1)}% of the tail, ${(100 * redundantTok / T).toFixed(2)}% of corpus`);
console.log(`detector precision (redundant share of the exposed population): ${(100 * redundantTok / tailTok).toFixed(1)}%`);
console.log(`\n| session | tail tok (M) | redundant tok (M) | redundant share |`);
console.log(`|---|---:|---:|---:|`);
for (const p of per.slice(0, 10)) console.log(`| ${p.f.slice(0, 26)} | ${(p.tt / 1e6).toFixed(1)} | ${(p.rr / 1e6).toFixed(1)} | ${(100 * p.share).toFixed(1)}% |`);
console.log(`\nif a redirect at the trip removed every redundant call in the tail: ${(redundantTok / 1e6).toFixed(0)}M = ${(100 * redundantTok / T).toFixed(2)}% of tokens = ${(100 * redundantTok / (0.05 * T)).toFixed(0)}% of the 5% gate`);
