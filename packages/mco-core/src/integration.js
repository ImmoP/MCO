/**
 * Integration layer for `@mco/core` — the one place where the store seam and
 * the redaction module meet.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (backend-neutral `OriginalStore`),
 * `§5.8` (redaction happens **before** the write, once and irreversible; the
 * restore returns the redacted content), `§6.6` (secret rules), `§13` NF-12
 * (no unredacted secret storage).
 *
 * **Why this module exists.** `src/store/` takes the redactor as an injected
 * function and deliberately does not import `src/redaction/`. That keeps the
 * two internal modules independent of one another — the seam can be tested
 * with a fake redactor, the redaction module can be tested without a store.
 * The price of that independence is that *somebody* has to connect them, and
 * that connection must not be optional. This module is it: `createRedactedStore`
 * builds the seam with the **real** redactor and the **real** metadata
 * sanitiser already attached, and it refuses to let a caller replace them
 * (review finding F1).
 *
 * **What it deliberately does not contain.** No concrete store backend (that
 * is TK-03 — the backend stays injected), no compression logic (TK-06), no
 * adapter, provider, manifest or model knowledge (spec §5.10).
 */

import { createOriginalStore, StoreMetaSecretError } from './store/index.js';
import { createRedactor, containsSecret } from './redaction/index.js';
import {
  createMetaSanitizer,
  redactBytesForStore,
  redactForStore,
  redactTextForStore,
} from './redaction/store-redaction.js';

export { decodeForRedaction, decodeLatin1, encodeLatin1 } from './redaction/bytes.js';
export { redactForStore };

/**
 * Private provenance and capability table for the production redaction factory.
 * Core E2E must never accept a structural lookalike that could persist raw
 * secrets. Snapshotting the operations also prevents subsequent property
 * replacement on the public store from bypassing the injected redactor.
 *
 * This helper is internal to @mco/core and is NOT re-exported from index.js.
 */
const REDACTED_STORE_CAPABILITIES = new WeakMap();

export function redactedStoreCapability(store) {
  return REDACTED_STORE_CAPABILITIES.get(store) ?? null;
}

/**
 * Builds an `OriginalStore` seam with the **real** redactor attached.
 *
 * There is no configuration switch that turns the redaction off:
 *
 * - the redactor is installed **after** the caller's options are spread, so it
 *   cannot be replaced;
 * - a caller-supplied `redactor` or `sanitizeMeta` is **refused** with a
 *   `TypeError`. Silently ignoring it would hide a wiring mistake; accepting
 *   it would be the bypass this factory exists to prevent.
 *
 * The mode stays the caller's choice (`analyze` is still the default), because
 * the mode is a product decision, not a security one — analyse mode persists
 * nothing at all.
 *
 * @param {object} [options] the seam's options (backend, mode, maxBytes,
 *   now, timestamp) plus `extraPatterns` for the strict catalogue
 * @returns {object} the store seam
 * @throws {TypeError} when the caller tries to inject a redactor
 * @throws {import('./redaction/errors.js').RedactionPatternError} when
 *   `extraPatterns` is malformed — the production pattern set is strict
 */
export function createRedactedStore(options = {}) {
  const settings = options && typeof options === 'object' ? options : {};

  for (const reserved of ['redactor', 'sanitizeMeta']) {
    if (settings[reserved] !== undefined) {
      throw new TypeError(
        `createRedactedStore installs its own ${reserved}; it cannot be supplied`,
      );
    }
  }

  // A strict redactor: a malformed pattern set fails here, at construction,
  // instead of silently disabling a rule at the first write (F5).
  //
  // No dependency-map exemption is enabled (Issue #44 decision). A content body
  // that merely *looks* like package metadata cannot be distinguished from an
  // untrusted document, and `"password": "12345678"` is both a plausible weak
  // password and a valid version reference. Redacting a real dependency version
  // from a stored original is the accepted cost; storing a credential is not.
  const { extraPatterns, ...seamOptions } = settings;
  const redaction = createRedactor({
    strict: true,
    ...(extraPatterns === undefined ? {} : { extraPatterns }),
  });

  const redactor = (content) => {
    if (typeof content === 'string') {
      // SEC #50: the string path must honour the typed refusal. Reading
      // `.text` alone turns `jsonValidity:'refused'` (empty text) into a
      // successful write of an empty body, which the seam cannot distinguish
      // from a legitimate empty original. `redactTextForStore` is the byte
      // path's existing contract: same catalogue, same refusal, same typed
      // `RedactionContentError` — which the seam maps to `StoreRedactionError`
      // before any write.
      return redactTextForStore(content, redaction.patterns);
    }
    if (content instanceof Uint8Array) {
      // The byte path uses the same pattern set: an invertible decode, the
      // same catalogue, an invertible encode. Every byte outside a redacted
      // span survives (F5 binary round-trip).
      return redactBytesForStore(content, redaction.patterns);
    }
    // Anything else is refused (F5); the seam turns this into a typed failure.
    return redactForStore(content);
  };

  // The same catalogue governs the metadata channel, so a rule added by the
  // caller also protects `toolName`/`toolCallId`/`sessionId`.
  const sanitizeMeta = createMetaSanitizer({
    detects: (value) =>
      typeof value === 'string' && containsSecret(value, redaction.patterns),
    SecretError: StoreMetaSecretError,
  });

  const store = createOriginalStore({
    ...seamOptions,
    redactor,
    sanitizeMeta,
  });
  REDACTED_STORE_CAPABILITIES.set(store, Object.freeze({
    mode: store.mode,
    put: store.put,
    get: store.get,
    stats: store.stats,
    // The **exact** catalogue the store redacts with, including the caller's
    // `extraPatterns`. The TK-09 core needs it for its own pre-redaction, and
    // a second catalogue would be the exact drift this table exists to
    // prevent: a rule the caller added must govern the pre-redaction too,
    // otherwise the payload the core hands to the store still carries that
    // secret.
    //
    // The list is frozen: the catalogue is configuration, and a caller that
    // mutated it after construction could widen or narrow the guard.
    patterns: Object.freeze([...redaction.patterns]),
  }));
  return store;
}
