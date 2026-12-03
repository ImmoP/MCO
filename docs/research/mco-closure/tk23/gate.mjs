// Gate arithmetic + real-loop population (failure runs) + holdout with train-derived threshold.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch|Set-Content|Out-File/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const TOTALTOK = sum(all, TOK), TOTAL$ = sum(all, (m) => m.cost || 0);
const PR = all.filter((m) => (m.cost || 0) > 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);
const R_OUT = sum(PR, (m) => m.costOutput || 0) / sum(PR, (m) => m.outTokens || 0);

// runs of consecutive failing calls, per transcript
const runsOf = (s) => { const out = []; let cur = []; for (const k of flat(s)) { if (k.err) cur.push(k); else { if (cur.length) out.push(cur); cur = []; } } if (cur.length) out.push(cur); return out; };
const runStats = { '>=3': [0, 0], '>=5': [0, 0], '>=8': [0, 0], '>=10': [0, 0] };
const tokensOf = (ks) => sum(ks, (k) => TOK(k.msg) + Math.round((k.chars || 0) / 3.57) * 0);
for (const s of C) for (const r of runsOf(s)) {
  for (const th of [3, 5, 8, 10]) if (r.length >= th) { runStats['>=' + th][0]++; runStats['>=' + th][1] += tokensOf(r); }
}
console.log('failure-run population (consecutive failing calls, no success between):');
for (const [k, v] of Object.entries(runStats)) console.log(`  runs ${k}: ${v[0]} runs, ${(v[1] / 1e6).toFixed(1)}M tok (${(100 * v[1] / TOTALTOK).toFixed(2)}% of all)`);

// sessions with any run >= 5: their whole cost, and cost after the run start
for (const th of [5, 10]) {
  let sess = [], tok = 0, usd = 0, tailTok = 0, n = 0;
  for (const s of C) {
    const rs = runsOf(s).filter((r) => r.length >= th);
    if (!rs.length) continue;
    n++; sess.push(s);
    for (const m of s.msgs) { tok += TOK(m); usd += m.cost || 0; }
    // from the first qualifying run to the transcript end
    const firstK = rs[0][0];
    const idx = flat(s).indexOf(firstK);
    for (const k of flat(s).slice(idx)) tailTok += TOK(k.msg);
  }
  console.log(`\nsessions with a run >=${th}: ${n}, ${(tok / 1e6).toFixed(0)}M tok (whole sessions, ${(100 * tok / TOTALTOK).toFixed(1)}%), $${usd.toFixed(2)}; everything after the first such run: ${(tailTok / 1e6).toFixed(1)}M tok (${(100 * tailTok / TOTALTOK).toFixed(2)}%)`);
}

// gate arithmetic
const GATE_TOK = 0.05 * TOTALTOK;
const GATE$ = 0.05 * TOTAL$;
console.log(`\ngate: 5% = ${(GATE_TOK / 1e6).toFixed(0)}M tokens = $${GATE$.toFixed(2)} (whole corpus)`);
console.log(`measured model-B upper bound: 65.4M tok / $0.007 → ${(65.4e6 / GATE_TOK * 100).toFixed(1)}% of the gate`);
console.log(`even eliminating EVERY failing call would be ${(546e6 / GATE_TOK * 100).toFixed(0)}% of the gate (and is not achievable)`);

// holdout with train-derived trigger: fire when a run reaches 5 consecutive failures; measure the
// tokens spent from that point to the next edit (the part a redirect could compress).
const byTime = [...C].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const cut = Math.floor(byTime.length * 0.6);
const train = new Set(byTime.slice(0, cut).map((s) => s.file));
let trTok = 0, teTok = 0, trT = 0, teT = 0, trCalls = 0, teCalls = 0, trFire = 0, teFire = 0, trAvoid = 0, teAvoid = 0;
for (const s of C) {
  const inTrain = train.has(s.file);
  const c = flat(s);
  for (const m of s.msgs) { if (inTrain) { trTok += TOK(m); trT++; } else { teTok += TOK(m); teT++; } }
  if (inTrain) trCalls += c.length; else teCalls += c.length;
  const rs = runsOf(s).filter((r) => r.length >= 5);
  if (!rs.length) continue;
  if (inTrain) trFire++; else teFire++;
  const idx = c.indexOf(rs[0][0]);
  let a = 0;
  for (let i = idx; i < c.length && !isEdit(c[i]); i++) a += TOK(c[i].msg);
  // count the whole from-trigger-to-end as the at-risk window
  if (inTrain) trAvoid += a; else teAvoid += a;
}
console.log(`\nholdout trigger (run>=5): train fires ${trFire} (${(100 * trAvoid / trTok).toFixed(3)}% of train tokens in window); test fires ${teFire} (${(100 * teAvoid / teTok).toFixed(3)}% of test tokens in window)`);
console.log(`test segment: ${(teTok / 1e6).toFixed(0)}M tok, $${sum(byTime.slice(cut).flatMap((s) => s.msgs), (m) => m.cost || 0).toFixed(2)}`);
