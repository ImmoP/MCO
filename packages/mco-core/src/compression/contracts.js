/**
 * The closed vocabulary of the compression core (TK-06).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.1`–`§5.6`, `§5.10`, `§6.7`,
 * `§13` NF-9/NF-11, and `docs/development/tk-06-implementation.md`.
 *
 * **What this module contains.** The two permitted reversibility classes, the
 * tool-hint vocabulary, the byte helpers every comparison uses, and one closed
 * diagnostic taxonomy with **static** messages. There is no content in a
 * diagnostic: a strategy id is an identifier the strategy itself declared, and
 * every other field is a code or a count.
 *
 * **What it deliberately does not contain.** No concrete compressor, no
 * storage backend, no adapter, provider, manifest, model or cost knowledge
 * (§5.10). Nothing here reads a clock, an environment variable or a locale.
 */

/**
 * The tool hints an adapter may pass. A hint is an **optimisation**, never
 * truth (§5.1, draft-03 §8.3): the dispatcher selects on `detect`, and the
 * hint is only handed to the strategy.
 */
export const TOOL_HINTS = Object.freeze(['read', 'bash', 'grep', 'find', 'glob', 'other']);

/** The declared classes, in contract order (`I` is forbidden). */
export const ALLOWED_REVERSIBILITY = Object.freeze(['L', 'R']);

/**
 * The vocabulary the configuration file uses (§9.4: `["lossless",
 * "reversible-lossy"]`, `"irreversible"` never). The core speaks `L`/`R`; a
 * caller may therefore hand a validated policy straight in without an
 * undocumented translation table of its own.
 */
export const REVERSIBILITY_ALIASES = Object.freeze({
  L: 'L',
  R: 'R',
  lossless: 'L',
  'reversible-lossy': 'R',
});

/**
 * Normalises one declared class to the core's `L`/`R` vocabulary.
 *
 * @param {unknown} value
 * @returns {'L' | 'R' | null} `null` for anything unrecognised — including
 *   `irreversible`, which is forbidden rather than mapped.
 */
export function normalizeReversibility(value) {
  if (typeof value !== 'string') return null;
  return Object.hasOwn(REVERSIBILITY_ALIASES, value) ? REVERSIBILITY_ALIASES[value] : null;
}

/**
 * The shared shape of every identifier the core echoes back: a stable,
 * printable, whitespace-free, bounded token. Used for a strategy id (trusted
 * registration-time wiring) and as a cheap pre-filter for `protectedHits`,
 * whose actual gate is the closed set `PROTECTED_RULE_TOKENS`.
 */
export const IDENTIFIER_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,63}$/;

/**
 * Stable strategy-id shape. A strategy id is **trusted registration-time
 * wiring** — it is validated by the registry before dispatch and is never
 * per-call content, so echoing it in a result or diagnostic is not a payload
 * channel.
 */
export const STRATEGY_ID_PATTERN = IDENTIFIER_PATTERN;

/**
 * The shape of a `protectedHits` entry: a stable, printable, whitespace-free
 * identifier. It is a **cheap pre-filter only** — the pattern also admits
 * ordinary payload words and real credential strings, so it can never be the
 * gate (see `PROTECTED_RULE_TOKENS`).
 */
export const RULE_TOKEN_PATTERN = IDENTIFIER_PATTERN;

/**
 * The maximum number of `protectedHits` entries the core will inspect.
 *
 * A strategy may legitimately report at most the 14 §6 rules, so 64 leaves
 * room for duplicates and ordering without ever letting a hostile array cost
 * more than a constant. The cap is checked on `length` **before** any element
 * is read: an oversized array is a fail-safe rejection
 * (`MCO_COMPRESS_RESULT_INVALID`), never a silent truncation. This bounds the
 * **input work**; the closed vocabulary below bounds the **output**.
 */
export const MAX_PROTECTED_HITS = 64;

/**
 * The **closed** vocabulary of a `protectedHits` entry.
 *
 * §5.1 defines the field as "which protected-content rules applied", and §6
 * enumerates exactly those rules — so the value is a set membership, never
 * free text. The field is echoed to the caller, and anything open-ended there
 * is a content channel: an ordinary payload word and a 64-character
 * credential both satisfy an identifier pattern. A strategy may therefore name
 * one of these rules and nothing else; an unknown token is dropped, not
 * reported. Because the set is closed, it also bounds the field's **output
 * volume**: the published list holds each rule at most once, whatever the
 * strategy returns. It bounds the *output*, not the *input work* — the size
 * of the supplied array is bounded separately by `MAX_PROTECTED_HITS`
 * (checked on `length` before any element is read).
 *
 * §6.1 tool-call ids and message relationships ·
 * §6.2 stacktraces · §6.3 test failures · §6.4 diffs · §6.5 paths and line
 * numbers · §6.6 secrets · §6.7 system/developer instructions ·
 * §6.8 what is never compressed (`tools[]`, system prompt, thinking blocks,
 * images, source code, `model`/`tool_choice`).
 */
export const PROTECTED_RULE_TOKENS = Object.freeze([
  'tool-call-ids', // §6.1 — tool_call_id / tool_use_id / message roles
  'stacktrace', // §6.2 — frames, exception type, message and path preserved
  'test-failure', // §6.3 — framework, test name, message and error class
  'diff-hunks', // §6.4 — hunk headers, file paths, line numbers, markers
  'paths', // §6.5 — file paths are never shortened or relativised
  'paths.file-line', // §6.5 — `file:line` / `file:line:col` stays exact
  'secrets', // §6.6 — key/value pairs are never echoed
  'system-developer', // §6.7 — system and developer instructions
  'tools-schema', // §6.8 — `tools[]` definitions
  'system-prompt', // §6.8 — the system prompt itself
  'thinking-blocks', // §6.8 — signed thinking blocks pass through verbatim
  'images', // §6.8 — images are never added or removed
  'model-tool-choice', // §6.8 — `model` and `tool_choice`
  'source-code', // §6.8 — no AST compaction in the MVP (line references)
]);

/** Lowercase-hex content id shape (spec §5.3). */
export const CONTENT_ID_PATTERN = /^[0-9a-f]{64}$/;

/** Lowercase-hex authority shape (spec §5.3, TK-05 `createStoreRef`). */
export const AUTHORITY_PATTERN = /^[0-9a-f]{64}$/;

/** Operating modes shared with the config policy (§8.1, §8.2). */
export const COMPRESSION_MODES = Object.freeze({
  ANALYZE: 'analyze',
  APPLY: 'apply',
});

/**
 * The closed diagnostic taxonomy of the compression core. Every message is
 * static; no code, message or callback may carry input content.
 */
export const COMPRESSION_DIAGNOSTICS = Object.freeze({
  // --- strategy and registry contract -------------------------------------
  MCO_COMPRESS_STRATEGY_INVALID: 'a compression strategy does not satisfy the strategy contract',
  MCO_COMPRESS_STRATEGY_UNSAFE_CLASS: 'the declared reversibility class is forbidden',
  MCO_COMPRESS_DUPLICATE_ID: 'two strategies declare the same stable id',
  // --- dispatch ------------------------------------------------------------
  MCO_COMPRESS_UNCLASSIFIED: 'no strategy recognises the content; the original is returned',
  MCO_COMPRESS_DETECT_FAILED: 'a strategy detection failed and was skipped',
  MCO_COMPRESS_DETECT_INVALID: 'a strategy detection returned an invalid confidence',
  // --- guards --------------------------------------------------------------
  MCO_COMPRESS_DISABLED: 'compression is disabled by policy',
  MCO_COMPRESS_ANALYZE_ONLY: 'analyze mode never mutates or persists content',
  MCO_COMPRESS_TOO_SMALL: 'the payload is below the configured minimum size',
  MCO_COMPRESS_PROTECTED: 'the payload is protected content',
  MCO_COMPRESS_SECRET: 'the payload carries a secret-shaped value',
  // --- persistence ---------------------------------------------------------
  MCO_COMPRESS_PERSISTENCE_REQUIRED: 'the strategy requires a confirmed persistence gate',
  MCO_COMPRESS_PERSISTENCE_FAILED: 'the original could not be persisted and confirmed',
  MCO_COMPRESS_PERSISTENCE_INVALID: 'the persistence gate returned no usable reference',
  // --- result verification -------------------------------------------------
  MCO_COMPRESS_STRATEGY_THREW: 'the strategy threw and was discarded',
  MCO_COMPRESS_RESULT_ERROR: 'the strategy reported an error result',
  MCO_COMPRESS_RESULT_INVALID: 'the strategy result does not satisfy the result contract',
  MCO_COMPRESS_CLASS_MISMATCH: 'the strategy result does not match its declared class',
  MCO_COMPRESS_ROUNDTRIP_FAILED: 'the lossless round-trip is not byte-identical',
  MCO_COMPRESS_DECODER_MISSING: 'the lossless strategy provides no decoder',
  MCO_COMPRESS_REF_INVALID: 'the reversible strategy returned an invalid store reference',
  MCO_COMPRESS_OUTPUT_PROTECTED: 'the compressed result carries protected or secret content',
});

/**
 * Builds the frozen diagnostic object the core returns and reports.
 *
 * @param {string} code a key of `COMPRESSION_DIAGNOSTICS`
 * @param {{ strategyId?: string, phase?: string }} [detail]
 * @returns {Readonly<{ code: string, message: string, strategyId?: string, phase?: string }>}
 */
export function compressionDiagnostic(code, detail = {}) {
  const message = COMPRESSION_DIAGNOSTICS[code];
  if (typeof message !== 'string') {
    throw new RangeError(`unknown compression diagnostic code: ${code}`);
  }
  const diagnostic = { code, message };
  if (typeof detail.strategyId === 'string' && STRATEGY_ID_PATTERN.test(detail.strategyId)) {
    diagnostic.strategyId = detail.strategyId;
  }
  if (typeof detail.phase === 'string' && /^[a-z][a-z0-9_-]{0,31}$/.test(detail.phase)) {
    diagnostic.phase = detail.phase;
  }
  return Object.freeze(diagnostic);
}

/** A typed, content-free contract error for invalid API wiring. */
export class CompressionContractError extends TypeError {
  /**
   * @param {string} code a key of `COMPRESSION_DIAGNOSTICS`
   * @param {{ strategyId?: string }} [detail]
   */
  constructor(code, detail = {}) {
    const diagnostic = compressionDiagnostic(code, detail);
    super(diagnostic.message);
    this.name = 'CompressionContractError';
    this.code = diagnostic.code;
  }
}

/** One encoder for the whole module: construct once, not per call. */
const ENCODER = new TextEncoder();

/**
 * UTF-8 byte length of a string. One helper, one encoding, so every size in
 * the contract is comparable.
 *
 * @param {string} text
 * @returns {number}
 */
export function byteLengthOf(text) {
  return ENCODER.encode(text).byteLength;
}

/**
 * Exact string comparison for the round-trip proof.
 *
 * Compared by UTF-16 code unit, which is **stricter** than comparing the
 * encoded bytes: two lone surrogates encode to the same UTF-8 replacement
 * character, so a byte comparison would call them equal. Anything that would
 * make the restored text differ from the persisted text — line endings,
 * trailing whitespace, ordering, normalisation — differs here too.
 *
 * @param {string} left
 * @param {string} right
 * @returns {boolean}
 */
export function bytesEqual(left, right) {
  if (left === right) return true;
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left.charCodeAt(index) !== right.charCodeAt(index)) return false;
  }
  return true;
}

/**
 * Validates a session-bound restoration reference (spec §5.3, V1).
 *
 * A bare hash is **not** authority: `id` alone can address no copy, so the
 * reference must carry `kind`, `sizeBytes`, `sessionId` and the opaque
 * 64-hex `authority` the store issued.
 *
 * `sizeBytes` is the length of the **persisted** content, which is the
 * redacted form (§5.3, decision 8.4) and therefore not necessarily the input
 * length. The caller supplies the expected session, and optionally an exact
 * size — omitting it means "any well-formed size".
 *
 * @param {unknown} ref
 * @param {{ sessionId: string, sizeBytes?: number }} expected
 * @returns {Readonly<{ id: string, kind: string, sizeBytes: number, sessionId: string, authority: string }> | null}
 */
export function validateStoreRef(ref, expected) {
  if (ref === null || typeof ref !== 'object') return null;
  const { id, kind, sizeBytes, sessionId, authority } = ref;
  if (typeof id !== 'string' || !CONTENT_ID_PATTERN.test(id)) return null;
  if (typeof kind !== 'string' || kind.length === 0 || kind.length > 64) return null;
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) return null;
  if (expected.sizeBytes !== undefined && sizeBytes !== expected.sizeBytes) return null;
  if (typeof sessionId !== 'string' || sessionId.length === 0 || sessionId !== expected.sessionId) {
    return null;
  }
  if (typeof authority !== 'string' || !AUTHORITY_PATTERN.test(authority)) return null;
  return Object.freeze({ id, kind, sizeBytes, sessionId, authority });
}

/**
 * The delimiter of the one resolvable reference a class-R placeholder carries.
 *
 * Spec §5.3 (V1) is explicit about what the reference must contain: the
 * content id, the kind, the size, the session and the store-issued opaque
 * authority. A bare hash is **not** a reference — a restore cannot resolve it
 * (loss L3), and `OriginalStore.get({ id })` proves that refusal.
 */
export const STORE_REF_TOKEN_PREFIX = '[mco-ref:';

/**
 * Renders the canonical placeholder token for a confirmed reference. It is the
 * **only** form the orchestration accepts, so an R result can never publish a
 * reference a reader could not resolve.
 *
 * @param {{ id: string, kind: string, sizeBytes: number, sessionId: string, authority: string }} ref
 * @returns {string}
 */
export function formatStoreRef(ref) {
  const valid = validateStoreRef(ref, { sessionId: ref?.sessionId });
  if (valid === null) {
    throw new TypeError('cannot format an invalid store reference');
  }
  return `${STORE_REF_TOKEN_PREFIX}${valid.id}:${valid.kind}:${valid.sizeBytes}:${valid.sessionId}:${valid.authority}]`;
}

/**
 * Counts the canonical placeholder occurrences and rejects any other
 * ref-shaped token, so a strategy cannot smuggle a second, unresolvable
 * reference into its output.
 *
 * @param {string} text
 * @param {object} ref the confirmed reference
 * @returns {{ valid: boolean, count: number }}
 */
export function countStoreRefTokens(text, ref) {
  if (typeof text !== 'string') return { valid: false, count: 0 };
  const expected = formatStoreRef(ref);
  let count = 0;
  let cursor = 0;
  let foreign = false;
  for (;;) {
    const start = text.indexOf(STORE_REF_TOKEN_PREFIX, cursor);
    if (start === -1) break;
    if (text.startsWith(expected, start)) {
      count += 1;
      cursor = start + expected.length;
      continue;
    }
    // Any other `[mco-ref:` opener is a reference the store never confirmed.
    foreign = true;
    cursor = start + STORE_REF_TOKEN_PREFIX.length;
  }
  return { valid: !foreign && count === 1, count };
}

/**
 * Validates a confidence value: a finite number in `[0, 1]`.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
export function normalizeConfidence(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  if (value < 0 || value > 1) return null;
  return value;
}

/**
 * Validates a non-negative byte threshold.
 *
 * @param {unknown} value
 * @returns {number | null}
 */
export function normalizeByteThreshold(value) {
  if (!Number.isSafeInteger(value) || value < 0) return null;
  return value;
}
