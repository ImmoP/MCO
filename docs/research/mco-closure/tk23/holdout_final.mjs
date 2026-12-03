// Chronological holdout on the deduped spiral lane: trigger learned on train, applied to test.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const BPT = 3.57;
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const compact = (s, idx) => { const p = (s.cpos || []).find((x) => x > idx); return p === undefined ? s.msgs.length : p; };
const byTime = [...C].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const cut = Math.floor(byTime.length * 0.6);
const rank = new Map(byTime.map((s, i) => [s.file, i < cut ? 'train' : 'test']));

const agg = { train: { tok: 0, usd: 0, ptok: 0, fireSess: new Set(), win: 0, winCarry: 0, winUsd: 0, rec: 0, self: 0 }, test: { tok: 0, usd: 0, ptok: 0, fireSess: new Set(), win: 0, winCarry: 0, winUsd: 0, rec: 0, self: 0 } };
for (const s of C) {
  const g = agg[rank.get(s.file)];
  for (const m of s.msgs) { g.tok += TOK(m); g.usd += m.cost || 0; if ((m.cost || 0) > 0) g.ptok += TOK(m); }
  const c = flat(s); const sg = new Map(); let en = 0;
  const marks = [];
  c.forEach((k, i) => {
    if (isEdit(k)) en++;
    if (k.err && k.hash) { const p = sg.get(k.hash); if (p && p.en < en) marks.push(i); sg.set(k.hash, { i, en }); }
  });
  if (!marks.length) continue;
  g.fireSess.add(s.file);
  for (const i of marks) {
    let j = i; while (j < c.length && (j === i || !isEdit(c[j]))) { g.win += TOK(c[j].msg); g.winCarry += Math.round((c[j].chars || 0) / BPT) * Math.max(0, compact(s, c[j].msg.idx) - c[j].msg.idx - 1); g.winUsd += c[j].msg.cost || 0; j++; }
    const later = c.slice(j);
    if (later.some((x) => x.err && x.hash === c[i].hash)) g.rec++; else g.self++;
  }
}
for (const k of ['train', 'test']) {
  const g = agg[k];
  console.log(`${k}: ${byTime.filter((s) => rank.get(s.file) === k).length} transcripts, ${(g.tok / 1e6).toFixed(0)}M tok, $${g.usd.toFixed(2)}`);
  console.log(`  fires in ${g.fireSess.size} transcripts (${(100 * g.fireSess.size / byTime.filter((s) => rank.get(s.file) === k).length).toFixed(0)}%)`);
  console.log(`  window own ${(g.win / 1e6).toFixed(1)}M (${(100 * g.win / g.tok).toFixed(2)}% of segment), carry ${(g.winCarry / 1e6).toFixed(1)}M`);
  console.log(`  gross ${((g.win + g.winCarry) / 1e6).toFixed(1)}M = ${(100 * (g.win + g.winCarry) / g.tok).toFixed(2)}% of segment tokens; ${(100 * (g.win + g.winCarry) / (0.05 * g.tok)).toFixed(0)}% of that segment's 5% gate`);
  console.log(`  persistence: ${g.rec} recurred / ${g.self} self-resolved (${(100 * g.rec / Math.max(1, g.rec + g.self)).toFixed(0)}%)`);
  console.log(`  priced money in windows: $${g.winUsd.toFixed(4)} = ${(100 * g.winUsd / Math.max(1e-9, g.usd)).toFixed(3)}% of segment spend`);
}
