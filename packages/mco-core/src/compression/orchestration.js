/**
 * Fail-safe orchestration: guard → dispatch → **persist** → compress → verify.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.4`–`§5.6`, `§5.3`, `§6.6`, `§6.7`,
 * `§8.1`, `§8.2`, `§13` NF-9/NF-11/NF-12/NF-13, and
 * `docs/development/tk-06-implementation.md` rules 3–6.
 *
 * **The one promise.** `compress()` never throws and never invents a third
 * result. Every outcome is either the **verbatim** input string or a verified
 * compressed form that came out of a registered strategy, and every internal
 * failure returns the input. The one shape it cannot bound is a strategy that
 * never settles: a timer here would be a clock dependency in a deterministic
 * core, so execution timeouts belong to the caller/adapter.
 *
 * **The echoed fields are not content channels.** `protectedHits` is gated on
 * the closed §6 rule vocabulary (`PROTECTED_RULE_TOKENS`) and re-checked
 * against the secret detector; `strategyId` is trusted registration-time
 * wiring, not per-call content.
 *
 * **Order is the contract (§5.5).** The guards run first, the dispatcher
 * second, the persistence gate **third**, and only then is a strategy called.
 * A strategy is therefore never invoked when the store could not confirm the
 * original, and the persistence gate is never invoked in analyse mode.
 *
 * **Two guarantees are not policy.** §5.5 step 3 ("ohne persistiertes Original
 * kein komprimiertes Ergebnis") and §6.6 ("auch der komprimierte Text darf
 * keine Secret-Werte enthalten") hold unconditionally. There is deliberately
 * **no** switch that turns either off: a configuration flag that disables a
 * safety invariant is a bypass with extra steps.
 *
 * **Persistence is injected (TK-09 owns the write).** This module imports no
 * storage backend and writes nothing; the one store import is the content-id
 * derivation, so the binding below uses the **same single definition** the seam
 * uses (`docs/spec/mco-mvp-spec.md §5.3`, V1). A transform needs a gate whose
 * `persist()` resolves with a **confirmed, session-bound** reference and the
 * persisted text; without one there is no compressed result. The reference is
 * only confirmed if its id is the content id of the persisted bytes.
 *
 * **Diagnostics carry no payload.** Every code is a key of the closed
 * taxonomy, every message is static, and the only strategy-specific field is
 * the id the strategy declared. Captured exception messages are never
 * forwarded — a thrown error may quote the content it choked on.
 */

import {
  ALLOWED_REVERSIBILITY,
  byteLengthOf,
  bytesEqual,
  COMPRESSION_MODES,
  compressionDiagnostic,
  countStoreRefTokens,
  formatStoreRef,
  MAX_PROTECTED_HITS,
  normalizeByteThreshold,
  normalizeConfidence,
  normalizeReversibility,
  PROTECTED_RULE_TOKENS,
  RULE_TOKEN_PATTERN,
  STRATEGY_ID_PATTERN,
  TOOL_HINTS,
  validateStoreRef,
} from './contracts.js';
import { createDispatcher, DEFAULT_MIN_CONFIDENCE } from './dispatcher.js';
import { ansiSgrView } from './ansi-sgr.js';
import { createCompressorRegistry } from './registry.js';
import { containsSecret } from '../redaction/index.js';
import { deriveStoreId } from '../store/index.js';

/** Roles whose content is protected by §6.7 and never compressed. */
export const PROTECTED_ROLES = Object.freeze(['system', 'developer']);

/**
 * Membership form of `PROTECTED_RULE_TOKENS`: built once, because the filter
 * runs per verified result and a linear scan of the frozen list is needless.
 */
const PROTECTED_RULE_TOKEN_SET = new Set(PROTECTED_RULE_TOKENS);

/**
 * The default policy. Analyse mode is the fail-safe default (§8.1);
 * `compressorIds: null` means "every registered strategy".
 *
 * `allowedReversibility` accepts both vocabularies (§9.4 writes
 * `lossless`/`reversible-lossy`; the core normalises to `L`/`R`).
 */
export const DEFAULT_COMPRESSION_POLICY = Object.freeze({
  enabled: true,
  mode: COMPRESSION_MODES.ANALYZE,
  minBytes: 0,
  minimumConfidence: DEFAULT_MIN_CONFIDENCE,
  allowedReversibility: ALLOWED_REVERSIBILITY,
  compressorIds: null,
  protectedPatterns: Object.freeze([]),
});

/**
 * Validates and freezes a policy. Unknown keys are refused: a silently ignored
 * policy switch is a bypass waiting to happen. The two unconditional
 * guarantees (§5.5, §6.6) have no key at all.
 *
 * @param {object} [policy]
 * @returns {Readonly<object>}
 */
export function validateCompressionPolicy(policy = {}) {
  if (policy === null || typeof policy !== 'object' || Array.isArray(policy)) {
    throw new TypeError('compression policy must be an object');
  }
  const known = Object.keys(DEFAULT_COMPRESSION_POLICY);
  const unknown = Object.keys(policy).filter((key) => !known.includes(key));
  if (unknown.length > 0) {
    throw new TypeError('compression policy: unknown field(s) outside the schema');
  }
  const resolved = { ...DEFAULT_COMPRESSION_POLICY, ...policy };

  if (typeof resolved.enabled !== 'boolean') {
    throw new TypeError('compression policy: enabled must be boolean');
  }
  if (resolved.mode !== COMPRESSION_MODES.ANALYZE && resolved.mode !== COMPRESSION_MODES.APPLY) {
    throw new TypeError('compression policy: mode must be analyze or apply');
  }
  const minBytes = normalizeByteThreshold(resolved.minBytes);
  if (minBytes === null) throw new TypeError('compression policy: minBytes must be a non-negative integer');
  const confidence = normalizeConfidence(resolved.minimumConfidence);
  if (confidence === null) throw new TypeError('compression policy: minimumConfidence must be 0..1');
  if (!Array.isArray(resolved.allowedReversibility) || resolved.allowedReversibility.length === 0) {
    throw new TypeError('compression policy: allowedReversibility must be a non-empty array');
  }
  const allowedReversibility = [];
  for (const entry of resolved.allowedReversibility) {
    const normalized = normalizeReversibility(entry);
    if (normalized === null) {
      throw new TypeError('compression policy: irreversible reversibility is forbidden');
    }
    if (!allowedReversibility.includes(normalized)) allowedReversibility.push(normalized);
  }

  // `compressorIds` narrows the catalogue the policy allows. `null` means all,
  // an explicit list is checked for shape here and matched against the
  // registry at construction, so a typo cannot look like "compression ran".
  let compressorIds = null;
  if (resolved.compressorIds !== null) {
    if (!Array.isArray(resolved.compressorIds) || resolved.compressorIds.length === 0) {
      throw new TypeError('compression policy: compressorIds must be null or a non-empty array');
    }
    for (const id of resolved.compressorIds) {
      if (typeof id !== 'string' || !STRATEGY_ID_PATTERN.test(id)) {
        throw new TypeError('compression policy: compressorIds must be stable strategy ids');
      }
    }
    compressorIds = Object.freeze([...new Set(resolved.compressorIds)]);
  }
  if (!Array.isArray(resolved.protectedPatterns)
      || !resolved.protectedPatterns.every((entry) => typeof entry === 'string' && entry.length > 0)) {
    throw new TypeError('compression policy: protectedPatterns must be an array of patterns');
  }
  const protectedPatterns = Object.freeze([...resolved.protectedPatterns]);

  return Object.freeze({
    ...resolved,
    minBytes,
    minimumConfidence: confidence,
    allowedReversibility: Object.freeze(allowedReversibility),
    compressorIds,
    protectedPatterns,
  });
}

/**
 * Builds the fail-safe compression core.
 *
 * @param {object} options
 * @param {object} options.registry an immutable registry from
 *   `createCompressorRegistry`
 * @param {object} [options.policy] see `DEFAULT_COMPRESSION_POLICY`
 * @param {{ persist: Function }} [options.persistence] the injected
 *   persist-and-confirm gate (TK-09 supplies the real one)
 * @param {(diagnostic: object) => void} [options.onDiagnostic] a diagnostic
 *   sink; it is called with content-free objects and its failures are ignored
 * @param {(text: string) => boolean} [options.detectSecret] a secret predicate;
 *   defaults to the core's own redaction detector, which is strict.
 * @returns {Readonly<{ compress: Function, stats: Function, policy: object, registry: object }>}
 */
export function createCompressionCore(options = {}) {
  const registry = options.registry === undefined
    ? createCompressorRegistry([])
    : options.registry;
  if (registry === null || typeof registry !== 'object' || !Array.isArray(registry.strategies)) {
    throw new TypeError('compression core requires an immutable compressor registry');
  }
  const policy = validateCompressionPolicy(options.policy);
  const persistence = options.persistence;
  if (persistence !== undefined) {
    if (persistence === null || typeof persistence !== 'object' || typeof persistence.persist !== 'function') {
      throw new TypeError('persistence gate must expose persist()');
    }
  }
  const onDiagnostic = options.onDiagnostic;
  if (onDiagnostic !== undefined && typeof onDiagnostic !== 'function') {
    throw new TypeError('onDiagnostic must be a function');
  }
  // The guard is strict (Issue #44 decision). A body that merely looks like
  // package metadata cannot be distinguished from an untrusted document, and a
  // version-shaped password such as "12345678" is realistic. No exemption is
  // applied here or in the redaction module it delegates to.
  const detectSecret = options.detectSecret ?? containsSecret;
  if (typeof detectSecret !== 'function') {
    throw new TypeError('detectSecret must be a function');
  }

  const dispatcher = createDispatcher({
    registry,
    minimumConfidence: policy.minimumConfidence,
  });

  // `compressorIds` is matched against the registry **at construction**: a
  // policy naming a strategy that does not exist is a wiring mistake, and a
  // silently narrowed catalogue would look like "compression ran and found
  // nothing". Unknown ids are counted, not echoed — an id may be a typo of
  // something sensitive.
  let allowedIds = null;
  if (policy.compressorIds !== null) {
    for (const id of policy.compressorIds) {
      if (!registry.strategies.some((strategy) => strategy.id === id)) {
        throw new TypeError('compression policy: compressorIds names an unregistered strategy');
      }
    }
    allowedIds = new Set(policy.compressorIds);
  }

  // `protectedPatterns` are caller-supplied regular expressions. A pattern that
  // does not compile is refused now; a guard that silently drops a rule is the
  // defect this gate exists to prevent.
  const protectedMatchers = Object.freeze(policy.protectedPatterns.map((source) => {
    try {
      return new RegExp(source, 'u');
    } catch {
      throw new TypeError('compression policy: protectedPatterns contains an invalid pattern');
    }
  }));

  /** @type {Map<string, number>} */
  const counters = new Map();

  /**
   * Counts and forwards one diagnostic. A sink may be synchronous or return a
   * promise: a rejected promise is handled here too, because an unhandled
   * rejection would take down the host and turn an observer's bug into a
   * process exit. The sink's message never travels either way.
   */
  function report(diagnostic) {
    counters.set(diagnostic.code, (counters.get(diagnostic.code) ?? 0) + 1);
    if (onDiagnostic === undefined) return;
    try {
      const observed = onDiagnostic(diagnostic);
      if (observed !== null && typeof observed === 'object' && typeof observed.then === 'function') {
        Promise.resolve(observed).then(undefined, () => {});
      }
    } catch {
      // A diagnostic sink is an observer. Its failure must not turn a
      // fail-safe bypass into an exception.
    }
  }

  /**
   * The single result shape. `text` is always a string and always the value
   * the caller must use — on a bypass it is the very same reference it passed
   * in, so byte identity is not a comparison but an identity.
   *
   * `classification` is the analyse-mode observation (§8.1). It carries ids,
   * confidences and codes only — never a fragment of the content.
   *
   * @param {object} fields
   * @returns {Readonly<object>}
   */
  function result(fields) {
    const diagnostics = Object.freeze(fields.diagnostics.slice());
    const first = diagnostics[0];
    return Object.freeze({
      ok: true,
      status: fields.status,
      text: fields.text,
      byteLength: fields.byteLength,
      protectedHits: Object.freeze([...(fields.protectedHits ?? [])]),
      diagnostics,
      ...(first === undefined ? {} : { reason: first.code }),
      ...(fields.strategyId === undefined ? {} : { strategyId: fields.strategyId }),
      ...(fields.reversibility === undefined ? {} : { reversibility: fields.reversibility }),
      ...(fields.storeRef === undefined ? {} : { storeRef: fields.storeRef }),
      ...(fields.confidence === undefined ? {} : { confidence: fields.confidence }),
      ...(fields.classification === undefined ? {} : { classification: fields.classification }),
    });
  }

  /**
   * Returns the input verbatim and reports exactly one primary diagnostic plus
   * any secondary ones.
   *
   * @param {string} text
   * @param {number} byteLength
   * @param {object} diagnostic
   * @param {object} [extra]
   */
  function bypass(text, byteLength, diagnostic, extra = {}) {
    report(diagnostic);
    for (const secondary of extra.diagnostics ?? []) report(secondary);
    return result({
      status: 'original',
      text,
      byteLength,
      diagnostics: [diagnostic, ...(extra.diagnostics ?? [])],
      strategyId: extra.strategyId,
      protectedHits: extra.protectedHits,
      classification: extra.classification,
    });
  }

  /**
   * Guards that run **before** any strategy or storage callback (§5.6, §6.7).
   * Each branch returns a diagnostic; `null` means "eligible".
   */
  function guard(text, byteLength, signals) {
    if (policy.enabled === false) return compressionDiagnostic('MCO_COMPRESS_DISABLED', { phase: 'guard' });
    if (signals.bypass === true) {
      return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
    }
    if (signals.protected === true) {
      return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
    }
    if (signals.crossesMessageBoundary === true) {
      // §6.1: a compressor works inside one tool-result body, never across a
      // message boundary. A caller that cannot guarantee that gets no
      // transform.
      return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
    }
    if (typeof signals.role === 'string' && PROTECTED_ROLES.includes(signals.role)) {
      return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
    }
    const view = ansiSgrView(text);
    if (view === null) {
      return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
    }
    // Caller-supplied protected patterns run before the size check: a rule
    // file or `tools[]` block is protected whatever its length.
    for (const matcher of protectedMatchers) {
      matcher.lastIndex = 0;
      if (matcher.test(text) || (view !== text && matcher.test(view))) {
        return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
      }
    }
    if (byteLength === 0 || byteLength < policy.minBytes) {
      return compressionDiagnostic('MCO_COMPRESS_TOO_SMALL', { phase: 'guard' });
    }
    try {
      if (detectSecret(text) || (view !== text && detectSecret(view))) {
        return compressionDiagnostic('MCO_COMPRESS_SECRET', { phase: 'guard' });
      }
    } catch {
      // A detector that cannot answer is not permission to compress.
      return compressionDiagnostic('MCO_COMPRESS_PROTECTED', { phase: 'guard' });
    }
    return null;
  }

  /**
   * Runs the injected persistence gate and returns the confirmed reference and
   * the persisted text, or a diagnostic.
   *
   * The acknowledgement contract is deliberately explicit: `{ ok: true, ref,
   * persistedText }`. `persistedText` is **required** because the store redacts
   * before the write (§5.3, decision 8.4), so the orchestration cannot assume
   * the input survives the write unchanged — and a round trip measured against
   * an assumption is not a proof.
   *
   * The confirmation binds the reference to those bytes (§5.3, V1): `ref.id` is
   * the lowercase-hex sha256 of the **persisted** text, computed with the one
   * `deriveStoreId` definition the store itself uses. A gate that answers
   * `ok: true` with a formally valid reference for different content would
   * otherwise publish an R placeholder resolving to the wrong original.
   *
   * @param {object} input
   * @param {{ sessionId?: string, kind?: string, toolName?: string, toolCallId?: string }} meta
   * @returns {Promise<{ ref: object, persistedText: string } | { diagnostic: object }>}
   */
  async function persist(input, meta) {
    if (persistence === undefined) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_REQUIRED', { phase: 'persist' }) };
    }
    if (typeof meta.sessionId !== 'string' || meta.sessionId.length === 0) {
      // An unbound original cannot be restored safely (§5.3, V1).
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_INVALID', { phase: 'persist' }) };
    }

    let acknowledgement;
    try {
      acknowledgement = await persistence.persist({
        text: input.text,
        byteLength: input.byteLength,
        sessionId: meta.sessionId,
        ...(meta.kind === undefined ? {} : { kind: meta.kind }),
        ...(meta.toolName === undefined ? {} : { toolName: meta.toolName }),
        ...(meta.toolCallId === undefined ? {} : { toolCallId: meta.toolCallId }),
      });
    } catch {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_FAILED', { phase: 'persist' }) };
    }

    // The validation is one block, and every field is read exactly once. A
    // getter or a proxy trap that throws is answered with the same static
    // diagnostic as a malformed reference: the public call never rejects.
    try {
      // "Confirmed" is an explicit positive acknowledgement — never an absent
      // value and never a resolved promise on its own.
      if (acknowledgement === null || typeof acknowledgement !== 'object' || acknowledgement.ok !== true) {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_FAILED', { phase: 'persist' }) };
      }
      const persistedText = acknowledgement.persistedText;
      if (typeof persistedText !== 'string') {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_INVALID', { phase: 'persist' }) };
      }

      const ref = validateStoreRef(acknowledgement.ref, { sessionId: meta.sessionId });
      if (ref === null) {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_INVALID', { phase: 'persist' }) };
      }
      // The reference must describe exactly the bytes a restore returns: same
      // size **and** the content id of the persisted text. An id for other
      // content is indistinguishable from a reference to another entry.
      if (byteLengthOf(persistedText) !== ref.sizeBytes || deriveStoreId(persistedText) !== ref.id) {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_INVALID', { phase: 'persist' }) };
      }

      return { ref, persistedText };
    } catch {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_PERSISTENCE_INVALID', { phase: 'persist' }) };
    }
  }

  /**
   * Decides one `protectedHits` entry. The identifier pattern is a cheap
   * pre-filter; **membership in the closed §6 rule vocabulary is the
   * decision**, and a value the secret detector claims is dropped as well —
   * defence in depth for the §6.6 asymmetry (a credential inside `text` is
   * blocked, so it must not survive as a label either). A detector that
   * cannot answer never vouches for a value.
   *
   * @param {unknown} hit
   * @returns {boolean}
   */
  function isProtectedRuleHit(hit) {
    if (typeof hit !== 'string' || !RULE_TOKEN_PATTERN.test(hit)) return false;
    if (!PROTECTED_RULE_TOKEN_SET.has(hit)) return false;
    try {
      return !detectSecret(hit);
    } catch {
      return false;
    }
  }

  /**
   * Verifies a strategy result against its declared class. Returns either
   * `{ ok: true, ... }` or `{ diagnostic }`.
   *
   * **It cannot throw.** Every field it reads belongs to an object the
   * strategy controls, so a getter or a `Proxy` trap may throw at any read —
   * after the store has already confirmed a write. That exception is the
   * strategy's, not the caller's: it maps to the static result diagnostic, and
   * no captured message is echoed. This is what makes `compress()` resolve for
   * every outcome.
   *
   * @param {object} strategy
   * @param {unknown} candidate
   * @param {{ text: string, byteLength: number }} input
   * @param {{ ref: object, persistedText: string }} stored
   */
  function verify(strategy, candidate, input, stored) {
    let detail;
    try {
      detail = { strategyId: strategy.id, phase: 'verify' };
      if (candidate === null || typeof candidate !== 'object') {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
      }
      // Every field is copied exactly once, here. A getter that answers
      // differently on a second read must not be able to validate one value
      // and hand another to the caller, and a `Proxy` trap that throws — or a
      // getter that throws on `kind`, `text`, `protectedHits` or `storeRef` —
      // lands in the catch below instead of escaping the public call.
      const candidateSnapshot = {
        kind: candidate.kind,
        reversibility: candidate.reversibility,
        text: candidate.text,
        originalBytes: candidate.originalBytes,
        compressedBytes: candidate.compressedBytes,
        protectedHits: candidate.protectedHits,
        storeRef: candidate.storeRef,
      };
      return inspect(strategy, candidateSnapshot, input, stored, detail);
    } catch {
      // The message is never echoed: a thrown getter may quote the content.
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }
  }

  /** The verification steps; called only from `verify`, which contains a throw. */
  function inspect(strategy, candidate, input, stored, detail) {
    if (candidate.kind === 'error') {
      // An error result is a result, not an exception: the original is the
      // answer, and the strategy's reason string is never propagated.
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_ERROR', detail) };
    }
    if (candidate.kind !== 'ok') {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }
    if (candidate.reversibility !== strategy.reversibility) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_CLASS_MISMATCH', detail) };
    }
    if (typeof candidate.text !== 'string') {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }

    const compressedBytes = byteLengthOf(candidate.text);
    if (!Number.isSafeInteger(candidate.originalBytes) || candidate.originalBytes !== input.byteLength) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }
    if (!Number.isSafeInteger(candidate.compressedBytes) || candidate.compressedBytes < 0) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }
    if (candidate.compressedBytes !== compressedBytes) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }

    // `protectedHits` is echoed to the caller, so it is a payload and secret
    // channel: an identifier pattern admits ordinary payload words as well as
    // a real credential string. The gate is therefore **membership in the
    // closed §6 rule vocabulary**, not a shape. A dropped hit is metadata
    // only — it is not reported, not diagnosed, and never echoed; the text
    // itself has already been verified independently.
    //
    // The closed set bounds the published list; it does not bound the work a
    // hostile array can cost, because filtering and the intermediate array are
    // proportional to the supplied length. The input is therefore capped on
    // `length` — read exactly once — before the first element is touched:
    // `Array.isArray` does not read elements, and a throwing `length` getter
    // is already the surrounding `try/catch` in `verify`'s business. An
    // oversized array is rejected with the static diagnostic and the verbatim
    // original; it is never traversed, copied, echoed or counted. First
    // occurrence wins, which keeps the order stable and deterministic.
    const suppliedHits = Array.isArray(candidate.protectedHits) ? candidate.protectedHits : [];
    const suppliedHitCount = suppliedHits.length;
    if (suppliedHitCount > MAX_PROTECTED_HITS) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_RESULT_INVALID', detail) };
    }
    const protectedHits = [...new Set(suppliedHits.filter(isProtectedRuleHit))];

    // §6.6 is unconditional: neither the compressed text nor a `protectedHits`
    // label may carry a secret. A transform is the one step that could
    // synthesise or reorder a credential into a new shape, so the gate is
    // re-run on the output — and each surviving hit was already re-checked.
    // There is no switch, and no shape test substitutes for the check.
    try {
      const view = ansiSgrView(candidate.text);
      if (view === null || detectSecret(candidate.text) || (view !== candidate.text && detectSecret(view))) {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_OUTPUT_PROTECTED', detail) };
      }
    } catch {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_OUTPUT_PROTECTED', detail) };
    }

    if (candidate.reversibility === 'L') {
      if (typeof strategy.decode !== 'function') {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_DECODER_MISSING', detail) };
      }
      let decoded;
      try {
        decoded = strategy.decode(candidate.text);
      } catch {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_ROUNDTRIP_FAILED', detail) };
      }
      if (typeof decoded !== 'string') {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_ROUNDTRIP_FAILED', detail) };
      }
      // Byte-exact against the persisted form — never a normalised comparison.
      if (!bytesEqual(decoded, stored.persistedText)) {
        return { diagnostic: compressionDiagnostic('MCO_COMPRESS_ROUNDTRIP_FAILED', detail) };
      }
      return { ok: true, text: candidate.text, protectedHits };
    }

    // Class R (§5.3, V1): the placeholder must carry the **canonical,
    // resolvable** reference the store confirmed — id, kind, size, session and
    // the opaque authority. A bare id is refused, because a restore cannot
    // resolve it (loss L3) and `OriginalStore.get({ id })` proves that.
    const ref = validateStoreRef(candidate.storeRef, {
      sessionId: stored.ref.sessionId,
      sizeBytes: stored.ref.sizeBytes,
    });
    if (ref === null) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_REF_INVALID', detail) };
    }
    // All five fields are compared, `kind` included: a placeholder whose kind
    // disagrees with the stored entry would describe a different object than
    // the one a restore resolves.
    if (
      ref.id !== stored.ref.id
      || ref.kind !== stored.ref.kind
      || ref.sizeBytes !== stored.ref.sizeBytes
      || ref.sessionId !== stored.ref.sessionId
      || ref.authority !== stored.ref.authority
    ) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_REF_INVALID', detail) };
    }
    if (!countStoreRefTokens(candidate.text, stored.ref).valid) {
      return { diagnostic: compressionDiagnostic('MCO_COMPRESS_REF_INVALID', detail) };
    }
    // The confirmed reference is what gets published — never the strategy's
    // copy, which may be a subclass, a proxy or a mutable lookalike.
    return { ok: true, text: candidate.text, protectedHits, ref: stored.ref };
  }

  /**
   * Classifies the input without mutating or persisting anything (§8.1).
   * The observation carries ids, confidences and codes only.
   */
  function classify(text, toolHint, allowed) {
    const dispatch = dispatcher.detect(text, { toolHint });
    for (const diagnostic of dispatch.diagnostics) {
      if (diagnostic.code !== 'MCO_COMPRESS_UNCLASSIFIED') report(diagnostic);
    }
    const eligible = dispatch.candidates.filter((entry) =>
      allowed.has(entry.strategy.reversibility) && (allowedIds === null || allowedIds.has(entry.strategy.id)));
    const winner = eligible.find((entry) => entry.confidence >= policy.minimumConfidence) ?? null;
    return Object.freeze({
      candidates: Object.freeze(dispatch.candidates.map((entry) => Object.freeze({
        id: entry.id,
        confidence: entry.confidence,
        reversibility: entry.strategy.reversibility,
      }))),
      selectedId: winner === null ? null : winner.strategy.id,
      confidence: winner === null ? 0 : winner.confidence,
      toolHint,
    });
  }

  /**
   * Compresses one tool-result body, or returns it verbatim.
   *
   * Never rejects. The promise resolves with the input string as `text` on
   * every bypass. It cannot *settle* a strategy that never settles (a
   * non-terminating thenable or an `async` `compress` that never returns): a
   * timer here would be a clock dependency in a deterministic core, so
   * execution timeouts are the caller's/adapter's responsibility.
   *
   * @param {string} text
   * @param {object} [signals]
   * @param {'read'|'bash'|'grep'|'find'|'glob'|'other'} [signals.toolHint]
   * @param {string} [signals.role]
   * @param {boolean} [signals.protected]
   * @param {boolean} [signals.bypass]
   * @param {boolean} [signals.crossesMessageBoundary]
   * @param {string} [signals.sessionId]
   * @param {string} [signals.kind]
   * @param {string} [signals.toolName]
   * @param {string} [signals.toolCallId]
   * @returns {Promise<Readonly<object>>}
   */
  async function compress(text, signals = {}) {
    if (typeof text !== 'string') {
      // A non-string is a wiring error, not content. It cannot be "returned
      // verbatim", and guessing a representation would invent a third result,
      // so it is the one typed refusal of the public API.
      throw new TypeError('compress() requires the tool-result body as a string');
    }
    const input = { text, byteLength: byteLengthOf(text) };
    const safeSignals = signals !== null && typeof signals === 'object' ? signals : {};
    const toolHint = TOOL_HINTS.includes(safeSignals.toolHint) ? safeSignals.toolHint : 'other';
    const allowed = new Set(policy.allowedReversibility);

    const guardDiagnostic = guard(text, input.byteLength, safeSignals);
    if (guardDiagnostic !== null) {
      // Analyse mode still **measures** (§8.1): the observation is reported,
      // nothing is persisted and nothing is mutated. Every other guard returns
      // before classification, exactly as before.
      const classification = policy.mode === COMPRESSION_MODES.ANALYZE
          && guardDiagnostic.code === 'MCO_COMPRESS_ANALYZE_ONLY'
        ? classify(text, toolHint, allowed)
        : undefined;
      return bypass(text, input.byteLength, guardDiagnostic, { classification });
    }

    const dispatch = dispatcher.detect(text, { toolHint });
    // Detection failures are counted and forwarded **once**, whether or not a
    // strategy still wins: a skipped detector is a fail-safe event the operator
    // must see, not a note attached to a bypass that never happens.
    for (const diagnostic of dispatch.diagnostics) {
      if (diagnostic.code !== 'MCO_COMPRESS_UNCLASSIFIED') report(diagnostic);
    }

    // A policy may forbid a class or an id even though the registry accepts it.
    // The filter runs **before** selection, so a disallowed strategy can
    // neither win nor trigger a storage write.
    const eligible = dispatch.candidates.filter((entry) =>
      allowed.has(entry.strategy.reversibility)
      && (allowedIds === null || allowedIds.has(entry.strategy.id)));
    const winner = eligible.find((entry) => entry.confidence >= policy.minimumConfidence) ?? null;
    const strategy = winner === null ? null : winner.strategy;
    if (strategy === null) {
      if (dispatch.selected !== null) {
        // A strategy did recognise the content, but not one the policy allows.
        return bypass(
          text,
          input.byteLength,
          compressionDiagnostic('MCO_COMPRESS_CLASS_MISMATCH', {
            strategyId: dispatch.selected.id,
            phase: 'dispatch',
          }),
        );
      }
      return bypass(
        text,
        input.byteLength,
        compressionDiagnostic('MCO_COMPRESS_UNCLASSIFIED', { phase: 'detect' }),
      );
    }

    // Analyse mode stops here: a selection exists, but nothing is written and
    // nothing is replaced.
    if (policy.mode === COMPRESSION_MODES.ANALYZE) {
      return bypass(
        text,
        input.byteLength,
        compressionDiagnostic('MCO_COMPRESS_ANALYZE_ONLY', { phase: 'guard' }),
        {
          strategyId: strategy.id,
          classification: Object.freeze({
            candidates: Object.freeze(dispatch.candidates.map((entry) => Object.freeze({
              id: entry.id,
              confidence: entry.confidence,
              reversibility: entry.strategy.reversibility,
            }))),
            selectedId: strategy.id,
            confidence: winner.confidence,
            toolHint,
          }),
        },
      );
    }

    // Persist-and-confirm **before** the strategy runs (§5.5 step 3). A
    // failure here is a bypass, never a partially compressed result.
    const stored = await persist({ ...input }, {
      sessionId: safeSignals.sessionId,
      kind: safeSignals.kind,
      toolName: safeSignals.toolName,
      toolCallId: safeSignals.toolCallId,
    });
    if (stored.diagnostic !== undefined) {
      return bypass(text, input.byteLength, stored.diagnostic, { strategyId: strategy.id });
    }

    const compressInput = Object.freeze({
      text,
      toolHint,
      byteLength: input.byteLength,
      // §5.1 sketches only text/hint/length, but a class-R strategy cannot
      // synthesise the store-issued opaque authority. The reference the gate
      // confirmed in step 3 is therefore part of the input, together with the
      // canonical placeholder form it must embed — for **class R only**. An L
      // result is self-contained (§5.1: `storeRef` is R-only), so handing it a
      // restore capability would invite it to publish content it never uses.
      ...(strategy.reversibility === 'R'
        ? { storeRef: stored.ref, storeRefToken: formatStoreRef(stored.ref) }
        : {}),
    });

    let candidate;
    try {
      candidate = await strategy.compress(compressInput);
    } catch {
      // A thrown strategy never escapes; its message may quote the payload.
      return bypass(
        text,
        input.byteLength,
        compressionDiagnostic('MCO_COMPRESS_STRATEGY_THREW', { strategyId: strategy.id, phase: 'compress' }),
        { strategyId: strategy.id },
      );
    }

    const verified = verify(strategy, candidate, input, stored);
    if (verified.diagnostic !== undefined) {
      return bypass(text, input.byteLength, verified.diagnostic, {
        strategyId: strategy.id,
        protectedHits: verified.protectedHits,
      });
    }

    return result({
      status: 'compressed',
      text: verified.text,
      byteLength: byteLengthOf(verified.text),
      diagnostics: [],
      strategyId: strategy.id,
      reversibility: strategy.reversibility,
      confidence: winner.confidence,
      protectedHits: verified.protectedHits,
      // `storeRef` is part of the R contract only (§5.1). An L result is
      // self-contained, so publishing a reference it never uses would invite a
      // caller to restore content it already has. The published object is the
      // confirmed one, byte for byte — never the strategy's copy.
      ...(strategy.reversibility === 'R' ? { storeRef: verified.ref } : {}),
    });
  }

  /** Deterministic snapshot of the bypass counters, sorted by code. */
  function stats() {
    const byCode = {};
    for (const code of [...counters.keys()].sort()) {
      byCode[code] = counters.get(code);
    }
    return Object.freeze({
      bypasses: Object.freeze(byCode),
      total: [...counters.values()].reduce((sum, value) => sum + value, 0),
    });
  }

  return Object.freeze({ compress, stats, policy, registry, dispatcher });
}
