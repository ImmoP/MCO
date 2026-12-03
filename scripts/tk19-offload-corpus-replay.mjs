#!/usr/bin/env node
// TK-19 — deterministic offline replay of the REAL read-offload strategy
// (packages/mco-adapter-omp/src/tk19-offload.js, imported — not reimplemented)
// against the Windows corpus. Read-only: aggregates only are printed, never
// content, and nothing is written to the repo or any file.
//
// Event reconstruction matches the prior audit harness (/work/tmp/mco-audit/
// replay.mjs): each jsonl file = one session; `tool_execution_start` args are
// paired FIFO with the following `toolResult`; the most recent user message
// before a result is that result's prompt.
//
// Live-path fidelity: every tool result is fed through the real
// inspectReadResult; every eligible text through the real persistence path
// (createCoreE2E + createRedactedStore over the in-memory backend, wired as
// tk19-offload.js installs it), then through the real buildOffloadPreview,
// hasOffloadAdvantage and patchOffloadResult with the store's own verified
// reference token. The **reversibility gate** is the live one:
// `persisted.text === inspected.text` — exact original restoration, or the
// result passes through unchanged and is rejected. A restore round-trip
// (core.restore) is asserted to return the exact inspected bytes before the
// result counts as a candidate.
//
// All figures are byte-based (UTF-8 byte length). This replay measures
// transmitted-byte deltas only: causal provider-cost savings CANNOT be
// claimed from it (pricing, prompt caching and tokenization are out of scope).
import { createReadStream, readdirSync } from 'node:fs';
import { createInterface } from 'node:readline';
import path, { dirname } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const REPO = path.resolve(dirname(fileURLToPath(import.meta.url)), '..');
const CORPUS = 'C:/Users/researcher/.omp/agent/sessions/--C--study-repo-c--';
const imp = (rel) => import(pathToFileURL(path.join(REPO, rel)).href);

const {
  inspectReadResult,
  buildOffloadPreview,
  hasOffloadAdvantage,
  patchOffloadResult,
  resolveOffloadPolicy,
  OFFLOAD_CODES,
} = await imp('packages/mco-adapter-omp/src/tk19-offload.js');
const { formatStoreRef } = await imp('packages/mco-core/src/compression/contracts.js');
const {
  createCompressorRegistry,
  createCoreE2E,
  createMemoryBackend,
  createRedactedStore,
  STORE_MODES,
} = await imp('packages/mco-core/src/index.js');
// The real persistence path, wired exactly as tk19-offload.js installs it
// (an in-memory redacted store): persistOriginal redacts with the store's
// own catalogue, writes, re-reads and verifies, and returns the bytes the
// store actually holds — the same bytes restore will return.
const store = createRedactedStore({ backend: createMemoryBackend(), mode: STORE_MODES.APPLY });
const core = createCoreE2E({
  store,
  registry: createCompressorRegistry([]),
  policy: { mode: 'apply' },
});

// Product defaults (v1.enabled=true) with MCO_V1_OFFLOAD_ENABLED=true.
const policy = resolveOffloadPolicy({ v1: { enabled: true, offload: { enabled: true, minBytes: 4096 } } });
if (policy.enabled !== true) throw new Error('policy unexpectedly disabled');

// Broad source-file label for the correctness-risk section; the strategy's
// own SOURCE_CODE gate is exercised through the real inspectReadResult.
const SOURCE_FILE_RISK = /\.(?:js|mjs|cjs|jsx|ts|tsx|mts|cts|py|go|rs|java|c|h|cpp|hpp|cs|rb|php|swift|kt|kts|scala|sh|bash|zsh|ps1|sql|vue|svelte)$/i;

const REJECTION_CODES = new Set(Object.values(OFFLOAD_CODES));
const fmt = (n) => Number(n).toLocaleString('en-US');
const pct = (n, d) => (d === 0 ? '0.0%' : ((n / d) * 100).toFixed(1) + '%');

// --- replay state ----------------------------------------------------------
let toolResults = 0, toolBytes = 0;
let readResultsCount = 0, readBytes = 0;
let eligible = 0, eligibleBytes = 0;
let previews = 0, patchable = 0;
let originalBytes = 0, previewBytesTotal = 0, headBytesTotal = 0, footerBytesTotal = 0;
let secretSensitive = 0;
let corpusRaw = 0, corpusRawBytes = 0, corpusSrc = 0, corpusSrcBytes = 0;
let corpusTrunc = 0, corpusTruncBytes = 0;
const rejections = new Map();
const perSession = new Map(); // session -> { eligible, bytes }
const perExt = new Map();     // extension -> { eligible, bytes }
const offloaded = [];         // { session, ext, path, bytes, flags }
const files = readdirSync(CORPUS).filter((f) => f.endsWith('.jsonl')).sort();
const sessions = files.length;

const note = (code) => rejections.set(code, (rejections.get(code) ?? 0) + 1);
const extOf = (p) => {
  const base = String(p).split(/[\\/]/).pop() ?? '';
  const i = base.lastIndexOf('.');
  return i > 0 ? base.slice(i + 1).toLowerCase() : '(none)';
};

for (const file of files) {
  const session = file.replace(/\.jsonl$/, '');
  const pending = new Map(); // toolCallId -> FIFO of args (ids repeat across turns)
  let prompt = '';
  const rl = createInterface({ input: createReadStream(path.join(CORPUS, file)), crlfDelay: Infinity });
  for await (const line of rl) {
    if (!line) continue;
    let rec; try { rec = JSON.parse(line); } catch { continue; }
    if (rec.type === 'message' && rec.message?.role === 'user') {
      const c = rec.message.content;
      prompt = Array.isArray(c) ? c.map((b) => b.text ?? '').join('\n') : String(c ?? '');
    }
    if (rec.type === 'custom' && rec.customType === 'tool_execution_start') {
      const id = rec.data?.toolCallId;
      if (!pending.has(id)) pending.set(id, []);
      pending.get(id).push(rec.data?.args ?? null);
      continue;
    }
    if (rec.type !== 'message' || rec.message?.role !== 'toolResult') continue;
    const m = rec.message;
    const args = (pending.get(m.toolCallId) ?? []).shift() ?? null;
    // Every transmitted text block counts toward the byte totals (13 corpus
    // results carry more than one block); the strategy itself only acts on
    // single-text-block results (the real inspectReadResult enforces that).
    let b = 0;
    if (Array.isArray(m.content)) {
      for (const x of m.content) {
        if (typeof x?.text === 'string') b += Buffer.byteLength(x.text, 'utf8');
      }
    }
    toolResults += 1;
    toolBytes += b;
    if (m.toolName === 'read') {
      readResultsCount += 1; readBytes += b;
      // Corpus-wide risk classes (before any gate): how often these shapes
      // occur in this corpus at all.
      if (m.details?.raw === true) { corpusRaw += 1; corpusRawBytes += b; }
      if (m.details?.truncation?.truncated === true) { corpusTrunc += 1; corpusTruncBytes += b; }
      const rp = typeof m.details?.meta?.path === 'string' ? m.details.meta.path
        : (typeof args?.path === 'string' ? args.path : '');
      if (SOURCE_FILE_RISK.test(rp)) { corpusSrc += 1; corpusSrcBytes += b; }
    }

    const event = {
      toolName: m.toolName,
      toolCallId: m.toolCallId,
      content: m.content,
      details: m.details,
      isError: m.isError === true,
      input: args ?? undefined,
    };

    // Live strategy flow: inspect -> preview -> advantage -> patch.
    const inspected = inspectReadResult({ event, prompt, minBytes: policy.minBytes });
    if (inspected.ok !== true) {
      note(inspected.code);
      continue;
    }
    const sBytes = Buffer.byteLength(inspected.text, 'utf8');
    eligible += 1;
    eligibleBytes += sBytes;
    const sess = perSession.get(session) ?? { eligible: 0, bytes: 0 };
    sess.eligible += 1; sess.bytes += sBytes; perSession.set(session, sess);
    const p = typeof event.input?.path === 'string' ? event.input.path : '(no path)';
    const ext = extOf(p);
    const ex = perExt.get(ext) ?? { eligible: 0, bytes: 0 };
    ex.eligible += 1; ex.bytes += sBytes; perExt.set(ext, ex);
    // The acceptance criterion — exact original restoration or unchanged
    // pass-through — verified through the ACTUAL persistence path
    // (tk19-offload.js:683-691): persistOriginal redacts, writes, re-reads
    // and verifies, and its `text` is the byte-exact stored form. If the
    // stored bytes are not the inspected bytes, restore cannot return the
    // original, so the result passes through and is counted as a rejection.
    let persisted = null;
    try {
      persisted = await core.persistOriginal(inspected.text, {
        sessionId: session,
        kind: 'tool-result',
        toolName: 'read',
      });
    } catch {
      persisted = null;
    }
    if (persisted?.ok !== true) {
      note(OFFLOAD_CODES.PERSIST_FAILED);
      continue;
    }
    if (typeof persisted.text !== 'string' || persisted.text !== inspected.text) {
      note(OFFLOAD_CODES.SECRET_REFUSED);
      secretSensitive += 1;
      continue;
    }
    // Restore round-trip: the reference the live path would publish must
    // return exactly the inspected bytes through the core's read path.
    const restored = await core.restore(persisted.ref, session);
    if (restored?.ok !== true || restored.text !== inspected.text) {
      note(OFFLOAD_CODES.REFERENCE_UNVERIFIED);
      continue;
    }
    // The reference the live path would publish is the store's own verified
    // token; the preview quotes exactly those bytes, so the footer size
    // measured here is the live footer size.
    const preview = buildOffloadPreview({ text: inspected.text, reference: formatStoreRef(persisted.ref) });
    if (preview === null) continue;
    previews += 1;
    if (!hasOffloadAdvantage(sBytes, Buffer.byteLength(preview.text, 'utf8'))) {
      note(OFFLOAD_CODES.NO_ADVANTAGE);
      continue;
    }
    if (patchOffloadResult(event, preview.text) === undefined) {
      note(OFFLOAD_CODES.PATCH_REJECTED);
      continue;
    }
    patchable += 1;
    originalBytes += sBytes;
    const pb = Buffer.byteLength(preview.text, 'utf8');
    previewBytesTotal += pb;
    headBytesTotal += preview.headBytes;
    footerBytesTotal += pb - preview.headBytes;
    const metaPath = typeof m.details?.meta?.path === 'string' ? m.details.meta.path : p;
    const flags = [
      SOURCE_FILE_RISK.test(metaPath) ? 'source-file-path' : null,
      m.details?.truncation?.truncated === true ? 'host-truncated' : null,
      m.details?.raw === true ? 'raw:true' : null,
    ].filter(Boolean);
    if (m.details?.raw === true) corpusRaw += 1;
    if (SOURCE_FILE_RISK.test(metaPath)) corpusSrc += 1;
    if (m.details?.truncation?.truncated === true) corpusTrunc += 1;
    offloaded.push({ session, ext, path: p, bytes: sBytes, flags });
  }
}

// --- report (aggregates only, byte-based) ----------------------------------
const overhead = previewBytesTotal - headBytesTotal;
console.log('TK-19 read-offload corpus replay — all figures byte-based (UTF-8)');
console.log('corpus                          ', sessions, 'sessions /', fmt(toolResults), 'tool results /', fmt(toolBytes), 'bytes');
console.log('policy replayed                 enabled=' + policy.enabled, 'minBytes=' + policy.minBytes, 'legacyEnabled=' + policy.legacyEnabled);
console.log('secret rejections               ', secretSensitive, 'eligible result(s): stored bytes != inspected bytes, so not restorable and passed through');
console.log('');
console.log('--- coverage (bytes)');
console.log('results observed                ', fmt(toolResults), 'results /', fmt(toolBytes), 'bytes');
console.log('read results                    ', readResultsCount, 'results /', fmt(readBytes), 'bytes (' + pct(readBytes, toolBytes) + ' of all tool bytes)');
console.log('eligible results                ', fmt(eligible), 'results /', fmt(eligibleBytes), 'bytes (' + pct(eligibleBytes, toolBytes) + ' of all tool bytes)');
console.log('previews produced               ', fmt(previews));
console.log('patchable candidates            ', fmt(patchable), 'results /', fmt(originalBytes), 'bytes original /', fmt(previewBytesTotal), 'bytes transmitted');
console.log('');
console.log('--- gross savings (bytes, over the', fmt(patchable), 'published candidates)');
console.log('saved bytes                     ', fmt(originalBytes - previewBytesTotal), '(' + pct(originalBytes - previewBytesTotal, originalBytes) + ' of offloaded original bytes)');
console.log('share of ALL tool bytes         ', pct(originalBytes - previewBytesTotal, toolBytes));
console.log('');
console.log('--- overhead (bytes, per published candidate)');
console.log('preview head (verbatim) bytes   ', fmt(headBytesTotal));
console.log('footer + reference bytes total  ', fmt(overhead));
console.log('footer + reference bytes mean   ', patchable ? (overhead / patchable).toFixed(1) : '0', 'per candidate');
console.log('');
console.log('--- net savings under retrieval scenarios (bytes)');
const grossSaved = originalBytes - previewBytesTotal;
const meanOriginal = originalBytes / patchable;
// Two different "shares" that must never be conflated:
//  - the ROW percentage is the share of *candidates* fully retrieved;
//  - the BYTE-WEIGHTED share is the retrieved original bytes as a share of
//    the published original bytes. They differ once candidates differ in
//    size, so the break-even is stated in both units.
const breakEvenFull = (grossSaved / originalBytes) * 100;
console.log('full-retrieval: the retrieved share is re-charged the full original again');
console.log(`  break-even, byte-weighted: ${breakEvenFull.toFixed(1)}% of published original bytes`
  + ` (gross ${fmt(grossSaved)} B / original ${fmt(originalBytes)} B); UPPER BOUND —`
  + ' retrieval request overhead lowers it');
for (const r of [0, 0.1, 0.25, 0.5, 1]) {
  const scenario = Math.round(patchable * r);
  const retrievedBytes = scenario * meanOriginal;
  const total = previewBytesTotal + retrievedBytes;
  const net = originalBytes - total;
  console.log(`  ${String(r * 100).padStart(5)}% of candidates (${String(scenario).padStart(3)}/${patchable}`
    + ` = ${pct(retrievedBytes, originalBytes)} of published bytes)  net ${fmt(Math.round(net))} bytes`
    + ` (${pct(net, originalBytes)} of original)`);
}
const rangeCost = (footerBytesTotal / Math.max(1, patchable)) + 1024;
const breakEvenRangeCount = patchable === 0 ? 0 : grossSaved / rangeCost;
const breakEvenRangePct = breakEvenRangeCount / Math.max(1, patchable) * 100;
console.log('line-range: charged footer + 1 KiB per retrieval (measured footer mean + 1024 bytes)');
console.log(`  break-even: ${breakEvenRangeCount.toFixed(1)} of ${patchable} candidates at that per-retrieval cost`
  + ` (= ${breakEvenRangePct.toFixed(1)}% by count; at the mean candidate size the same byte-weighted share of`
  + ' the published original bytes); UPPER BOUND — request overhead lowers it');
for (const r of [0, 0.1, 0.25, 0.5, 1]) {
  const scenario = Math.round(patchable * r);
  const retrievedBytes = scenario * meanOriginal;
  const total = previewBytesTotal + scenario * rangeCost;
  const net = originalBytes - total;
  console.log(`  ${String(r * 100).padStart(5)}% of candidates (${String(scenario).padStart(3)}/${patchable}`
    + ` = ${pct(retrievedBytes, originalBytes)} of published bytes)  net ${fmt(Math.round(net))} bytes`
    + ` (${pct(net, originalBytes)} of original)`);
}
console.log('');
console.log('--- rejection distribution (all', fmt(toolResults), 'tool results inspected; codes from the real inspectReadResult + patch refusals)');
[...rejections].sort((a, b) => b[1] - a[1]).forEach(([code, n]) =>
  console.log('  ', fmt(n).padStart(7), code.replace('MCO_OFFLOAD_', '')));
console.log('');
console.log('--- eligible bytes by session');
[...perSession].sort((a, b) => b[1].bytes - a[1].bytes).forEach(([s, v]) =>
  console.log('  ', String(v.eligible).padStart(4), 'results', fmt(v.bytes).padStart(10), 'bytes  ' + s));
console.log('');
console.log('--- eligible bytes by extension');
[...perExt].sort((a, b) => b[1].bytes - a[1].bytes).forEach(([e, v]) =>
  console.log('  ', String(v.eligible).padStart(4), 'results', fmt(v.bytes).padStart(10), 'bytes  ' + e));
console.log('');
console.log('--- correctness risks (offloaded results that are source files under the path regex, host-truncated, or raw:true)');
const risky = offloaded.filter((o) => o.flags.length > 0);
console.log(risky.length, 'of', fmt(patchable), 'offloaded results flagged (byte counts + flags only, no content)');
risky.slice(0, 20).forEach((o) =>
  console.log('   ', o.flags.join(',') + '  ' + o.ext + '  ' + fmt(o.bytes) + 'b  ' + o.session + '  ' + o.path));
console.log('corpus context, same classes among all read results (rejected by the real gates, not offloaded):');
console.log('   source-file-path (broad regex, details.meta.path):', corpusSrc, 'results /', fmt(corpusSrcBytes), 'bytes');
console.log('   host-truncated                                  :', corpusTrunc, 'results /', fmt(corpusTruncBytes), 'bytes');
console.log('   raw:true                                        :', corpusRaw, 'results /', fmt(corpusRawBytes), 'bytes');
console.log('');
console.log('NOTE: byte-based replay only; causal provider-cost savings cannot be claimed from this run.');
