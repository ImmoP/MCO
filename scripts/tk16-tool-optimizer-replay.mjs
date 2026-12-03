#!/usr/bin/env node
/**
 * TK-16 — the **offline** replay of the tool-call optimizer.
 *
 * It streams the OMP session journals, reconstructs every `toolCall` ↔
 * `toolResult` pair, feeds them to the same detector the adapter installs, and
 * prints **one aggregate JSON object**. Aggregate only: no path, no pattern,
 * no text of any tool call or result leaves this script.
 *
 * Two things it deliberately does not do:
 *
 * - it does not count a subagent transcript as a session. A subagent lives in
 *   its own directory below the session's; the detector's lifetime is one OMP
 *   session, so only the session journal is replayed;
 * - it does not hold a journal in memory. Lines are streamed into the
 *   detector, and the detector holds digests only.
 *
 * The run is **reproducible**: only journals whose last line arrived before
 * the replay started are read (a session being written right now would
 * otherwise move the numbers between two runs), and the list is sorted.
 *
 * Usage:
 *   node scripts/tk16-tool-optimizer-replay.mjs [--root <dir>] [--limit <n>]
 */

import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { stat } from 'node:fs/promises';
import { readdir } from 'node:fs/promises';
import { createInterface } from 'node:readline';
import nodeOs from 'node:os';
import nodePath from 'node:path';

import {
  createToolCallOptimizer,
  OPTIMIZER_LIMITS,
} from '../packages/mco-adapter-omp/src/tk16-tool-call-optimizer.js';

function parseArgs(argv) {
  const out = { root: null, limit: null };
  for (let index = 0; index < argv.length; index += 1) {
    const arg = argv[index];
    if (arg === '--root') out.root = argv[++index];
    else if (arg === '--limit') out.limit = Number(argv[++index]);
    else throw new Error('unknown argument: ' + arg);
  }
  return out;
}

/**
 * The session journals: the `*.jsonl` files directly below a project
 * directory. A subagent's transcript sits one directory deeper and is not a
 * session of its own.
 */
async function findSessions(root, cutoffMs) {
  const out = [];
  let skipped = 0;
  let projects;
  try {
    projects = await readdir(root, { withFileTypes: true });
  } catch {
    return { files: out, skipped };
  }
  for (const project of projects) {
    if (!project.isDirectory()) continue;
    const directory = nodePath.join(root, project.name);
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      continue;
    }
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.jsonl')) continue;
      const file = nodePath.join(directory, entry.name);
      // A journal still being appended to is a session in flight: replaying it
      // would make the aggregate depend on when the replay ran.
      const stats = await stat(file);
      if (stats.mtimeMs > cutoffMs) {
        skipped += 1;
        continue;
      }
      out.push({ file, size: stats.size });
    }
  }
  out.sort();
  return { files: out, skipped };
}

/** Every `toolCall` in an assistant message, in order. */
function toolCallsOf(message) {
  const content = message?.content;
  if (!Array.isArray(content)) return [];
  const out = [];
  for (const block of content) {
    if (block?.type !== 'toolCall') continue;
    if (typeof block.id !== 'string' || typeof block.name !== 'string') continue;
    out.push({ toolCallId: block.id, toolName: block.name, input: block.arguments ?? {} });
  }
  return out;
}

/**
 * Replays one file into one detector. The detector's lifetime is the session's
 * — that is why the replay creates exactly one per journal.
 */
async function replaySession(file) {
  const optimizer = createToolCallOptimizer({ cwd: process.cwd() });
  let cwd = null;
  let records = 0;
  let malformed = 0;
  let compactions = 0;
  let readCalls = 0;
  const reader = createInterface({
    input: createReadStream(file, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });
  for await (const line of reader) {
    if (!line) continue;
    let record;
    try {
      record = JSON.parse(line);
    } catch {
      malformed += 1;
      continue;
    }
    records += 1;
    if (record.type === 'session') {
      if (cwd === null && typeof record.cwd === 'string') {
        cwd = record.cwd;
        // The session's working directory decides how a relative read path
        // resolves; it is known once the header has been read.
        optimizer.setCwd(cwd);
      }
      continue;
    }
    if (record.type === 'compaction') {
      compactions += 1;
      optimizer.noteCompaction();
      continue;
    }
    if (record.type !== 'message') continue;
    const message = record.message;
    if (message?.role === 'assistant') {
      for (const call of toolCallsOf(message)) {
        if (call.toolName === 'read') readCalls += 1;
        optimizer.observeToolCall(call);
      }
      continue;
    }
    if (message?.role !== 'toolResult') continue;
    optimizer.observeToolResult({
      toolCallId: message.toolCallId,
      toolName: message.toolName,
      content: message.content,
      details: message.details,
      isError: message.isError,
    });
  }
  const snapshot = optimizer.snapshot();
  optimizer.clear();
  return { snapshot, compactions, records, malformed, readCalls };
}

const NUMBER_KEYS = [
  'calls', 'results', 'unsupported', 'untrackedResults', 'evicted', 'sequenceRefused',
  'readRepeatsProven', 'readRepeatsCandidate', 'readChanged', 'readRangeUnresolved',
  'readOverlapCandidates', 'readOverlapFullCover', 'overlapLines',
  'overlapEstimateBytes', 'searchRepeatsProven', 'searchRepeatsCandidate',
  'searchChanged', 'provenBytes', 'candidateBytes', 'sequenceRepeats',
  'sequenceRepeatKeys', 'observeMs', 'pendingEvicted',
];

/**
 * The retained size of one session's state at every bound at once. This is the
 * only memory number that belongs to the detector rather than to the replay.
 */
function saturatedStateBytes() {
  if (typeof globalThis.gc !== 'function') return null;
  globalThis.gc();
  const before = process.memoryUsage().heapUsed;
  const optimizer = createToolCallOptimizer({ cwd: '/' });
  for (let index = 0; index < OPTIMIZER_LIMITS.reads; index += 1) {
    const id = 'call_r' + index;
    optimizer.observeToolCall({ toolCallId: id, toolName: 'read', input: { path: 'f' + index + '.js:1-20' } });
    optimizer.observeToolResult({
      toolCallId: id, toolName: 'read',
      content: [{ type: 'text', text: 'x'.repeat(64) }], details: { totalLines: 100 },
    });
  }
  for (let index = 0; index < OPTIMIZER_LIMITS.searches; index += 1) {
    const id = 'call_s' + index;
    optimizer.observeToolCall({ toolCallId: id, toolName: 'grep', input: { pattern: 'p' + index, path: 'src' } });
    optimizer.observeToolResult({
      toolCallId: id, toolName: 'grep',
      content: [{ type: 'text', text: 'x'.repeat(64) }], details: {},
    });
  }
  for (let index = 0; index < OPTIMIZER_LIMITS.sequences * 4; index += 1) {
    optimizer.observeToolCall({ toolCallId: 'call_q' + index, toolName: 'bash', input: { command: 'c' + index } });
  }
  for (let index = 0; index < OPTIMIZER_LIMITS.pending; index += 1) {
    optimizer.observeToolCall({ toolCallId: 'call_p' + index, toolName: 'edit', input: { path: 'p' + index } });
  }
  globalThis.gc();
  const after = process.memoryUsage().heapUsed;
  // `optimizer` is still reachable here, so its state is still on the heap.
  return after - before;
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const root = args.root ?? nodePath.join(nodeOs.homedir(), '.omp', 'agent', 'sessions');
  // The cutoff is taken **before** the listing: any journal written after this
  // instant is a session in flight and is skipped.
  const cutoffMs = Date.now();
  const { files, skipped } = await findSessions(root, cutoffMs);
  const selected = args.limit === null ? files : files.slice(0, args.limit);

  const startedAt = process.hrtime.bigint();
  const heapBefore = process.memoryUsage().heapUsed;
  const totals = Object.fromEntries(NUMBER_KEYS.map(key => [key, 0]));
  totals.readCalls = 0;
  const maxima = {
    readRecords: 0, searchRecords: 0, sequenceRecords: 0,
    pendingCalls: 0, pendingPeak: 0, pendingEvicted: 0,
  };
  const counts = {
    sessions: 0, sessionsWithReads: 0, sessionsWithCompactions: 0,
    records: 0, malformed: 0, compactions: 0,
  };

  for (const entry of selected) {
    const result = await replaySession(entry.file);
    // A journal appended to **during** this run was listed before it grew, so
    // the cutoff above could not see it. Reading it would put a partial
    // session into the aggregate and make two runs disagree; the size is
    // therefore re-checked after the read and the session is dropped if it
    // moved. `skipped` counts both cases.
    const after = await stat(entry.file);
    if (after.size !== entry.size) {
      skipped += 1;
      continue;
    }
    const snap = result.snapshot;
    counts.sessions += 1;
    counts.records += result.records;
    counts.malformed += result.malformed;
    counts.compactions += result.compactions;
    if (result.compactions > 0) counts.sessionsWithCompactions += 1;
    if (result.readCalls > 0) counts.sessionsWithReads += 1;
    totals.readCalls += result.readCalls;
    for (const key of NUMBER_KEYS) totals[key] += snap[key];
    // Records and awaiting calls are **peaks per session**; summing them across
    // sessions would report a number no single session ever held.
    for (const key of Object.keys(maxima)) maxima[key] = Math.max(maxima[key], snap[key]);
  }

  const elapsedMs = Number(process.hrtime.bigint() - startedAt) / 1e6;
  const heapAfter = process.memoryUsage().heapUsed;
  const proven = totals.readRepeatsProven + totals.searchRepeatsProven;
  const candidates = totals.readRepeatsCandidate + totals.searchRepeatsCandidate;

  // The corpus fingerprint names **which** bytes were replayed: a reader who
  // re-runs the script months later can tell a changed corpus from a changed
  // detector without either of them being trusted.
  const fingerprint = createHash('sha256');
  for (const entry of selected) fingerprint.update(`${entry.file}\0${entry.size}\0`, 'utf8');

  const report = {
    schema: 'mco.tk16.tool-optimizer-replay/1',
    corpusSha256: fingerprint.digest('hex'),
    root: '~/.omp/agent/sessions/<project>/<session>.jsonl',
    // The replay is reproducible: a journal appended to after `cutoffIso` is a
    // session in flight and is skipped, so two runs over the same corpus agree
    // on every count.
    cutoffIso: new Date(cutoffMs).toISOString(),
    sessionsSkippedInFlight: skipped,
    sessionFiles: counts.sessions,
    ...counts,
    readCalls: totals.readCalls,
    toolCallsObserved: totals.calls,
    toolResultsPaired: totals.results,
    unsupportedCalls: totals.unsupported,
    readRangeUnresolved: totals.readRangeUnresolved,
    untrackedResults: totals.untrackedResults,
    detected: {
      readRepeatsProven: totals.readRepeatsProven,
      readRepeatsCandidate: totals.readRepeatsCandidate,
      readChanged: totals.readChanged,
      readOverlapCandidates: totals.readOverlapCandidates,
      readOverlapFullCover: totals.readOverlapFullCover,
      overlapLines: totals.overlapLines,
      overlapEstimateBytes: totals.overlapEstimateBytes,
      searchRepeatsProven: totals.searchRepeatsProven,
      searchRepeatsCandidate: totals.searchRepeatsCandidate,
      searchChanged: totals.searchChanged,
      sequenceRepeats: totals.sequenceRepeats,
      sequenceRepeatKeys: totals.sequenceRepeatKeys,
    },
    proven: { repeats: proven, bytes: totals.provenBytes },
    candidate: {
      repeats: candidates,
      bytes: totals.candidateBytes,
      overlapLines: totals.overlapLines,
      overlapEstimateBytes: totals.overlapEstimateBytes,
    },
    overhead: {
      // Measured wall time inside the two observers, summed over the replay.
      observeMs: Number(totals.observeMs.toFixed(3)),
      observeMsPerEvent: totals.calls + totals.results > 0
        ? Number((totals.observeMs / (totals.calls + totals.results)).toFixed(5)) : null,
      replayMs: Number(elapsedMs.toFixed(1)),
      // Confounded: includes the parser's garbage, not the detector's state.
      replayHeapDeltaBytes: heapAfter - heapBefore,
      // The bound that matters: a **fully populated** per-session state, with
      // a forced collection before and after. `null` without `--expose-gc`.
      saturatedStateBytes: saturatedStateBytes(),
      maxReadRecords: maxima.readRecords,
      maxSearchRecords: maxima.searchRecords,
      maxSequenceRecords: maxima.sequenceRecords,
      maxAwaitingCalls: maxima.pendingCalls,
      awaitingCallsPeak: maxima.pendingPeak,
      limits: OPTIMIZER_LIMITS,
      stateEvictions: totals.evicted,
      pendingEvictions: totals.pendingEvicted,
      pendingEvictionsInWorstSession: maxima.pendingEvicted,
      sequenceRefused: totals.sequenceRefused,
    },
    // Stated, not implied: a detected repeat is not a saved request, and it is
    // not a saved token. Both need a provider measurement this replay does not
    // make.
    notMeasured: [
      'savedTokens',
      'savedProviderRequests',
      'savedWallTime',
      'correctnessOfAReplacement',
    ],
  };
  process.stdout.write(JSON.stringify(report, null, 2) + '\n');
}

await main();
