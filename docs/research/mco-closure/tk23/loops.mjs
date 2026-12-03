// TK23: deterministic failure-loop episode detection over corpus4.json (main + subagent journals).
// Pure local analysis; no provider call; no result text printed.
import { readFileSync, writeFileSync } from 'node:fs';
import { sig } from './classify.mjs';

const C = JSON.parse(readFileSync('corpus4.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
const norm = (c) => String(c || '').replace(/\s+/g, ' ').replace(/^(?:cd [^&;]+ && )+/, '').trim();
const pathOf = (f) => String(f || '').replace(/\\/g, '/');

const isEdit = (k) => k.tool === 'edit' || k.tool === 'write' ||
  (k.tool === 'bash' && /(^|\s)(?:sed -i|tee\b)|>>?\s|apply_patch|Set-Content|Out-File|node -e .*writeFile/.test(String(k.arg || '')));
const isVerify = (k) => k.tool === 'bash' && /^(test:run|build:run|lint:run)$/.test(k.intent || '');
const isReadish = (k) => ['read', 'grep', 'find', 'glob'].includes(k.tool) ||
  (k.tool === 'bash' && /^(fs:read|fs:search|fs:list)$/.test(k.intent || ''));

for (const s of C) for (const m of s.msgs) for (const k of m.calls) {
  k.msg = m;
  if (k.tool === 'bash') k.intent = sig(String(k.arg || ''));
}
const flat = (s) => s.msgs.flatMap((m) => m.calls);
const TOK = (m) => (m.promptTokens || 0) + (m.cacheRead || 0) + (m.outTokens || 0);

const L = { failRepeat: [], failStreak: [], verifyRerunFail: [], verifyPostGreen: [], readRepeat: [] };
const lastEditPath = new Map();

for (const s of C) {
  const calls = flat(s);
  const seenFail = new Map(), seenRead = new Map(), lastVerify = new Map();
  let streak = [];                       // consecutive failing calls with no edit between

  const closeStreak = () => {
    if (streak.length >= 3) {
      const distinct = new Set(streak.map((x) => x.hash)).size;
      const noEdit = !streak.some(isEdit);
      const noReadAfterFirstError = true;
      if (noEdit && distinct <= Math.max(1, Math.floor(streak.length / 3)))
        L.failStreak.push({ sess: s, calls: streak.slice(2) });   // first two failures are discovery
    }
    streak = [];
  };

  calls.forEach((k, i) => {
    const changedSince = (a, b) => a !== undefined && calls.slice(a, b).some(isEdit);
    const h = k.hash || '';

    if (k.err) { streak.push(k); }
    else closeStreak();

    if (k.err && k.tool === 'bash' && h) {
      const fk = `${norm(k.arg)}|${h}`;
      const prev = seenFail.get(fk);
      if (prev !== undefined && !changedSince(prev, i)) L.failRepeat.push({ sess: s, call: k, prev, idx: i });
      else seenFail.set(fk, i);
    }

    if (isVerify(k)) {
      const vk = `${k.intent}|${norm(k.arg)}`;
      const prev = lastVerify.get(vk);
      if (prev !== undefined && !changedSince(prev, i)) {
        const lane = k.err ? 'verifyRerunFail' : 'verifyPostGreen';
        L[lane].push({ sess: s, call: k, prev, idx: i });
      }
      lastVerify.set(vk, i);
    }

    if (isReadish(k) && h) {
      const rk = `${k.tool}|${norm(k.arg)}|${h}`;
      const prev = seenRead.get(rk);
      if (prev !== undefined && !changedSince(prev, i)) L.readRepeat.push({ sess: s, call: k, prev, idx: i });
      else seenRead.set(rk, i);
    }
  });
  closeStreak();
}

// ---------- accounting ----------
const allMsgs = C.flatMap((s) => s.msgs);
const TOTAL$ = sum(allMsgs, (m) => m.cost || 0);
const TOTALTOK = sum(allMsgs, TOK);
const PRICED = allMsgs.filter((m) => (m.cost || 0) > 0);
const GATE$ = 0.05 * TOTAL$;

const laneStats = {};
const claimed = new Set();
function account(lane, sess, k) {
  const m = k.msg || {};
  const key = `${sess.file}#${m.ts}#${k.tool}:${norm(k.arg).slice(0, 120)}`;
  if (claimed.has(key)) return false;
  claimed.add(key);
  const st = laneStats[lane] ??= { calls: 0, tok: 0, usd: 0, pricedUsd: 0, pricedCalls: 0, pricedTok: 0, sessions: new Set(), tools: {} };
  st.calls++; st.tok += TOK(m); st.usd += m.cost || 0;
  if ((m.cost || 0) > 0) { st.pricedUsd += m.cost; st.pricedCalls++; st.pricedTok += TOK(m); }
  st.sessions.add(sess.file);
  st.tools[k.tool] = (st.tools[k.tool] || 0) + 1;
  return true;
}
for (const e of L.failRepeat) account('failRepeat', e.sess, e.call);
for (const e of L.verifyRerunFail) account('verifyRerunFail', e.sess, e.call);
for (const e of L.verifyPostGreen) account('verifyPostGreen', e.sess, e.call);
for (const e of L.readRepeat) account('readRepeat', e.sess, e.call);
for (const ep of L.failStreak) for (const k of ep.calls) account('failStreak', ep.sess, k);

// dedupe episodes: an episode = maximal cluster of the same signature in one transcript
const episodeCount = (lane) => {
  if (lane === 'failStreak') return L.failStreak.length;
  const seen = new Set();
  for (const e of L[lane]) seen.add(`${e.sess.file}|${e.call.tool}|${norm(e.call.arg).slice(0, 80)}`);
  return seen.size;
};

console.log(`corpus ${C.length} transcripts (${C.filter((s) => !s.parent).length} main / ${C.filter((s) => s.parent).length} sub)`);
console.log(`calls ${allMsgs.length} | tokens ${(TOTALTOK / 1e6).toFixed(0)}M (prompt ${(sum(allMsgs, (m) => (m.promptTokens || 0) + (m.cacheRead || 0)) / 1e6).toFixed(0)}M / out ${(sum(allMsgs, (m) => m.outTokens || 0) / 1e6).toFixed(1)}M)`);
console.log(`spend $${TOTAL$.toFixed(2)} (priced calls ${PRICED.length}, priced sessions ${C.filter((s) => s.msgs.some((m) => m.cost > 0)).length}); 5% gate = $${GATE$.toFixed(2)}`);

console.log('\n| lane | episodes | redundant calls | % calls | tokens (M) | % tokens | all $ | priced calls | priced $ | sessions |');
console.log('|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|');
let totCalls = 0, totTok = 0, totUsd = 0;
for (const [lane, st] of Object.entries(laneStats)) {
  console.log(`| ${lane} | ${episodeCount(lane)} | ${st.calls} | ${(100 * st.calls / allMsgs.length).toFixed(2)} | ${(st.tok / 1e6).toFixed(2)} | ${(100 * st.tok / TOTALTOK).toFixed(2)} | ${st.usd.toFixed(3)} | ${st.pricedCalls} | ${st.pricedUsd.toFixed(3)} | ${st.sessions.size} |`);
  totCalls += st.calls; totTok += st.tok; totUsd += st.usd;
}
console.log(`| **total** | — | ${totCalls} | ${(100 * totCalls / allMsgs.length).toFixed(2)} | ${(totTok / 1e6).toFixed(2)} | ${(100 * totTok / TOTALTOK).toFixed(2)} | ${totUsd.toFixed(3)} | — | — | — |`);

// duration: wall clock from first to last call of the episode signature
const durMin = (e) => {
  const a = Date.parse(e.call?.msg?.ts || ''), b = Date.parse(e.sess.msgs[e.idx]?.ts || '');
  return isNaN(a) || isNaN(b) ? 0 : Math.max(0, (b - a) / 60000);
};
console.log('\nepisode durations (minutes, first redundant attempt -> repeat):');
for (const lane of ['failRepeat', 'verifyRerunFail', 'verifyPostGreen', 'readRepeat']) {
  const d = L[lane].map(durMin).sort((a, b) => a - b);
  const q = (p) => d.length ? d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1) : '—';
  console.log(`- ${lane}: n=${d.length} p50=${q(0.5)} p90=${q(0.9)} max=${d.length ? d[d.length - 1].toFixed(1) : '—'} total=${d.reduce((a, b) => a + b, 0).toFixed(0)}`);
}
{
  const d = L.failStreak.map((e) => {
    const t = e.calls.map((k) => Date.parse(k.msg.ts)).filter((x) => !isNaN(x));
    return t.length > 1 ? (Math.max(...t) - Math.min(...t)) / 60000 : 0;
  }).sort((a, b) => a - b);
  const q = (p) => d.length ? d[Math.min(d.length - 1, Math.floor(d.length * p))].toFixed(1) : '—';
  console.log(`- failStreak: n=${d.length} p50=${q(0.5)} p90=${q(0.9)} max=${d.length ? d[d.length - 1].toFixed(1) : '—'} (streak length calls p50=${L.failStreak.map((e) => e.calls.length + 2).sort((a, b) => a - b)[Math.floor(L.failStreak.length / 2)] ?? '—'})`);
}

// ---------- chronological holdout ----------
const byTime = [...C].sort((a, b) => String(a.first).localeCompare(String(b.first)));
const cut = Math.floor(byTime.length * 0.6);
const trainSet = new Set(byTime.slice(0, cut).map((s) => s.file));
const seg = (inTrain) => {
  const ss = byTime.filter((s) => trainSet.has(s.file) === inTrain);
  const msgs = ss.flatMap((s) => s.msgs);
  let rc = 0, rtok = 0, rusd = 0, rcPriced = 0;
  for (const [lane, st] of Object.entries(laneStats)) {
    for (const f of st.sessions) if (trainSet.has(f) === inTrain) { /* per-session below */ }
  }
  for (const e of [...L.failRepeat, ...L.verifyRerunFail, ...L.verifyPostGreen, ...L.readRepeat]) {
    if (trainSet.has(e.sess.file) !== inTrain) continue;
    rc++; rtok += TOK(e.call.msg); rusd += e.call.msg.cost || 0; if ((e.call.msg.cost || 0) > 0) rcPriced++;
  }
  for (const ep of L.failStreak) {
    if (trainSet.has(ep.sess.file) !== inTrain) continue;
    for (const k of ep.calls) { rc++; rtok += TOK(k.msg); rusd += k.msg.cost || 0; if ((k.msg.cost || 0) > 0) rcPriced++; }
  }
  return { n: ss.length, calls: msgs.length, tok: sum(msgs, TOK), usd: sum(msgs, (m) => m.cost || 0), rc, rtok, rusd, rcPriced };
};
const A = seg(true), B = seg(false);
const line = (tag, x) => `${tag}: ${x.n} sess, ${x.calls} calls, $${x.usd.toFixed(2)}, tokens ${(x.tok / 1e6).toFixed(0)}M | redundant ${x.rc} calls (${(100 * x.rc / x.calls).toFixed(2)}%), ${(x.rtok / 1e6).toFixed(2)}M tok (${(100 * x.rtok / x.tok).toFixed(2)}%), $${x.rusd.toFixed(3)} (${(100 * x.rusd / x.usd).toFixed(2)}%)`;
console.log('\nchronological holdout (60/40 by session start):');
console.log(line('train', A));
console.log(line('test ', B));

// ---------- subagent duplication ----------
const byFile = new Map(C.map((s) => [pathOf(s.file), s]));
const keyOf = (k) => `${k.tool}|${norm(k.arg)}`;
let dupSub = 0, dupSubUsd = 0, dupSubTok = 0, subsMatched = 0;
for (const s of C.filter((x) => x.parent)) {
  const par = byFile.get(pathOf(s.parent));
  if (!par) continue;
  subsMatched++;
  const parKeys = new Set(flat(par).map(keyOf));
  for (const k of flat(s)) if (isReadish(k) && parKeys.has(keyOf(k))) { dupSub++; dupSubTok += TOK(k.msg); dupSubUsd += k.msg.cost || 0; }
}
console.log(`\nsubagent duplication: ${subsMatched} sub transcripts linked to a main; reads/searches the main also did: ${dupSub} calls, ${(dupSubTok / 1e6).toFixed(2)}M tok, $${dupSubUsd.toFixed(3)}`);

// ---------- false-positive probes ----------
const failRepeatReads = L.failRepeat.filter((e) => /^(cat|type|head|tail|rg|grep|ls|dir|tree|git )/.test(norm(e.call.arg)));
const failRepeatTests = L.failRepeat.filter((e) => /^(test:run)/.test(e.call.intent || ''));
const readRepeatSuffix = L.readRepeat.filter((e) => /:\d+(-\d+)?$|:raw|conflicts$/.test(String(e.call.arg)));
console.log('\nfalse-positive probes:');
console.log(`- failRepeat episodes on read-only commands (expected: legit re-probe): ${new Set(failRepeatReads.map((e) => `${e.sess.file}|${norm(e.call.arg)}`)).size}/${episodeCount('failRepeat')}`);
console.log(`- failRepeat episodes on test runs: ${new Set(failRepeatTests.map((e) => `${e.sess.file}|${norm(e.call.arg)}`)).size}`);
console.log(`- readRepeat calls carrying a selector/conflict marker (file changed on disk): ${readRepeatSuffix.length}/${L.readRepeat.length}`);

// how many "post-green" rechecks followed an actual edit? (none by construction) - show their share of test runs
const allVerify = allMsgs.flatMap((m) => m.calls).filter(isVerify);
console.log(`- verification calls total ${allVerify.length}; re-runs without an intervening edit ${L.verifyPostGreen.length + L.verifyRerunFail.length} (${(100 * (L.verifyPostGreen.length + L.verifyRerunFail.length) / Math.max(1, allVerify.length)).toFixed(1)}%)`);

// compaction / verification-cycle context
console.log(`\ncompaction events ${C.reduce((a, s) => a + s.compactions, 0)} in ${C.filter((s) => s.compactions > 0).length} transcripts`);

// top episodes by cost (no result text)
const top = [...L.readRepeat].sort((a, b) => (b.call.msg.cost || 0) - (a.call.msg.cost || 0)).slice(0, 6);
console.log('\ntop repeated-read calls by cost:');
for (const e of top) console.log(`- ${e.call.tool} ${String(e.call.arg).slice(0, 100)} | ${TOK(e.call.msg)} tok | $${(e.call.msg.cost || 0).toFixed(4)}`);
const topF = [...L.failRepeat].sort((a, b) => (b.call.msg.cost || 0) - (a.call.msg.cost || 0)).slice(0, 6);
console.log('top repeated failing commands by cost:');
for (const e of topF) console.log(`- [${e.call.intent}] ${String(e.call.arg).slice(0, 100)} | ${TOK(e.call.msg)} tok | $${(e.call.msg.cost || 0).toFixed(4)}`);

writeFileSync('episodes.json', JSON.stringify({ rows: Object.entries(laneStats).map(([k, v]) => ({ lane: k, ...v, sessions: [...v.sessions].length })), holdout: { train: A, test: B } }, null, 1));

// ================= economics =================
{
  const priced = allMsgs.filter((m) => (m.cost || 0) > 0);
  const inTok = sum(priced, (m) => m.promptTokens || 0), crTok = sum(priced, (m) => m.cacheRead || 0), outTok = sum(priced, (m) => m.outTokens || 0);
  const inUSD = sum(priced, (m) => m.costInput || 0), crUSD = sum(priced, (m) => m.costCacheRead || 0), outUSD = sum(priced, (m) => m.costOutput || 0);
  const R_IN = inUSD / inTok, R_CR = crUSD / crTok, R_OUT = outUSD / outTok;
  console.log(`\npriced rates: $${(R_IN * 1e6).toFixed(3)}/M input, $${(R_CR * 1e6).toFixed(4)}/M cache-read, $${(R_OUT * 1e6).toFixed(2)}/M output`);

  // claimed calls per transcript, in order, with payload size
  const claimedByFile = new Map();
  for (const k of allMsgs.flatMap((m) => m.calls)) { /* noop */ }
  const claimedList = [];
  for (const lane of ['failRepeat', 'verifyRerunFail', 'verifyPostGreen', 'readRepeat']) for (const e of L[lane]) claimedList.push({ lane, sess: e.sess, k: e.call });
  for (const ep of L.failStreak) for (const k of ep.calls) claimedList.push({ lane: 'failStreak', sess: ep.sess, k });
  for (const c of claimedList) {
    const f = c.sess.file; if (!claimedByFile.has(f)) claimedByFile.set(f, []);
    claimedByFile.get(f).push(c);
  }

  // carry-forward: each removed tool result was re-sent in every later call of its transcript.
  // Upper bound: full payload × later calls (input+cacheRead). Conservative: cache-read rate,
  // bounded by the remaining calls in the transcript, and only for calls whose msg had usage.
  let carryUpperTok = 0, carryConsTok = 0, directTok = 0, removedCalls = 0, removedOut = 0;
  const charsPerTok = 3.57;
  for (const [f, list] of claimedByFile) {
    const s = C.find((x) => x.file === f); if (!s) continue;
    const msgs = s.msgs;
    for (const c of list) {
      const mi = msgs.indexOf(c.k.msg); if (mi < 0) continue;
      const payloadTok = Math.round((c.k.chars || 0) / charsPerTok);
      const later = msgs.length - mi - 1;
      directTok += TOK(c.k.msg);
      removedCalls++;
      removedOut += c.k.msg.outTokens || 0;
      carryUpperTok += payloadTok * later;              // re-injected at full prompt cost
      carryConsTok += payloadTok * Math.min(later, 1);  // ONLY one re-read avoided? see below
    }
  }
  // Conservative carry: a removed result is present in the *cached prefix* of later calls at
  // cache-read price. Price it once per later call at cache rate (the cheapest assumption).
  console.log(`\nclaimed calls removed: ${removedCalls}; their own direct tokens ${(directTok / 1e6).toFixed(2)}M (output ${removedOut} tok)`);
  console.log(`carry-forward (full payload × later calls) = ${(carryUpperTok / 1e6).toFixed(0)}M prompt tokens`);
  const carryUSD = carryUpperTok * R_CR;
  console.log(`  value at cache-read rate: $${carryUSD.toFixed(2)}  (${(100 * carryUSD / TOTAL$).toFixed(2)}% of spend)`);
  const directUSD = removedOut * R_OUT;    // the tool-call decision's own output tokens
  console.log(`  direct output-token value: $${directUSD.toFixed(3)}`);

  // gate in token terms
  const GATE_TOK = 0.05 * sum(allMsgs, (m) => (m.promptTokens || 0) + (m.cacheRead || 0));
  console.log(`\n5% gate in prompt tokens: ${(GATE_TOK / 1e6).toFixed(0)}M (measured upper bound incl. carry: ${(carryUpperTok / 1e6).toFixed(0)}M)`);
  console.log(`headroom ratio (measured/gate): ${(carryUpperTok / GATE_TOK).toFixed(2)}x`);

  // per-lane carry split
  const carryLane = {};
  for (const [f, list] of claimedByFile) {
    const s = C.find((x) => x.file === f); if (!s) continue;
    for (const c of list) {
      const mi = s.msgs.indexOf(c.k.msg); if (mi < 0) continue;
      const pl = Math.round((c.k.chars || 0) / charsPerTok);
      carryLane[c.lane] = (carryLane[c.lane] || 0) + pl * (s.msgs.length - mi - 1);
    }
  }
  console.log('\ncarry-forward by lane (M prompt tokens):');
  for (const [k, v] of Object.entries(carryLane)) console.log(`- ${k}: ${(v / 1e6).toFixed(1)}M  ($${(v * R_CR).toFixed(2)})`);
}

// ================= intervention leverage (calls removed until next state change) =================
{
  const priced = allMsgs.filter((m) => (m.cost || 0) > 0);
  const R_IN = sum(priced, (m) => m.costInput || 0) / sum(priced, (m) => m.promptTokens || 0);
  const R_CR = sum(priced, (m) => m.costCacheRead || 0) / sum(priced, (m) => m.cacheRead || 0);
  const R_OUT = sum(priced, (m) => m.costOutput || 0) / sum(priced, (m) => m.outTokens || 0);
  console.log(`\nrates used: in $${(R_IN * 1e6).toFixed(3)}/M, cacheRead $${(R_CR * 1e6).toFixed(4)}/M, out $${(R_OUT * 1e6).toFixed(2)}/M`);

  // For each detected episode, the calls a redirect could plausibly remove:
  // everything from the first repeat until the transcript's next edit (or end), same signature.
  const bySess = new Map();
  for (const lane of ['failRepeat', 'verifyRerunFail', 'verifyPostGreen', 'readRepeat'])
    for (const e of L[lane]) {
      const key = e.sess.file;
      if (!bySess.has(key)) bySess.set(key, []);
      bySess.get(key).push({ lane, sig: `${e.call.tool}|${norm(e.call.arg)}`, idx: e.idx, sess: e.sess });
    }
  for (const ep of L.failStreak) {
    if (!bySess.has(ep.sess.file)) bySess.set(ep.sess.file, []);
    bySess.get(ep.sess.file).push({ lane: 'failStreak', sig: 'streak', idx: flat(ep.sess).indexOf(ep.calls[0]), sess: ep.sess });
  }

  let tailCalls = 0, tailTok = 0, tailUSD = 0, tailEps = 0, tailCarryTok = 0;
  const laneTail = {};
  for (const [file, eps] of bySess) {
    const s = C.find((x) => x.file === file); if (!s) continue;
    const calls = flat(s);
    for (const e of eps) {
      tailEps++;
      let n = 0, tok = 0, usd = 0, carry = 0;
      for (let i = e.idx; i < calls.length; i++) {
        const k = calls[i];
        if (isEdit(k)) break;
        if (`${k.tool}|${norm(k.arg)}` !== e.sig && e.sig !== 'streak') break;
        if (e.sig === 'streak' && !k.err) break;
        const m = k.msg;
        n++; tok += TOK(m);
        usd += (m.costCacheRead || 0) + (m.costInput || 0) + (m.costOutput || 0);
        carry += Math.round((k.chars || 0) / 3.57) * (calls.length - i - 1);
      }
      tailCalls += n; tailTok += tok; tailUSD += usd; tailCarryTok += carry;
      const lt = laneTail[e.lane] ??= { calls: 0, tok: 0, usd: 0, carry: 0 };
      lt.calls += n; lt.tok += tok; lt.usd += usd; lt.carry += carry;
    }
  }
  console.log(`\nintervention tail (first repeat -> next edit): ${tailEps} episodes, ${tailCalls} calls (${(100 * tailCalls / allMsgs.length).toFixed(2)}% of calls)`);
  console.log(`  own tokens ${(tailTok / 1e6).toFixed(2)}M = ${(100 * tailTok / TOTALTOK).toFixed(2)}% of all tokens`);
  console.log(`  own cost $${tailUSD.toFixed(3)} = ${(100 * tailUSD / TOTAL$).toFixed(2)}% of spend (priced sessions only)`);
  console.log(`  carry-forward upper bound ${(tailCarryTok / 1e6).toFixed(1)}M prompt tok = $${(tailCarryTok * R_CR).toFixed(2)}`);
  console.log('  by lane:');
  for (const [k, v] of Object.entries(laneTail))
    console.log(`   - ${k}: calls ${v.calls}, ${(v.tok / 1e6).toFixed(2)}M tok, $${v.usd.toFixed(3)}, carry $${(v.carry * R_CR).toFixed(2)}`);

  // combined upper bound: own tokens + carry at cache-read price, at the priced rate
  const ownUSD = tailTok * R_CR; // all of it at the cheapest rate
  const upperUSD = ownUSD + tailCarryTok * R_CR;
  console.log(`\ncombined upper bound at cache-read price: $${upperUSD.toFixed(2)} = ${(100 * upperUSD / TOTAL$).toFixed(2)}% of spend`);
  console.log(`5% gate $${(0.05 * TOTAL$).toFixed(2)}; shortfall ${((0.05 * TOTAL$ - upperUSD) / (0.05 * TOTAL$)).toFixed(2)}x`);
}
