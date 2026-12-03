import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isRead = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool);
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const T = sum(all, TOK), DOL = sum(all, (m) => m.cost || 0);
const PR = all.filter((m) => (m.cost || 0) > 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);
const R_OUT = sum(PR, (m) => m.costOutput || 0) / sum(PR, (m) => m.outTokens || 0);
const GATE_T = 0.05 * T, GATE_D = 0.05 * DOL;

const lanes = [];
const addLane = (name, episodes, calls, tok, usd, sessions, note) => lanes.push({ name, episodes, calls, tok, usd, sessions, note });

// L1 identical failed command + output, no state change
{
  let n = 0, c = 0, tk = 0, us = 0; const ss = new Set(); const sigs = new Set();
  for (const s of C) { const calls = flat(s); const seen = new Map(); calls.forEach((k, i) => {
    if (!(k.err && k.tool === 'bash' && k.hash)) return;
    const key = `${k.arg}|${k.hash}`; const p = seen.get(key);
    if (p !== undefined && !calls.slice(p, i).some(isEdit)) { n++; c++; tk += TOK(k.msg); us += k.msg.cost || 0; ss.add(s.file); sigs.add(s.file + key); }
    else seen.set(key, i);
  }); }
  addLane('identical failed command+output', sigs.size, c, tk, us, ss.size, 'no edit between');
}
// L2 verification re-run with no source change
{
  let c = 0, tk = 0, us = 0, ep = 0; const ss = new Set();
  for (const s of C) { const calls = flat(s); const seen = new Map(); calls.forEach((k, i) => {
    if (!isVerify(k)) return; const key = `${k.intent}|${k.arg}`; const p = seen.get(key);
    if (p !== undefined && !calls.slice(p, i).some(isEdit)) { c++; ep++; tk += TOK(k.msg); us += k.msg.cost || 0; ss.add(s.file); }
    seen.set(key, i);
  }); }
  addLane('verification re-run, no source change', ep, c, tk, us, ss.size, `of ${all.filter((m) => m.calls.some(isVerify)).length} calls with a verify`);
}
// L3 exact repeated read/search, identical payload
{
  let c = 0, tk = 0, us = 0; const ss = new Set(), sigs = new Set();
  for (const s of C) { const calls = flat(s); const seen = new Map(); calls.forEach((k, i) => {
    if (!isRead(k) || !k.hash) return; const key = `${k.tool}|${k.arg}|${k.hash}`; const p = seen.get(key);
    if (p !== undefined && !calls.slice(p, i).some(isEdit)) { c++; tk += TOK(k.msg); us += k.msg.cost || 0; ss.add(s.file); sigs.add(s.file + key); }
    else seen.set(key, i);
  }); }
  addLane('repeated read/search, identical payload', sigs.size, c, tk, us, ss.size, 'no edit between');
}
// L4 no-progress failure streak
{
  let c = 0, tk = 0, us = 0, ep = 0; const ss = new Set();
  for (const s of C) { let st = []; for (const k of flat(s)) {
    if (k.err) st.push(k); else { if (st.length >= 3 && !st.some(isEdit) && new Set(st.map((x) => x.hash)).size <= Math.max(1, Math.floor(st.length / 3))) { ep++; for (const x of st.slice(1)) { c++; tk += TOK(x.msg); us += x.msg.cost || 0; ss.add(s.file); } } st = []; }
  } }
  addLane('no-progress failure streak', ep, c, tk, us, ss.size, '>=3 consecutive fails');
}
// L5 TE-shaped spiral windows
{
  let c = 0, tk = 0, us = 0, ep = 0; const ss = new Set();
  for (const s of C) { const calls = flat(s); const sigs = new Map(); let editN = 0;
    calls.forEach((k, i) => { if (isEdit(k)) editN++;
      if (k.err && k.hash) { const p = sigs.get(k.hash);
        if (p && p.editN < editN) { ep++; let j = i; while (j < calls.length && (j === i || !isEdit(calls[j]))) { c++; tk += TOK(calls[j].msg); us += calls[j].msg.cost || 0; j++; } ss.add(s.file); }
        sigs.set(k.hash, { i, editN }); } }); }
  addLane('TE spiral: same failure after edits', ep, c, tk, us, ss.size, 'repeat -> next edit');
}
// L6 subagent duplication
{
  const byFile = new Map(C.map((s) => [s.file.replace(/\\/g, '/'), s]));
  const key = (k) => `${k.tool}|${String(k.arg).replace(/\s+/g, ' ').trim()}`;
  let c = 0, tk = 0, us = 0, ep = 0; const ss = new Set();
  for (const s of C.filter((x) => x.parent)) { const par = byFile.get(String(s.parent).replace(/\\/g, '/')); if (!par) continue;
    const t0 = Date.parse(s.first); const before = new Set(par.msgs.filter((m) => Date.parse(m.ts) < t0).flatMap((m) => m.calls).filter(isRead).map(key));
    let hit = 0; for (const m of s.msgs) for (const k of m.calls) if (isRead(k) && before.has(key(k))) { c++; hit++; tk += TOK(m); us += m.cost || 0; ss.add(s.file); }
    if (hit) ep++; }
  addLane('subagent re-did parent read/search', ep, c, tk, us, ss.size, 'parent did it before spawn');
}

console.log(`corpus ${C.length} transcripts / ${all.length} calls / ${(T / 1e6).toFixed(0)}M tok / $${DOL.toFixed(2)} (priced 47 sess)`);
console.log(`gate 5% = ${(GATE_T / 1e6).toFixed(0)}M tok = $${GATE_D.toFixed(2)}\n`);
console.log('| episode class | episodes | redundant calls | tokens | % tok | priced $ | % spend | sessions |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|');
let tc = 0, tt = 0, tu = 0;
for (const l of lanes) { console.log(`| ${l.name} | ${l.episodes} | ${l.calls} | ${(l.tok / 1e6).toFixed(2)}M | ${(100 * l.tok / T).toFixed(2)} | ${l.usd.toFixed(3)} | ${(100 * l.usd / DOL).toFixed(2)} | ${l.sessions} |`); tc += l.calls; tt += l.tok; tu += l.usd; }
console.log(`| **total (L1..L6)** | — | ${tc} | ${(tt / 1e6).toFixed(2)}M | ${(100 * tt / T).toFixed(2)} | ${tu.toFixed(3)} | ${(100 * tu / DOL).toFixed(2)} | — |`);
console.log(`\nlargest lane L5 as % of gate: ${(100 * lanes.find((l) => l.name.includes('TE spiral')).tok / GATE_T).toFixed(0)}%`);
const spiral = lanes.find((l) => l.name.includes('TE spiral'));
console.log(`L5 conservative (52% recur x 50% elimination): ${(spiral.tok * 0.52 * 0.5 / 1e6).toFixed(1)}M tok = ${(100 * spiral.tok * 0.52 * 0.5 / T).toFixed(2)}% of all tokens`);
console.log(`L5 redirect cost (60 tok x calls after each trigger to window end)`);
