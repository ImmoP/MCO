/**
 * TK-14/R29 — MCO-V1: the host binding.
 *
 * **What it is.** The part of MCO-V1 which touches the host: it captures the
 * task intention, it publishes an excerpt instead of a compressed text, and
 * it serves a targeted restore.
 *
 * **The feature flag.** MCO-V1 is **off by default**. It is switched on only
 * by an explicit factory argument, and only together with the statement
 * that the caller is in the **laboratory**: the product path is bound to the
 * release gate, whose trust basis does not exist
 * (`RELEASE_TRUST_BASIS = null`), and a prototype must not be reachable from
 * a path which is one approval away from being live.
 *
 * **The intention.** At the moment the `tool_result` hook runs, the host
 * offers two intentions, and both are real:
 *
 * - the **tool's own input** (`event.input`), which the hook receives with
 *   the event;
 * - the **user's prompt** of the current agent run, which the host delivers
 *   once per run through `before_agent_start` and which the controller
 *   remembers until the next run begins.
 *
 * The offline probe (`scripts/tk14-r29-intent-probe.mjs`) measured both on
 * the pinned runtime: `before_agent_start` fires **once** with the prompt
 * text, and `event.input` carries the tool's arguments. Neither costs a
 * model request.
 *
 * **Fail-safe.** Nothing here throws. Every failure answers "unchanged",
 * which leaves the host's own tool result byte-identical.
 */

import {
  chunkBytes, createV1Selection, formatStoreRef, referenceLengthOf, resolveV1Slice,
} from '@mco/core';

import {
  decideSelectiveCompression,
  screenSelectiveContent,
  MCO_SELECTIVE_MIN_ADVANTAGE_BYTES,
  MCO_SELECTIVE_MIN_ADVANTAGE_RATIO,
  MCO_SELECTIVE_MIN_BYTES,
  SELECTIVE_CODES,
} from './tk14-selective-compression.js';

/** MCO-V1 is off unless a caller switches it on. */
export const MCO_V1_DEFAULT_ENABLED = false;

/** The smallest tool result MCO-V1 looks at. */
export const MCO_V1_MIN_BYTES = 1024;

/** The largest tool result MCO-V1 looks at. */
export const MCO_V1_MAX_BYTES = 2 * 1024 * 1024;

/**
 * The **selective** threshold of MCO-V1, in bytes.
 *
 * A result below this size is passed through **unchanged**: no excerpt, no
 * store write, no reference, no restore. It is the initial value of the
 * selective policy, not a performance limit.
 */
export const MCO_V1_SELECTIVE_MIN_BYTES = MCO_SELECTIVE_MIN_BYTES;

/**
 * The **smallest byte advantage** an excerpt must offer, as a share of the
 * original size, and in absolute bytes.
 */
export const MCO_V1_SELECTIVE_MIN_ADVANTAGE_RATIO = MCO_SELECTIVE_MIN_ADVANTAGE_RATIO;
export const MCO_V1_SELECTIVE_MIN_ADVANTAGE_BYTES = MCO_SELECTIVE_MIN_ADVANTAGE_BYTES;

/**
 * The **stable codes** of the selective policy.
 */
export { SELECTIVE_CODES };

/**
 * The content-free counters of the V1 path.
 *
 * They say **what happened**, never **what was seen**: no byte of a tool
 * result, no path, no store reference.
 */
export function createMcoV1Counters() {
  const reasons = Object.create(null);
  // The counter object itself is **mutable**: the controller counts into it.
  // What a caller reads is the frozen snapshot, never the live object.
  return {
    observed: 0,
    eligible: 0,
    published: 0,
    unchanged: 0,
    restoreCalls: 0,
    restoreSlices: 0,
    // The **selective** decisions. `bypassed` counts the results which
    // went through untouched; `compressed` is the same number as
    // `published` and exists so a reader does not have to know that.
    bypassed: 0,
    compressed: 0,
    restoreFailures: 0,
    reasons,
    note(reason) {
      reasons[reason] = (reasons[reason] ?? 0) + 1;
    },
    snapshot() {
      return Object.freeze({
        observed: this.observed,
        eligible: this.eligible,
        published: this.published,
        bypassed: this.bypassed,
        compressed: this.compressed,
        unchanged: this.unchanged,
        restoreCalls: this.restoreCalls,
        restoreSlices: this.restoreSlices,
        restoreFailures: this.restoreFailures,
        reasons: Object.freeze({ ...reasons }),
      });
    },
  };
}

/**
 * Creates the V1 controller.
 *
 * @param {object} options
 * @param {object} options.core the TK-09 core (`redact`, `persistOriginal`, `restore`)
 * @param {boolean} [options.enabled]
 * @param {object} [options.counters]
 * @param {object} [options.selection]
 * @param {object} [options.selective] the **selective** policy's thresholds
 *   (`minBytes`, `minAdvantageRatio`, `minAdvantageBytes`). Without them
   the policy's own defaults apply.
 */
export function createMcoV1Controller({
  core, enabled = MCO_V1_DEFAULT_ENABLED, counters, selection, selective: selectiveOptions,
} = {}) {
  const counter = counters ?? createMcoV1Counters();
  const picker = selection ?? createV1Selection();
  // The **selective** thresholds. They are the policy's defaults until a
  // caller states otherwise; a caller states them only to measure a
  // different threshold, never to switch the policy off.
  const selectivePolicy = Object.freeze({ ...(selectiveOptions ?? {}) });
  // The caller decides whether V1 may run. The extension passes the flag
  // only when the **laboratory** authority is in force; the release gate's
  // trust basis does not exist, and a prototype must not be reachable from
  // a path which is one approval away from being live.
  const active = enabled === true;

  // The **published tool calls** of this session.
  //
  // The host fires `tool_result` once per tool call, and the measurement
  // over the real host confirmed it: one frame, one publication. But a
  // host which delivers the same event twice would make the V1 path
  // publish the same frame twice and store the same original twice — and
  // the second frame would carry a **second** reference, so the model
  // could restore either of two originals of the same bytes.
  //
  // The guard is keyed by the tool call id, which is the one identifier
  // the host gives for the call the result belongs to. It is bounded by
  // the number of calls in the session, and it dies with the controller.
  const publishedCalls = new Set();

  let prompt = null;

  /**
   * Remembers the prompt of the current agent run.
   *
   * The host delivers `before_agent_start` once per run, before the first
   * provider request of that run. Everything the host does afterwards — the
   * tool calls, their results — belongs to that run, so the prompt stays the
   * right intention until the next run replaces it.
   *
   * @param {unknown} value
   */
  function capturePrompt(value) {
    if (!active) return;
    prompt = typeof value === 'string' ? value : null;
  }

  /**
   * Publishes an excerpt of the original instead of the whole result.
   *
   * @param {object} input
   * @param {string} input.original the tool result's text
   * @param {string} input.sessionId
   * @param {unknown} input.toolInput
   * @param {string} [input.toolName]
   * @param {string} [input.toolCallId]
   * @returns {Promise<object>} the outcome
   */
  async function publish(input) {
    counter.observed += 1;
    if (!active) {
      counter.note('MCO_V1_DISABLED');
      counter.unchanged += 1;
      return { status: 'unchanged', reason: 'MCO_V1_DISABLED' };
    }
    try {
      const original = input?.original;
      if (typeof original !== 'string') {
        counter.note('MCO_V1_NO_TEXT');
        counter.unchanged += 1;
        return { status: 'unchanged', reason: 'MCO_V1_NO_TEXT' };
      }

      // The **duplicate** guard. It comes before every work, so a repeated
      // event costs one set lookup.
      const callId = typeof input?.toolCallId === 'string' ? input.toolCallId : null;
      if (callId !== null && publishedCalls.has(callId)) {
        counter.note('MCO_V1_DUPLICATE_TOOL_RESULT');
        counter.unchanged += 1;
        return { status: 'unchanged', reason: 'MCO_V1_DUPLICATE_TOOL_RESULT' };
      }
      const bytes = Buffer.byteLength(original, 'utf8');
      if (bytes < MCO_V1_MIN_BYTES) {
        counter.note('MCO_V1_BELOW_MINIMUM_SIZE');
        counter.unchanged += 1;
        return { status: 'unchanged', reason: 'MCO_V1_BELOW_MINIMUM_SIZE' };
      }
      if (bytes > MCO_V1_MAX_BYTES) {
        counter.note('MCO_V1_ABOVE_MAXIMUM_SIZE');
        counter.unchanged += 1;
        return { status: 'unchanged', reason: 'MCO_V1_ABOVE_MAXIMUM_SIZE' };
      }
      counter.eligible += 1;

      // The redaction runs **before** the selection: a passage which carries
      // a secret must never reach the agent, and the store refuses to keep
      // one either.
      const redacted = await core.redact(original);
      if (redacted?.ok !== true) {
        counter.note('MCO_V1_SECRET_REFUSED');
        counter.unchanged += 1;
        return { status: 'unchanged', reason: 'MCO_V1_SECRET_REFUSED' };
      }

      // The **text level** screen. It runs **before** the selection,
      // because a precision critical result must never be condensed —
      // whether or not the selection happened to find a chunk to drop.
      // A bypass here leaves **no trace** in the store: there is no
      // original to restore, and therefore no reference the model could
      // be tempted to follow.
      const screen = screenSelectiveContent({
        ...selectivePolicy,
        text: redacted.text,
      });
      if (screen !== null) {
        counter.note(screen.reason);
        counter.unchanged += 1;
        counter.bypassed += 1;
        return {
          status: 'unchanged',
          reason: screen.reason,
          selective: {
            decision: screen.decision,
            code: screen.code,
            originalBytes: screen.originalBytes,
            expectedBytes: null,
            advantageBytes: null,
            advantageRatio: null,
          },
        };
      }

      // The frame knows its own overhead before the store is touched: the
      // reference token's length follows from the session and the size.
      const plan = picker.plan({
        text: redacted.text,
        intent: { prompt, toolInput: input?.toolInput },
        referenceLength: referenceLengthOf({
          sessionId: input?.sessionId,
          sizeBytes: Buffer.byteLength(redacted.text, 'utf8'),
        }),
      });
      if (plan.status !== 'selected') {
        counter.note(plan.reason);
        counter.unchanged += 1;
        return { status: 'unchanged', reason: plan.reason };
      }

      // The **selective** decision. It sits between the plan and the store
      // write on purpose: a bypass must leave **no trace** in the store, so
      // there must be no original to restore and therefore no restore the
      // model could be tempted to make.
      const selective = decideSelectiveCompression({
        ...selectivePolicy,
        text: redacted.text,
        plan,
        ...(input?.selective === undefined ? {} : input.selective),
      });
      if (selective.decision !== 'compress') {
        counter.note(selective.reason);
        counter.unchanged += 1;
        counter.bypassed += 1;
        return {
          status: 'unchanged',
          reason: selective.reason,
          selective: {
            decision: selective.decision,
            code: selective.code,
            originalBytes: selective.originalBytes,
            expectedBytes: selective.expectedBytes,
            advantageBytes: selective.advantageBytes,
            advantageRatio: selective.advantageRatio,
          },
        };
      }

      const persisted = await core.persistOriginal(redacted.text, {
        sessionId: input?.sessionId,
        kind: 'tool-result',
        ...(input?.toolName === undefined ? {} : { toolName: input.toolName }),
        ...(input?.toolCallId === undefined ? {} : { toolCallId: input.toolCallId }),
      });
      if (persisted?.ok !== true) {
        counter.note('MCO_V1_PERSIST_FAILED');
        counter.unchanged += 1;
        return { status: 'unchanged', reason: 'MCO_V1_PERSIST_FAILED' };
      }

      const reference = formatStoreRef(persisted.ref);
      const text = picker.render(plan, reference);
      // The call is published: a second event for the same call must not
      // publish a second frame.
      if (callId !== null) publishedCalls.add(callId);
      counter.published += 1;
      counter.compressed += 1;
      return {
        status: 'published',
        text,
        reference,
        selectedChunks: plan.selected.length,
        omittedChunks: plan.omitted.length,
        excerptBytes: plan.excerptBytes,
        originalBytes: plan.originalBytes,
        selective: {
          decision: selective.decision,
          code: selective.code,
          originalBytes: selective.originalBytes,
          expectedBytes: selective.expectedBytes,
          advantageBytes: selective.advantageBytes,
          advantageRatio: selective.advantageRatio,
        },
      };
    } catch {
      counter.note('MCO_V1_PUBLISH_FAILED');
      counter.unchanged += 1;
      return { status: 'unchanged', reason: 'MCO_V1_PUBLISH_FAILED' };
    }
  }

  /**
   * Restores a range of a stored original.
   *
   * Without a range request the whole original is returned — the behaviour
   * of the existing restore tool, unchanged.
   *
   * @param {object} input
   * @param {string} input.reference the store reference
   * @param {string} input.sessionId
   * @param {object} [input.request] `{ chunkId, startLine, endLine, offset, limit }`
   * @returns {Promise<object>} the outcome
   */
  async function restoreSlice(input) {
    counter.restoreCalls += 1;
    const request = input?.request ?? {};
    const ranged = request.chunkId !== undefined
      || request.startLine !== undefined
      || request.endLine !== undefined
      || request.offset !== undefined
      || request.limit !== undefined;
    try {
      const restored = await core.restore(input?.reference, input?.sessionId);
      if (restored?.ok !== true) {
        counter.restoreFailures += 1;
        return { ok: false, code: 'MCO_V1_RESTORE_UNAVAILABLE' };
      }
      if (!ranged) {
        counter.restoreSlices += 1;
        return { ok: true, text: restored.text };
      }
      const bytes = Buffer.from(restored.text, 'utf8');
      const chunks = chunkBytes(bytes);
      const slice = resolveV1Slice({ bytes, chunks, ...request });
      if (slice.ok !== true) {
        counter.restoreFailures += 1;
        return { ok: false, code: slice.reason };
      }
      counter.restoreSlices += 1;
      return {
        ok: true,
        text: Buffer.from(bytes.subarray(slice.start, slice.end)).toString('utf8'),
      };
    } catch {
      counter.restoreFailures += 1;
      return { ok: false, code: 'MCO_V1_RESTORE_FAILED' };
    }
  }

  return Object.freeze({
    enabled: active,
    counters: counter,
    capturePrompt,
    publish,
    restoreSlice,
    get prompt() { return prompt; },
  });
}
