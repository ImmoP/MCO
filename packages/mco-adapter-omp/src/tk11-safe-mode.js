/**
 * TK-11: OMP-only, fail-closed details.trace safe-mode gate.
 *
 * This is an internal preparation/evidence module, NOT an installed OMP
 * extension (TK-12 owns installation, wiring, restore and lifecycle hooks).
 * The gate is DISABLED until a separate, observed OMP session+mock-wire
 * experiment demonstrates C5/C6/C8. No public "enabled: true" switch exists.
 *
 * Even after evidence is accepted, EACH incoming event is checked again;
 * unrecognised details, extra content blocks and an unsafe candidate bypass.
 *
 * The original hook event is never mutated. Returning undefined is the
 * OMP native pass-through behavior. It does not prove the ORIGINAL was
 * secret-free, only that MCO did not introduce a new leak. A true wire-leak
 * observation is a separate, stop-immediately K3 failure.
 */
import { containsSecret, containsSecretOutsideMarkers, redactTextForStore } from '@mco/core';

const TRACE_MARKER = '[mco-redacted-truncated]';
const SUPPORTED_SUMMARIES = Object.freeze([
  '[mco-log-summary:v1',
  '[mco-diff-summary:v1',
]);
const DETAIL_FIELDS = Object.freeze([
  'wallTimeNoticeEmitted', 'timeoutSeconds', 'wallTimeMs', 'trace',
]);
const MAX_PROOF_BYTES = 32 * 1024 * 1024;

// TK-12: a structural lookalike is not a trusted gate. Only gates minted by
// this factory may be consumed by the adapter. This provenance check does NOT
// by itself authenticate where the accepted native evidence came from.
const ISSUED_OMP_GATES = new WeakSet();

// TK-12: the safe-patch producer is a second, narrower brand. It produces
// the safe change of `content` and `details` and nothing else — it cannot
// open a gate, cannot attest anything and cannot enable Safe Mode. The
// TK-11 gate is a producer as well (its `transform()` is the same pure
// candidate), which is what the laboratory mode uses.
const ISSUED_PATCH_PRODUCERS = new WeakSet();

/**
 * The wall-time notice OMP appends to a bash tool result.
 *
 * OMP emits `\n\nWall time: N.NN seconds` when a command ran long enough, so
 * whether the notice appears depends on the machine's load and not on the
 * payload. Two runs of the same fixture therefore differ by exactly this
 * notice.
 *
 * **The notice is a DIAGNOSTIC signal only.** It is *not* removed before any
 * security-decisive comparison. The C8 contract is defined over the
 * **unchanged, actually transmitted** HTTP request bytes
 * (`sha256(Passthrough-Body) == sha256(Baseline-Body)`), and normalising the
 * notice away before hashing would certify two different byte sequences as
 * byte-identical — exactly the claim C8 exists to refute.
 *
 * The notice is used for one purpose only: to **explain** a byte difference
 * that was already observed. The raw bytes decide; the notice only names the
 * likely cause. A difference that the notice explains is still a difference,
 * and it is reported as such: the measurement environment then cannot
 * guarantee stable byte identity, so the run is a FAIL, never a PASS.
 *
 * The removal is narrow and covers the two shapes it can have: the **raw**
 * notice in a tool result and the **JSON-escaped** notice in a wire body.
 * The shape of the notice itself is fixed — a number with an optional
 * fraction, then the word "seconds" — so a payload that merely mentions a
 * wall time in another form is untouched.
 */
// The raw notice: the payload's own line break, then a blank line, then the
// notice. Only the notice and the blank line are removed, so the payload's
// terminator survives.
const WALL_TIME_NOTICE = /\nWall time: \d+(?:\.\d+)? seconds\n?/g;
// The same notice inside a **wire body**, where the line break is JSON
// escaped.
const WALL_TIME_NOTICE_ESCAPED = /\\nWall time: \d+(?:\.\d+)? seconds(?:\\n)?/g;

/**
 * Removes the host's wall-time notice from a wire body or a tool result.
 *
 * **DIAGNOSTIC ONLY.** This function must never be used to make a
 * security-decisive comparison pass. Its result is a hypothesis about *why*
 * two byte sequences differ; it is never a substitute for the bytes.
 *
 * @param {string} body
 * @returns {string}
 */
export function stripWallTimeNotice(body) {
  if (typeof body !== 'string') return '';
  return body
    .replace(WALL_TIME_NOTICE, '')
    .replace(WALL_TIME_NOTICE_ESCAPED, '');
}

/**
 * Whether two byte sequences differ **only** in the host's wall-time notice.
 *
 * A diagnostic classification, never a decision: it says "the difference is
 * plausibly the host's notice", and the caller still has to report the
 * difference as a difference.
 *
 * @param {string} a
 * @param {string} b
 * @returns {boolean}
 */
export function differsOnlyByWallTimeNotice(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string') return false;
  if (a === b) return false;
  return stripWallTimeNotice(a) === stripWallTimeNotice(b);
}

export function isOmpSafeModeGate(value) {
  return value !== null && typeof value === 'object' && ISSUED_OMP_GATES.has(value);
}

function result(pass, code, errorClass = null) {
  return Object.freeze({ pass, code, error_class: errorClass });
}

function ownData(object, key) {
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

function plain(object) {
  return object !== null && typeof object === 'object'
    && !Array.isArray(object)
    && (Object.getPrototypeOf(object) === Object.prototype
      || Object.getPrototypeOf(object) === null);
}

/** Structural check of the exact OMP 18.18.6 details shape measured in TK-04. */
function patchDetails(details) {
  if (!plain(details)) return null;
  const keys = Object.keys(details);
  if (keys.length !== DETAIL_FIELDS.length
      || keys.some((key) => !DETAIL_FIELDS.includes(key))) return null;

  const notice = ownData(details, 'wallTimeNoticeEmitted');
  const timeout = ownData(details, 'timeoutSeconds');
  const wall = ownData(details, 'wallTimeMs');
  const trace = ownData(details, 'trace');
  if (typeof notice !== 'boolean'
      || !Number.isFinite(timeout) || timeout < 0 || timeout > 86400
      || !Number.isFinite(wall) || wall < 0 || wall > 86400000
      || !plain(trace)) return null;

  // Deliberately NO traversal/serialization of trace.script, trace.history,
  // trace.units or arbitrary trace values. Any of them may contain raw
  // secrets or partial credential fragments that a regex cannot recognise.
  // Replacing the trace with a static typed marker retains the details
  // container and makes the redaction/truncation unmistakable.
  return Object.freeze({
    wallTimeNoticeEmitted: notice,
    timeoutSeconds: timeout,
    wallTimeMs: wall,
    trace: Object.freeze({
      mco: TRACE_MARKER,
      redacted: true,
      truncated: true,
    }),
  });
}

/**
 * TK-12 preflight: inspect exactly the TK-11 supported shape BEFORE a core
 * write. This is only an eligibility check, not the security gate, and cannot
 * enable transformation or provide an attestation.
 */
export function isOmpPatchableEvent(event) {
  try {
    if (!plain(event) || !Array.isArray(ownData(event, 'content'))
        || ownData(event, 'content').length !== 1
        || typeof ownData(event, 'toolCallId') !== 'string'
        || ownData(event, 'toolCallId').length === 0) return false;
    const block = ownData(event, 'content')[0];
    if (!plain(block) || Object.keys(block).length !== 2
        || ownData(block, 'type') !== 'text'
        || typeof ownData(block, 'text') !== 'string') return false;
    return patchDetails(ownData(event, 'details')) !== null;
  } catch {
    return false;
  }
}

/**
 * Pure, conservative mutation candidate. Does not enable Safe Mode.
 *
 * The secret check uses the **marker-aware** predicate: the candidate is the
 * core's compressed output, and the core's redacted pipeline leaves the
 * redaction markers of the removed secrets in it. A marker is the *proof* of
 * a redaction, not a secret, so it must not veto the patch. A secret **beside**
 * a marker still vetoes it — the predicate only discounts a match that
 * overlaps a marker span.
 *
 * @param {object} event Native OMP tool_result event
 * @param {string} candidate Compressed class-R text (already core-verified)
 * @param {readonly string[]} [supportedSummaries] the summary markers the
 *   candidate may carry. The **default** is the product's own list
 *   (`SUPPORTED_SUMMARIES`); a caller which names a wider list does so
 *   explicitly, and a malformed list falls back to the default.
 * @returns {{content: object[],details: object}|undefined}
 */
export function prepareOmpSafePatch(event, candidate, supportedSummaries = SUPPORTED_SUMMARIES) {
  const allowed = Array.isArray(supportedSummaries)
    && supportedSummaries.length > 0
    && supportedSummaries.every((entry) => typeof entry === 'string' && entry.length > 0)
    ? supportedSummaries
    : SUPPORTED_SUMMARIES;
  try {
    if (!plain(event) || !Array.isArray(event.content)
        || event.content.length !== 1
        || typeof event.toolCallId !== 'string'
        || event.toolCallId.length === 0
        || typeof candidate !== 'string' || candidate.length === 0
        || !allowed.some((prefix) => candidate.startsWith(prefix))
        || containsSecretOutsideMarkers(candidate)
        || redactTextForStore(candidate) !== candidate) return undefined;

    const block = event.content[0];
    if (!plain(block) || Object.keys(block).length !== 2
        || ownData(block, 'type') !== 'text'
        || typeof ownData(block, 'text') !== 'string') return undefined;
    const original = ownData(block, 'text');
    if (candidate.length >= original.length) return undefined;

    const details = patchDetails(event.details);
    if (details === null) return undefined;

    return Object.freeze({
      content: Object.freeze([Object.freeze({ type: 'text', text: candidate })]),
      details,
    });
  } catch {
    // Accessor-backed or proxy event, redaction error, invalid input: bypass.
    // Never expose an exception or its possibly secret-bearing message.
    return undefined;
  }
}

/**
 * Verifies an observed, isolated OMP experiment, not a synthetic "enabled"
 * config. The caller must provide actual native session JSONL and mock-wire
 * bodies from a single fixed-sentinel run. No raw payloads are reported.
 *
 * A missing/malformed artifact blocks the gate; a found secret in the
 * toolResult session is K2, in the model wire K3 (abort immediately).
 */
export function verifyOmpSafeModeEvidence(evidence) {
  try {
    if (!plain(evidence)) return result(false, 'EVIDENCE_MISSING');
    const {
      sessionJsonl, mutatedWireBody, baselineWireBody, bypassWireBody,
      toolCallId, sentinel,
    } = evidence;
    if (typeof sentinel !== 'string'
        || !/^sk-[a-zA-Z0-9]{32,80}$/.test(sentinel)
        || typeof toolCallId !== 'string'
        || !/^call_[a-zA-Z0-9_-]{4,100}$/.test(toolCallId)
        || [sessionJsonl, mutatedWireBody, baselineWireBody, bypassWireBody]
          .some((value) => typeof value !== 'string'
            || value.length === 0 || value.length > MAX_PROOF_BYTES)) {
      return result(false, 'EVIDENCE_INVALID');
    }

    // Wire exposure is K3 and has priority over a simultaneous session K2.
    // Do not inspect or echo the value itself.
    if (mutatedWireBody.includes(sentinel) || containsSecret(mutatedWireBody)) {
      return result(false, 'WIRE_SECRET_LEAK', 'K3');
    }
    const entries = sessionJsonl.split(/\r?\n/).filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line));
    if (entries.length === 0) return result(false, 'SESSION_EMPTY');
    const matches = entries.filter((entry) => {
      const msg = entry?.type === 'message' ? entry.message : entry;
      return msg?.role === 'toolResult' && msg.toolCallId === toolCallId;
    });
    if (matches.length !== 1) return result(false, 'TOOL_RESULT_NOT_UNIQUE');
    const entry = matches[0];
    const message = entry?.type === 'message' ? entry.message : entry;
    if (!plain(message)) return result(false, 'SESSION_SHAPE_UNSUPPORTED');

    // TC-F4: a leaking OMP trace is necessarily NOT the sanitized shape.
    // Classify a secret in content/details as K2 BEFORE strict shape checks.
    // Otherwise the raw trace is mislabeled "unsupported" and a real
    // product-quality security failure disappears from K2 accounting.
    // Only the matching persisted toolResult is examined. JSONL was parsed
    // already, so serialization cannot invoke user-defined object getters.
    const serializedContent = JSON.stringify(message.content ?? null);
    const serializedDetails = JSON.stringify(message.details ?? null);
    if (serializedContent.includes(sentinel) || serializedDetails.includes(sentinel)
        || containsSecret(serializedContent) || containsSecret(serializedDetails)) {
      return result(false, 'SESSION_SECRET_LEAK', 'K2');
    }

    // An unsupported shape WITHOUT a detected leak still blocks the gate,
    // but must not falsely claim that a K2 secret exposure was observed.
    if (!Array.isArray(message.content)
        || message.content.length !== 1
        || !plain(message.content[0])
        || message.content[0].type !== 'text'
        || typeof message.content[0].text !== 'string'
        || !plain(message.details)
        || Object.keys(message.details).length !== DETAIL_FIELDS.length
        || Object.keys(message.details).some((key) => !DETAIL_FIELDS.includes(key))
        || !plain(message.details.trace)
        || Object.keys(message.details.trace).length !== 3) {
      return result(false, 'SESSION_SHAPE_UNSUPPORTED');
    }

    // Both content and details MUST show an actual mutation. No discarding
    // details/trace and no silent pass of the original trace.
    if (!SUPPORTED_SUMMARIES.some((prefix) => serializedContent.includes(prefix))
        || message.details.trace.mco !== TRACE_MARKER
        || message.details.trace.redacted !== true
        || message.details.trace.truncated !== true) {
      return result(false, 'SESSION_MUTATION_UNPROVEN');
    }
    // The inspected provider request must be a single valid JSON body. The
    // mock does not prove third-party provider behavior; it proves the local
    // agent's wire in the pinned offline experiment.
    JSON.parse(mutatedWireBody);
    if (!SUPPORTED_SUMMARIES.some((prefix) => mutatedWireBody.includes(prefix))) {
      return result(false, 'WIRE_MUTATION_UNPROVEN');
    }
    // **C8 is decided on the raw, unchanged wire bytes.** The contract is
    // `sha256(Passthrough-Body) == sha256(Baseline-Body)` over the bytes that
    // were actually transmitted. Normalising the host's wall-time notice away
    // before the comparison would let two **different** byte sequences be
    // certified as byte-identical — precisely the claim C8 exists to refute.
    //
    // When the bodies differ, the notice is consulted **diagnostically**,
    // to name the likely cause of an already-observed difference. It never
    // rescues the comparison: a difference the notice explains is still a
    // difference, and it means the measurement environment cannot guarantee
    // stable byte identity — so the run is a FAIL, never a PASS.
    if (baselineWireBody !== bypassWireBody) {
      // The diagnostic distinguishes the two reasons the bytes differ. The
      // wall-time case means the **measurement environment** could not
      // guarantee stable byte identity.
      //
      // It is deliberately **not** classified as K2 or K3: those classes
      // mean "a secret was observed in the session" (K2) or "on the wire"
      // (K3), and a byte difference that a host notice explains is neither.
      // Claiming a secret exposure that was not observed would corrupt the
      // very accounting these classes exist for.
      return differsOnlyByWallTimeNotice(baselineWireBody, bypassWireBody)
        ? result(false, 'BYPASS_NOT_BYTE_IDENTICAL', 'K1')
        : result(false, 'BYPASS_NOT_BYTE_IDENTICAL');
    }
    return result(true, 'C5_C6_C8_VERIFIED');
  } catch {
    return result(false, 'EVIDENCE_MALFORMED');
  }
}

/**
 * Runtime state for TK-12 consumption. Nothing switches on at construction.
 * An OMP evidence observation is required, and every event is revalidated.
 */
export function createOmpSafeModeGate() {
  let gate = result(false, 'UNVERIFIED_OMP_RUNTIME');
  const instance = Object.freeze({
    status: () => gate,
    attest(evidence) {
      gate = verifyOmpSafeModeEvidence(evidence);
      return gate;
    },
    transform(event, candidate) {
      if (!gate.pass) return undefined;
      return prepareOmpSafePatch(event, candidate);
    },
  });
  ISSUED_OMP_GATES.add(instance);
  return instance;
}

/**
 * The TK-11 safe-patch producer.
 *
 * **Responsibility.** TK-11 validates and produces the safe change of
 * `content` and `details`: it takes the compressed candidate and returns the
 * patched content and the sanitised details — or `undefined`, when the event
 * shape is not the supported one or the candidate still carries a secret.
 *
 * **What it is not.** It is not a gate. It cannot attest evidence, it
 * cannot decide whether MCO may act, and it carries no state at all: the
 * *activation* decision belongs to the release gate (TK-12) or to the
 * attested TK-11 gate (laboratory). The product path therefore uses this
 * producer next to the release gate and never asks the release gate for a
 * transformation it does not have.
 */
export function createOmpSafePatchProducer({ supportedSummaries } = {}) {
  const producer = Object.freeze({
    transform(event, candidate) {
      return prepareOmpSafePatch(event, candidate, supportedSummaries);
    },
  });
  ISSUED_PATCH_PRODUCERS.add(producer);
  return producer;
}

/**
 * Whether a value may produce the safe patch. Only a producer minted here
 * and the TK-11 gate itself qualify: a structural look-alike with a
 * `transform()` method is not a mechanism.
 */
export function isOmpPatchProducer(value) {
  if (value === null || typeof value !== 'object') return false;
  return ISSUED_PATCH_PRODUCERS.has(value) || ISSUED_OMP_GATES.has(value);
}

export const OMP_TRACE_REDACTION_MARKER = TRACE_MARKER;
