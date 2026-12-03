/**
 * TK-18 — the **read-argument guard**, the first active mechanism.
 *
 * ## Why this exists, and why only this
 *
 * OMP's `read` tool takes **one** input: `path`, optionally ending in a selector
 * (`:50-100`). `offset` and `limit` are not part of that contract — the model's
 * schema has no such fields (`omp://tools/read.md`, Inputs table). A call that
 * carries them is not a narrower read: the host ignores both and returns the
 * whole (300-line capped) file, from line 1.
 *
 * Measured on the shipped host, not inferred:
 *
 * - `omp read notes.txt:190-260` on a 200-line file returns 12 lines — the host
 *   clamps at EOF, so a range is safe by construction.
 * - A session's own results carry `details.meta.truncation.nextOffset` in 5 029
 *   of 39 397 results, and the 19 calls that did pass `offset` matched that
 *   advertised value **zero** times. The argument is invented, not intended.
 *
 * The guard therefore does **one** thing: when `read` is called with an argument
 * the tool does not declare, it refuses the call and returns a correction naming
 * the valid syntax. It never guesses which lines were meant — that would be a
 * heuristic on a call whose intent is unknown, and the wrong guess silently
 * removes information.
 *
 * ## The three hard limits
 *
 * 1. **Only the proven-unsupported arguments.** A call naming any other undeclared
 *    argument is passed through untouched: this module is not a schema linter,
 *    and refusing a call it does not understand would be a regression.
 * 2. **Only for the native OMP `read`.** Other tools, other names, no opinion.
 * 3. **No loop.** A call id is refuted at most once. The retried call carries a
 *    new id, so a model that repeats the mistake still gets exactly one hint per
 *    attempt and cannot be trapped in a reject/retry cycle by this module.
 *
 * ## What it preserves
 *
 * The refusal is a `{ block, reason }` answer, which the host raises as a normal
 * tool error: the model sees the correction with `isError` semantics, the call
 * and its outcome stay in the transcript, and provenance is intact. Nothing is
 * rewritten, no result is replaced, and no context is mutated.
 *
 * ## Cost
 *
 * One `Set` of call ids, bounded to `ROUTER_LIMITS`-scale size, cleared at
 * shutdown. No content, no paths, no arguments are stored.
 */

import { ROUTER_LIMITS } from './tk17-tool-router.js';

/** The tool this guard understands, and the arguments it must not carry. */
const READ_TOOL = 'read';
const UNDECLARED_READ_ARGUMENTS = Object.freeze(['offset', 'limit']);

export const GUARD_REASONS = Object.freeze({
  UNSUPPORTED_ARGUMENT: 'unsupported_read_argument',
});

/**
 * The correction text. It names the syntax and the fact; it does not invent a
 * range, because the guard cannot know which lines the caller wanted.
 */
export function correctionFor(argv) {
  const names = argv.join(' and ');
  return 'The native `read` tool takes only a `path`; ' + names
    + (argv.length > 1 ? ' are not supported and were ignored' : ' is not supported and was ignored')
    + '. To read a line range, put the selector in the path: `path/to/file.js:50-100`'
    + ' (inclusive, 1-indexed), or `:50-` from line 50 onward. Then call `read` again.';
}

/**
 * Decide what to do with one `tool_call`.
 *
 * @param {object} event the host's `tool_call` event
 * @param {Set<string>} refuted call ids already corrected in this session
 * @param {number} bound the maximum number of remembered ids
 * @returns {{ action: 'pass' } | { action: 'refuse', reason: string, argument: string[] }}
 */
export function judgeReadCall(event, refuted, bound = ROUTER_LIMITS.observations) {
  if (event?.toolName !== READ_TOOL) return { action: 'pass' };
  const input = event?.input;
  if (input === null || typeof input !== 'object' || Array.isArray(input)) return { action: 'pass' };
  const id = typeof event?.toolCallId === 'string' ? event.toolCallId : null;
  // A call this guard already corrected is passed through: the model had its
  // hint, and a second refusal would be the loop the phase forbids.
  if (id !== null && refuted.has(id)) return { action: 'pass' };
  // Only the two proven-unsupported names decide. Every OMP call also carries
  // `i`, and a future `read` option would carry something else; neither is this
  // guard's business, so the test is presence of the two names and nothing else.
  // shortcut: a `read` that later *adopts* `offset` would be refused wrongly —
  // revisit if `omp://tools/read.md` ever lists it.
  const present = UNDECLARED_READ_ARGUMENTS.filter((key) => Object.hasOwn(input, key));
  if (present.length === 0) return { action: 'pass' };
  if (id !== null) {
    if (refuted.size >= bound) refuted.clear();
    refuted.add(id);
  }
  return { action: 'refuse', reason: GUARD_REASONS.UNSUPPORTED_ARGUMENT, argument: present };
}

/**
 * Install the guard on a host.
 *
 * @param {object} api the host surface (`on`)
 * @param {{ enabled?: boolean, limits?: object }} [options] `enabled` is the opt-in
 * @returns {{ active: boolean, guard: object|null, snapshot: () => object|null }}
 */
export function installReadArgumentGuard(api, options = {}) {
  if (options.enabled !== true) {
    return Object.freeze({ active: false, guard: null, snapshot: () => null });
  }
  if (typeof api?.on !== 'function') {
    return Object.freeze({ active: false, guard: null, snapshot: () => null });
  }
  const limits = { ...ROUTER_LIMITS, ...(options.limits ?? {}) };
  const refuted = new Set();
  const counters = { calls: 0, refused: 0, passed: 0 };

  api.on('tool_call', (event) => {
    counters.calls += 1;
    const verdict = judgeReadCall(event, refuted, limits.observations);
    if (verdict.action !== 'refuse') {
      counters.passed += 1;
      return undefined;
    }
    counters.refused += 1;
    // The one *active* answer in this module. The reason is the model's whole
    // correction: the host raises it as a tool error, so it reaches the same
    // place a failed call does, and the transcript keeps call and outcome.
    return Object.freeze({ block: true, reason: correctionFor(verdict.argument) });
  });

  // A refused call produces no result of its own: the host raises the reason as
  // the tool's error and the model retries with a valid path. So there is no
  // "corrected" counter here — the retry is visible as an ordinary `read`
  // result, and claiming to have counted it would be counting every read.
  for (const event of ['session_switch', 'session_branch', 'session_shutdown']) {
    api.on(event, () => {
      refuted.clear();
      return undefined;
    });
  }
  const guard = Object.freeze({
    judge: (event) => judgeReadCall(event, refuted, limits.observations),
    snapshot: () => Object.freeze({ ...counters, refuted: refuted.size }),
    clear: () => refuted.clear(),
  });
  return Object.freeze({ active: true, guard, snapshot: () => guard.snapshot() });
}
