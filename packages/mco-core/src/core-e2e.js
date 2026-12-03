/**
 * TK-09: adapter-neutral end-to-end composition of the redacted OriginalStore
 * and the fail-safe compression core.
 *
 * One read path (readOriginal) serves both the post-write confirmation and
 * subsequent restore. No provider, agent or network dependency is introduced.
 * The caller supplies a redacted store; adapters later bind the session and
 * expose a restore tool, without reimplementing storage or redaction.
 */
import {
  createCompressionCore,
  createCompressorRegistry,
  validateStoreRef,
} from './compression/index.js';
import { deriveStoreId } from './store/index.js';
import { containsSecretOutsideMarkers, redactTextForStore } from './redaction/index.js';
import { redactedStoreCapability } from './integration.js';

const UTF8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const LOSS_CODES = new Set(['L1', 'L2', 'L3', 'L4']);


function unavailable(code, lost) {
  // Static, content-free text: never echo a backend message or a tool result.
  const reason = LOSS_CODES.has(lost?.code) ? lost.code : 'unknown';
  return Object.freeze({
    ok: false,
    code,
    text: `[mco-restore-error: original unavailable; reason=${reason}]`,
    ...(LOSS_CODES.has(lost?.code) ? { lost } : {}),
  });
}

/**
 * Creates the TK-09 core path. The default is analyse-only, with an empty
 * registry: opt-in apply and explicit compressor registration are required.
 *
 * @param {object} options
 * @param {object} options.store a createRedactedStore() instance
 * @param {object} [options.registry] immutable TK-06 compressor registry
 * @param {object} [options.policy] TK-06 compression policy
 * @param {Function} [options.onDiagnostic] content-free diagnostic sink
 */
export function createCoreE2E({ store, registry, policy, onDiagnostic } = {}) {
  // Structural shape checks are not a security boundary. Only a store that
  // came from createRedactedStore can be used in this apply pipeline.
  // The capability snapshot prevents post-construction method replacement.
  const capability = redactedStoreCapability(store);
  if (capability === null) {
    throw new TypeError('TK-09 requires a createRedactedStore instance');
  }
  // The **one** catalogue: the exact pattern list the store redacts with,
  // including the caller's `extraPatterns`. The pre-redaction below and the
  // store's own redaction must judge the same secrets, otherwise a rule the
  // caller added would protect the persisted copy while the compressed
  // payload on the wire still carried the secret.
  //
  // The capability table is the existing internal connection between the
  // store seam and the redaction module; a second pattern catalogue here
  // would be exactly the drift it was built to prevent.
  const patterns = capability.patterns;
  const requestedMode = policy?.mode ?? 'analyze';
  if (requestedMode === 'apply' && capability.mode !== 'apply') {
    throw new TypeError('TK-09 apply requires an apply-mode redacted store');
  }

  /**
   * The redacted pipeline: redaction happens **before** the compression
   * guard, and the guard then judges the redacted text.
   *
   * **Why.** The guard and the store disagreed about the same payload. The
   * guard refused every catalogue-detected payload (`MCO_COMPRESS_SECRET`),
   * so nothing was persisted and the **raw** secret stayed in the agent's
   * session; the store, on the other hand, redacts before every write. A
   * payload that was compressed was therefore one the store considered
   * secret-free, and a payload that was not compressed kept its secret.
   * Neither path could satisfy "the session must not carry the secret".
   *
   * **What this changes.** The redaction runs first, on the *input*, with
   * `redactTextForStore` — the same public function and the same catalogue
   * the store uses, so there is exactly one secret catalogue and no second
   * set of patterns that could drift apart. Everything downstream — the
   * guard, the compressor, the persisted original and the restore — then
   * works on that redacted text. The restore therefore returns exactly the
   * redacted persisted form.
   *
   * **What this does not change.** The TK-09 guard keeps its semantics: a
   * payload that still carries a secret **outside** the redaction markers is
   * still refused with `MCO_COMPRESS_SECRET`, is still not persisted and is
   * still returned byte-identically. The fail-safe is not weakened; it is
   * moved to a text in which it can decide.
   *
   * The redaction is **idempotent** (`redactTextForStore(redacted) ===
   * redacted`), so the store's own redaction of the already-redacted text
   * yields the same bytes and the reference stays bound to them.
   *
   * @param {string} text
   * @returns {{ ok: true, text: string } | { ok: false, code: string }}
   */
  function redactForPipeline(text) {
    let redacted;
    try {
      // The store's **exact** catalogue, including the caller's
      // `extraPatterns`. A second catalogue here would let a rule the caller
      // added protect the persisted copy while the compressed payload on the
      // wire still carried the secret.
      redacted = redactTextForStore(text, patterns);
    } catch {
      // A typed refusal (an unterminated PEM key, or valid JSON with no safe
      // replacement) means the content is unpersistable **and still carries a
      // secret**. The pipeline cannot clean it, so it must not compress it
      // either: the raw text stays the answer and the store is never asked to
      // write it. The refusal is reported as the secret refusal it is, so
      // the TK-09 fail-safe keeps its diagnostic.
      return { ok: false, code: 'MCO_COMPRESS_SECRET' };
    }
    if (typeof redacted !== 'string') {
      return { ok: false, code: 'MCO_COMPRESS_SECRET' };
    }
    // Defence in depth: the redacted text must not carry a secret outside
    // the markers. If it does, the redaction did not do its job and the
    // pipeline refuses the payload rather than persisting it.
    if (containsSecretOutsideMarkers(redacted, patterns)) {
      return { ok: false, code: 'MCO_COMPRESS_SECRET' };
    }
    return { ok: true, text: redacted };
  }

  /**
   * The redaction of the pipeline, on its own.
   *
   * A caller which wants to **look** at a payload before it decides what to
   * publish must see the redacted text, never the raw one: a passage which
   * carries a secret must not reach the agent even when the caller only
   * wanted to inspect it. The redaction is idempotent, so the text this
   * method returns is the text the store keeps.
   *
   * @param {string} text
   * @returns {Promise<{ ok: true, text: string } | { ok: false, code: string }>}
   */
  async function redact(text) {
    if (pipeline.policy.mode !== 'apply') {
      return { ok: false, code: 'MCO_REDACT_MODE_INVALID' };
    }
    return redactForPipeline(text);
  }

  /**
   * Persists an original **without** compressing it.
   *
   * The MCO-V1 path stores the original and then *selects* passages of it;
   * it never transforms the text, so it must not go through the compressor
   * registry. This is the one write path for that case: it redacts, writes,
   * reads back and verifies the bytes, exactly like the compressed path
   * does.
   *
   * The redaction runs **again** on the way in, even when the caller
   * already holds redacted text. The catalogue is the same and the
   * redaction is idempotent, so the stored bytes are unchanged — and a
   * caller can never talk this method into storing an unredacted payload.
   *
   * @param {string} text
   * @param {object} signals
   * @returns {Promise<{ ok: true, ref: object, text: string } | { ok: false, code: string }>}
   */
  async function persistOriginal(text, signals = {}) {
    if (pipeline.policy.mode !== 'apply') {
      return { ok: false, code: 'MCO_PERSIST_MODE_INVALID' };
    }
    const redacted = redactForPipeline(text);
    if (redacted.ok !== true) return { ok: false, code: redacted.code };
    const persisted = await persistence.persist({
      text: redacted.text,
      sessionId: signals.sessionId,
      kind: signals.kind ?? 'tool-result',
      ...(signals.toolName === undefined ? {} : { toolName: signals.toolName }),
      ...(signals.toolCallId === undefined ? {} : { toolCallId: signals.toolCallId }),
    });
    if (persisted.ok !== true) return { ok: false, code: 'MCO_PERSIST_FAILED' };
    return { ok: true, ref: persisted.ref, text: persisted.persistedText };
  }

  /**
   * Sole read path. Validate the session binding before touching the store.
   * The store owns loss detection and originals_lost; this layer never
   * reconstructs an absent original from a compressed summary.
   */
  async function readOriginal(ref, sessionId) {
    try {
      if (typeof sessionId !== 'string' || sessionId.length === 0) {
        return unavailable('MCO_RESTORE_REF_INVALID');
      }
      // Snapshot the validated fields exactly once. Never pass a mutable or
      // accessor-backed caller object to the store after authorisation.
      const checkedRef = validateStoreRef(ref, { sessionId });
      if (checkedRef === null) return unavailable('MCO_RESTORE_REF_INVALID');
      const fetched = await capability.get(checkedRef);
      if (fetched?.ok !== true) {
        return unavailable('MCO_RESTORE_ORIGINAL_UNAVAILABLE', fetched?.lost);
      }
      const bytes = fetched.content;
      if (!(bytes instanceof Uint8Array)
          || bytes.byteLength !== checkedRef.sizeBytes
          || deriveStoreId(bytes) !== checkedRef.id) {
        return unavailable('MCO_RESTORE_INTEGRITY_FAILED');
      }
      const text = UTF8.decode(bytes);
      return Object.freeze({ ok: true, text });
    } catch {
      return unavailable('MCO_RESTORE_READ_FAILED');
    }
  }

  // A positive acknowledgement is issued only after the exact bytes are
  // readable under the same session-bound reference. The core independently
  // checks the acknowledgement's content hash and byte count.
  const persistence = Object.freeze({
    async persist({ text, sessionId, kind, toolName, toolCallId }) {
      try {
        const ref = await capability.put(text, {
          sessionId,
          kind: kind ?? 'tool-result',
          ...(toolName === undefined ? {} : { toolName }),
          ...(toolCallId === undefined ? {} : { toolCallId }),
        });
        const checked = await readOriginal(ref, sessionId);
        // The **actual stored bytes** are the authority here, not a re-derived
        // expectation. `readOriginal` already proved that the bytes behind
        // this reference hash to the reference id and have the referenced
        // size; what remains is the question whether a secret survived
        // **outside** the redaction markers in those very bytes.
        //
        // The marker is the proof that the redaction ran, not a leftover
        // secret — but only for a marker this module's own redactor
        // produced. A marker-like string that a caller forged around a live
        // secret must not be mistaken for a redaction (see the marker
        // predicate in `redaction/detect.js`).
        if (checked.ok !== true
            || containsSecretOutsideMarkers(checked.text, patterns)) {
          return { ok: false };
        }
        return { ok: true, ref, persistedText: checked.text };
      } catch {
        // A write failure or a typed redaction refusal is a safe bypass.
        return { ok: false };
      }
    },
  });

  /**
   * The compressed path of the redacted pipeline.
   *
   * The preprocessing runs **before** the core, so the core's guard — and
   * therefore the TK-09 fail-safe — judges the redacted text. The core's own
   * secret detector is switched to the marker-aware predicate for the same
   * reason: the marker is not a secret, and a payload that still carries one
   * outside the markers is still refused with `MCO_COMPRESS_SECRET`.
   *
   * A refusal of the preprocessing is **not** re-implemented here: the raw
   * payload goes to the core unchanged and the core's own guard decides.
   * The fail-safe stays where it was — in the core.
   */
  const pipeline = createCompressionCore({
    registry: registry ?? createCompressorRegistry([]),
    policy,
    persistence,
    onDiagnostic,
    detectSecret: (value) => containsSecretOutsideMarkers(value, patterns),
  });

  async function compress(text, signals = {}) {
    // **Analyse mode changes nothing.** §8.1: analyse mode observes, it does
    // not mutate. The pre-redaction is therefore skipped entirely: no
    // redaction, no write, and the returned text is the caller's input
    // byte for byte. Redacting in analyse mode would silently rewrite a
    // payload the caller only asked to be classified, and would make the
    // observation depend on the catalogue rather than on the content.
    if (pipeline.policy.mode !== 'apply') {
      return pipeline.compress(text, signals);
    }

    const redacted = redactForPipeline(text);
    if (redacted.ok !== true) {
      // The payload could not be cleaned, so it still carries a secret. It is
      // handed to the core **unchanged** and the guard decides: the
      // marker-aware predicate has no marker to discount and therefore
      // answers exactly as the original guard did — `MCO_COMPRESS_SECRET`,
      // no write and the byte-identical original as the answer. The fail-safe
      // is not re-implemented here, it is still the core's guard.
      return pipeline.compress(text, signals);
    }

    const result = await pipeline.compress(redacted.text, signals);
    if (result === null || typeof result !== 'object') return result;

    // The **redacted** original is published next to the result. It is the
    // exact form the store persisted (the redaction is idempotent), so a
    // caller that verifies the round trip compares against *this* text and
    // not against the raw input — the raw input is not what was stored.
    //
    // `redacted` states plainly whether the published text differs from the
    // caller's input. A bypass returns the **redacted** payload, which is
    // *not* the byte-identical raw original; without this flag a caller
    // could read `text` as "the original, unchanged" and certify a redacted
    // payload as the raw original.
    const changed = redacted.text !== text;
    return Object.freeze({
      ...result,
      redactedOriginal: redacted.text,
      redacted: changed,
      ...(changed ? { rawOriginalRedacted: true } : {}),
    });
  }

  return Object.freeze({
    compress,
    redact,
    persistOriginal,
    restore: readOriginal,
    stats: () => Object.freeze({
      compression: pipeline.stats(),
      store: capability.stats(),
    }),
    policy: pipeline.policy,
  });
}
