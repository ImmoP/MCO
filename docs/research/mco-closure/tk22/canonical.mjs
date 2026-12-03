import { readFileSync, readdirSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { sig } from './classify.mjs';

const corpus = JSON.parse(readFileSync('corpus2.json', 'utf8'));
const sum = (a, f) => a.reduce((x, y) => x + f(y), 0);
for (const s of corpus) for (const m of s.msgs) {
  m.cr = m.cacheRead ? m.costCacheRead / m.cacheRead : 0;
  m.inr = m.promptTokens ? m.costInput / m.promptTokens : 0;
  for (const k of m.calls) { k.msg = m; if (k.tool === 'bash') k.intent = sig(k.args.command || ''); }
}
const TOTAL = sum(corpus, (s) => sum(s.msgs, (m) => m.cost || 0));
const CALLS = sum(corpus, (s) => s.msgs.length);
const AVG = TOTAL / CALLS;
const PTOK = sum(corpus, (s) => sum(s.msgs, (m) => (m.promptTokens || 0) + (m.cacheRead || 0)));
const IN = sum(corpus, (s) => sum(s.msgs, (m) => m.costInput || 0));
const CR = sum(corpus, (s) => sum(s.msgs, (m) => m.costCacheRead || 0));
const OUT = sum(corpus, (s) => sum(s.msgs, (m) => m.costOutput || 0));
const pc = (x, base = TOTAL) => +(100 * x / base).toFixed(2);

console.log('== 1. corpus ==');
console.log(`sessions ${corpus.length}  model calls ${CALLS}  spend $${TOTAL.toFixed(2)}  prompt tokens ${(PTOK / 1e6).toFixed(0)}M`);
console.log(`input $${IN.toFixed(2)} ${pc(IN)}% | cacheRead $${CR.toFixed(2)} ${pc(CR)}% | output $${OUT.toFixed(2)} ${pc(OUT)}%`);
const CRTOK = sum(corpus, (s) => sum(s.msgs, (m) => m.cacheRead || 0));
console.log(`cache share of prompt tokens ${(100 * CRTOK / PTOK).toFixed(1)}%; cacheRead $${(1e6 * CR / CRTOK).toFixed(4)}/M vs input $${(1e6 * IN / sum(corpus, (s) => sum(s.msgs, (m) => m.promptTokens || 0))).toFixed(3)}/M`);
console.log(`marginal call $${(1000 * AVG).toFixed(3)}m; gate 5% = $${(0.05 * TOTAL).toFixed(2)} = ${(0.05 * TOTAL / AVG).toFixed(0)} avoided calls total = ${(0.05 * TOTAL / AVG / corpus.length).toFixed(1)}/session`);

console.log('\n== 2. rediscovery (keyed tools only: read, grep, bash-with-arg) ==');
const clean = (p) => (p || '').replace(/\\/g, '/').replace(/^[A-Za-z]:\//, '').replace(/^(\.\/)+/, '').toLowerCase();
const nm = (cmd) => (cmd || '').replace(/^(?:cd [^&;]+ && )+/, '').replace(/\s+/g, ' ').trim();
const KEYED = new Set(['read', 'grep', 'find', 'glob', 'web_search']);
const keyOf = (repo, k) => k.tool === 'read' ? `${repo}|read|${clean(k.args.path)}`
  : k.tool === 'bash' ? `${repo}|bash|${nm(k.args.command)}`
  : k.tool === 'grep' ? `${repo}|grep|${k.args.pattern || ''}|${clean(k.args.path)}`
  : KEYED.has(k.tool) ? `${repo}|${k.tool}|${clean(k.args.path || '')}` : null;
const CHURN = /^(vcs:(status|log|diff|show|rev-parse|branch)|test:run|build:run|lint:run|pkg:install|fs:list|other:(git|docker|sleep|cargo|npm))/;
const first = new Map();
let rep = 0, repUsd = 0, stableRep = 0, stableUsd = 0, readRep = 0, readUsd = 0;
for (const s of corpus) for (const m of s.msgs) for (const k of m.calls) {
  const key = keyOf(s.repo, k);
  if (!key) continue;
  if (!first.has(key)) { first.set(key, 1); continue; }
  if (k.isError) continue;
  rep++; repUsd += m.cost || 0;
  if (k.tool !== 'bash' || !CHURN.test(k.intent)) { stableRep++; stableUsd += m.cost || 0; }
  if (k.tool === 'read' || (k.tool === 'bash' && k.intent === 'fs:read')) { readRep++; readUsd += m.cost || 0; }
}
console.log(`all keyed repeats across sessions: ${rep} calls (${(100 * rep / CALLS).toFixed(1)}% of calls), $${repUsd.toFixed(2)} = ${pc(repUsd)}%`);
console.log(`stable (not churn): ${stableRep} calls, $${stableUsd.toFixed(2)} = ${pc(stableUsd)}%`);
console.log(`file-content repeats: ${readRep} calls, $${readUsd.toFixed(2)} = ${pc(readUsd)}%`);

console.log('\n== 3. other waste lanes ==');
const ENV = /ModuleNotFoundError|No module named|command not found|not recognized as the name|ENOENT|No such file or directory|usage:|unrecognized arguments/;
let fails = 0, fixed = 0, fixUsd = 0;
for (const s of corpus) {
  const flat = s.msgs.flatMap((m) => m.calls);
  flat.forEach((k, i) => {
    if (k.tool !== 'bash' || !k.isError || !ENV.test(k.resultText || '')) return;
    fails++;
    for (let j = i + 1; j < Math.min(flat.length, i + 5); j++)
      if (flat[j].tool === 'bash' && !flat[j].isError && flat[j].intent === k.intent) { fixed++; fixUsd += k.msg.cost || 0; return; }
  });
}
console.log(`env-class bash failures ${fails}, recovered within 4 calls ${fixed}, $${fixUsd.toFixed(3)} = ${pc(fixUsd)}%`);
let vcs = 0, empty = 0;
for (const s of corpus) for (const m of s.msgs) for (const k of m.calls)
  if (k.tool === 'bash' && /^(vcs:(remote|branch|tag|log|show|stash)|other:git)$/.test(k.intent)) { vcs++; if (!k.resultText || /^\(no output\)/.test(k.resultText.trim())) empty++; }
console.log(`VCS probes ${vcs}, empty ${empty} -> TE EmptyProbe family: no evidence`);
let reRun = 0, reRunUsd = 0;
for (const s of corpus) {
  const last = new Map(); const dirty = new Map();
  for (const m of s.msgs) {
    const edited = m.calls.some((k) => k.tool === 'edit' || k.tool === 'write');
    for (const k of m.calls) if (k.tool === 'bash') {
      const c = (k.args.command || '').replace(/\s+/g, ' ').trim();
      if (last.has(c) && !dirty.get(c)) { reRun++; reRunUsd += m.cost || 0; }
      last.set(c, 1); dirty.set(c, false);
    }
    if (edited) for (const key of dirty.keys()) dirty.set(key, true);
  }
}
console.log(`identical bash re-run with no intervening edit ${reRun}, $${reRunUsd.toFixed(3)} = ${pc(reRunUsd)}%`);
let reRead = 0, reReadUsd = 0, reReadNeeded = 0;
for (const s of corpus) {
  const edits = new Set(s.msgs.flatMap((m) => m.calls).filter((k) => k.tool === 'edit' || k.tool === 'write').map((k) => clean(k.args.path).split('/').pop()));
  const seen = new Set();
  for (const m of s.msgs) for (const k of m.calls) {
    if (k.tool !== 'read' || k.isError || !k.args.path) continue;
    const p = clean(k.args.path);
    if (seen.has(p)) { reRead++; reReadUsd += m.cost || 0; if (edits.has(p.split('/').pop())) reReadNeeded++; }
    else seen.add(p);
  }
}
console.log(`same-file re-read in one session ${reRead} calls, $${reReadUsd.toFixed(3)} = ${pc(reReadUsd)}%; of which the file was edited later ${reReadNeeded} (${(100 * reReadNeeded / reRead).toFixed(0)}% genuinely needed)`);
const lead = {};
for (const s of corpus) {
  let n = 0, done = false;
  for (const m of s.msgs) { for (const k of m.calls) {
    const isProbe = k.tool === 'grep' || k.tool === 'glob' || k.tool === 'find' || (k.tool === 'bash' && /^(fs:(list|read|search)|vcs:)/.test(k.intent));
    if (!isProbe) { done = true; break; }
    n++;
    if (n > 10) { done = true; break; }
  } if (done) break; }
  const b = n > 10 ? '>10' : String(n);
  lead[b] = (lead[b] || 0) + 1;
}
console.log(`orientation calls before the first productive call: ${JSON.stringify(lead)}`);
const head3 = sum(corpus, (s) => sum(s.msgs.slice(0, 3), (m) => m.cost || 0));
console.log(`first 3 calls of every session: $${head3.toFixed(3)} = ${pc(head3)}% of spend`);

console.log('\n== 4. holdout (train = earlier 60% by start time) ==');
const byTime = [...corpus].sort((a, b) => a.first.localeCompare(b.first));
const cut = Math.floor(byTime.length * 0.6);
const train = byTime.slice(0, cut), test = byTime.slice(cut);
const tCost = sum(test, (s) => sum(s.msgs, (m) => m.cost || 0));
console.log(`train ${train.length} sessions to ${train.at(-1).first} / $${sum(train, (s) => sum(s.msgs, (m) => m.cost || 0)).toFixed(2)}`);
console.log(`test  ${test.length} sessions / $${tCost.toFixed(2)}`);
const injectOf = (sessions, tok) => sum(sessions, (s) => { const m0 = s.msgs[0]; return tok * ((m0.inr || 0) + Math.max(0, s.msgs.length - 1) * (m0.cr || 0)); });
const trainSeen = new Map();
for (const s of train) for (const m of s.msgs) for (const k of m.calls) {
  if (k.isError) continue;
  if (k.tool === 'bash' && CHURN.test(k.intent)) continue;
  const key = keyOf(s.repo, k);
  if (!key) continue;
  (trainSeen.get(key) ?? trainSeen.set(key, new Set()).get(key)).add(s.file);
}
const eligible = [...trainSeen].filter(([, v]) => v.size >= 3);
console.log(`facts with >=3 train sessions: ${eligible.length}`);
for (const N of [10, 25, 50, eligible.length]) {
  const keys = new Set([...eligible].sort((a, b) => b[1].size - a[1].size).slice(0, N).map(([k]) => k));
  let removed = 0, fired = 0;
  for (const s of test) {
    const done = new Set(); let hit = 0;
    for (const m of s.msgs) for (const k of m.calls) {
      const key = keyOf(s.repo, k);
      if (!key || done.has(key) || k.isError || !keys.has(key)) continue;
      done.add(key); hit++;
    }
    if (hit) { fired++; removed += hit; }
  }
  const gross = removed * AVG;
  const blockTok = (Math.min(N, 10) + 1) * 18;
  const inj = injectOf(test, blockTok);
  console.log(`  N=${String(N).padStart(3)} block ${String(blockTok).padStart(3)} tok | removed ${String(removed).padStart(3)} calls in ${String(fired).padStart(2)} sessions | gross $${gross.toFixed(3)} (${pc(gross, tCost)}%) | injection $${inj.toFixed(4)} | net $${(gross - inj).toFixed(3)} (${pc(gross - inj, tCost)}%)`);
}

console.log('\n== 5. overheads ==');
console.log(`150-token block, all sessions, billed at input once then cache: $${injectOf(corpus, 150).toFixed(4)} = ${pc(injectOf(corpus, 150))}%`);
const warm = [];
for (const s of corpus) if (s.msgs.length > 10) { const w = s.msgs.slice(5).map((m) => (m.promptTokens || 0) + (m.cacheRead || 0)).sort((a, b) => a - b); warm.push(w[Math.floor(w.length / 2)]); }
warm.sort((a, b) => a - b);
const pref = warm[Math.floor(warm.length / 2)];
console.log(`median warm prefix ${(pref / 1000).toFixed(0)}k tok; one rewrite $${(1000 * pref * 0.15 / 1e6).toFixed(2)}m = ${(pref * 0.15 / 1e6 / AVG).toFixed(0)} marginal calls`);
const proposer = (15000 * 0.15 + 800 * 0.17) / 1e6;
console.log(`proposer call (15k in/800 out) $${(1000 * proposer).toFixed(2)}m; k=3 over all sessions $${(proposer * corpus.length / 3).toFixed(3)} = ${pc(proposer * corpus.length / 3)}%`);
console.log(`memory retrieval = 1 tool call = $${(1000 * AVG).toFixed(3)}m, the same as the file read it replaces`);

console.log('\n== 6. prefix stability (host evidence) ==');
const root = join(homedir(), '.omp', 'agent', 'sessions');
let withDigest = 0, constant = 0, changed = 0, rewriteUsd = 0;
for (const d of readdirSync(root)) for (const f of readdirSync(join(root, d))) {
  if (!f.endsWith('.jsonl')) continue;
  const digs = [];
  for (const line of readFileSync(join(root, d, f), 'utf8').split('\n')) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.customType === 'system-prompt-digest') digs.push(r.data);
  }
  if (!digs.length) continue;
  withDigest++;
  if (new Set(digs).size === 1) constant++; else changed++;
}
console.log(`sessions carrying a system-prompt digest: ${withDigest}; constant through the session: ${constant} (${(100 * constant / withDigest).toFixed(1)}%), changed: ${changed}`);
console.log(`=> the host does not rewrite the system prompt per turn; a per-run append that is byte-identical keeps the prefix cached`);
let multi = 0;
for (const d of readdirSync(root)) for (const f of readdirSync(join(root, d))) {
  if (!f.endsWith('.jsonl')) continue;
  let p = 0, first = null;
  for (const line of readFileSync(join(root, d, f), 'utf8').split('\n')) {
    if (!line) continue; let r; try { r = JSON.parse(line); } catch { continue; }
    if (r.type === 'session') first = r.timestamp;
    if (r.type === 'message' && r.message?.role === 'user') p++;
  }
  if (first && String(first) < '2026-12-03' && p > 1) multi++;
}
console.log(`sessions with >1 user prompt (before_agent_start fires per run): ${multi}/${corpus.length} (${(100 * multi / corpus.length).toFixed(0)}%)`);

console.log('\n== 7. already-available information ==');
let early = 0;
for (const s of corpus) {
  const c0 = s.msgs.slice(0, 3).flatMap((m) => m.calls);
  if (c0.some((k) => (k.tool === 'read' || k.tool === 'bash') && /package\.json|readme|pyproject|agents\.md|context\.md|tsconfig/i.test(k.args.path || k.args.command || ''))) early++;
}
console.log(`sessions that read a manifest/README within 3 calls: ${early}/${corpus.length} (${(100 * early / corpus.length).toFixed(0)}%)`);
console.log(`global RULES.md 5337 B (~1495 tok) already sent every session; 51 global skills with cached descriptions`);
