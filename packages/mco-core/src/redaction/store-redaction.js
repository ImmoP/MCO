/**
 * The production redaction wiring: the one place where content is reduced to
 * a persistable, secret-free form.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.8` (redaction before the write, once
 * and irreversible), `§6.6` (secret rules), `§13` NF-12, and review findings
 * F1 and F5.
 *
 * **One typed failure path.** `redactForStore` either returns content of the
 * **same kind** it was given (string in ⇒ string out, bytes in ⇒ bytes out)
 * or throws a `RedactionError` — it never returns the input untouched because
 * it did not understand it. "Pass the original through" is exactly the defect
 * that let a secret reach the store.
 *
 * **No raw content in an error.** Every message is static; a thrown error
 * carries a code, never a fragment of the value it was inspecting.
 */

import { redactText } from './redact.js';
import { decodeForRedaction } from './bytes.js';
import { MetaSecretError, RedactionContentError, RedactionError } from './errors.js';
import { containsSecret } from './detect.js';

/**
 * Redacts a string with an explicit pattern catalogue.
 *
 * @param {string} content
 * @param {Array<object>} [patterns]
 * @returns {string}
 */
export function redactTextForStore(content, patterns) {
  const result = redactText(content, patterns);
  // A typed refusal means: valid JSON in, no safe replacement out. Persisting
  // anything here would either write the secret or write a truncated document,
  // so the store path refuses instead of guessing.
  if (result.jsonValidity === 'refused') throw new RedactionContentError();
  return result.text;
}

/**
 * Redacts a byte payload and returns bytes.
 *
 * The decode/encode pair is invertible, so every byte outside a redacted span
 * survives (F5).
 *
 * @param {Uint8Array} content
 * @param {Array<object>} [patterns]
 * @returns {Uint8Array}
 */
export function redactBytesForStore(content, patterns) {
  const { text, encode } = decodeForRedaction(content);
  const result = redactText(text, patterns);
  if (result.jsonValidity === 'refused') throw new RedactionContentError();
  return encode(result.text);
}

/**
 * The redactor handed to the store seam.
 *
 * The seam calls the redactor with the content **and nothing else**
 * (`redactor(content)`). A plain `redact(text, patterns)` therefore must not
 * be wired in directly: a second positional argument would land in the
 * `patterns` parameter and silently disable the redaction. This wrapper takes
 * exactly one parameter.
 *
 * @param {string | Uint8Array} content
 * @returns {string | Uint8Array} the redacted content, of the same kind
 * @throws {RedactionContentError} on any other content type
 */
export function redactForStore(content) {
  if (typeof content === 'string') return redactTextForStore(content);
  if (content instanceof Uint8Array) return redactBytesForStore(content);
  throw new RedactionContentError();
}

/**
 * Whether a value contains a secret according to the default catalogue.
 *
 * The store's metadata channel is text; a non-string value cannot contain a
 * detected secret and is rejected by the shape check instead.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
export function textContainsSecret(value) {
  if (typeof value !== 'string') return false;
  return containsSecret(value);
}

/**
 * Builds the `sanitizeMeta` hook the seam requires in apply mode.
 *
 * The seam's own shape validation cannot catch a secret that happens to have a
 * legal shape (a 40-character `sessionId`, say), so this hook runs the
 * detection catalogue over every persisted string. A hit **rejects** the whole
 * `put` — the metadata is never rewritten, because a rewritten metadata field
 * would silently change what the caller asked to record.
 *
 * A non-string field is not text and cannot be detected; it is left to the
 * seam's shape validation, which is the authority on metadata types.
 *
 * @param {object} [options]
 * @param {(value: unknown) => boolean} [options.detects] detector override
 * @param {new (field: string) => Error} [options.SecretError] error type to throw
 * @returns {(record: object) => void}
 */
export function createMetaSanitizer(options = {}) {
  const detects = typeof options.detects === 'function' ? options.detects : textContainsSecret;
  const SecretError = typeof options.SecretError === 'function' ? options.SecretError : MetaSecretError;

  return function sanitizeMeta(record) {
    if (record === null || typeof record !== 'object') {
      throw new RedactionError(
        'MCO_REDACTION_UNSUPPORTED_CONTENT',
        'metadata must be an object',
      );
    }
    for (const field of Object.keys(record)) {
      if (detects(record[field])) throw new SecretError(field);
    }
  };
}
