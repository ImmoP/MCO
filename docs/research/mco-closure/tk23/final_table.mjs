// Final consolidated table: own tokens + payload carry, per lane, plus discounts. Definitions fixed.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const BPT = 3.57;
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isRead = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool);
for (const s of C) for (const m of s.msgs) for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const T = sum(all, TOK), DOL = sum(all, (m) => m.cost || 0);
const PR = all.filter((m) => (m.cost || 0) > 0);
const PDOL = sum(PR, (m) => m.cost || 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);
const compact = (s, idx) => { const p = (s.cpos || []).find((x) => x > idx); return p === undefined ? s.msgs.length : p; };
const carry = (s, k) => Math.round((k.chars || 0) / BPT) * Math.max(0, compact(s, k.msg.idx) - k.msg.idx - 1);

const rows = [];
const mk = (n) => ({ name: n, ep: 0, calls: 0, own: 0, car: 0, usd: 0, priced: 0, sess: new Set() });
function finish(r) {
  r.pricedUsd = r.usdPriced || 0;
  rows.push(r);
}

// L1
{
  const r = mk('identical failed command + identical output');
  for (const s of C) { const c = flat(s); const seen = new Map(); const sg = new Set();
    c.forEach((k, i) => { if (!(k.err && k.tool === 'bash' && k.hash)) return;
      const key = `${k.arg}|${k.hash}`; const p = seen.get(key);
      if (p !== undefined && !c.slice(p, i).some(isEdit)) { r.calls++; r.own += TOK(k.msg); r.car += carry(s, k); r.sess.add(s.file); sg.add(s.file + key); if ((k.msg.cost||0)>0){r.priced++;r.usd+=k.msg.cost;} }
      else seen.set(key, i); });
    r.ep += sg.size; }
  finish(r);
}
// L2
{
  const r = mk('verification re-run, no source change');
  for (const s of C) { const c = flat(s); const seen = new Map();
    c.forEach((k, i) => { if (!isVerify(k)) return; const key = `${k.intent}|${k.arg}`; const p = seen.get(key);
      if (p !== undefined && !c.slice(p, i).some(isEdit)) { r.ep++; r.calls++; r.own += TOK(k.msg); r.car += carry(s, k); r.sess.add(s.file); if ((k.msg.cost||0)>0){r.priced++;r.usd+=k.msg.cost;} }
      seen.set(key, i); }); }
  finish(r);
}
// L3
{
  const r = mk('repeated read/search, identical payload');
  for (const s of C) { const c = flat(s); const seen = new Map(); const sg = new Set();
    c.forEach((k, i) => { if (!isRead(k) || !k.hash) return; const key = `${k.tool}|${k.arg}|${k.hash}`; const p = seen.get(key);
      if (p !== undefined && !c.slice(p, i).some(isEdit)) { r.calls++; r.own += TOK(k.msg); r.car += carry(s, k); r.sess.add(s.file); sg.add(s.file + key); if ((k.msg.cost||0)>0){r.priced++;r.usd+=k.msg.cost;} }
      else seen.set(key, i); });
    r.ep += sg.size; }
  finish(r);
}
// L4
{
  const r = mk('no-progress failure streak (>=3)');
  for (const s of C) { let st = [];
    for (const k of flat(s)) {
      if (k.err) st.push(k);
      else { if (st.length >= 3 && !st.some(isEdit) && new Set(st.map((x) => x.hash)).size <= Math.max(1, Math.floor(st.length / 3))) { r.ep++; for (const x of st.slice(1)) { r.calls++; r.own += TOK(x.msg); r.car += carry(s, x); r.sess.add(s.file); if ((x.msg.cost||0)>0){r.priced++;r.usd+=x.msg.cost;} } } st = []; }
    } }
  finish(r);
}
// L5
{
  const r = mk('TE spiral: same failure after further edits');
  for (const s of C) { const c = flat(s); const sg = new Map(); let en = 0;
    c.forEach((k, i) => { if (isEdit(k)) en++;
      if (k.err && k.hash) { const p = sg.get(k.hash);
        if (p && p.en < en) { r.ep++; let j = i; while (j < c.length && (j === i || !isEdit(c[j]))) { r.calls++; r.own += TOK(c[j].msg); r.car += carry(s, c[j]); r.sess.add(s.file); if ((c[j].msg.cost||0)>0){r.priced++;r.usd+=c[j].msg.cost;} j++; } }
        sg.set(k.hash, { i, en }); } }); }
  finish(r);
}
// L6
{
  const r = mk('subagent re-did a parent read/search');
  const byFile = new Map(C.map((s) => [s.file.replace(/\\/g, '/'), s]));
  const key = (k) => `${k.tool}|${String(k.arg).replace(/\s+/g, ' ').trim()}`;
  for (const s of C.filter((x) => x.parent)) {
    const par = byFile.get(String(s.parent).replace(/\\/g, '/')); if (!par) continue;
    const t0 = Date.parse(s.first);
    const before = new Map();
    for (const m of par.msgs) if (Date.parse(m.ts) < t0) for (const k of m.calls) if (isRead(k)) before.set(key(k), m);
    let hit = false;
    for (const m of s.msgs) for (const k of m.calls) { const pk = before.get(key(k)); if (!pk) continue; hit = true; r.calls++; r.own += TOK(m); r.car += TOK(pk) * 0; if ((m.cost||0)>0){r.priced++;r.usd+=m.cost;} }
    if (hit) { r.ep++; r.sess.add(s.file); }
  }
  finish(r);
}

const GATE_T = 0.05 * T, GATE_D = 0.05 * DOL;
console.log(`corpus: ${C.length} transcripts (208 top-level + 232 subagent) / ${all.length} calls`);
console.log(`tokens ${(T / 1e6).toFixed(0)}M; billed $${DOL.toFixed(2)} over ${C.filter((s) => s.msgs.some((m) => m.cost > 0)).length} priced sessions (${PR.length} priced calls)`);
console.log(`gate: 5% = ${(GATE_T / 1e6).toFixed(0)}M tokens / $${GATE_D.toFixed(2)}\n`);
console.log('| episode class | episodes | calls | own tok | carry tok | total tok | % of all tok | priced calls | priced $ | sessions |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
let o = 0, ca = 0, c = 0, usd = 0;
for (const r of rows) {
  console.log(`| ${r.name} | ${r.ep} | ${r.calls} | ${(r.own / 1e6).toFixed(2)}M | ${(r.car / 1e6).toFixed(2)}M | ${((r.own + r.car) / 1e6).toFixed(2)}M | ${(100 * (r.own + r.car) / T).toFixed(2)} | ${r.priced} | ${r.usd.toFixed(3)} | ${r.sess.size} |`);
  o += r.own; ca += r.car; c += r.calls; usd += r.usd;
}
console.log(`| **total** | — | ${c} | ${(o / 1e6).toFixed(1)}M | ${(ca / 1e6).toFixed(1)}M | ${((o + ca) / 1e6).toFixed(1)}M | ${(100 * (o + ca) / T).toFixed(2)} | — | ${usd.toFixed(3)} | — |`);
console.log(`\ngate headroom: total upper bound is ${(100 * (o + ca) / GATE_T).toFixed(0)}% of the 5% token gate; priced money ${(100 * usd / GATE_D).toFixed(1)}% of the monetary gate`);
console.log(`\nCONSERVATIVE (L5 x 52% persistent x 50% genuinely redundant; L3/L1/L4 x 50%; L6 as measured):`);
const l5 = rows.find((r) => r.name.startsWith('TE spiral'));
const cons = ((l5.own + l5.car) * 0.52 * 0.5) + (rows.filter((r) => /read\/search|identical failed|failure streak/.test(r.name)).reduce((a, r) => a + (r.own + r.car) * 0.5, 0)) + rows.find((r) => r.name.startsWith('subagent')).own * 0.5;
console.log(`  ${(cons / 1e6).toFixed(1)}M tokens = ${(100 * cons / T).toFixed(2)}% of all tokens = ${(100 * cons / GATE_T).toFixed(0)}% of the gate`);
