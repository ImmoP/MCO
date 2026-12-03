/**
 * Store diagnostics and typed store errors — the **closed** error channel of
 * the `OriginalStore` seam.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.3` (L1–L4), `§5.8` (fail-closed
 * deletion, redaction before the write), `§13` NF-11/NF-12/NF-13, and the
 * TK-05 security review (findings F1, F3, F4, F5).
 *
 * **Why this file exists.** The seam talks to an injected backend whose error
 * objects are outside its control. A backend message is arbitrary text: it
 * may echo a key, a path, a statement or — worst case — a fragment of the
 * value that was being written. Copying it into a loss marking, a delete
 * result or `stats()` would move that text into the durable, caller-visible
 * channel. So the seam keeps exactly one vocabulary of its own:
 * `STORE_DIAGNOSTICS`, a frozen map of **stable codes to static messages**.
 *
 * Every diagnostic and every thrown store error carries:
 *
 * - `code`  — a key of `STORE_DIAGNOSTICS` (never backend text),
 * - a static `message` derived from that key,
 * - for a backend failure, at most `backendCode`: the backend error's
 *   `code`/`name` **only when it is a short `[A-Z][A-Z0-9_]*` token**, so an
 *   operator can tell `ENOENT` from `SQLITE_BUSY` without any free text.
 *
 * Nothing here ever accepts a value, a content fragment or a backend message.
 */

/**
 * The closed diagnostic taxonomy. Codes are stable; messages are static and
 * therefore safe to log, persist and return.
 */
export const STORE_DIAGNOSTICS = Object.freeze({
  // --- backend failures (content channel) ---------------------------------
  MCO_STORE_LOCKED: 'another store writer holds the store',
  MCO_STORE_UNREADABLE: 'the stored value cannot be read',
  MCO_STORE_DELETE_FAILED: 'the stored value could not be deleted',
  MCO_STORE_WRITE_FAILED: 'the stored value could not be written',
  // --- backend failures (journal channel) ---------------------------------
  MCO_STORE_JOURNAL_READ_FAILED: 'the store journal cannot be read',
  MCO_STORE_JOURNAL_WRITE_FAILED: 'the store journal cannot be written',
  MCO_STORE_CONTRACT: 'the store backend does not satisfy the contract',
  // --- seam refusals ------------------------------------------------------
  MCO_STORE_SIZE: 'the value exceeds the store size limit',
  MCO_STORE_BYPASS: 'analyze mode persists nothing',
  MCO_STORE_META_INVALID: 'an original metadata field is invalid',
  MCO_STORE_META_SECRET: 'an original metadata field contains a secret',
  MCO_STORE_REDACTION_REQUIRED: 'apply mode needs an injected redactor and metadata hook',
  MCO_STORE_REDACTION_FAILED: 'the content was not redacted',
  MCO_STORE_RESERVED_ID: 'the content id collides with the internal journal id',
  MCO_STORE_SESSION_REQUIRED: 'apply mode requires a session id',
  MCO_STORE_BACKEND_REQUIRED: 'apply mode requires an explicit persistent backend',
  MCO_STORE_PURGE_SCOPE: 'the purge scope names no session and is not "all"',
  // --- loss conditions (the marking's diagnostic) -------------------------
  MCO_STORE_MISSING: 'the stored value was written but is gone',
  MCO_STORE_UNKNOWN_REF: 'no stored value exists for this reference id',
  MCO_STORE_MISMATCH: 'the restored content does not match the persisted content',
});

/**
 * Builds the diagnostic object the seam returns: a frozen `{ code, message }`
 * pair, optionally with a whitelisted `backendCode`.
 *
 * @param {string} code a key of `STORE_DIAGNOSTICS`
 * @param {string} [backendCode] a short `[A-Z][A-Z0-9_]*` token
 * @returns {Readonly<{ code: string, message: string, backendCode?: string }>}
 */
export function storeDiagnostic(code, backendCode) {
  const message = STORE_DIAGNOSTICS[code];
  if (typeof message !== 'string') {
    throw new RangeError(`unknown store diagnostic code: ${code}`);
  }
  const diagnostic = { code, message };
  if (typeof backendCode === 'string' && backendCode.length > 0) {
    diagnostic.backendCode = backendCode;
  }
  return Object.freeze(diagnostic);
}

/**
 * Extracts a **safe** backend token from a caught backend error.
 *
 * Only the error's `code` (or `name`, when it looks like an error code) is
 * considered, and only when it consists of uppercase letters, digits and
 * underscores and is at most 32 characters long. The message, the stack and
 * every other property are discarded unread.
 *
 * @param {unknown} error
 * @returns {string | undefined}
 */
export function backendCodeToken(error) {
  if (error === null || typeof error !== 'object') return undefined;
  const candidates = [error.code, error.name];
  for (const candidate of candidates) {
    if (typeof candidate !== 'string') continue;
    if (/^[A-Z][A-Z0-9_]{0,31}$/.test(candidate)) return candidate;
  }
  return undefined;
}

/** Base class of every error the seam throws. */
export class StoreError extends Error {
  /**
   * @param {string} code a key of `STORE_DIAGNOSTICS`
   * @param {string} [name]
   */
  constructor(code, name = 'StoreError') {
    super(STORE_DIAGNOSTICS[code]);
    this.name = name;
    this.code = code;
  }
}

/**
 * Thrown when a value exceeds the configured ceiling — a defined rejection,
 * never a silent truncation (draft-05 §4.3). The message carries the two byte
 * counts only; a byte count is not content.
 */
export class StoreSizeError extends StoreError {
  constructor(byteLength, maxBytes) {
    super('MCO_STORE_SIZE', 'StoreSizeError');
    this.message = `value of ${byteLength} bytes exceeds the limit of ${maxBytes} bytes`;
    this.byteLength = byteLength;
    this.maxBytes = maxBytes;
  }
}

/**
 * Thrown when the seam refuses to persist because the store is bypassed — the
 * analyse mode persists nothing at all (spec §5.8, §8.1).
 */
export class StoreBypassError extends StoreError {
  constructor() {
    super('MCO_STORE_BYPASS', 'StoreBypassError');
  }
}

/**
 * Thrown at **construction** when an apply-mode store is built without the
 * functions that enforce redaction (review finding F1).
 *
 * The message is static — it never names a value. `missing` lists the static
 * option names, so a wiring mistake is fixed in one line.
 */
export class StoreRedactionRequiredError extends StoreError {
  /** @param {string[]} missing static option names, e.g. `['redactor']` */
  constructor(missing = []) {
    super('MCO_STORE_REDACTION_REQUIRED', 'StoreRedactionRequiredError');
    this.missing = Object.freeze([...missing]);
  }
}

/**
 * Thrown when the redaction step did not produce persistable content: the
 * redactor threw or rejected, returned something that is not a string and not
 * a `Uint8Array`, or the content type is unsupported (review finding F5).
 *
 * Nothing has been written when this is thrown, and the message is static, so
 * no raw content can travel with it.
 */
export class StoreRedactionError extends StoreError {
  constructor() {
    super('MCO_STORE_REDACTION_FAILED', 'StoreRedactionError');
  }
}

/**
 * Thrown when a persisted metadata field does not match its documented shape.
 * Carries the allowlisted **field name** only — never the value.
 */
export class StoreMetaError extends TypeError {
  /** @param {string} field one of `META_FIELD_RULES` */
  constructor(field) {
    super(`${STORE_DIAGNOSTICS.MCO_STORE_META_INVALID}: ${field}`);
    this.name = 'StoreMetaError';
    this.code = 'MCO_STORE_META_INVALID';
    this.field = field;
  }
}

/**
 * Thrown when a persisted metadata field still contains a detected secret.
 * Carries the allowlisted **field name** only — never the value.
 */
export class StoreMetaSecretError extends Error {
  /** @param {string} field one of `META_FIELD_RULES` */
  constructor(field) {
    super(`${STORE_DIAGNOSTICS.MCO_STORE_META_SECRET}: ${field}`);
    this.name = 'StoreMetaSecretError';
    this.code = 'MCO_STORE_META_SECRET';
    this.field = field;
  }
}

/**
 * Thrown when the backend refused the content write. The backend's own message
 * is never carried; at most a whitelisted `backendCode` token is.
 */
export class StoreWriteError extends StoreError {
  /** @param {string} [backendCode] a short `[A-Z][A-Z0-9_]*` token */
  constructor(backendCode) {
    super('MCO_STORE_WRITE_FAILED', 'StoreWriteError');
    if (typeof backendCode === 'string' && backendCode.length > 0) {
      this.backendCode = backendCode;
    }
  }
}

/**
 * Thrown when an object does not satisfy the backend contract, and when a
 * backend or an adapter violates the contract's invariants at run time.
 *
 * **One class for the whole package** (review finding F2). The contract
 * (`./contract.js`) and the adapter (`./backends/tk03.js`) both throw this
 * type, and it is the only class of that name: a caller catches one thing.
 *
 * The message is always a fixed, content-free sentence; the machine-readable
 * part is the frozen `code` (a `STORE_CONTRACT_CODES` value, a
 * `TK03_ADAPTER_CODES` value, or the taxonomy default `MCO_STORE_CONTRACT`).
 * `method` names the contract method involved; `field` and
 * `returnedIdWellFormed` carry the debugging facts that are not content.
 * Neither an id nor a payload is ever placed in the message.
 */
export class StoreContractError extends StoreError {
  /**
   * @param {string} [message] fixed content-free sentence; defaults to the
   *   taxonomy message for `MCO_STORE_CONTRACT`
   * @param {{ code?: string, method?: string, field?: string,
   *   returnedIdWellFormed?: boolean }} [details]
   */
  constructor(message, details = {}) {
    super('MCO_STORE_CONTRACT', 'StoreContractError');
    if (typeof message === 'string' && message.length > 0) this.message = message;
    if (typeof details.code === 'string' && details.code.length > 0) this.code = details.code;
    if (details.method !== undefined) this.method = details.method;
    if (details.field !== undefined) this.field = details.field;
    if (details.returnedIdWellFormed !== undefined) {
      this.returnedIdWellFormed = details.returnedIdWellFormed;
    }
  }
}

/** Thrown when the durable journal cannot be read or written. */
export class StoreJournalError extends StoreError {
  /** @param {'read' | 'write'} direction */
  constructor(direction) {
    super(
      direction === 'write' ? 'MCO_STORE_JOURNAL_WRITE_FAILED' : 'MCO_STORE_JOURNAL_READ_FAILED',
      'StoreJournalError',
    );
  }
}

/**
 * Thrown when content hashes to the reserved journal id — the seam must never
 * let caller content occupy its own bookkeeping entry.
 */
export class StoreReservedIdError extends StoreError {
  constructor() {
    super('MCO_STORE_RESERVED_ID', 'StoreReservedIdError');
  }
}

/**
 * Thrown when another writer holds the store. The journal is a read-modify-
 * write document: admitting a second writer would lose one writer's refs or
 * pending deletions, so the operation is refused instead.
 */
export class StoreLockError extends StoreError {
  constructor() {
    super('MCO_STORE_LOCKED', 'StoreLockError');
  }
}

/**
 * Thrown when an apply-mode `put` carries no session id. Isolation is bound to
 * a session: without one there is no namespace to store into and no authority
 * to hand back, so the write is refused instead of becoming an unbound entry.
 */
export class StoreSessionRequiredError extends StoreError {
  constructor() {
    super('MCO_STORE_SESSION_REQUIRED', 'StoreSessionRequiredError');
  }
}

/**
 * Thrown at **construction** when apply mode is built without an explicit
 * backend. Apply mode persists, so an implicit in-memory double would accept
 * and confirm writes that vanish with the process — a store that looks
 * healthy and loses every original (review finding P2, round 2).
 *
 * The message is static; it names no backend and no value.
 */
export class StoreBackendRequiredError extends StoreError {
  constructor() {
    super('MCO_STORE_BACKEND_REQUIRED', 'StoreBackendRequiredError');
  }
}

/**
 * Thrown when a purge call names neither a session nor `all`. A silent no-op
 * would let a malformed session-end cleanup pass as a confirmed deletion, so
 * the scope is refused instead (review finding P1, round 2).
 */
export class StorePurgeScopeError extends StoreError {
  constructor() {
    super('MCO_STORE_PURGE_SCOPE', 'StorePurgeScopeError');
  }
}
