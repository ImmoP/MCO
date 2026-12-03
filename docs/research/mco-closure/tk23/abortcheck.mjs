// Would aborting/killing at a long failure run have destroyed productive work?
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
let n = 0, recovered = 0, editedAfter = 0, passedAfter = 0, tokAfter = 0, sess = new Set();
const detail = [];
for (const s of C) {
  const calls = flat(s); let cur = [];
  const runs = [];
  for (let i = 0; i < calls.length; i++) { if (calls[i].err) cur.push(i); else { if (cur.length) runs.push(cur); cur = []; } }
  if (cur.length) runs.push(cur);
  for (const r of runs.filter((x) => x.length >= 10)) {
    n++; sess.add(s.file);
    const start = r[0], end = r.at(-1);
    const after = calls.slice(end + 1);
    const t = sum(calls.slice(start), (k) => TOK(k.msg)); tokAfter += t;
    const ed = after.some(isEdit); if (ed) editedAfter++;
    const ok = after.some((k) => isVerify(k) && !k.err); if (ok) passedAfter++;
    if (ed || ok) recovered++;
    detail.push({ f: s.file.split(/[\\/]/).pop().slice(0, 30), len: r.length, after: after.length, ed, ok, tok: t });
  }
}
console.log(`failure runs >=10 calls: ${n} in ${sess.size} transcripts`);
console.log(`  an edit followed the run: ${editedAfter}/${n}; a verification passed afterwards: ${passedAfter}/${n}; either: ${recovered}/${n} (${(100 * recovered / n).toFixed(0)}%)`);
console.log(`  tokens from the run's first failure to transcript end: ${(tokAfter / 1e6).toFixed(0)}M`);
for (const d of detail.sort((a, b) => b.tok - a.tok).slice(0, 8)) console.log(`   ${d.f.padEnd(30)} run ${String(d.len).padStart(2)} then ${String(d.after).padStart(3)} more calls, edit=${d.ed} green=${d.ok}, ${(d.tok / 1e6).toFixed(1)}M tok from trigger`);
