/**
 * TK-14 / R3 — the **data-sparse diagnosis of the compression path**.
 *
 * ## What this module decides
 *
 * A pilot run which compressed nothing must not report a token figure as
 * if it measured the compression. The first live A/B run of the
 * 15.11.2026 did exactly that: it reported `+88,0 %` for an arm in which
 * **no** tool result was compressed. The gap was not visible, because
 * the run reported the *result* of the compression (`compressedResults:
 * 0`) and not the **path** which led there.
 *
 * This module observes that path and counts it:
 *
 * | field | meaning |
 * | --- | --- |
 * | `toolResultsObserved` | tool results the host handed to the hook |
 * | `compressionEligible` | results which could have been compressed |
 * | `compressionAttempted` | results the core actually tried to compress |
 * | `compressionApplied` | results the agent really received compressed |
 * | `compressionBypassReasons` | why the others were not compressed |
 * | `storeWritesConfirmed` | originals whose write the store confirmed |
 * | `restoreCalls` | restore calls the agent made |
 * | `restoreSuccesses` | restore calls which returned the original |
 *
 * ## The rule this module never breaks
 *
 * **No content.** The diagnosis counts and names **codes**, never payloads:
 * no tool output, no file names, no secrets, no complete store
 * references. A store reference is a *capability*; a diagnosis log which
 * carried one would leak it. The reference is therefore never recorded —
 * only whether one was published, and how often.
 *
 * The same rule holds for the **per-result events** (R7): an event names
 * the **tool** and the **length** of the payload and nothing else. A tool
 * name is a capability name, not content; a length is a number, not
 * content. The **argument values** of the tool call never reach this
 * module — the model decides what a command says, and a diagnosis log
 * which repeated it would carry the model's content into the artifact.
 *
 * The three states of the compression are kept **apart**, because they mean
 * three different things:
 *
 * 1. **no compression applied** — the arm cannot be an A/B comparison;
 * 2. **compression applied, not used** — the agent ignored the compressed
 *    result and read the original again;
 * 3. **compression applied and used** — the arm measures what it claims.
 *
 * Only the third makes a token figure an A/B measurement.
 */

/**
 * The **maximum number of per-result events** the counter keeps.
 *
 * The events are evidence, not a log: a run needs to know **which** tool
 * results the hook saw and **how large** they were. An unbounded list
 * would turn the counter into a memory sink on a long session, and the
 * bound is reported with the counters so that a reader can tell a
 * truncated list from a complete one.
 */
export const DIAGNOSIS_MAX_EVENTS = 64;

/**
 * The **maximum length** of a tool name in an event.
 */
export const DIAGNOSIS_MAX_TOOL_NAME_LENGTH = 64;

/**
 * The **bypass reasons** this module can name.
 *
 * Every reason is a **code**, never a message: a reason must never quote
 * the payload it is about. The codes are the core's own diagnostic
 * vocabulary, plus the adapter's own pre-core refusals.
 *
 * The adapter's own refusals are the ones which happen **before** the
 * core is ever asked: a result which is not a bash result, a result below
 * the minimum size, a result whose shape the host does not let the adapter
 * patch, a result whose session is unknown. They are counted separately,
 * because "the core declined" and "the core was never asked" are
 * different findings.
 */
export const DIAGNOSIS_BYPASS_CODES = Object.freeze({
  /** The hook was not called for this result at all. */
  NOT_OBSERVED: 'MCO_DIAG_NOT_OBSERVED',
  /** The result is not a `bash` result. */
  TOOL_NOT_ELIGIBLE: 'MCO_DIAG_TOOL_NOT_ELIGIBLE',
  /** The result was an error result. */
  RESULT_IS_ERROR: 'MCO_DIAG_RESULT_IS_ERROR',
  /** The tool call id is not one the adapter accepts. */
  CALL_ID_INVALID: 'MCO_DIAG_CALL_ID_INVALID',
  /** The host's event shape does not allow a safe patch. */
  EVENT_NOT_PATCHABLE: 'MCO_DIAG_EVENT_NOT_PATCHABLE',
  /** The content is not a single text block. */
  CONTENT_NOT_SINGLE_TEXT: 'MCO_DIAG_CONTENT_NOT_SINGLE_TEXT',
  /** The payload is shorter than the minimum the adapter compresses. */
  BELOW_MINIMUM_SIZE: 'MCO_DIAG_BELOW_MINIMUM_SIZE',
  /** The payload is larger than the maximum the adapter compresses. */
  ABOVE_MAXIMUM_SIZE: 'MCO_DIAG_ABOVE_MAXIMUM_SIZE',
  /** The session is not bound to this adapter. */
  SESSION_UNBOUND: 'MCO_DIAG_SESSION_UNBOUND',
  /** The session has already ended. */
  SESSION_ENDED: 'MCO_DIAG_SESSION_ENDED',
  /** The release gate does not admit this session. */
  GATE_BLOCKED: 'MCO_DIAG_GATE_BLOCKED',
  /** The store is not open (recovery did not finish). */
  STORE_NOT_READY: 'MCO_DIAG_STORE_NOT_READY',
  /** The core was asked and declined; the core's own code is recorded. */
  CORE_BYPASS: 'MCO_DIAG_CORE_BYPASS',
  /** The core compressed, but the adapter refused to publish it. */
  PUBLISH_REFUSED: 'MCO_DIAG_PUBLISH_REFUSED',
});

/**
 * The **minimum** payload size the adapter compresses, in characters.
 *
 * It is the adapter's own threshold — the same one the hook applies
 * before the core is asked. The diagnosis names the threshold so that a
 * run can say "the result was too small" without repeating the rule.
 */
export const DIAGNOSIS_MIN_TEXT_LENGTH = 1024;

/**
 * The **maximum** payload size the adapter compresses, in characters.
 */
export const DIAGNOSIS_MAX_TEXT_LENGTH = 2 * 1024 * 1024;

/**
 * Creates the **counter** of one session.
 *
 * The counter is the only place which sees a tool result, and it sees it
 * **as a number**: the payload never reaches it. Every `observe()` call
 * takes the *length* of the payload and the codes, never the payload.
 *
 * **What it records (R7).** Besides the counts, the counter keeps a
 * **per-result event** for every tool result the hook was called for:
 * the **tool name** and — as soon as the caller knows it — the **length**
 * of the payload. It also records the **strategy** the core chose and the
 * **core's own refusal code**. Those are the facts a lost transcript
 * cannot supply afterwards: which tool the hook saw, how big the payload
 * was, and why the core declined.
 *
 * @param {object} [options]
 * @param {number} [options.maxEvents] the bound of the per-result events
 * @returns {object} the counter
 */
export function createDiagnosisCounter({ maxEvents = DIAGNOSIS_MAX_EVENTS } = {}) {
  const counters = new Map();
  const coreReasons = new Map();
  const strategies = new Set();
  const events = [];
  let eventsDropped = 0;
  const state = {
    toolResultsObserved: 0,
    compressionEligible: 0,
    compressionAttempted: 0,
    compressionApplied: 0,
    storeWritesConfirmed: 0,
    restoreCalls: 0,
    restoreSuccesses: 0,
    restoreFailures: 0,
    referencesPublished: 0,
  };

  /**
   * Counts one bypass reason.
   *
   * @param {string} code
   */
  function countBypass(code) {
    if (typeof code !== 'string' || code.length === 0) return;
    counters.set(code, (counters.get(code) ?? 0) + 1);
  }

  return Object.freeze({
    /**
     * Records a tool result the hook was called for.
     *
     * The observation itself is the count; whether the result was
     * eligible is decided by the caller, which knows the tool, the shape
     * and the length.
     *
     * @param {object} [event]
     * @param {string} [event.tool] the name of the tool which produced it
     * @returns {object|null} the handle of the event
     */
    observe(event = {}) {
      state.toolResultsObserved += 1;
      const tool = typeof event?.tool === 'string' && event.tool.length > 0
        ? event.tool.slice(0, DIAGNOSIS_MAX_TOOL_NAME_LENGTH)
        : null;
      const record = { tool, bytes: null };
      if (events.length < maxEvents) {
        events.push(record);
      } else {
        eventsDropped += 1;
      }
      return record;
    },
    /**
     * Records the **length** of the payload of an observed result.
     *
     * The handle is the record `observe()` returned, so a concurrent
     * observation cannot attach its length to somebody else's event.
     *
     * @param {object|null} handle the handle of the event
     * @param {number} bytes the length of the payload
     */
    bytes(handle, bytes) {
      if (handle === null || typeof handle !== 'object') return;
      if (!Number.isFinite(bytes) || bytes < 0) return;
      handle.bytes = bytes;
    },
    /**
     * Records the **strategy** the core chose for a result.
     *
     * The id is a name, not a payload: it says which compressor won.
     *
     * @param {string} id the strategy id
     */
    strategy(id) {
      if (typeof id !== 'string' || id.length === 0) return;
      strategies.add(id.slice(0, DIAGNOSIS_MAX_TOOL_NAME_LENGTH));
    },
    /**
     * Records the **core's own refusal code**.
     *
     * The core's diagnostics are content-free by construction, so the
     * code is the whole reason. It is the difference between "the core
     * did not recognise the payload" and "the core refused it", which
     * the adapter's own bypass code cannot tell.
     *
     * @param {string} code the core's diagnostic code
     */
    coreReason(code) {
      if (typeof code !== 'string' || code.length === 0) return;
      coreReasons.set(code, (coreReasons.get(code) ?? 0) + 1);
    },
    /** Records a result which could have been compressed. */
    eligible() {
      state.compressionEligible += 1;
    },
    /** Records that the core was asked to compress a result. */
    attempted() {
      state.compressionAttempted += 1;
    },
    /** Records that the agent really received a compressed result. */
    applied() {
      state.compressionApplied += 1;
    },
    /** Records a bypass reason. */
    bypass(code) {
      countBypass(code);
    },
    /** Records a confirmed store write. */
    storeWrite() {
      state.storeWritesConfirmed += 1;
    },
    /** Records that a restore reference was published to the agent. */
    published() {
      state.referencesPublished += 1;
    },
    /** Records a restore call by the agent. */
    restoreCall() {
      state.restoreCalls += 1;
    },
    /** Records a restore which returned the original. */
    restoreSuccess() {
      state.restoreSuccesses += 1;
    },
    /** Records a restore which did not return the original. */
    restoreFailure() {
      state.restoreFailures += 1;
    },
    /** The raw counters, without the derived state. */
    raw() {
      return {
        ...state,
        bypassReasons: Object.fromEntries(counters),
        coreReasons: Object.fromEntries(coreReasons),
        strategyIds: [...strategies].sort(),
        events: events.map((event) => ({ ...event })),
        eventsDropped,
      };
    },
  });
}

/**
 * The **state of the compression** in one arm.
 *
 * The three states are kept apart, and the state is a **string** so that
 * a report cannot be read as a number which means "some savings":
 *
 * | state | meaning |
 * | --- | --- |
 * | `none` | **no** compression was applied |
 * | `applied-unused` | a compression was applied and **not** used |
 * | `applied-used` | a compression was applied **and** used |
 *
 * @param {object} counters the counters of the arm
 * @returns {'none'|'applied-unused'|'applied-used'}
 */
export function compressionState(counters) {
  const applied = counters?.compressionApplied ?? 0;
  if (applied <= 0) return 'none';
  const used = counters?.compressionUsed ?? 0;
  return used > 0 ? 'applied-used' : 'applied-unused';
}

/**
 * Builds the **diagnosis report** of one arm.
 *
 * The report is a plain, content-free object. It is the only thing the
 * pilot writes next to the usage figures, and it never changes them.
 *
 * @param {object} counters the counters of the arm
 * @param {object} [options]
 * @param {number} [options.compressionUsed] how many compressed results the
 *   agent actually used
 * @returns {object}
 */
export function buildDiagnosis(counters, options = {}) {
  // The **counter** and its **raw snapshot** are both accepted: the
  // extension hands out the snapshot, and a caller which still holds the
  // counter must not get an empty report from it.
  const raw = counters?.raw ? counters.raw() : (counters ?? {});
  const used = options.compressionUsed ?? 0;
  const merged = { ...raw, compressionUsed: used };
  return Object.freeze({
    toolResultsObserved: merged.toolResultsObserved ?? 0,
    compressionEligible: merged.compressionEligible ?? 0,
    compressionAttempted: merged.compressionAttempted ?? 0,
    compressionApplied: merged.compressionApplied ?? 0,
    /**
     * The **core's own refusal codes** (R7). They say **why** the core
     * declined: the adapter's own bypass code can only say "the core
     * said no". Both are codes, never content.
     */
    coreReasons: Object.freeze({ ...(merged.coreReasons ?? {}) }),
    /**
     * The **strategies** the core chose (R7) — names, never payloads.
     */
    strategyIds: Object.freeze([...(merged.strategyIds ?? [])]),
    /**
     * The **per-result events** (R7): the tool name and the payload
     * length of every result the hook was called for. The number of
     * events which did not fit is reported beside them, so a truncated
     * list is never read as a complete one.
     */
    events: Object.freeze((merged.events ?? []).map((event) => Object.freeze({ ...event }))),
    eventsDropped: merged.eventsDropped ?? 0,
    compressionBypassReasons: Object.freeze({ ...(merged.bypassReasons ?? {}) }),
    storeWritesConfirmed: merged.storeWritesConfirmed ?? 0,
    restoreCalls: merged.restoreCalls ?? 0,
    restoreSuccesses: merged.restoreSuccesses ?? 0,
    restoreFailures: merged.restoreFailures ?? 0,
    referencesPublished: merged.referencesPublished ?? 0,
    /**
     * The **state** of the compression: `none`, `applied-unused` or
     * `applied-used`. It is the field the gate reads.
     */
    compressionState: compressionState(merged),
    /**
     * Whether the agent used a compressed result. It is counted from the
     * arm's own transcript, next to the counters the extension counted.
     */
    compressionUsed: used,
    /**
     * The **explicit** marking of the two states which are not a
     * measurement. `compressionUnused` means "applied, never used";
     * `compressionNotApplied` means "never applied at all". They are
     * separate fields because they are different findings.
     */
    compressionUnused: (merged.compressionApplied ?? 0) > 0 && used <= 0,
    compressionNotApplied: (merged.compressionApplied ?? 0) <= 0,
  });
}

/**
 * Whether an arm's diagnosis makes its token figure an **A/B measurement**.
 *
 * The rule is the one the second live run of the 15.11.2026 exposed:
 * a run in which the compression was never applied does not measure the
 * compression, and it must not report a token figure as if it did.
 *
 * @param {object} diagnosis the diagnosis report of the arm
 * @returns {boolean}
 */
export function isCompressionMeasured(diagnosis) {
  return diagnosis?.compressionState === 'applied-used';
}
