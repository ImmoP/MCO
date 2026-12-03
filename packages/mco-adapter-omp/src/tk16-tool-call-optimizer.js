/**
 * TK-16 — the deterministic **tool-call optimizer**, phase 1: detection only.
 *
 * ## What it does
 *
 * It counts four things in a session, and nothing else:
 *
 * | class | proven | candidate |
 * |---|---|---|
 * | identical `read` (same target, same range, byte-identical result, still in context) | ✓ | after a compaction |
 * | overlapping `read` ranges whose lines were already returned | — | ✓ |
 * | identical `grep`/`glob`/`find` (same arguments, byte-identical result) | ✓ | after a compaction |
 * | repeated tool-call sequences (3-gram seen again) | — | ✓ |
 *
 * **Proven** means every part of the claim is observed: the request is the
 * same, the result digest is the same, and no compaction has happened since
 * the earlier result was recorded. Anything else — an unknown range, a range
 * that only *overlaps*, a result from before a compaction — is a
 * **candidate**. The two counts are never added together.
 *
 * ## What it must never do
 *
 * Shadow mode is not a mode of this module, it is its only behaviour: every
 * observer answers `undefined`, which is OMP's native pass-through (an
 * extension with no opinion). It cannot block, rewrite or abort a tool call,
 * it emits no message and it makes no provider request.
 *
 * ## What it stores
 *
 * No tool content, no argument values, no paths, no secrets: a record carries
 * a truncated SHA-256 of the canonical arguments, a truncated SHA-256 of the
 * result text and a few integers. The state is bounded by `OPTIMIZER_LIMITS`
 * and dropped on `session_shutdown`.
 *
 * ## Why it is not behind the TK-12 gate
 *
 * The gate guards **mutation** of a tool result. This module has no mutation
 * surface — its observers answer `undefined` on every event — so there is
 * nothing an approval could permit. The opt-in is the configuration's
 * (`v1.optimizer.enabled`, default `false`).
 *
 * @module @mco/adapter-omp/tk16-tool-call-optimizer
 */

import { createHash } from 'node:crypto';
import path from 'node:path';

/** The codes the optimizer reports. */
export const OPTIMIZER_CODES = Object.freeze({
  DISABLED: 'MCO_OPT_DISABLED',
  API_UNSUPPORTED: 'MCO_OPT_EXTENSION_API_UNSUPPORTED',
});

/** The hard bounds of the session state. None of these is configurable. */
export const OPTIMIZER_LIMITS = Object.freeze({
  reads: 256,
  searches: 128,
  sequences: 512,
  pending: 256,
  sequenceLength: 3,
  /** Hex characters kept from a digest (128 bits). */
  digestChars: 32,
});

const READ = 'read';
const SEARCHES = new Set(['grep', 'glob', 'find']);

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/** A digest, never the value it covers. */
function digestOf(text, chars = OPTIMIZER_LIMITS.digestChars) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, chars);
}

/**
 * The canonical argument text of an operation.
 *
 * `i` is the agent's free-text intent: it is not part of the operation, the
 * model may phrase it differently every time, and it is therefore excluded
 * from identity. Every other key is folded in, sorted, as JSON.
 */
function canonicalArgs(args) {
  const parts = [];
  for (const key of Object.keys(args).sort()) {
    if (key === 'i') continue;
    const value = ownData(args, key);
    if (value === undefined || typeof value === 'function') continue;
    parts.push(key + '=' + JSON.stringify(value));
  }
  return parts.join('\u0000');
}

/** The arguments without the path: what is left decides an unknown range. */
function withoutPath(input) {
  const out = {};
  if (input === null || typeof input !== 'object') return out;
  for (const key of Object.keys(input)) {
    if (key === 'path') continue;
    out[key] = ownData(input, key);
  }
  return out;
}

/**
 * Splits a trailing read selector (`:12`, `:12-40`, `:12+5`, `:raw`) off a
 * path. A trailing segment that is not a selector stays part of the path,
 * which is what keeps `C:\dir\file` a path and `C:\dir\file:12` a range.
 */
function splitSelector(value) {
  let text = value;
  let raw = false;
  if (text.endsWith(':raw')) {
    raw = true;
    text = text.slice(0, -4);
  }
  const index = text.lastIndexOf(':');
  if (index > 0) {
    const spec = text.slice(index + 1);
    const head = text.slice(0, index);
    if (/^\d+$/.test(spec)) {
      const line = Number(spec);
      return { text: head, start: line - 1, end: line, raw };
    }
    if (/^\d+-\d*$/.test(spec)) {
      const [from, to] = spec.split('-');
      return { text: head, start: Number(from) - 1, end: to === '' ? null : Number(to), raw };
    }
  }
  return { text, start: null, end: null, raw };
}

/**
 * Normalises a read target: a URI keeps its scheme (its body is
 * case-sensitive), a file is made absolute, separator-normalised and, on
 * Windows, lowercased because that filesystem is case-insensitive.
 */
function normalizeTarget(value, cwd, platform) {
  if (typeof value !== 'string' || value.length === 0) return null;
  if (/^[a-zA-Z][a-zA-Z0-9+.-]*:\/\//.test(value)) return { kind: 'uri', text: value };
  const windows = platform === 'win32';
  const resolve = windows ? path.win32.resolve : path.posix.resolve;
  const base = windows ? cwd.replace(/\//g, '\\') : cwd;
  let text;
  try {
    text = resolve(base, windows ? value.replace(/\//g, '\\') : value);
  } catch {
    return null;
  }
  return { kind: 'file', text: windows ? text.replace(/\\/g, '/').toLowerCase() : text };
}

/**
 * The requested line range of a read, `[start, end)`, or `null` when it is
 * not **known**.
 *
 * Only two forms are known: the documented trailing selector, and a pair of
 * `offset`/`limit` integers. A lone `offset` or a lone `limit` is left
 * unknown rather than guessed — an unproven range must not become a proven
 * repeat. An `end` of `null` means "to the end of the file" and is resolved
 * against the result's own `totalLines`; is it unknown without one.
 */
function requestedRange(args, selector) {
  if (selector !== null && selector.start !== null) return { start: selector.start, end: selector.end };
  const offset = ownData(args, 'offset');
  const limit = ownData(args, 'limit');
  if (Number.isSafeInteger(offset) && Number.isSafeInteger(limit)) {
    return { start: offset, end: offset + limit };
  }
  return null;
}

/**
 * The number of lines of `[start, end)` which the records of the current
 * epoch already covered for this target.
 */
function coveredLines(records, key, epoch, start, end) {
  const intervals = [];
  for (const record of records) {
    if (record.key !== key || record.epoch !== epoch) continue;
    if (record.start === null || record.end === null) continue;
    if (record.end <= start || record.start >= end) continue;
    intervals.push([record.start, record.end]);
  }
  if (intervals.length === 0) return 0;
  intervals.sort((a, b) => a[0] - b[0]);
  let covered = 0;
  let cursor = start;
  for (const [from, till] of intervals) {
    const left = Math.max(from, cursor);
    const right = Math.min(till, end);
    if (right > left) {
      covered += right - left;
      cursor = right;
    }
  }
  return covered;
}

/**
 * Creates the detector of **one session**.
 *
 * @param {object} [options]
 * @param {string} [options.cwd] the session's working directory
 * @param {string} [options.platform] `process.platform` unless given
 * @returns {object} the detector; every observer answers `undefined`
 */
export function createToolCallOptimizer(options = {}) {
  const platform = typeof options.platform === 'string' ? options.platform : process.platform;
  let cwd = typeof options.cwd === 'string' && options.cwd.length > 0 ? options.cwd : process.cwd();
  const limits = { ...OPTIMIZER_LIMITS, ...(options.limits ?? {}) };

  /** Bounded FIFO of read results: digests and integers, no content. */
  const reads = [];
  /** Bounded FIFO of search results. */
  const searches = [];
  /** 3-gram counts of tool-call fingerprints. */
  const sequences = new Map();
  /** The last fingerprints, for the 3-gram window. */
  const window = [];
  /** Calls awaiting their result, by tool-call id. */
  const pending = new Map();
  /** Incremented by every compaction: earlier results may leave context. */
  let epoch = 0;

  const counters = {
    calls: 0,
    results: 0,
    unsupported: 0,
    untrackedResults: 0,
    evicted: 0,
    sequenceRefused: 0,
    pendingEvicted: 0,
    pendingPeak: 0,
    readRepeatsProven: 0,
    readRepeatsCandidate: 0,
    readChanged: 0,
    readRangeUnresolved: 0,
    readOverlapCandidates: 0,
    readOverlapFullCover: 0,
    overlapLines: 0,
    overlapEstimateBytes: 0,
    searchRepeatsProven: 0,
    searchRepeatsCandidate: 0,
    searchChanged: 0,
    provenBytes: 0,
    candidateBytes: 0,
    sequenceRepeats: 0,
    sequenceRepeatKeys: 0,
    observeMsAccum: 0,
  };

  function noteSequence(fingerprint) {
    window.push(fingerprint);
    if (window.length > limits.sequenceLength) window.shift();
    if (window.length < limits.sequenceLength) return;
    const key = window.join('|');
    const seen = sequences.get(key);
    if (seen === undefined) {
      if (sequences.size >= limits.sequences) {
        // A new 3-gram is simply not tracked once the map is full; the ones
        // already counted keep counting. That is not a state eviction.
        counters.sequenceRefused += 1;
        return;
      }
      sequences.set(key, 1);
      return;
    }
    sequences.set(key, seen + 1);
    if (seen === 1) counters.sequenceRepeatKeys += 1;
    counters.sequenceRepeats += 1;
  }

  /**
   * Observes an OMP `tool_call` event. Always answers `undefined`, which OMP
   * reads as "this extension has no opinion about the call".
   */
  function observeToolCall(event) {
    const started = performance.now();
    try {
      const toolCallId = ownData(event, 'toolCallId');
      const toolName = ownData(event, 'toolName');
      const input = ownData(event, 'input');
      if (typeof toolCallId !== 'string' || toolName === undefined) return undefined;
      counters.calls += 1;
      noteSequence(toolName + '#' + digestOf(canonicalArgs(input ?? {})));
      if (typeof toolName !== 'string') {
        counters.unsupported += 1;
        return undefined;
      }
      if (toolName !== READ && !SEARCHES.has(toolName)) return undefined;
      // A search without `path` searches the session's working directory — that
      // is the host's default, not an unknown target. A `read` has no such
      // default, so a read without a path stays unclassified.
      const given = input !== null && typeof input === 'object' ? ownData(input, 'path') : undefined;
      const rawPath = toolName === READ ? given : (given ?? '.');
      const split = typeof rawPath === 'string' ? splitSelector(rawPath) : null;
      const target = split === null ? null : normalizeTarget(split.text, cwd, platform);
      if (target === null) {
        counters.unsupported += 1;
        return undefined;
      }
      const range = requestedRange(input, split);
      // A read without any range arguments is the host's default read; its
      // range is only known once the result states `totalLines`. A lone
      // `offset` or `limit` is not a range this detector can name, and that
      // is counted because it is the one read the detector cannot classify.
      if (range === null && toolName === READ
        && (ownData(input, 'offset') !== undefined || ownData(input, 'limit') !== undefined)) {
        counters.readRangeUnresolved += 1;
      }
      // A read's identity is its **resolved target and range**, not the
      // spelling of the path: `package.json` and `C:/repo/package.json` are
      // the same read, and a proven repeat must not depend on which one the
      // model typed. An unknown range keeps its raw arguments in the
      // identity: `offset: 200` and `offset: 169, limit: 15` are two
      // different reads, and folding both into "unknown" would make the
      // second look like a repeat of the first.
      const shape = range === null
        ? 'unknown\u0000' + canonicalArgs(withoutPath(input))
        : [range.start, range.end ?? 'eof'].join('\u0000');
      const identity = digestOf([toolName, target.text, shape, split.raw].join('\u0000'));
      // A call whose result never arrives must not leak: the oldest awaiting
      // call is dropped, and the drop is counted rather than hidden.
      dropAwaiting();
      if (pending.size + 1 > counters.pendingPeak) counters.pendingPeak = pending.size + 1;
      pending.set(toolCallId, {
        toolName,
        argsDigest: identity,
        key: digestOf(target.text),
        range,
      });
    } catch {
      // A detector failure is invisible: it never changes a tool call.
    } finally {
      counters.observeMsAccum += performance.now() - started;
    }
    return undefined;
  }

  /** Drops the oldest awaiting call if the bound is reached. */
  function dropAwaiting() {
    if (pending.size < limits.pending) return;
    pending.delete(pending.keys().next().value);
    counters.pendingEvicted += 1;
  }

  function noteRepeat(bucket, digest, matches, bytes) {
    if (matches.proven) {
      counters[bucket + 'Proven'] += 1;
      counters.provenBytes += bytes;
      return;
    }
    if (matches.candidate) {
      counters[bucket + 'Candidate'] += 1;
      counters.candidateBytes += bytes;
      return;
    }
    counters[bucket.replace('Repeats', 'Changed')] += 1;
  }

  /**
   * Classifies a repeat against the newest record of the same request.
   *
   * Newest first: a later record supersedes an older one, and a proven match
   * anywhere beats a candidate — but only the newest record of the same
   * request is the current claim about that request.
   */
  function classifyRepeat(records, predicate, digest) {
    for (let index = records.length - 1; index >= 0; index -= 1) {
      const record = records[index];
      if (!predicate(record)) continue;
      if (record.digest !== digest) return { proven: false, candidate: false };
      return { proven: record.epoch === epoch, candidate: record.epoch !== epoch };
    }
    return null;
  }

  /**
   * Observes an OMP `tool_result` event. Always answers `undefined`.
   */
  function observeToolResult(event) {
    const started = performance.now();
    try {
      const toolCallId = ownData(event, 'toolCallId');
      if (typeof toolCallId !== 'string') return undefined;
      const call = pending.get(toolCallId);
      if (call === undefined) {
        // The call was never tracked: every `bash`/`edit`/... result lands
        // here, and so does a read the detector could not classify.
        counters.untrackedResults += 1;
        return undefined;
      }
      pending.delete(toolCallId);
      counters.results += 1;

      const blocks = ownData(event, 'content');
      if (!Array.isArray(blocks) || blocks.length === 0) return undefined;
      let text = '';
      for (const block of blocks) {
        if (ownData(block, 'type') !== 'text') return undefined;
        const part = ownData(block, 'text');
        if (typeof part !== 'string') return undefined;
        text += part;
      }
      const bytes = Buffer.byteLength(text, 'utf8');
      const digest = digestOf(text);
      const details = ownData(event, 'details');

      if (call.toolName === READ) {
        if (ownData(event, 'isError') === true) return undefined;
        if (ownData(details, 'isDirectory') === true) return undefined;
        if (ownData(details, 'error') !== undefined) {
          counters.unsupported += 1;
          return undefined;
        }
        const totalLines = ownData(details, 'totalLines');
        const declared = Number.isSafeInteger(totalLines) && totalLines >= 0 ? totalLines : null;
        let start = call.range === null ? null : call.range.start;
        let end = call.range === null ? null : call.range.end;
        if (end === null && declared !== null) end = declared;
        // The host serves what the file has: a range beyond the last line
        // does not reach past it.
        if (declared !== null) {
          if (start !== null && start > declared) start = declared;
          if (end !== null && end > declared) end = declared;
        }

        const repeat = classifyRepeat(
          reads,
          (record) => record.key === call.key && record.argsDigest === call.argsDigest,
          digest,
        );
        if (repeat !== null) noteRepeat('readRepeats', digest, repeat, bytes);
        if (repeat === null && start !== null && end !== null && end > start) {
          const lines = coveredLines(reads, call.key, epoch, start, end);
          if (lines > 0) {
            counters.readOverlapCandidates += 1;
            counters.overlapLines += lines;
            if (lines >= end - start) counters.readOverlapFullCover += 1;
            // An **estimate**: the earlier result's bytes per line, scaled to
            // the covered lines. The overlap is not a byte range this
            // detector has seen, so the number is not a measurement.
            const earlier = reads.findLast?.((record) => record.key === call.key && record.epoch === epoch
              && record.lines > 0) ?? null;
            if (earlier !== null) {
              counters.overlapEstimateBytes += Math.round(lines * (earlier.bytes / earlier.lines));
            }
          }
        }
        if (reads.length >= limits.reads) {
          reads.shift();
          counters.evicted += 1;
        }
        reads.push({
          key: call.key,
          argsDigest: call.argsDigest,
          digest,
          bytes,
          epoch,
          start,
          end,
          lines: start !== null && end !== null ? end - start : 0,
        });
        return undefined;
      }

      const repeat = classifyRepeat(
        searches,
        (record) => record.argsDigest === call.argsDigest,
        digest,
      );
      if (repeat !== null) noteRepeat('searchRepeats', digest, repeat, bytes);
      if (searches.length >= limits.searches) {
        searches.shift();
        counters.evicted += 1;
      }
      searches.push({ toolName: call.toolName, argsDigest: call.argsDigest, digest, bytes, epoch });
    } catch {
      // Invisible by construction.
    } finally {
      counters.observeMsAccum += performance.now() - started;
    }
    return undefined;
  }

  /**
   * Notes a compaction. Earlier results may have left the model's context, so
   * a later repeat is a **candidate**, never a proven one.
   */
  function noteCompaction() {
    epoch += 1;
  }

  /** Drops the session state, including its compaction epoch. */
  function clear() {
    reads.length = 0;
    searches.length = 0;
    sequences.clear();
    window.length = 0;
    pending.clear();
    epoch = 0;
  }

  /** A content-free snapshot: counts, sizes and the measured overhead. */
  function snapshot() {
    return Object.freeze({
      ...counters,
      readRecords: reads.length,
      searchRecords: searches.length,
      sequenceRecords: sequences.size,
      pendingCalls: pending.size,
      epochs: epoch,
      observeMs: counters.observeMsAccum,
    });
  }

  /**
   * Sets the working directory a relative read path resolves against. The OMP
   * host knows it at `session_start`; a journal knows it from its header.
   */
  function setCwd(value) {
    if (typeof value === 'string' && value.length > 0) cwd = value;
  }

  /**
   * Answers, **without changing any state**, whether this exact call has
   * already produced a result that is still in context.
   *
   * The answer is `in-context` when an earlier result of the same resolved
   * target and range was recorded before the last compaction. It is **not** a
   * claim that the new result will be byte-identical: the file may have
   * changed since, and only the arriving result can settle that. That is why
   * this returns `in-context` and not `proven` — on this repository's corpus
   * 99 of 127 such calls came back changed.
   *
   * @param {{ toolCallId?: string, toolName?: string, input?: object }} event
   * @returns {'in-context'|'stale'|'none'}
   */
  function repeatOf(event) {
    try {
      const toolName = ownData(event, 'toolName');
      const input = ownData(event, 'input');
      if (typeof toolName !== 'string' || input === null || typeof input !== 'object') return 'none';
      if (toolName !== READ && !SEARCHES.has(toolName)) return 'none';
      const given = ownData(input, 'path');
      const rawPath = toolName === READ ? given : (given ?? '.');
      const split = typeof rawPath === 'string' ? splitSelector(rawPath) : null;
      const target = split === null ? null : normalizeTarget(split.text, cwd, platform);
      if (target === null) return 'none';
      const range = requestedRange(input, split);
      const shape = range === null
        ? 'unknown\u0000' + canonicalArgs(withoutPath(input))
        : [range.start, range.end ?? 'eof'].join('\u0000');
      const identity = digestOf([toolName, target.text, shape, split.raw].join('\u0000'));
      if (toolName === READ) {
        const newest = reads.findLast((record) => record.key === digestOf(target.text)
          && record.argsDigest === identity);
        if (newest === undefined) return 'none';
        return newest.epoch === epoch ? 'in-context' : 'stale';
      }
      const newest = searches.findLast((record) => record.argsDigest === identity);
      if (newest === undefined) return 'none';
      return newest.epoch === epoch ? 'in-context' : 'stale';
    } catch {
      return 'none';
    }
  }

  return Object.freeze({
    observeToolCall,
    observeToolResult,
    noteCompaction,
    repeatOf,
    setCwd,
    clear,
    snapshot,
  });
}

/**
 * Installs the optimizer's observers on an OMP session.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {object} [options]
 * @param {boolean} [options.enabled] the opt-in; `false` unless given
 * @param {string} [options.cwd] the session's working directory
 * @returns {{ active: boolean, code: string|null, optimizer: object|null, snapshot: () => object|null }}
 */
export function installToolCallOptimizer(api, options = {}) {
  if (options.enabled !== true) {
    return Object.freeze({
      active: false,
      code: OPTIMIZER_CODES.DISABLED,
      optimizer: null,
      snapshot: () => null,
    });
  }
  if (typeof api?.on !== 'function') {
    return Object.freeze({
      active: false,
      code: OPTIMIZER_CODES.API_UNSUPPORTED,
      optimizer: null,
      snapshot: () => null,
    });
  }

  const optimizer = createToolCallOptimizer({ cwd: options.cwd });

  // `tool_call` and `tool_result` are the events this module reads;
  // `session_compact` takes availability away, `session_switch` and
  // `session_branch` start a different session in the same process, and
  // `session_shutdown` takes the state away. None of them answers the host
  // with a value.
  api.on('tool_call', (event) => optimizer.observeToolCall(event));
  api.on('tool_result', (event) => optimizer.observeToolResult(event));
  api.on('session_compact', () => {
    optimizer.noteCompaction();
    return undefined;
  });
  // `/new` and a branch replace the transcript without a shutdown. Records of
  // the previous session would then describe messages the model no longer has,
  // so the state is dropped rather than carried over.
  for (const event of ['session_switch', 'session_branch']) {
    api.on(event, () => {
      optimizer.clear();
      return undefined;
    });
  }
  api.on('session_shutdown', () => {
    optimizer.clear();
    return undefined;
  });

  return Object.freeze({
    active: true,
    code: null,
    optimizer,
    snapshot: () => optimizer.snapshot(),
  });
}

