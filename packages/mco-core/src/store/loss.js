/**
 * Loss detection L1–L4 — the four conditions under which an original counts
 * as lost, and the `lost` marking they produce.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.3` (L1–L4 and their consequences),
 * `§13` NF-13 (no reconstruction on loss), `docs/spec/spec-audit.md §5`
 * (the English reason identifiers belong as a comment on the L-lines).
 *
 * The loss bookkeeping lives here, the *detection* lives in `seam.js` — this
 * module is pure data plus a counter, so the reason codes can be read without
 * knowing how a backend works.
 *
 * **A marking carries no content** (NF-13). It carries a condition code, a
 * reason, a timestamp and a diagnostic from the closed `STORE_DIAGNOSTICS`
 * taxonomy — never a backend message and never a fragment of the value
 * (review finding F3).
 */

/**
 * The four loss conditions with their reason codes.
 *
 * The comment on each line carries the English identifier required by
 * `docs/spec/spec-audit.md §5` (Befund P1):
 *
 * - **L1** `missing`     — the store entry does not exist (never written or deleted).
 * - **L2** `unreadable`  — the entry exists but cannot be read (backend error,
 *   corrupt file, locked database).
 * - **L3** `unknown_ref` — the reference points to an id with no store entry.
 * - **L4** `mismatch`    — the restore does not return the persisted content.
 */
export const LOSS_REASONS = Object.freeze({
  L1: 'missing', // reason code: missing
  L2: 'unreadable', // reason code: unreadable
  L3: 'unknown_ref', // reason code: unknown_ref
  L4: 'mismatch', // reason code: mismatch
});

/** The loss condition codes, in the order they are checked. */
export const LOSS_CODES = Object.freeze(['L1', 'L2', 'L3', 'L4']);

/**
 * The reason code belonging to a loss condition code.
 *
 * @param {'L1' | 'L2' | 'L3' | 'L4'} code
 * @returns {'missing' | 'unreadable' | 'unknown_ref' | 'mismatch'}
 */
export function reasonFor(code) {
  const reason = LOSS_REASONS[code];
  if (!reason) throw new RangeError(`unknown loss condition: ${code}`);
  return reason;
}

/**
 * The diagnostic code that normally accompanies a loss condition. The seam
 * may pass a more specific one (a journal failure is L2 with its own code).
 */
export const LOSS_DIAGNOSTICS = Object.freeze({
  L1: 'MCO_STORE_MISSING',
  L2: 'MCO_STORE_UNREADABLE',
  L3: 'MCO_STORE_UNKNOWN_REF',
  L4: 'MCO_STORE_MISMATCH',
});

/**
 * Builds a `lost` marking: the store entry is marked as lost with a reason
 * and a timestamp (spec §5.3 (b)).
 *
 * The marking carries **no** content — a loss is signalled, never papered
 * over with a guess or an empty string (spec §5.3 (a), §13 NF-13).
 *
 * @param {{ code: 'L1'|'L2'|'L3'|'L4', id: string, kind?: string, at?: string,
 *   detail?: string, diagnostic?: { code: string, message: string }, extra?: object }} fields
 * @returns {Readonly<object>}
 */
export function createLossMarking({ code, id, kind, at, detail, diagnostic, extra }) {
  const marking = {
    id: String(id),
    code,
    reason: reasonFor(code),
    lost: true,
    lostAt: at ?? new Date().toISOString(),
  };
  if (kind !== undefined) marking.kind = kind;
  const resolved = diagnostic ?? { code: LOSS_DIAGNOSTICS[code], message: detail ?? '' };
  marking.diagnostic = Object.freeze({ code: resolved.code, message: resolved.message });
  // `detail` stays for callers that read the earlier shape; it is the static
  // message of the closed taxonomy, never backend text.
  marking.detail = resolved.message;
  if (extra !== undefined && extra !== null) Object.assign(marking, extra);
  return Object.freeze(marking);
}

/**
 * Counts losses and keeps the `lost` markings.
 *
 * The counter is named `originals_lost` because that is the name the spec
 * uses for the measurement (spec §5.3 (c)); every loss increments it by one.
 */
export class LossTracker {
  #counter = 0;

  #markings = [];

  /**
   * Records a loss: increments `originals_lost` and stores the marking.
   *
   * @param {Parameters<typeof createLossMarking>[0]} fields
   * @returns {Readonly<object>} the `lost` marking
   */
  record(fields) {
    const marking = createLossMarking(fields);
    this.#counter += 1;
    this.#markings.push(marking);
    return marking;
  }

  /** The current value of the `originals_lost` counter. */
  get originalsLost() {
    return this.#counter;
  }

  /** All `lost` markings recorded so far, oldest first. */
  get markings() {
    return [...this.#markings];
  }

  /** The most recent `lost` marking, or `undefined`. */
  get lastMarking() {
    return this.#markings.at(-1);
  }

  /** Resets the counter and the markings. */
  reset() {
    this.#counter = 0;
    this.#markings = [];
  }
}
