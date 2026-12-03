/**
 * Typed failures of the secret-redaction module.
 *
 * Review finding F5 requires **one** explicit failure path: a malformed
 * pattern set must be refused when the redactor is constructed, and content
 * the redactor cannot process must be refused rather than passed through
 * untouched. Every message here is static — an error is never allowed to carry
 * the content it was checking.
 */

/** Base class of every error the redaction module throws. */
export class RedactionError extends Error {
  constructor(code, message, name = 'RedactionError') {
    super(message);
    this.name = name;
    this.code = code;
  }
}

/**
 * Thrown when a pattern definition cannot be compiled. Carries the **index**
 * of the offending entry in the supplied list, never its source text: a
 * pattern source may legitimately contain a secret.
 */
export class RedactionPatternError extends RedactionError {
  /** @param {number} index position in the supplied pattern list */
  constructor(index) {
    super(
      'MCO_REDACTION_INVALID_PATTERN',
      `redaction pattern at index ${index} is not a compilable pattern`,
      'RedactionPatternError',
    );
    this.index = index;
  }
}

/**
 * Thrown when the content type is not supported. The seam accepts a string or
 * a `Uint8Array`; anything else is refused instead of being stringified,
 * because `String(content)` of an arbitrary object is not a redaction.
 */
export class RedactionContentError extends RedactionError {
  constructor() {
    super(
      'MCO_REDACTION_UNSUPPORTED_CONTENT',
      'content must be a string or a Uint8Array',
      'RedactionContentError',
    );
  }
}

/**
 * Thrown by the metadata sanitiser when a persisted metadata field still
 * contains a detected secret.
 *
 * The seam treats this as a refusal of the whole `put` (the metadata is never
 * rewritten). Carries the field **name** only; the value is never touched
 * again, let alone echoed.
 */
export class MetaSecretError extends RedactionError {
  /** @param {string} field */
  constructor(field) {
    super(
      'MCO_STORE_META_SECRET',
      `an original metadata field contains a secret: ${field}`,
      'StoreMetaSecretError',
    );
    this.field = field;
  }
}
