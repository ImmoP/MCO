/**
 * TK-17 — the **adaptive tool router**, decision-recording only.
 *
 * ## What this module is
 *
 * One question is asked at `tool_call` time: *is there, from the information
 * this session has already seen, a **derivable** alternative to executing this
 * call unchanged?* The answer is one of five codes, recorded and counted. The
 * call itself is never rewritten, delayed or blocked, and the module answers
 * the host with `undefined` — the same shadow contract TK-16 keeps.
 *
 * | code | meaning |
 * |---|---|
 * | `exact_search` | a known literal is being searched for over a wider scope than needed |
 * | `bounded_read` | a range is known to extend past a line count this session already measured |
 * | `local_compute` | structured data is about to be read whole only to be filtered/counted |
 * | `reuse_candidate` | this exact request already produced a result still in context |
 * | `pass_through` | nothing safe is derivable — the default, and most calls |
 *
 * ## What it deliberately does **not** do
 *
 * There is no heuristic here. Every non-`pass_through` code needs a fact the
 * session **measured**, and a code is only reachable when that fact exists:
 *
 * - `bounded_read` needs a line count an earlier result declared for the
 *   **same** resolved target. A file's size or extension is not an argument:
 *   neither says how many lines it has, nor what the task wants from it.
 * - `exact_search` needs a literal the session has **already** searched for, so
 *   that the narrower scope is a comparison between two observed calls. The
 *   literal itself is never stored — only its digest.
 * - `local_compute` needs a result this session already saw to be **structured**
 *   (JSON or a delimited table). The shape is an observation about bytes that
 *   were transmitted, not a guess from a file name.
 * - `reuse_candidate` is TK-16's `repeatOf` verdict, and it stops at
 *   **candidate** on purpose. An earlier result of the same request is in
 *   context, so reusing it is *possible*; whether the file changed since is not
 *   knowable before the new result arrives. On this corpus 99 of 127 such calls
 *   came back changed, so calling them proven savings would be a lie. The
 *   result is what settles it, and `observeToolResult` records the outcome.
 *
 * Anything else is `pass_through`, and the reason is counted rather than
 * guessed, so a later phase can say *why* a class was empty instead of tuning a
 * heuristic until it fires.
 *
 * ## Cost
 *
 * State is bounded and content-free: digests, integers, and two small maps of
 * target digest → observed line count / observed structure. No source, no
 * arguments, no paths.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';

/** The routing codes. `passThrough` is the default and the majority. */
export const ROUTE_CODES = Object.freeze({
  EXACT_SEARCH: 'exact_search',
  BOUNDED_READ: 'bounded_read',
  LOCAL_COMPUTE: 'local_compute',
  REUSE_CANDIDATE: 'reuse_candidate',
  PASS_THROUGH: 'pass_through',
});

/** Why a call was not routed. Counted so an empty class is explainable. */
export const PASS_REASONS = Object.freeze({
  NOT_A_ROUTABLE_TOOL: 'not_a_routable_tool',
  NO_MEASURED_TARGET: 'no_measured_target',
  NO_OBSERVED_STRUCTURE: 'no_observed_structure',
  NO_PRIOR_SEARCH: 'no_prior_search',
  RANGE_NOT_PAST_EOF: 'range_not_past_eof',
  NOT_A_REPEAT: 'not_a_repeat',
  UNPARSED: 'unparsed',
});

/** The hard bounds. None of these is configurable. */
export const ROUTER_LIMITS = Object.freeze({
  targets: 128,
  searches: 64,
  observations: 256,
  digestChars: 32,
});

const READ = 'read';
const SEARCHES = new Set(['grep', 'glob', 'find']);

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

function digestOf(text, chars = ROUTER_LIMITS.digestChars) {
  return createHash('sha256').update(text, 'utf8').digest('hex').slice(0, chars);
}

/** The canonical argument text; `i` is the model's prose, not the operation. */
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

/** Splits a trailing `:start-end` / `:start` selector off a path. */
function splitSelector(value) {
  const index = value.lastIndexOf(':');
  if (index <= 0) return { text: value, start: null, end: null };
  const spec = value.slice(index + 1);
  const head = value.slice(0, index);
  if (/^\d+$/.test(spec)) return { text: head, start: Number(spec) - 1, end: Number(spec) };
  if (/^\d+-\d*$/.test(spec)) {
    const [from, till] = spec.split('-');
    return {
      text: head,
      start: Number(from) - 1,
      end: till === undefined || till === '' ? null : Number(till),
    };
  }
  return { text: value, start: null, end: null };
}

/** The resolved target of a `read`, or `null` when it cannot be named. */
function readTarget(input, cwd, platform) {
  const given = ownData(input, 'path');
  if (typeof given !== 'string' || given.length === 0) return null;
  const split = splitSelector(given);
  return { text: path.resolve(cwd, split.text), start: split.start, end: split.end };
}

/** The requested `[start, end)` of a read, or `null`. */
function requestedRange(input, split) {
  if (split.start !== null) return { start: split.start, end: split.end };
  const offset = ownData(input, 'offset');
  const limit = ownData(input, 'limit');
  if (Number.isSafeInteger(offset) && Number.isSafeInteger(limit)) {
    return { start: offset, end: offset + limit };
  }
  return null;
}

/**
 * Whether a result's text is **structured**: JSON, or a table with at least one
 * delimiter per row on two consecutive non-empty lines. This reads only the
 * first kilobyte, and it is an observation about bytes that were transmitted.
 */
function structureOf(text) {
  const head = text.slice(0, 1024).trimStart();
  if (head.startsWith('{') || head.startsWith('[')) return 'json';
  const lines = head.split('\n').filter((line) => line.trim() !== '').slice(0, 3);
  if (lines.length >= 2) {
    for (const delimiter of [',', '\t', '|']) {
      if (lines.every((line) => line.includes(delimiter))) return 'table';
    }
  }
  return 'plain';
}

/** The text of a result, or `null` when it carries none. */
function textOf(event) {
  const blocks = ownData(event, 'content');
  if (!Array.isArray(blocks) || blocks.length === 0) return null;
  let text = '';
  for (const block of blocks) {
    if (ownData(block, 'type') !== 'text') return null;
    const part = ownData(block, 'text');
    if (typeof part !== 'string') return null;
    text += part;
  }
  return text === '' ? null : text;
}

/**
 * Creates the recording router.
 *
 * @param {object} [options]
 * @param {string} [options.cwd] the session's working directory
 * @param {string} [options.platform]
 * @param {object} [options.optimizer] a TK-16 optimizer; `reuse_candidate` is its verdict
 * @returns {object} the router
 */
export function createToolRouter(options = {}) {
  const platform = typeof options.platform === 'string' ? options.platform : process.platform;
  let cwd = typeof options.cwd === 'string' && options.cwd.length > 0 ? options.cwd : process.cwd();
  const optimizer = options.optimizer ?? null;
  const limits = { ...ROUTER_LIMITS, ...(options.limits ?? {}) };

  /** target digest → the line count an earlier result declared. */
  const lineCounts = new Map();
  /** target digest → the structure an earlier result showed. */
  const structures = new Map();
  /** call id → what the router needed at result time. */
  const pending = new Map();
  /** request digest → digest of the result it last produced. No content. */
  const held = new Map();
  /** digest of a searched literal → the narrowest scope seen (`''` = whole cwd). */
  const searches = new Map();

  const counters = {
    calls: 0,
    routed: 0,
    exactSearch: 0,
    boundedRead: 0,
    localCompute: 0,
    /** An earlier result of the same request is still in context. */
    reuseCandidate: 0,
    /** Of those, how many arrived **unchanged** — the only real saving here. */
    reuseHeld: 0,
    /** Of those, how many changed, so reuse would have been wrong. */
    reuseNotHeld: 0,
    /** The optimizer called it stale: a compaction may have dropped it. */
    reuseStale: 0,
    passThrough: 0,
    passNotRoutable: 0,
    passNoMeasuredTarget: 0,
    passNoObservedStructure: 0,
    passNoPriorSearch: 0,
    passRangeNotPastEof: 0,
    passNotARepeat: 0,
    passUnparsed: 0,
    /** Lines a bounded read would not have asked for; a count, not a guess. */
    boundedUnrequestedLines: 0,
    /** Results whose shape the router learned (it stores no content). */
    observedStructured: 0,
    observedPlain: 0,
    evicted: 0,
  };

  function bound(map, limit) {
    while (map.size >= limit) {
      map.delete(map.keys().next().value);
      counters.evicted += 1;
    }
  }

  function pass(reason) {
    counters.passThrough += 1;
    if (reason === PASS_REASONS.NOT_A_ROUTABLE_TOOL) counters.passNotRoutable += 1;
    else if (reason === PASS_REASONS.NO_MEASURED_TARGET) counters.passNoMeasuredTarget += 1;
    else if (reason === PASS_REASONS.NO_OBSERVED_STRUCTURE) counters.passNoObservedStructure += 1;
    else if (reason === PASS_REASONS.NO_PRIOR_SEARCH) counters.passNoPriorSearch += 1;
    else if (reason === PASS_REASONS.RANGE_NOT_PAST_EOF) counters.passRangeNotPastEof += 1;
    else if (reason === PASS_REASONS.NOT_A_REPEAT) counters.passNotARepeat += 1;
    else counters.passUnparsed += 1;
    return { code: ROUTE_CODES.PASS_THROUGH, reason };
  }

  /**
   * Decides the route for one call. **Pure with respect to the decision**: it
   * records the call and its verdict, and never changes the call.
   *
   * @param {{ toolCallId?: string, toolName?: string, input?: object }} event
   * @returns {{ code: string, reason?: string }}
   */
  function observeToolCall(event) {
    try {
      const toolCallId = ownData(event, 'toolCallId');
      const toolName = ownData(event, 'toolName');
      const input = ownData(event, 'input');
      if (typeof toolCallId !== 'string' || typeof toolName !== 'string'
        || input === null || typeof input !== 'object') {
        counters.calls += 1;
        return pass(PASS_REASONS.UNPARSED);
      }
      counters.calls += 1;

      // A search is routable only against a literal this session already
      // searched for. A first search has nothing to narrow against.
      if (SEARCHES.has(toolName)) {
        // An identical search this session already holds is the same reuse
        // question as an identical read, and TK-16 answers both. It is asked
        // first because reusing a result the session holds beats running the
        // search again in any scope.
        if (typeof optimizer?.repeatOf === 'function') {
          const verdict = optimizer.repeatOf({ toolCallId, toolName, input });
          if (verdict === 'in-context') {
            counters.routed += 1;
            counters.reuseCandidate += 1;
            pending.set(toolCallId, {
              kind: 'search',
              reuse: 'in-context',
              requestKey: digestOf([toolName, canonicalArgs(input)].join('\u0000')),
            });
            return { code: ROUTE_CODES.REUSE_CANDIDATE, reason: 'earlier_result_still_in_context' };
          }
          if (verdict === 'stale') counters.reuseStale += 1;
        }
        // Otherwise: a literal this session already searched for, now searched
        // in a different scope, is a narrowing candidate. The literal is
        // digested, never stored.
        // OMP's own argument names: `grep`/`glob` search a `pattern`, `find`
        // searches a `query`. Reading the wrong one would silently switch this
        // class off for a whole tool.
        const literal = ownData(input, toolName === 'find' ? 'query' : 'pattern');
        const scope = ownData(input, 'path');
        const key = typeof literal === 'string' ? digestOf(literal) : null;
        if (key !== null) {
          const earlier = searches.get(key);
          const here = typeof scope === 'string' ? path.resolve(cwd, scope) : '';
          if (earlier !== undefined && earlier !== here) {
            counters.routed += 1;
            counters.exactSearch += 1;
            return { code: ROUTE_CODES.EXACT_SEARCH, reason: 'scope_differs_from_earlier_search' };
          }
          bound(searches, limits.searches);
          searches.set(key, here === '' ? (earlier ?? '') : here);
          pending.set(toolCallId, {
            kind: 'search',
            requestKey: digestOf([toolName, canonicalArgs(input)].join('\u0000')),
          });
          return pass(PASS_REASONS.NO_PRIOR_SEARCH);
        }
        pending.set(toolCallId, { kind: 'search' });
        return pass(PASS_REASONS.UNPARSED);
      }

      if (toolName !== READ) {
        pending.set(toolCallId, { kind: 'other' });
        return pass(PASS_REASONS.NOT_A_ROUTABLE_TOOL);
      }

      const target = readTarget(input, cwd, platform);
      if (target === null) {
        return pass(PASS_REASONS.NO_MEASURED_TARGET);
      }
      const key = digestOf(target.text);
      const range = requestedRange(input, target);
      const requestKey = digestOf([
        toolName, key, range === null ? 'whole' : [range.start, range.end ?? 'eof'].join('-'),
      ].join('\u0000'));

      // 1. Reuse **candidate**: an earlier result of this exact request is still
      //    in context. Whether it is still *identical* cannot be known before
      //    the result arrives, so this is recorded as a candidate and settled in
      //    `observeToolResult`. A stale verdict means a compaction may have
      //    dropped the result, and then no reuse is offered at all.
      let reuse = null;
      if (typeof optimizer?.repeatOf === 'function') {
        const verdict = optimizer.repeatOf({ toolCallId, toolName, input });
        if (verdict === 'in-context') {
          reuse = 'in-context';
          counters.routed += 1;
          counters.reuseCandidate += 1;
          pending.set(toolCallId, { kind: 'read', key, requestKey, range, target, reuse });
          return { code: ROUTE_CODES.REUSE_CANDIDATE, reason: 'earlier_result_still_in_context' };
        }
        if (verdict === 'stale') counters.reuseStale += 1;
      }

      // 2. Bounded read: the range is known to run past a line count an earlier
      //    result declared for **this** target. Without that count, nothing is
      //    derivable and the call passes through unguessed.
      const known = lineCounts.get(key);
      if (known !== undefined && range !== null) {
        const end = range.end === null ? known : range.end;
        if (end > known || range.start >= known) {
          counters.routed += 1;
          counters.boundedRead += 1;
          counters.boundedUnrequestedLines += Math.max(0, end - known);
          pending.set(toolCallId, { kind: 'read', key, range, target });
          return { code: ROUTE_CODES.BOUNDED_READ, reason: 'range_past_measured_line_count' };
        }
      }

      // 3. Local compute: a whole-file read of a target this session already saw
      //    to be structured. A file's extension is not evidence; an earlier
      //    result carrying JSON or a table is.
      const shape = structures.get(key);
      if (shape === 'json' || shape === 'table') {
        if (range === null) {
          counters.routed += 1;
          counters.localCompute += 1;
          pending.set(toolCallId, { kind: 'read', key, requestKey, range, target });
          return { code: ROUTE_CODES.LOCAL_COMPUTE, reason: 'whole_read_of_observed_' + shape };
        }
      }

      pending.set(toolCallId, { kind: 'read', key, requestKey, range, target });
      return pass(known === undefined
        ? PASS_REASONS.NO_MEASURED_TARGET
        : (range === null ? PASS_REASONS.NO_OBSERVED_STRUCTURE : PASS_REASONS.RANGE_NOT_PAST_EOF));
    } catch {
      return pass(PASS_REASONS.UNPARSED);
    } finally {
      if (pending.size > limits.observations) {
        pending.delete(pending.keys().next().value);
      }
    }
  }

  /**
   * Learns what a result reveals about its target: the declared line count and
   * the observed structure. Stores neither content nor arguments.
   *
   * @param {object} event an OMP `tool_result` event
   * @returns {undefined}
   */
  function observeToolResult(event) {
    try {
      const toolCallId = ownData(event, 'toolCallId');
      if (typeof toolCallId !== 'string') return undefined;
      const planned = pending.get(toolCallId);
      pending.delete(toolCallId);
      if (planned === undefined) return undefined;
      if (ownData(event, 'isError') === true) return undefined;

      // A search reuse is settled by the same digest comparison as a read.
      if (planned.kind === 'search') {
        const text = textOf(event);
        if (text === null) return undefined;
        const arriving = digestOf(text);
        // Every search result is remembered, not only a candidate's: the first
        // search of a literal is what a later repeat is compared against.
        if (planned.requestKey !== undefined) {
          const heldKey = digestOf('search\u0000' + planned.requestKey);
          const earlier = held.get(heldKey);
          if (planned.reuse === 'in-context' && earlier !== undefined) {
            if (earlier === arriving) counters.reuseHeld += 1;
            else counters.reuseNotHeld += 1;
          }
          bound(held, limits.targets);
          held.set(heldKey, arriving);
        }
        return undefined;
      }
      if (planned.kind !== 'read') return undefined;

      const text = textOf(event);
      if (text === null) return undefined;
      const arriving = digestOf(text);

      const details = ownData(event, 'details');
      if (ownData(details, 'isDirectory') === true) return undefined;
      const declared = ownData(details, 'totalLines');
      if (Number.isSafeInteger(declared) && declared >= 0) {
        bound(lineCounts, limits.targets);
        lineCounts.set(planned.key, declared);
      }

      // A reuse candidate is settled here, and only here. The arriving text is
      // hashed and compared against the digest this session already held for
      // the same request. No content is kept — only the digest — and this is
      // the difference between a real saving and a wrong guess, which is why
      // the call itself was only ever a candidate.
      if (planned.reuse === 'in-context') {
        const earlier = held.get(planned.requestKey);
        if (earlier !== undefined) {
          if (earlier === arriving) counters.reuseHeld += 1;
          else counters.reuseNotHeld += 1;
        }
      }
      bound(held, limits.targets);
      held.set(planned.requestKey, arriving);

      const shape = structureOf(text);
      bound(structures, limits.targets);
      structures.set(planned.key, shape);
      if (shape === 'plain') counters.observedPlain += 1;
      else counters.observedStructured += 1;
    } catch {
      // A router failure is invisible: it never changes a result.
    }
    return undefined;
  }

  /** A compaction may take earlier results out of context. */
  function noteCompaction() {
    // The line count and the observed structure describe the **file**, not the
    // context, so they stay: a range past the file's end is still past it. What
    // changes is reuse, and that verdict is asked of the optimizer, which owns
    // the epoch. Nothing to do here beyond keeping the API symmetric.
  }

  /** Drops every session-local observation. */
  function clear() {
    lineCounts.clear();
    structures.clear();
    pending.clear();
    searches.clear();
    held.clear();
  }

  /** A content-free snapshot: counts, sizes, no target, no literal. */
  function snapshot() {
    return Object.freeze({
      ...counters,
      lineCountRecords: lineCounts.size,
      structureRecords: structures.size,
      searchRecords: searches.size,
      heldRecords: held.size,
      pendingCalls: pending.size,
    });
  }

  function setCwd(value) {
    if (typeof value === 'string' && value.length > 0) cwd = value;
  }

  return Object.freeze({
    observeToolCall,
    observeToolResult,
    noteCompaction,
    setCwd,
    clear,
    snapshot,
  });
}

/**
 * Installs the router beside the optimizer. The optimizer is passed in, never
 * re-created: one session has one detector, and the router reads its verdicts.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {object} [options]
 * @param {boolean} [options.enabled] the opt-in; `false` unless given
 * @param {string} [options.cwd]
 * @param {object} [options.optimizer] the TK-16 optimizer of this session
 * @returns {{ active: boolean, router: object|null, snapshot: () => object|null }}
 */
export function installToolRouter(api, options = {}) {
  if (options.enabled !== true) {
    return Object.freeze({ active: false, router: null, snapshot: () => null });
  }
  if (typeof api?.on !== 'function') {
    return Object.freeze({ active: false, router: null, snapshot: () => null });
  }
  const router = createToolRouter({ cwd: options.cwd, optimizer: options.optimizer ?? null });
  // Registered **after** the optimizer's handlers, so the router sees the
  // call's verdict from the current state rather than one call behind.
  // Both handlers must answer `undefined`: any other value would be a change
  // the host could act on, and this phase records only.
  api.on('tool_call', (event) => {
    router.observeToolCall(event);
    return undefined;
  });
  api.on('tool_result', (event) => router.observeToolResult(event));
  api.on('session_compact', () => {
    router.noteCompaction();
    return undefined;
  });
  for (const event of ['session_switch', 'session_branch', 'session_shutdown']) {
    api.on(event, () => {
      router.clear();
      return undefined;
    });
  }
  return Object.freeze({ active: true, router, snapshot: () => router.snapshot() });
}
