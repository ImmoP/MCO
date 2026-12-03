// Chronological holdout for the spiral population, with a train-learned trigger.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const byTime = [...C].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const cut = Math.floor(byTime.length * 0.6);
const inTrain = (s) => byTime.indexOf(s) < cut;
const segOf = (s) => (byTime.indexOf(s) < cut ? 'train' : 'test');

const stat = { train: { tok: 0, usd: 0, calls: 0, events: 0, winTok: 0, winUsd: 0, fires: 0, sess: 0 }, test: { tok: 0, usd: 0, calls: 0, events: 0, winTok: 0, winUsd: 0, fires: 0, sess: 0 } };
for (const s of C) {
  const g = stat[segOf(s)]; g.sess++;
  for (const m of s.msgs) { g.tok += TOK(m); g.usd += m.cost || 0; }
  g.calls += flat(s).length;
  const calls = flat(s); const sigs = new Map(); let editN = 0, fired = false;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const prev = sigs.get(k.hash);
      if (prev && prev.editN < editN) {
        g.events++;
        let j = i;
        while (j < calls.length && (j === i || !isEdit(calls[j]))) { g.winTok += TOK(calls[j].msg); g.winUsd += calls[j].msg.cost || 0; j++; }
        fired = true;
      }
      sigs.set(k.hash, { i, editN });
    }
  });
  if (fired) g.fires++;
}
for (const k of ['train', 'test']) {
  const g = stat[k];
  console.log(`${k}: ${g.sess} sess, ${g.calls} calls, ${(g.tok / 1e6).toFixed(0)}M tok, $${g.usd.toFixed(2)}`);
  console.log(`   fires in ${g.fires} sessions (${(100 * g.fires / g.sess).toFixed(0)}%), ${g.events} events; window tokens ${(g.winTok / 1e6).toFixed(1)}M = ${(100 * g.winTok / g.tok).toFixed(2)}% of segment; window $${g.winUsd.toFixed(4)} = ${(100 * g.winUsd / Math.max(1e-9, g.usd)).toFixed(3)}%`);
  console.log(`   5% gate for this segment = ${(0.05 * g.tok / 1e6).toFixed(0)}M tok / $${(0.05 * g.usd).toFixed(2)}`);
}
// per-session distribution of window tokens in test
const per = [];
for (const s of C.filter((x) => !inTrain(x))) {
  const calls = flat(s); const sigs = new Map(); let editN = 0, t = 0;
  calls.forEach((k, i) => {
    if (isEdit(k)) editN++;
    if (k.err && k.hash) {
      const prev = sigs.get(k.hash);
      if (prev && prev.editN < editN) { let j = i; while (j < calls.length && (j === i || !isEdit(calls[j]))) { t += TOK(calls[j].msg); j++; } }
      sigs.set(k.hash, { i, editN });
    }
  });
  if (t) per.push(t / sum(s.msgs, TOK));
}
per.sort((a, b) => b - a);
console.log(`test sessions with a fire: ${per.length}; window share of own session: p50=${(100 * per[Math.floor(per.length / 2)] || 0).toFixed(1)}% max=${(100 * per[0]).toFixed(1)}%`);
