// TK23: two savings models + priced-only money + holdout, over corpus4.json.
// Model A (marginal): the redundant call is replaced by another step -> save its output tokens
//   plus its result payload re-injected into later prompts.
// Model B (tail upper bound): the redirect collapses the loop -> the calls from the first repeat
//   until the next state change vanish entirely (their own prompt + output + carry).
import { readFileSync, writeFileSync } from 'node:fs';
import { sig } from './classify.mjs';

const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const norm = (c) => String(c || '').replace(/\s+/g, ' ').replace(/^(?:cd [^&;]+ && )+/, '').trim();
const BPT = 3.57;
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);

const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' ||
  (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch|Set-Content|Out-File/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isReadish = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool) ||
  (k.tool === 'bash' && /^(fs:read|fs:search|fs:list)$/.test(k.intent || ''));

for (const s of C) {
  for (const m of s.msgs) { m.ord = 0; for (const k of m.calls) { k.msg = m; m.ord++; k.pos = `${s.file}#${m.idx}#${m.ord}`; } }
  for (const m of s.msgs) for (const k of m.calls) if (k.tool === 'bash') k.intent = sig(String(k.arg || ''));
}
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const allMsgs = C.flatMap((s) => s.msgs);
const PRICED = allMsgs.filter((m) => (m.cost || 0) > 0);
const R_CR = sum(PRICED, (m) => m.costCacheRead || 0) / sum(PRICED, (m) => m.cacheRead || 0);
const R_OUT = sum(PRICED, (m) => m.costOutput || 0) / sum(PRICED, (m) => m.outTokens || 0);
const TOTAL$ = sum(allMsgs, (m) => m.cost || 0);
const TOTALTOK = sum(allMsgs, TOK);

// ---------- detectors ----------
const L = { failRepeat: [], failStreak: [], verifyPostGreen: [], verifyRerunFail: [], readRepeat: [] };
for (const s of C) {
  const calls = flat(s);
  const seenFail = new Map(), seenRead = new Map(), lastVerify = new Map();
  let streak = [];
  const close = () => {
    if (streak.length >= 3 && !streak.some(isEdit) && new Set(streak.map((x) => x.hash)).size <= Math.max(1, Math.floor(streak.length / 3)))
      L.failStreak.push({ sess: s, first: streak[0], calls: streak.slice(1) });   // save all but the first failure
    streak = [];
  };
  calls.forEach((k, i) => {
    const changed = (a) => a !== undefined && calls.slice(a, i).some(isEdit);
    const h = k.hash || '';
    if (k.err) streak.push(k); else close();
    if (k.err && k.tool === 'bash' && h) {
      const fk = `${norm(k.arg)}|${h}`; const p = seenFail.get(fk);
      if (p !== undefined && !changed(p)) L.failRepeat.push({ sess: s, first: calls[p], call: k, i });
      else seenFail.set(fk, i);
    }
    if (isVerify(k)) {
      const vk = `${k.intent}|${norm(k.arg)}`; const p = lastVerify.get(vk);
      if (p !== undefined && !changed(p)) L[k.err ? 'verifyRerunFail' : 'verifyPostGreen'].push({ sess: s, first: calls[p], call: k, i });
      lastVerify.set(vk, i);
    }
    if (isReadish(k) && h) {
      const rk = `${k.tool}|${norm(k.arg)}|${h}`; const p = seenRead.get(rk);
      if (p !== undefined && !changed(p)) L.readRepeat.push({ sess: s, first: calls[p], call: k, i });
      else seenRead.set(rk, i);
    }
  });
  close();
}
// lane precedence: failStreak > failRepeat > verify > readRepeat
const claimed = new Set();
const take = (list) => list.filter((e) => { const id = e.call.pos; if (claimed.has(id)) return false; claimed.add(id); return true; });
const U = {};
U.failStreak = L.failStreak.filter((ep) => { const fresh = ep.calls.filter((k) => !claimed.has(k.pos)); fresh.forEach((k) => claimed.add(k.pos)); return fresh.length; }).map((ep) => ({ ...ep, calls: ep.calls.filter((k) => claimed.has(k.pos)) }));
for (const lane of ['failRepeat', 'verifyPostGreen', 'verifyRerunFail', 'readRepeat']) U[lane] = take(L[lane]);

const compactAfter = (s, idx) => { const p = (s.cpos || []).find((x) => x > idx); return p === undefined ? s.msgs.length : p; };
const carryTok = (sess, k) => Math.round((k.chars || 0) / BPT) * Math.max(0, compactAfter(sess, k.msg.idx) - k.msg.idx - 1);

// ---------- Model A: marginal ----------
const A = {};
let aTot = { calls: 0, out: 0, carry: 0, tok: 0, usd: 0, pricedCalls: 0, pricedUsd: 0, pricedTok: 0, episodes: 0, sessions: new Set() };
const rows = [];
for (const lane of ['failRepeat', 'verifyPostGreen', 'verifyRerunFail', 'readRepeat']) {
  const r = { lane, episodes: 0, calls: 0, out: 0, carry: 0, tok: 0, usd: 0, pricedCalls: 0, pricedUsd: 0, pricedTok: 0, sessions: new Set(), sub: 0 };
  const sigs = new Set();
  for (const e of U[lane]) {
    sigs.add(`${e.sess.file}|${e.call.tool}|${norm(e.call.arg).slice(0, 60)}`);
    const m = e.call.msg, out = m.outTokens || 0, c = carryTok(e.sess, e.call);
    r.calls++; r.out += out; r.carry += c; r.tok += out + c; r.usd += out * R_OUT + c * R_CR;
    if ((m.cost || 0) > 0) { r.pricedCalls++; r.pricedUsd += m.cost + c * R_CR; r.pricedTok += out + c; }
    r.sessions.add(e.sess.file); if (e.sess.parent) r.sub++;
  }
  r.episodes = sigs.size;
  rows.push(r);
}
{
  const r = { lane: 'failStreak', episodes: U.failStreak.length, calls: 0, out: 0, carry: 0, tok: 0, usd: 0, pricedCalls: 0, pricedUsd: 0, pricedTok: 0, sessions: new Set(), sub: 0 };
  for (const ep of U.failStreak) for (const k of ep.calls) {
    const m = k.msg, out = m.outTokens || 0, c = carryTok(ep.sess, k);
    r.calls++; r.out += out; r.carry += c; r.tok += out + c; r.usd += out * R_OUT + c * R_CR;
    if ((m.cost || 0) > 0) { r.pricedCalls++; r.pricedUsd += m.cost + c * R_CR; r.pricedTok += out + c; }
    r.sessions.add(ep.sess.file); if (ep.sess.parent) r.sub++;
  }
  rows.push(r);
}
for (const r of rows) for (const k of ['episodes', 'calls', 'out', 'carry', 'tok', 'usd', 'pricedCalls', 'pricedUsd', 'pricedTok']) aTot[k] += r[k];

// ---------- Model B: loop tail ----------
// tail = calls from the repeat until the next edit / transcript end, same signature (streaks: until a success)
const tail = { calls: 0, tok: 0, usd: 0, carry: 0, pricedCalls: 0, pricedUsd: 0, pricedTok: 0, episodes: 0, sessions: new Set(), perLane: {} };
const tailCallsPriced = [];
function addTail(sess, fromIdx, sigKey, isStreak) {
  const calls = flat(sess);
  let tok = 0, usd = 0, n = 0, carry = 0;
  for (let i = fromIdx; i < calls.length; i++) {
    const k = calls[i];
    if (isEdit(k)) break;
    if (isStreak) { if (!k.err) break; } else if (sigKey && `${k.tool}|${norm(k.arg)}` !== sigKey) break;
    const m = k.msg;
    n++; tok += TOK(m); usd += m.cost || 0; carry += carryTok(sess, k);
    if ((m.cost || 0) > 0) tailCallsPriced.push({ m, t: TOK(m) + carryTok(sess, k) });
  }
  return { n, tok, usd, carry };
}
for (const lane of ['failRepeat', 'verifyPostGreen', 'verifyRerunFail', 'readRepeat']) {
  const pl = tail.perLane[lane] = { calls: 0, tok: 0, usd: 0, carry: 0 };
  const done = new Set();
  for (const e of U[lane]) {
    const key = `${e.sess.file}|${e.i}`;
    if (done.has(key)) continue; done.add(key);
    const r = addTail(e.sess, e.i, `${e.call.tool}|${norm(e.call.arg)}`, false);
    tail.calls += r.n; tail.tok += r.tok; tail.usd += r.usd; tail.carry += r.carry;
    pl.calls += r.n; pl.tok += r.tok; pl.usd += r.usd; pl.carry += r.carry;
    tail.episodes++; tail.sessions.add(e.sess.file);
  }
}
{
  const pl = tail.perLane.failStreak = { calls: 0, tok: 0, usd: 0, carry: 0 };
  for (const ep of U.failStreak) {
    const r = addTail(ep.sess, flat(ep.sess).indexOf(ep.calls[0]), null, true);
    tail.calls += r.n; tail.tok += r.tok; tail.usd += r.usd; tail.carry += r.carry;
    pl.calls += r.n; pl.tok += r.tok; pl.usd += r.usd; pl.carry += r.carry;
    tail.episodes++; tail.sessions.add(ep.sess.file);
  }
}
tail.pricedCalls = tailCallsPriced.length;
tail.pricedUsd = sum(tailCallsPriced, (x) => x.m.cost || 0);
tail.pricedTok = sum(tailCallsPriced, (x) => x.t);

// ---------- report ----------
const p = (x, d = 2) => (100 * x).toFixed(d);
console.log(`# corpus: ${C.length} transcripts (${C.filter((s) => !s.parent).length} main / ${C.filter((s) => s.parent).length} sub), ${allMsgs.length} model calls`);
console.log(`tokens ${(TOTALTOK / 1e6).toFixed(0)}M (prompt ${(sum(allMsgs, (m) => (m.promptTokens || 0) + (m.cacheRead || 0)) / 1e6).toFixed(0)}M), spend $${TOTAL$.toFixed(2)} over ${C.filter((s) => s.msgs.some((m) => m.cost > 0)).length} priced sessions`);
console.log(`rates (priced calls only): cache-read $${(R_CR * 1e6).toFixed(4)}/M, output $${(R_OUT * 1e6).toFixed(2)}/M\n`);

console.log('| lane | episodes | calls | own out tok | carry tok | avoided tok | % of all tok | priced calls | priced $ | priced session |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of rows) console.log(`| ${r.lane} | ${r.episodes} | ${r.calls} | ${r.out} | ${(r.carry / 1e6).toFixed(2)}M | ${(r.tok / 1e6).toFixed(2)}M | ${p(r.tok / TOTALTOK)} | ${r.pricedCalls} | ${r.pricedUsd.toFixed(4)} | ${r.sessions.size} |`);
console.log(`| **A total (marginal)** | ${aTot.episodes} | ${aTot.calls} | ${aTot.out} | ${(aTot.carry / 1e6).toFixed(2)}M | ${(aTot.tok / 1e6).toFixed(2)}M | ${p(aTot.tok / TOTALTOK)} | ${aTot.pricedCalls} | ${aTot.pricedUsd.toFixed(4)} | ${aTot.sessions.size} |`);
const tailTokTotal = tail.tok + tail.carry;
console.log(`| **B total (loop tail)** | ${tail.episodes} | ${tail.calls} | ${tail.tok} | ${(tail.carry / 1e6).toFixed(2)}M | ${(tailTokTotal / 1e6).toFixed(2)}M | ${p(tailTokTotal / TOTALTOK)} | ${tail.pricedCalls} | ${tail.pricedUsd.toFixed(4)} | ${tail.sessions.size} |`);

console.log('\nModel B by lane:');
for (const [k, v] of Object.entries(tail.perLane)) console.log(`- ${k}: calls ${v.calls}, own ${(v.tok / 1e6).toFixed(2)}M tok, carry ${(v.carry / 1e6).toFixed(2)}M, actual $${v.usd.toFixed(3)}`);

// upper bound & conservative
const ub = tailTokTotal;
const ubUsdPriced = tail.pricedUsd;
const gate$ = 0.05 * TOTAL$;
const pricedTotal$ = sum(PRICED, (m) => m.cost || 0);
const gatePriced$ = 0.05 * pricedTotal$;
console.log(`\nUPPER BOUND (model B): ${(ub / 1e6).toFixed(1)}M tokens = ${p(ub / TOTALTOK)}% of all tokens`);
console.log(`  monetary, priced calls only: $${ubUsdPriced.toFixed(3)} = ${p(ubUsdPriced / pricedTotal$)}% of priced spend $${pricedTotal$.toFixed(2)}`);
console.log(`  5% gate = ${(0.05 * TOTALTOK / 1e6).toFixed(0)}M tokens / $${gatePriced$.toFixed(2)} on priced spend; shortfall ${(0.05 * TOTALTOK / ub).toFixed(1)}x`);

const conservative = tail.tok * 1.0 + tail.carry * 0.25;   // own tokens real, carry heavily discounted (dedup/no-op reads)
console.log(`CONSERVATIVE (own tokens + 25% of carry, minus redirect cost):`);
const redirectCostTok = sum(tailCallsPriced, () => 0);   // see below
{
  // redirect: ~60 tokens added to every remaining call in the window
  let extra = 0;
  for (const lane of ['failRepeat', 'verifyPostGreen', 'verifyRerunFail', 'readRepeat']) {
    const done = new Set();
    for (const e of U[lane]) { const key = `${e.sess.file}|${e.i}`; if (done.has(key)) continue; done.add(key); }
  }
  const seenEp = new Set();
  for (const lane of ['failRepeat', 'verifyPostGreen', 'verifyRerunFail', 'readRepeat']) {
    for (const e of U[lane]) {
      const key = `${e.sess.file}|${e.i}`; if (seenEp.has(key)) continue; seenEp.add(key);
      extra += 60 * Math.max(0, compactAfter(e.sess, e.i) - e.i - 1);
    }
  }
  for (const ep of U.failStreak) {
    const i = flat(ep.sess).indexOf(ep.calls[0]);
    extra += 60 * Math.max(0, compactAfter(ep.sess, i) - i - 1);
  }
  console.log(`  redirect injection cost: ${(extra / 1e6).toFixed(2)}M tok (60 tok × remaining calls in window)`);
  console.log(`  net conservative: ${((conservative - extra) / 1e6).toFixed(2)}M tok = ${p((conservative - extra) / TOTALTOK)}%`);
}

// ---------- holdout ----------
const byTime = [...C].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const cut = Math.floor(byTime.length * 0.6);
const train = new Set(byTime.slice(0, cut).map((s) => s.file));
const seg = { train: { n: 0, tok: 0, usd: 0, ep: 0, ubTok: 0, ubUsd: 0 }, test: { n: 0, tok: 0, usd: 0, ep: 0, ubTok: 0, ubUsd: 0 } };
for (const s of C) { const g = seg[train.has(s.file) ? 'train' : 'test']; g.n++; for (const m of s.msgs) { g.tok += TOK(m); g.usd += m.cost || 0; } }
// replay detectability: an episode's signature seen in the train segment only counts as learnable
const addSeg = (file, tok, usd, episode) => { const g = seg[train.has(file) ? 'train' : 'test']; g.ubTok += tok; g.ubUsd += usd; if (episode) g.ep++; };
for (const lane of ['failRepeat', 'verifyPostGreen', 'verifyRerunFail', 'readRepeat']) {
  const done = new Set();
  for (const e of U[lane]) {
    const key = `${e.sess.file}|${e.i}`; if (done.has(key)) continue; done.add(key);
    const calls = flat(e.sess); let tok = 0, usd = 0;
    for (let i = e.i; i < calls.length; i++) {
      const k = calls[i]; if (isEdit(k)) break;
      if (`${k.tool}|${norm(k.arg)}` !== `${e.call.tool}|${norm(e.call.arg)}`) break;
      tok += TOK(k.msg) + carryTok(e.sess, k); usd += k.msg.cost || 0;
    }
    addSeg(e.sess.file, tok, usd, true);
  }
}
for (const ep of U.failStreak) {
  const calls = flat(ep.sess); let tok = 0, usd = 0;
  for (let i = calls.indexOf(ep.calls[0]); i < calls.length; i++) {
    const k = calls[i]; if (isEdit(k) || (i > calls.indexOf(ep.calls[0]) && !k.err)) break;
    tok += TOK(k.msg) + carryTok(ep.sess, k); usd += k.msg.cost || 0;
  }
  addSeg(ep.sess.file, tok, usd, true);
}
for (const k of ['train', 'test']) {
  const g = seg[k];
  console.log(`${k}: ${g.n} sess, ${(g.tok / 1e6).toFixed(0)}M tok, $${g.usd.toFixed(2)} | episodes ${g.ep}, upper bound ${(g.ubTok / 1e6).toFixed(1)}M tok = ${p(g.ubTok / g.tok)}% of segment tokens, priced $${g.ubUsd.toFixed(3)}`);
}

writeFileSync('final.json', JSON.stringify({ rows: rows.map((r) => ({ ...r, sessions: r.sessions.size })), aTot: { ...aTot, sessions: aTot.sessions.size }, tail: { ...tail, sessions: tail.sessions.size, perLane: tail.perLane }, holdout: seg }, null, 1));

// ---------- subagent duplication (telemetry permits parent linkage) ----------
{
  const flatKey = (k) => `${k.tool}|${norm(k.arg)}`;
  const byFile = new Map(C.map((s) => [s.file, s]));
  const pathOf = (f) => String(f || '').replace(/\\/g, '/');
  const normFile = new Map([...byFile.keys()].map((f) => [pathOf(f), f]));
  let linked = 0, dupCalls = 0, dupTok = 0, dupUsd = 0, high = [];
  for (const s of C.filter((x) => x.parent)) {
    const pf = normFile.get(pathOf(s.parent));
    const par = pf && byFile.get(pf);
    if (!par) continue;
    linked++;
    const parKeys = new Set(flat(par).map(flatKey));
    const keys = flat(s).map(flatKey);
    const o = keys.filter((k) => parKeys.has(k));
    const tok = sum(s.msgs, TOK), usd = sum(s.msgs, (m) => m.cost || 0);
    dupCalls += o.length; dupTok += tok; dupUsd += usd;
    if (keys.length && o.length / keys.length > 0.6) high.push({ f: s.file.split(/[\\/]/).pop(), share: o.length / keys.length, tok, usd, n: keys.length });
  }
  console.log(`\nsubagent linkage: ${linked}/168 sub transcripts resolve to a main transcript`);
  console.log(`  sub work whose call signature overlaps the parent (any overlap): ${(dupTok / 1e6).toFixed(1)}M tok (${p(dupTok / TOTALTOK)}% of all tokens), $${dupUsd.toFixed(3)}`);
  high.sort((a, b) => b.tok - a.tok);
  console.log(`  sub transcripts with >60% signature overlap: ${high.length}, ${(sum(high, (x) => x.tok) / 1e6).toFixed(1)}M tok, $${sum(high, (x) => x.usd).toFixed(3)}`);
  for (const h of high.slice(0, 6)) console.log(`   - ${h.f} overlap ${(100 * h.share).toFixed(0)}% of ${h.n} calls, ${(h.tok / 1e6).toFixed(2)}M tok`);
}

// ---------- (a) true subagent duplication: sub calls the parent ALREADY made before spawn ----------
{
  const byFile = new Map(C.map((s) => [s.file, s]));
  const pathOf = (f) => String(f || '').replace(/\\/g, '/');
  const normFile = new Map([...byFile.keys()].map((f) => [pathOf(f), f]));
  const key = (k) => `${k.tool}|${norm(k.arg)}`;
  let calls = 0, tok = 0, usd = 0, subs = 0, pricedCalls = 0, pricedUsd = 0;
  const perSub = [];
  for (const s of C.filter((x) => x.parent)) {
    const par = byFile.get(normFile.get(pathOf(s.parent)));
    if (!par) continue;
    subs++;
    const t0 = Date.parse(s.first);
    const before = new Set(par.msgs.filter((m) => Date.parse(m.ts) < t0).flatMap((m) => m.calls).filter(isReadish).map(key));
    let c = 0, t = 0, u = 0, pc = 0, pu = 0;
    for (const m of s.msgs) for (const k of m.calls) {
      if (!isReadish(k) || !before.has(key(k))) continue;
      c++; t += TOK(m) + carryTok(s, k); u += m.cost || 0;
      if ((m.cost || 0) > 0) { pc++; pu += m.cost + carryTok(s, k) * R_CR; }
    }
    calls += c; tok += t; usd += u; pricedCalls += pc; pricedUsd += pu;
    if (c) perSub.push({ f: s.file.split(/[\\/]/).pop(), c, t });
  }
  console.log(`\n(a) subagent duplication, strict: sub read/search already performed by the parent BEFORE spawn`);
  console.log(`  ${subs} sub transcripts, ${calls} duplicated calls, ${(tok / 1e6).toFixed(2)}M tok (${p(tok / TOTALTOK)}% of all tokens), priced ${pricedCalls} calls $${pricedUsd.toFixed(4)}`);
  perSub.sort((a, b) => b.t - a.t);
  console.log(`  worst: ${perSub.slice(0, 5).map((x) => `${x.f}(${x.c})`).join(', ')}`);
}

// ---------- (b) hard ceilings: even absurd definitions ----------
{
  const ceil = (pred) => {
    let t = 0, u = 0, n = 0;
    for (const s of C) for (const m of s.msgs) for (const k of m.calls) {
      if (!pred(k)) continue;
      n++; t += TOK(m) + carryTok(s, k); u += m.cost || 0;
    }
    return { n, t, u };
  };
  const err = ceil((k) => k.err === true);
  const read = ceil((k) => isReadish(k));
  const verify = ceil(isVerify);
  for (const [name, x] of [['every failing tool call', err], ['every read/search call', read], ['every verification call', verify]])
    console.log(`  ceiling "${name}": ${x.n} calls, ${(x.t / 1e6).toFixed(0)}M tok = ${p(x.t / TOTALTOK)}% of all tokens (not an intervention, a bound)`);
}

// ---------- (c) episode durations for model B ----------
{
  const rows2 = [];
  const addDur = (sess, fromIdx, isStreak, sigKey) => {
    const calls = flat(sess); let first = null, last = null;
    for (let i = fromIdx; i < calls.length; i++) {
      const k = calls[i];
      if (isEdit(k)) break;
      if (isStreak) { if (!k.err) break; } else if (sigKey && `${k.tool}|${norm(k.arg)}` !== sigKey) break;
      const t = Date.parse(k.msg.ts); if (isNaN(t)) continue;
      if (first === null) first = t; last = t;
    }
    return first !== null ? (last - first) / 60000 : 0;
  };
  const durBy = {};
  for (const lane of ['failRepeat', 'verifyPostGreen', 'readRepeat']) {
    const done = new Set(); const ds = [];
    for (const e of U[lane]) {
      const k = `${e.sess.file}|${e.i}`; if (done.has(k)) continue; done.add(k);
      ds.push(addDur(e.sess, e.i, false, `${e.call.tool}|${norm(e.call.arg)}`));
    }
    durBy[lane] = ds;
  }
  durBy.failStreak = U.failStreak.map((ep) => addDur(ep.sess, flat(ep.sess).indexOf(ep.calls[0]), true, null));
  console.log('\n(c) episode duration (minutes, first repeat -> loop end):');
  for (const [lane, ds] of Object.entries(durBy)) {
    const d = ds.sort((a, b) => a - b);
    const q = (x) => d.length ? d[Math.min(d.length - 1, Math.floor(d.length * x))].toFixed(1) : '—';
    console.log(`  ${lane.padEnd(15)} n=${d.length} p50=${q(0.5)} p90=${q(0.9)} max=${d.length ? d.at(-1).toFixed(1) : '—'} total=${d.reduce((a, b) => a + b, 0).toFixed(0)} min`);
  }
}
