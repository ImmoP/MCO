/**
 * The **binding backend contract** of the `OriginalStore` seam.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` ("all three backends must pass the
 * same contract test set", backend-neutral interface), `§5.8` (store contents,
 * fail-closed deletion), `§13` NF-13; `docs/planning/draft-05-laufzeit-storage-ci.md
 * §4.3` (seam), `§4.5` (backend/IO traps), `§4.6` (store contents);
 * `docs/development/tk-05-backend-contract.md`.
 *
 * **What this module is.** The seam (`./seam.js`) already describes a backend
 * in its `StoreBackend` typedef. This module turns that description into
 * executable, testable rules so that *one* suite can hold every backend to the
 * *same* three methods, and so that a prose claim and a test cannot drift:
 * `BACKEND_CONTRACT_REQUIREMENTS` is a frozen, enumerable map of requirement
 * id → one-line statement, and the conformance suite asserts that every key is
 * covered by a test.
 *
 * **What this module deliberately does not contain.** Nothing here names a
 * storage type: no database, no driver, no on-disk format. A backend is
 * anything that can write, read and remove byte entries under a
 * lowercase-hex id. The two vocabularies must not be conflated:
 *
 * - the **seam** API is `put` / `get` / `delete` (`createOriginalStore`);
 * - the **backend** API is `write` / `read` / `remove`.
 *
 * `assertStoreBackend` validates the *backend* vocabulary; it never inspects
 * the seam. It imports nothing from the rest of `src/store/` except the one
 * error hierarchy in `./errors.js` — this module is the contract's *data* and
 * *checker*, not its policy.
 */

import { createHash } from 'node:crypto';

import { StoreContractError } from './errors.js';

/** The methods every backend must provide — the whole binding contract. */
export const STORE_BACKEND_METHODS = Object.freeze(['write', 'read', 'remove']);

/**
 * Methods a backend *may* provide. They are probed, never required: a backend
 * without them still conforms, it just offers the seam less information.
 *
 * The seam additionally probes `setPendingDeletion` / `listPendingDeletion`
 * for its fail-closed deletion retry. They are **not** part of this contract
 * either — a backend without them conforms, the seam keeps its in-process
 * list. They are not listed here because a conforming backend has no reason
 * to grow them; `assertStoreBackend` ignores any method it does not know.
 */
export const STORE_BACKEND_OPTIONAL_METHODS = Object.freeze(['has', 'list']);

/**
 * Domain-separation string for the seam's own journal entry. Fixed forever:
 * a change of this string would orphan every journal written before it.
 *
 * **One authoritative derivation.** This module owns the domain string and
 * the id derived from it; `./journal.js` re-exports them as `JOURNAL_DOMAIN`
 * and `JOURNAL_ID`. The direction is deliberate: the reserved id is a fact
 * about the *contract* (the one id outside the content namespace, the one an
 * adapter must be told about), not a fact about the journal's document shape,
 * so a backend-facing module can name it without importing the seam's
 * bookkeeping.
 */
export const STORE_JOURNAL_DOMAIN = 'mco:originals:journal:v1';

/** SHA-256 hex of {@link STORE_JOURNAL_DOMAIN} — the reserved journal entry id. */
export const STORE_JOURNAL_ID = createHash('sha256')
  .update(STORE_JOURNAL_DOMAIN, 'utf8')
  .digest('hex');

/**
 * How the seam persists its own index/journal.
 *
 * **The rule.** The journal is an *ordinary entry*: it goes through
 * `write({ id, bytes, meta })`, `read(id)` and `remove(id)` like any original,
 * under the reserved id `sha256('mco:originals:journal:v1')` — a lowercase-hex
 * id that cannot collide with a content-derived id except by breaking SHA-256.
 * There is **no** `writeJournal` / `readJournal` / `sync` backend method.
 *
 * **Why.** Every backend that can store bytes can store the journal, so
 * durability does not depend on backend-specific extensions: a backend with
 * three methods is enough for a durable store, and the TK-03 backends
 * (`FileOriginalStore`, `SqliteOriginalStore`) need no new methods at all.
 * A bespoke journal method would fork the contract into "backends that persist
 * the index" and "backends that do not" — the exact split this contract
 * exists to prevent.
 *
 * A backend sees nothing special about the journal entry; that it is reserved
 * is a property of the *seam*, not of the backend.
 */
export const JOURNAL_CONTRACT = Object.freeze({
  domain: STORE_JOURNAL_DOMAIN,
  id: STORE_JOURNAL_ID,
  rule:
    'The seam persists its own index/journal as a reserved ordinary entry through '
    + 'write/read/remove, never through a backend-specific method.',
  rationale:
    'Every backend that can store bytes can store the journal, so durability does not '
    + 'depend on backend extensions; an adapter over an existing backend needs no new methods.',
});

/**
 * The stable `code` values a violation carries. Codes, never raw values: the
 * message is a fixed sentence and the code is the machine-readable part, so an
 * error can be logged without leaking an id, a token or a payload.
 */
export const STORE_CONTRACT_CODES = Object.freeze({
  BACKEND_OBJECT: 'MCO_STORE_CONTRACT_BACKEND_OBJECT',
  METHOD_MISSING: 'MCO_STORE_CONTRACT_METHOD_MISSING',
  METHOD_NOT_FUNCTION: 'MCO_STORE_CONTRACT_METHOD_NOT_FUNCTION',
  OPTIONAL_NOT_FUNCTION: 'MCO_STORE_CONTRACT_OPTIONAL_NOT_FUNCTION',
});

/*
 * `StoreContractError` lives in `./errors.js` — one class for the whole
 * package (F2). It is re-exported below so `import { StoreContractError }
 * from './contract.js'` keeps working for the adapter and the suite, and so
 * a reader of this module sees the type it throws.
 */

/** Fixed messages, so no caller-visible text can carry a value. */
const MESSAGES = Object.freeze({
  BACKEND_OBJECT: 'a store backend must be an object',
  METHOD_MISSING: 'a store backend is missing a required method',
  METHOD_NOT_FUNCTION: 'a store backend method is not a function',
  OPTIONAL_NOT_FUNCTION: 'an optional store backend method is not a function',
});

/**
 * Validates the backend contract **synchronously** and returns the candidate,
 * so it can be used inline: `const backend = assertStoreBackend(candidate)`.
 *
 * What is checked: the candidate is an object, `write`/`read`/`remove` are
 * functions, and the optional methods `has`/`list` — when present — are
 * functions too. What is **not** checked: arity. A wrong argument count is not
 * observable at construction time and a length check would reject valid
 * rest-argument implementations, so the suite tests behaviour instead.
 *
 * @template {object} T
 * @param {T} candidate
 * @returns {T} the same object
 * @throws {StoreContractError} with a stable `code`
 */
export function assertStoreBackend(candidate) {
  if (candidate === null || typeof candidate !== 'object') {
    throw new StoreContractError(MESSAGES.BACKEND_OBJECT, {
      code: STORE_CONTRACT_CODES.BACKEND_OBJECT,
    });
  }

  for (const method of STORE_BACKEND_METHODS) {
    const value = candidate[method];
    if (typeof value === 'function') continue;
    if (value === undefined) {
      throw new StoreContractError(MESSAGES.METHOD_MISSING, {
        code: STORE_CONTRACT_CODES.METHOD_MISSING,
        method,
      });
    }
    throw new StoreContractError(MESSAGES.METHOD_NOT_FUNCTION, {
      code: STORE_CONTRACT_CODES.METHOD_NOT_FUNCTION,
      method,
    });
  }

  for (const method of STORE_BACKEND_OPTIONAL_METHODS) {
    const value = candidate[method];
    if (value === undefined || typeof value === 'function') continue;
    throw new StoreContractError(MESSAGES.OPTIONAL_NOT_FUNCTION, {
      code: STORE_CONTRACT_CODES.OPTIONAL_NOT_FUNCTION,
      method,
    });
  }

  return candidate;
}

/**
 * The contract as data: requirement id → one-line statement.
 *
 * The conformance suite registers the id of every requirement it covers and
 * asserts that the registered set equals these keys. Adding a requirement
 * without a test therefore fails the suite, and deleting a test without
 * deleting its requirement fails it as well — the prose cannot drift.
 *
 * Frozen and enumerable: `Object.keys()` is the authoritative list.
 */
export const BACKEND_CONTRACT_REQUIREMENTS = Object.freeze({
  'backend-object': 'A backend is an object with the three required methods.',
  'required-method-write': 'write is a required method and must be a function.',
  'required-method-read': 'read is a required method and must be a function.',
  'required-method-remove': 'remove is a required method and must be a function.',
  'read-byte-identity': 'read returns exactly the bytes that write received, for text and for binary payloads.',
  'read-absent-undefined': 'read of an unknown id returns undefined and nothing else counts as absent.',
  'remove-idempotent': 'remove of an unknown id is a no-op.',
  'remove-makes-read-absent': 'after remove, read returns undefined.',
  'errors-visible': 'an error thrown by write, read or remove reaches the caller and is never swallowed.',
  'write-id-identity': 'write stores under the id it was given; a different derived id is rejected.',
  'meta-allowlist': 'write passes only allowlisted metadata on to the backend.',
  'journal-as-entry': 'the journal is an ordinary entry under a reserved id and round-trips byte-identically.',
  'reserved-id-namespace': 'a reserved id may be stored only through a caller-declared namespace; every other id stays content-addressed.',
  'contract-assertion': 'assertStoreBackend validates synchronously and reports every violation with a stable code.',
  'close-idempotent': 'close may be called more than once and forwards once.',
  'no-storage-type': 'the contract surface names no storage type.',
});

/*
 * The single reserved id, restated at the module boundary so a caller can
 * reach it through the contract surface alone. `journal.js` re-exports the
 * same binding under the seam's historical name (`JOURNAL_ID`); the equality
 * is asserted by `store-contract.test.mjs` and by the seam suite.
 */
export { StoreContractError };
