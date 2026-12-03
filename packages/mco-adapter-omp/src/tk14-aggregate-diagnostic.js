/**
 * TK-14/R47 — the **aggregate diagnostic artefact** of the local beta.
 *
 * ## What it is
 *
 * The aggregate counters live in the beta's process memory. The beta store
 * is purged when the session ends — by design, so a finished session leaves
 * nothing behind — and the purge therefore takes the counters with it. A
 * reader which looks **after** the session ended finds nothing and cannot
 * tell whether the aggregate ever fired, or why it did not.
 *
 * This module writes the counters to a file **before** the purge, so the
 * evidence survives it.
 *
 * ## What it is not
 *
 * - it carries **no content**: counters, codes and byte counts only. There is
 *   no prompt, no tool result, no request body, no API key and no reference;
 * - it is **opt-in**: without a path there is no file, no behaviour change;
 * - it is a **measurement artefact**, not a store: the caller owns it and
 *   removes it, and it must live outside the beta store or the purge would
 *   take it with it.
 *
 * ## The shape of the artefact
 *
 * ```json
 * {
 *   "schema": "mco-aggregate-diagnostic/v1",
 *   "sessionId": "…",
 *   "takenAt": "…",
 *   "aggregate": { "observed": 3, "aggregated": 1, "bypassed": 2, "reasons": { "MCO_AGGREGATE_BYPASS_NO_TASK": 1 } },
 *   "v1": { "observed": 0, "published": 0, "bypassed": 0 }
 * }
 * ```
 *
 * @module @mco/adapter-omp/tk14-aggregate-diagnostic
 */

import { writeFile } from 'node:fs/promises';

/** The schema of the diagnostic artefact file. */
export const AGGREGATE_DIAGNOSTIC_SCHEMA = 'mco-aggregate-diagnostic/v1';
/**
 * The **stable codes** of this module. They are content-free: a code says
 * what happened, never what was in it.
 */
export const AGGREGATE_DIAGNOSTIC_CODES = Object.freeze({
  /** The artefact was written. */
  OK: 'MCO_AGGREGATE_DIAGNOSTIC_OK',
  /** No path was given: there is no artefact, and that is not a failure. */
  NO_PATH: 'MCO_AGGREGATE_DIAGNOSTIC_NO_PATH',
  /** The artefact could not be written. */
  WRITE_FAILED: 'MCO_AGGREGATE_DIAGNOSTIC_WRITE_FAILED',
});

/**
 * Writes the aggregate counters of one session into a diagnostic artefact.
 *
 * The write happens **before** the store's purge, so the counters survive it.
 *
 * @param {object} options
 * @param {string|null} [options.diagnosticPath] where the artefact is written
 * @param {string|null} [options.sessionId] the session the counters belong to
 * @param {object|null} [options.aggregate] the aggregate counters
 * @param {object|null} [options.v1] the V1 path's counters
 * @returns {Promise<{ ok: boolean, code: string, bytes: number }>}
 */
export async function takeAggregateDiagnostic({
  diagnosticPath, sessionId = null, aggregate = null, v1 = null,
} = {}) {
  if (typeof diagnosticPath !== 'string' || diagnosticPath.length === 0) {
    return { ok: true, code: AGGREGATE_DIAGNOSTIC_CODES.NO_PATH, bytes: 0 };
  }

  const artefact = {
    schema: AGGREGATE_DIAGNOSTIC_SCHEMA,
    sessionId: typeof sessionId === 'string' ? sessionId : null,
    takenAt: new Date().toISOString(),
    // The aggregate counters: how often the gate was asked, how often it
    // answered, and — for every refusal — **why** it declined. The reasons
    // are static codes, so no prompt and no result can leak through them.
    aggregate: {
      observed: countOf(aggregate, 'observed'),
      aggregated: countOf(aggregate, 'aggregated'),
      bypassed: countOf(aggregate, 'bypassed'),
      reasons: reasonCounts(aggregate),
    },
    // The V1 path's counters, for the same reason: a reader must be able to
    // see that the aggregate's bypass did **not** fall through to it.
    v1: {
      observed: countOf(v1, 'observed'),
      published: countOf(v1, 'published'),
      bypassed: countOf(v1, 'bypassed'),
    },
  };

  const text = `${JSON.stringify(artefact)}\n`;
  try {
    await writeFile(diagnosticPath, text, 'utf8');
  } catch {
    return { ok: false, code: AGGREGATE_DIAGNOSTIC_CODES.WRITE_FAILED, bytes: 0 };
  }
  return {
    ok: true,
    code: AGGREGATE_DIAGNOSTIC_CODES.OK,
    bytes: Buffer.byteLength(text, 'utf8'),
  };
}

/**
 * One counter of a snapshot object. A missing counter is **zero**, never a
 * guess: the counters are numbers by construction.
 *
 * @param {object|null} source
 * @param {string} key
 * @returns {number}
 */
function countOf(source, key) {
  const value = source?.[key];
  return Number.isInteger(value) && value >= 0 ? value : 0;
}

/**
 * The bypass reasons: static codes with their counts.
 *
 * Only keys which are already codes survive — a free string is dropped, so
 * a caller cannot smuggle content into the artefact through the counter map.
 *
 * @param {object|null} source
 * @returns {Record<string, number>}
 */
function reasonCounts(source) {
  const reasons = source?.reasons;
  if (reasons === null || typeof reasons !== 'object') return {};
  const out = {};
  for (const [code, count] of Object.entries(reasons)) {
    if (!/^[A-Z][A-Z0-9_]{2,63}$/.test(code)) continue;
    if (!Number.isInteger(count) || count <= 0) continue;
    out[code] = count;
  }
  return out;
}
