// Deduped union: each call counted once, by lane precedence; carry computed once per call.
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
const PDOL = sum(PR, (m) => m.cost || 0);
const R_CR = sum(PR, (m) => m.costCacheRead || 0) / sum(PR, (m) => m.cacheRead || 0);
const R_IN = sum(PR, (m) => m.costInput || 0) / sum(PR, (m) => m.promptTokens || 0);
const compact = (s, idx) => { const p = (s.cpos || []).find((x) => x > idx); return p === undefined ? s.msgs.length : p; };

const claims = new Map(); // id -> lane
const claim = (k, lane) => { if (!claims.has(k.id)) claims.set(k.id, { lane, k }); };

// precedence: spiral > streak > failRepeat > verify > read
const laneFns = {
  spiral: () => { for (const s of C) { const c = flat(s); const sg = new Map(); let en = 0;
    c.forEach((k, i) => { if (isEdit(k)) en++;
      if (k.err && k.hash) { const p = sg.get(k.hash);
        if (p && p.en < en) { let j = i; while (j < c.length && (j === i || !isEdit(c[j]))) { claim(c[j], 'spiral'); j++; } }
        sg.set(k.hash, { i, en }); } }); } },
  streak: () => { for (const s of C) { let st = [];
    for (const k of flat(s)) { if (k.err) st.push(k); else { if (st.length >= 3 && !st.some(isEdit) && new Set(st.map((x) => x.hash)).size <= Math.max(1, Math.floor(st.length / 3))) for (const x of st.slice(1)) claim(x, 'streak'); st = []; } } } },
  failRepeat: () => { for (const s of C) { const c = flat(s); const seen = new Map();
    c.forEach((k, i) => { if (!(k.err && k.tool === 'bash' && k.hash)) return; const key = `${k.arg}|${k.hash}`; const p = seen.get(key);
      if (p !== undefined && !c.slice(p, i).some(isEdit)) claim(k, 'failRepeat'); else seen.set(key, i); }); } },
  verify: () => { for (const s of C) { const c = flat(s); const seen = new Map();
    c.forEach((k, i) => { if (!isVerify(k)) return; const key = `${k.intent}|${k.arg}`; const p = seen.get(key);
      if (p !== undefined && !c.slice(p, i).some(isEdit)) claim(k, 'verify'); seen.set(key, i); }); } },
  read: () => { for (const s of C) { const c = flat(s); const seen = new Map();
    c.forEach((k, i) => { if (!isRead(k) || !k.hash) return; const key = `${k.tool}|${k.arg}|${k.hash}`; const p = seen.get(key);
      if (p !== undefined && !c.slice(p, i).some(isEdit)) claim(k, 'read'); else seen.set(key, i); }); } },
};
for (const f of Object.values(laneFns)) f();

// subagent duplication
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
const byLane = {};
let ownTot = 0, carTot = 0, prCalls = 0, prUSD = 0, prTok = 0;
for (const { lane, k } of claims.values()) {
  const s = sessOf.get(k.id.split('#')[0]);
  const m = k.msg;
  const car = lane === 'subDup' ? 0 : Math.round((k.chars || 0) / BPT) * Math.max(0, compact(s, m.idx) - m.idx - 1);
  const st = byLane[lane] ??= { calls: 0, own: 0, car: 0, priced: 0, usd: 0, usdCar: 0, sess: new Set() };
  st.calls++; st.own += TOK(m); st.car += car; st.sess.add(k.id.split('#')[0]);
  ownTot += TOK(m); carTot += car;
  if ((m.cost || 0) > 0) { st.priced++; prCalls++; st.usd += m.cost || 0; prUSD += m.cost || 0; st.usdCar += car * R_CR; prTok += TOK(m) + car; }
}
const GATE_T = 0.05 * T, GATE_D = 0.05 * DOL;
console.log(`tokens ${(T / 1e6).toFixed(0)}M, billed $${DOL.toFixed(2)} (${PR.length} priced calls, 47/440 sessions)`);
console.log(`gate 5% = ${(GATE_T / 1e6).toFixed(0)}M tok / $${GATE_D.toFixed(2)}\n`);
console.log('| lane (deduped) | calls | own tok | carry | total | % of all tok | priced calls | priced $ (billed) | sessions |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const [lane, st] of Object.entries(byLane)) console.log(`| ${lane} | ${st.calls} | ${(st.own / 1e6).toFixed(2)}M | ${(st.car / 1e6).toFixed(2)}M | ${((st.own + st.car) / 1e6).toFixed(2)}M | ${(100 * (st.own + st.car) / T).toFixed(2)} | ${st.priced} | ${st.usd.toFixed(4)} | ${st.sess.size} |`);
console.log(`| **union** | ${[...claims.values()].length} | ${(ownTot / 1e6).toFixed(1)}M | ${(carTot / 1e6).toFixed(1)}M | ${((ownTot + carTot) / 1e6).toFixed(1)}M | ${(100 * (ownTot + carTot) / T).toFixed(2)} | ${prCalls} | ${prUSD.toFixed(4)} | ${new Set([...claims.values()].map((c) => c.k.id.split('#')[0])).size} |`);
console.log(`\nUPPER BOUND (deduped union, all lanes): ${((ownTot + carTot) / 1e6).toFixed(1)}M tok = ${(100 * (ownTot + carTot) / T).toFixed(2)}% of tokens = ${(100 * (ownTot + carTot) / GATE_T).toFixed(0)}% of the gate`);
console.log(`MONETARY, priced calls only: $${prUSD.toFixed(4)} billed on ${prCalls} calls + carry at cache-read $${(carTot * 0 - carTot * 0 + [...claims.values()].reduce((a, c) => { const m = c.k.msg; return a + ((m.cost || 0) > 0 ? Math.round((c.k.chars || 0) / BPT) * Math.max(0, compact(sessOf.get(c.k.id.split('#')[0]), m.idx) - m.idx - 1) * R_CR : 0); }, 0)).toFixed(4)}`);
console.log(`  = ${(100 * (prUSD + [...claims.values()].reduce((a, c) => { const m = c.k.msg; return a + ((m.cost || 0) > 0 ? Math.round((c.k.chars || 0) / BPT) * Math.max(0, compact(sessOf.get(c.k.id.split('#')[0]), m.idx) - m.idx - 1) * R_CR : 0); }, 0)) / PDOL).toFixed(3)}% of priced spend; gate $${GATE_D.toFixed(2)}`);

// conservative
const sp = byLane.spiral, rest = Object.entries(byLane).filter(([n]) => n !== 'spiral');
const cons = (sp.own + sp.car) * 0.52 * 0.5 + rest.reduce((a, [, v]) => a + (v.own + v.car) * 0.5, 0);
console.log(`\nCONSERVATIVE (spiral x52% persistent x50% redundant; others x50%): ${(cons / 1e6).toFixed(1)}M tok = ${(100 * cons / T).toFixed(2)}% of tokens = ${(100 * cons / GATE_T).toFixed(0)}% of gate`);
console.log(`redirect cost model (60 tok x calls remaining in window per episode) already < 0.1M → negligible against either number`);
