// TK23 final accounting: honest marginal model + conservative/upper bounds + holdout + priced-only money.
import { readFileSync } from 'node:fs';
import { sig } from './classify.mjs';

const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const norm = (c) => String(c || '').replace(/\s+/g, ' ').replace(/^(?:cd [^&;]+ && )+/, '').trim();
const BPT = 3.57;
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);

const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' ||
  (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch|Set-Content|Out-File|node -e .*writeFile/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isReadish = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool) ||
  (k.tool === 'bash' && /^(fs:read|fs:search|fs:list)$/.test(k.intent || ''));

for (const s of C) for (const m of s.msgs) for (const k of m.calls) {
  k.msg = m; if (k.tool === 'bash') k.intent = sig(String(k.arg || ''));
}
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const allMsgs = C.flatMap((s) => s.msgs);

const PRICED = allMsgs.filter((m) => (m.cost || 0) > 0);
const R_IN = sum(PRICED, (m) => m.costInput || 0) / sum(PRICED, (m) => m.promptTokens || 0);
const R_CR = sum(PRICED, (m) => m.costCacheRead || 0) / sum(PRICED, (m) => m.cacheRead || 0);
const R_OUT = sum(PRICED, (m) => m.costOutput || 0) / sum(PRICED, (m) => m.outTokens || 0);

const TOTAL$ = sum(allMsgs, (m) => m.cost || 0);
const TOTALTOK = sum(allMsgs, TOK);
const PROMPTTOK = sum(allMsgs, (m) => (m.promptTokens || 0) + (m.cacheRead || 0));
const PRICED$ = sum(PRICED, (m) => m.cost || 0);
const PRICEDTOK = sum(PRICED, TOK);

// ---------------- detectors (identical rules to loops.mjs) ----------------
const L = { failRepeat: [], failStreak: [], verifyRerunFail: [], verifyPostGreen: [], readRepeat: [] };
for (const s of C) {
  const calls = flat(s);
  const seenFail = new Map(), seenRead = new Map(), lastVerify = new Map();
  let streak = [];
  const closeStreak = () => {
    if (streak.length >= 3) {
      const distinct = new Set(streak.map((x) => x.hash)).size;
      if (!streak.some(isEdit) && distinct <= Math.max(1, Math.floor(streak.length / 3)))
        L.failStreak.push({ sess: s, calls: streak.slice(2) });
    }
    streak = [];
  };
  calls.forEach((k, i) => {
    const changed = (a) => a !== undefined && calls.slice(a, i).some(isEdit);
    const h = k.hash || '';
    if (k.err) streak.push(k); else closeStreak();
    if (k.err && k.tool === 'bash' && h) {
      const fk = `${norm(k.arg)}|${h}`;
      const prev = seenFail.get(fk);
      if (prev !== undefined && !changed(prev)) L.failRepeat.push({ sess: s, call: k, idx: i, prev });
      else seenFail.set(fk, i);
    }
    if (isVerify(k)) {
      const vk = `${k.intent}|${norm(k.arg)}`;
      const prev = lastVerify.get(vk);
      if (prev !== undefined && !changed(prev)) L[k.err ? 'verifyRerunFail' : 'verifyPostGreen'].push({ sess: s, call: k, idx: i, prev });
      lastVerify.set(vk, i);
    }
    if (isReadish(k) && h) {
      const rk = `${k.tool}|${norm(k.arg)}|${h}`;
      const prev = seenRead.get(rk);
      if (prev !== undefined && !changed(prev)) L.readRepeat.push({ sess: s, call: k, idx: i, prev });
      else seenRead.set(rk, i);
    }
  });
  closeStreak();
}

// ---------------- de-duplicate across lanes ----------------
const seen = new Set();
const pick = (lane) => L[lane].filter((e) => {
  const id = `${e.sess.file}#${e.idx}`;
  if (seen.has(id)) return false;
  seen.add(id); return true;
});
const U = {
  failRepeat: pick('failRepeat'),
  verifyRerunFail: pick('verifyRerunFail'),
  verifyPostGreen: pick('verifyPostGreen'),
  readRepeat: pick('readRepeat'),
  failStreak: L.failStreak.map((ep) => ({ sess: ep.sess, calls: ep.calls.filter((k) => { const id = `${ep.sess.file}#${flat(ep.sess).indexOf(k)}`; if (seen.has(id)) return false; seen.add(id); return true; }) })),
};

// ---------------- marginal model ----------------
// Removing a redundant tool call saves (a) its own output tokens and (b) its result payload from
// every later prompt in the same context window, capped at the next compaction. Its own prompt is
// NOT saved: the agent still takes a step, it just takes a different one.
const compactAfter = (s, msgIdx) => {
  const p = (s.cpos || []).find((x) => x > msgIdx);
  return p === undefined ? s.msgs.length : p;
};
function marginal(sess, call, msgIdx) {
  const m = call.msg;
  const out = m.outTokens || 0;
  const payloadTok = Math.round((call.chars || 0) / BPT);
  const stop = compactAfter(sess, msgIdx);
  const later = Math.max(0, stop - msgIdx - 1);
  const carryTok = payloadTok * later;
  const usd = out * R_OUT + carryTok * R_CR;
  const priced = (m.cost || 0) > 0;
  return { out, payloadTok, later, carryTok, tok: out + carryTok, usd, priced };
}

const rows = [];
let agg = { calls: 0, out: 0, carry: 0, tok: 0, usd: 0, usdPriced: 0, tokPriced: 0, callsPriced: 0, episodes: 0, sessions: new Set() };
for (const lane of ['failRepeat', 'verifyRerunFail', 'verifyPostGreen', 'readRepeat']) {
  const r = { lane, calls: 0, out: 0, carry: 0, tok: 0, usd: 0, usdPriced: 0, tokPriced: 0, callsPriced: 0, episodes: r_episodes(lane), sessions: new Set() };
  for (const e of U[lane]) {
    const mi = e.call.msg.idx;
    const x = marginal(e.sess, e.call, mi);
    r.calls++; r.out += x.out; r.carry += x.carryTok; r.tok += x.tok; r.usd += x.usd;
    if (x.priced) { r.usdPriced += x.usd; r.tokPriced += x.tok; r.callsPriced++; }
    r.sessions.add(e.sess.file);
  }
  rows.push(r);
  for (const k of ['calls', 'out', 'carry', 'tok', 'usd', 'usdPriced', 'tokPriced', 'callsPriced', 'episodes']) agg[k] += r[k];
  for (const f of r.sessions) agg.sessions.add(f);
}
function r_episodes(lane) {
  const s = new Set();
  for (const e of U[lane]) s.add(`${e.sess.file}|${e.call.tool}|${norm(e.call.arg).slice(0, 60)}`);
  return s.size;
}
{
  const r = { lane: 'failStreak', calls: 0, out: 0, carry: 0, tok: 0, usd: 0, usdPriced: 0, tokPriced: 0, callsPriced: 0, episodes: U.failStreak.length, sessions: new Set() };
  for (const ep of U.failStreak) for (const k of ep.calls) {
    const mi = k.msg.idx;
    const x = marginal(ep.sess, k, mi);
    r.calls++; r.out += x.out; r.carry += x.carryTok; r.tok += x.tok; r.usd += x.usd;
    if (x.priced) { r.usdPriced += x.usd; r.tokPriced += x.tok; r.callsPriced++; }
    r.sessions.add(ep.sess.file);
  }
  rows.push(r);
  for (const k of ['calls', 'out', 'carry', 'tok', 'usd', 'usdPriced', 'tokPriced', 'callsPriced', 'episodes']) agg[k] += r[k];
  for (const f of r.sessions) agg.sessions.add(f);
}

console.log(`corpus: ${C.length} transcripts (${C.filter((s) => !s.parent).length} main / ${C.filter((s) => s.parent).length} sub), ${allMsgs.length} calls`);
console.log(`tokens ${(TOTALTOK / 1e6).toFixed(0)}M (prompt ${(PROMPTTOK / 1e6).toFixed(0)}M), spend $${TOTAL$.toFixed(2)}`);
console.log(`priced subset: ${PRICED.length} calls / ${C.filter((s) => s.msgs.some((m) => m.cost > 0)).length} sessions, $${PRICED$.toFixed(2)}, ${(PRICEDTOK / 1e6).toFixed(0)}M tok`);
console.log(`rates: input $${(R_IN * 1e6).toFixed(3)}/M, cache-read $${(R_CR * 1e6).toFixed(4)}/M, output $${(R_OUT * 1e6).toFixed(2)}/M`);

console.log('\n| lane | episodes | redundant calls | own out tok | carry tok | avoided tok | % all tok | $ (marginal) | priced calls | priced $ | sessions |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
for (const r of rows) {
  console.log(`| ${r.lane} | ${r.episodes} | ${r.calls} | ${r.out} | ${(r.carry / 1e6).toFixed(2)}M | ${(r.tok / 1e6).toFixed(2)}M | ${(100 * r.tok / TOTALTOK).toFixed(2)} | ${r.usd.toFixed(3)} | ${r.callsPriced} | ${r.usdPriced.toFixed(3)} | ${r.sessions.size} |`);
}
console.log(`| **total** | ${agg.episodes} | ${agg.calls} | ${agg.out} | ${(agg.carry / 1e6).toFixed(2)}M | ${(agg.tok / 1e6).toFixed(2)}M | ${(100 * agg.tok / TOTALTOK).toFixed(2)} | ${agg.usd.toFixed(3)} | ${agg.callsPriced} | ${agg.usdPriced.toFixed(3)} | ${agg.sessions.size} |`);

console.log(`\nupper bound on avoidable tokens: ${(agg.tok / 1e6).toFixed(1)}M = ${(100 * agg.tok / TOTALTOK).toFixed(2)}% of all tokens (${(100 * agg.tok / PROMPTTOK).toFixed(2)}% of prompt tokens)`);
console.log(`upper bound on avoidable spend (priced calls only): $${agg.usdPriced.toFixed(3)} = ${(100 * agg.usdPriced / PRICED$).toFixed(2)}% of priced spend`);
const gate$ = 0.05 * PRICED$;
console.log(`5% gate on priced spend = $${gate$.toFixed(2)}; measured upper bound $${agg.usdPriced.toFixed(3)} → ${(agg.usdPriced / gate$).toFixed(2)}x of the gate (needs ${(gate$ / Math.max(1e-9, agg.usdPriced)).toFixed(1)}x more)`);

// conservative: readRepeat only where the repeat was NOT preceded by an intervening read of a bigger
// file (hard to know) — instead apply documented discounts
const cons = {
  half_carry: agg.tok * 0.5,                   // half the payload re-reads would have been needed anyway
  no_streak: agg.tok - rows.find((r) => r.lane === 'failStreak').tok,
  failRepeat_only: rows.find((r) => r.lane === 'failRepeat').tok,
};
console.log(`\nconservative discounts: 50% of carry ${(cons.half_carry / 1e6).toFixed(1)}M ; exclude no-progress streaks ${(cons.no_streak / 1e6).toFixed(1)}M ; identical-failing-command only ${(cons.failRepeat_only / 1e6).toFixed(3)}M`);

// ---------------- holdout ----------------
const byTime = [...C].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const cut = Math.floor(byTime.length * 0.6);
const train = new Set(byTime.slice(0, cut).map((s) => s.file));
const segOf = (f) => (train.has(f) ? 'train' : 'test');
const seg = { train: { calls: 0, tok: 0, usd: 0, availTok: 0, availUsd: 0, n: 0, pricedUsd: 0, availPricedUsd: 0 }, test: { calls: 0, tok: 0, usd: 0, availTok: 0, availUsd: 0, n: 0, pricedUsd: 0, availPricedUsd: 0 } };
for (const s of C) {
  const g = seg[segOf(s.file)];
  g.n++; g.calls += flat(s).length;
  for (const m of s.msgs) { g.tok += TOK(m); g.usd += m.cost || 0; if ((m.cost || 0) > 0) g.pricedUsd += m.cost; }
}
for (const r of rows) { /* per-lane unavailable at this granularity */ }
const avail = [...U.failRepeat, ...U.verifyRerunFail, ...U.verifyPostGreen, ...U.readRepeat].map((e) => ({ f: e.sess.file, x: marginal(e.sess, e.call, e.call.msg.idx) }));
for (const ep of U.failStreak) for (const k of ep.calls) avail.push({ f: ep.sess.file, x: marginal(ep.sess, k, k.msg.idx) });
for (const a of avail) {
  const g = seg[segOf(a.f)];
  g.availTok += a.x.tok; g.availUsd += a.x.usd;
  if (a.x.priced) g.availPricedUsd += a.x.usd;
}
for (const k of ['train', 'test']) {
  const g = seg[k];
  console.log(`\n${k}: ${g.n} sess, ${(g.tok / 1e6).toFixed(0)}M tok, $${g.usd.toFixed(2)} | avoidable ${(g.availTok / 1e6).toFixed(2)}M tok (${(100 * g.availTok / g.tok).toFixed(2)}%), priced $${g.availPricedUsd.toFixed(3)} (${(100 * g.availPricedUsd / Math.max(1e-9, g.pricedUsd)).toFixed(2)}% of $${g.pricedUsd.toFixed(2)})`);
}

// ---------------- false positives ----------------
console.log('\nfalse-positive probes:');
const lane = (n) => rows.find((r) => r.lane === n);
console.log(`- readRepeat where the arg carries a selector/conflict marker: ${U.readRepeat.filter((e) => /:\d+(-\d+)?$|:raw|conflicts$/.test(String(e.call.arg))).length}/${U.readRepeat.length}`);
console.log(`- readRepeat inside subagent transcripts: ${U.readRepeat.filter((e) => e.sess.parent).length}/${U.readRepeat.length}`);
console.log(`- identical failing bash repeats: ${U.failRepeat.length} calls / ${lane('failRepeat').episodes} signatures`);
console.log(`- verification re-runs without an intervening edit: ${U.verifyPostGreen.length + U.verifyRerunFail.length} of ${allMsgs.flatMap((m) => m.calls).filter(isVerify).length} verification calls`);
console.log(`- no-progress failure streaks: ${U.failStreak.length} episodes, median ${U.failStreak.map((e) => e.calls.length + 2).sort((a, b) => a - b)[Math.floor(U.failStreak.length / 2)] ?? 0} calls`);

// repeated reads: how much would a cache have helped (same payload, no change)? count distinct payloads
const dupPayload = new Map();
for (const e of U.readRepeat) dupPayload.set(`${e.call.hash}`, (dupPayload.get(`${e.call.hash}`) || 0) + 1);
console.log(`- readRepeat: ${dupPayload.size} distinct payloads repeated; ${[...dupPayload.values()].filter((v) => v > 1).length} payloads repeated >1x`);

// ---------------- intervention cost ----------------
// A local non-blocking redirect injected via tool_result/steer: it adds ~40-60 tokens to every
// remaining prompt in the window (cache-read price). Compute the break-even.
const REDIRECT_TOK = 60;
let costRedir = 0;
for (const a of avail) {
  const g = seg[segOf(a.f)];
  costRedir += 0; // computed below per episode
}
const perEpCost = [];
for (const laneName of ['failRepeat', 'verifyRerunFail', 'verifyPostGreen', 'readRepeat']) {
  for (const e of U[laneName]) {
    const stop = compactAfter(e.sess, e.call.msg.idx);
    const later = Math.max(0, stop - e.call.msg.idx - 1);
    const x = marginal(e.sess, e.call, e.call.msg.idx);
    perEpCost.push({ lane: laneName, save: x.tok, cost: REDIRECT_TOK * later, priced: x.priced, saveUsd: x.usd, costUsd: REDIRECT_TOK * later * R_CR });
  }
}
for (const ep of U.failStreak) for (const k of ep.calls) {
  const stop = compactAfter(ep.sess, k.msg.idx);
  const later = Math.max(0, stop - k.msg.idx - 1);
  const x = marginal(ep.sess, k, k.msg.idx);
  perEpCost.push({ lane: 'failStreak', save: x.tok, cost: REDIRECT_TOK * later, priced: x.priced, saveUsd: x.usd, costUsd: REDIRECT_TOK * later * R_CR });
}
const netTok = sum(perEpCost, (x) => x.save - x.cost);
const netUsd = sum(perEpCost.filter((x) => x.priced), (x) => x.saveUsd - x.costUsd);
console.log(`\nredirect cost model (${REDIRECT_TOK} tok per remaining call in window): gross ${(agg.tok / 1e6).toFixed(2)}M, redirect cost ${(sum(perEpCost, (x) => x.cost) / 1e6).toFixed(2)}M, net ${(netTok / 1e6).toFixed(2)}M tokens = ${(100 * netTok / TOTALTOK).toFixed(2)}% of all tokens`);
console.log(`net on priced calls: $${netUsd.toFixed(3)} (${(100 * netUsd / PRICED$).toFixed(2)}% of priced spend)`);

// net after conservative discount (50% of carry)
console.log(`net, conservative (half the carry): ${(((agg.out + agg.carry * 0.5) - sum(perEpCost, (x) => x.cost)) / 1e6).toFixed(2)}M tokens`);
