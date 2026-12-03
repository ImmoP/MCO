/**
 * TK-07 — **compressor set A**: JSON array, log/build output, diff.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.9` (set and order), `§6` (protected
 * content), `docs/development/tk-07-implementation.md`.
 *
 * **Registration order is deliberate.** The dispatcher breaks confidence ties
 * by registration order, so the order below is the documented precedence and
 * not an artefact of an object literal:
 *
 * 1. `json-array` (L) — the narrowest shape. A uniform array of objects is
 *    unambiguous, so it is registered first.
 * 2. `diff` (R) — a structural format with exclusive headers.
 * 3. `log` (R) — the widest shape (any build or test output), so it is
 *    registered last: it can only win when nothing more specific did.
 *
 * The three `detect` implementations are mutually exclusive by construction:
 * the log strategy returns 0 for JSON bodies and diff headers, the diff
 * strategy returns 0 for anything without diff headers, and the JSON strategy
 * requires a uniform array. The order is therefore a second line of defence,
 * not the only one.
 *
 * **No strategy in this set is class I**, no strategy performs I/O, holds
 * state between calls, consults a clock, a locale or the environment, and none
 * throws: a failure is `kind: 'error'`, which the orchestration answers with
 * the verbatim original (§5.6).
 */

export {
  JSON_ARRAY_INDENT,
  JSON_ARRAY_STRATEGY_ID,
  renderMinifiedJsonArray,
  renderPrettyJsonArray,
  createJsonArrayStrategy,
  decodeJsonArray,
  parseJsonArrayOfFlatObjects,
} from './json-array.js';
export {
  LOG_OMISSION_MARKER,
  LOG_STRATEGY_ID,
  LOG_SUMMARY_MARKER,
  createLogBuildStrategy,
} from './log-build.js';
export {
  DIFF_OMISSION_MARKER,
  DIFF_STRATEGY_ID,
  DIFF_SUMMARY_MARKER,
  createDiffStrategy,
} from './diff.js';
export {
  MAX_STRATEGY_INPUT,
} from './line-rules.js';

import { createJsonArrayStrategy } from './json-array.js';
import { createLogBuildStrategy } from './log-build.js';
import { createDiffStrategy } from './diff.js';

/**
 * Builds the three TK-07 strategies in their documented order.
 *
 * @returns {readonly object[]} fresh frozen strategy objects
 */
export function createCompressorSetA() {
  return Object.freeze([
    createJsonArrayStrategy(),
    createDiffStrategy(),
    createLogBuildStrategy(),
  ]);
}
