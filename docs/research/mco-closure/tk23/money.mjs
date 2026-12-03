// Money: (a) actual billed $ on priced calls, (b) counterfactual priced at observed rates (all calls).
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';
const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);
const BPT = 3.57;
const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' || (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isRead = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool);
for (const s of C) { for (const m of s.msgs) { let o = 0; for (const k of m.calls) { k.msg = m; k.id = `${s.file}#${m.idx}#${o++}`; } } for (const m of s.msgs) for (const k of m.calls) if (k.tool === 'bash') k.intent = sig(String(k.arg || '')); }
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const all = C.flatMap((s) => s.msgs);
const T = sum(all, TOK), DOL = sum(all, (m) => m.cost || 0);
const PR = all.filter((m) => (m.cost || 0) > 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);
const R_OUT = sum(PR, (m) => m.costOutput || 0) / sum(PR, (m) => m.outTokens || 0);
const R_IN = sum(PR, (m) => m.costInput || 0) / sum(PR, (m) => m.promptTokens || 0);
const compact = (s, idx) => { const p = (s.cpos || []).find((x) => x > idx); return p === undefined ? s.msgs.length : p; };

const claims = new Map();
const claim = (k, lane) => { if (!claims.has(k.id)) claims.set(k.id, { lane, k }); };
for (const s of C) { const c = flat(s); const sg = new Map(); let en = 0;
  c.forEach((k, i) => { if (isEdit(k)) en++; if (k.err && k.hash) { const p = sg.get(k.hash); if (p && p.en < en) { let j = i; while (j < c.length && (j === i || !isEdit(c[j]))) { claim(c[j], 'spiral'); j++; } } sg.set(k.hash, { i, en }); } }); }
for (const s of C) { let st = []; for (const k of flat(s)) { if (k.err) st.push(k); else { if (st.length >= 3 && !st.some(isEdit) && new Set(st.map((x) => x.hash)).size <= Math.max(1, Math.floor(st.length / 3))) for (const x of st.slice(1)) claim(x, 'streak'); st = []; } } }
for (const s of C) { const c = flat(s); const seen = new Map();
  c.forEach((k, i) => { if (!(k.err && k.tool === 'bash' && k.hash)) return; const key = `${k.arg}|${k.hash}`; const p = seen.get(key);
    if (p !== undefined && !c.slice(p, i).some(isEdit)) claim(k, 'failRepeat'); else seen.set(key, i); }); }
for (const s of C) { const c = flat(s); const seen = new Map();
  c.forEach((k, i) => { if (!isVerify(k)) return; const key = `${k.intent}|${k.arg}`; const p = seen.get(key);
    if (p !== undefined && !c.slice(p, i).some(isEdit)) claim(k, 'verify'); seen.set(key, i); }); }
for (const s of C) { const c = flat(s); const seen = new Map();
  c.forEach((k, i) => { if (!isRead(k) || !k.hash) return; const key = `${k.tool}|${k.arg}|${k.hash}`; const p = seen.get(key);
    if (p !== undefined && !c.slice(p, i).some(isEdit)) claim(k, 'read'); else seen.set(key, i); }); }
{
  const byFile = new Map(C.map((s) => [s.file.replace(/\\/g, '/'), s]));
  const key = (k) => `${k.tool}|${String(k.arg).replace(/\s+/g, ' ').trim()}`;
  for (const s of C.filter((x) => x.parent)) {
    const par = byFile.get(String(s.parent).replace(/\\/g, '/')); if (!par) continue;
    const t0 = Date.parse(s.first);
    const before = new Set(par.msgs.filter((m) => Date.parse(m.ts) < t0).flatMap((m) => m.calls).filter(isRead).map(key));
    for (const k of flat(s)) if (isRead(k) && before.has(key(k))) claim(k, 'subDup');
  }
}
const sessOf = new Map(C.map((s) => [s.file, s]));
let billedOut = 0, billedCar = 0, cfOut = 0, cfCar = 0, cfTok = 0, pricedCalls = 0;
for (const { lane, k } of claims.values()) {
  const s = sessOf.get(k.id.split('#')[0]); const m = k.msg;
  const car = lane === 'subDup' ? 0 : Math.round((k.chars || 0) / BPT) * Math.max(0, compact(s, m.idx) - m.idx - 1);
  billedOut += m.costOutput || 0; billedCar += car * R_CR;
  cfOut += (m.outTokens || 0) * R_OUT; cfCar += car * R_CR; cfTok += (m.outTokens || 0) + car;
  if ((m.cost || 0) > 0) pricedCalls++;
}
console.log(`rates: input $${(R_IN * 1e6).toFixed(3)}/M, cache-read $${(R_CR * 1e6).toFixed(4)}/M, output $${(R_OUT * 1e6).toFixed(2)}/M`);
console.log(`union ${claims.size} calls: own output ${(sum([...claims.values()], (c) => c.k.msg.outTokens || 0) / 1e6).toFixed(2)}M tok + carry ${'…'}`);
console.log(`(a) actual billed on priced calls: output $${billedOut.toFixed(4)} + carry $${billedCar.toFixed(4)} = $${(billedOut + billedCar).toFixed(4)} (${(100 * (billedOut + billedCar) / DOL).toFixed(2)}% of $${DOL.toFixed(2)})`);
console.log(`(b) counterfactual at observed rates for ALL calls: output $${cfOut.toFixed(2)} + carry $${cfCar.toFixed(2)} = $${(cfOut + cfCar).toFixed(2)} (${(100 * (cfOut + cfCar) / DOL).toFixed(2)}% of billed spend)`);
console.log(`    as % of the $${(0.05 * DOL).toFixed(2)} money gate: ${(100 * (cfOut + cfCar) / (0.05 * DOL)).toFixed(0)}%`);
console.log(`    conservative (spiral 52%x50%, others 50%): $${(((cfOut + cfCar) * 0.3)).toFixed(2)} ≈ ${(100 * 0.3).toFixed(0)}% of the union`);
