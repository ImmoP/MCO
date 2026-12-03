/**
 * The store seam — the public surface of `packages/mco-core/src/store/`.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (backend-neutral interface),
 * `§5.8` (store contents, TTL, fail-closed deletion, analyse mode),
 * `§5.3` (L1–L4), `§13` NF-12/NF-13.
 *
 * **What this surface contains:** the `OriginalStore` contract, the reference
 * and metadata value types, the strict metadata shapes, the durable journal,
 * the loss conditions L1–L4, the closed diagnostic taxonomy and the in-memory
 * backend that makes the seam testable on its own.
 *
 * **What it deliberately does not contain:** any storage type. Nothing here
 * names a database, a file format or a driver — the concrete backends are
 * injected (TK-03). A reader of this file cannot tell where the bytes end
 * up.
 *
 * **Redaction is injected**, not imported: the seam takes the redactor (and
 * the metadata sanitiser) as function arguments, so `src/store/` and
 * `src/redaction/` stay independent of each other and the director wires the
 * real redactor in one line. In apply mode both are **required** — a store
 * that could silently persist unredacted bytes cannot be constructed.
 */

export {
  createOriginalStore,
  createMemoryBackend,
  normalizeTtl,
  STORE_MODES,
  DEFAULT_MAX_BYTES,
  JOURNAL_ID,
  JOURNAL_KIND,
} from './seam.js';

export {
  StoreError,
  StoreSizeError,
  StoreBypassError,
  StoreRedactionRequiredError,
  StoreRedactionError,
  StoreWriteError,
  StoreMetaError,
  StoreMetaSecretError,
  StoreContractError,
  StoreJournalError,
  StoreReservedIdError,
  StoreLockError,
  StoreSessionRequiredError,
  StoreBackendRequiredError,
  StorePurgeScopeError,
  STORE_DIAGNOSTICS,
  storeDiagnostic,
  backendCodeToken,
} from './errors.js';

export {
  META_FIELD_RULES,
  META_STRING_FIELDS,
  validateMetaField,
} from './meta.js';

export {
  JOURNAL_DOMAIN,
  JOURNAL_VERSION,
  MAX_TOMBSTONES,
  createEmptyJournal,
  parseJournal,
  serializeJournal,
  assertNotReservedId,
  copyJournal,
  addRef,
  removeRefs,
  addPending,
  clearPending,
} from './journal.js';

export {
  createOriginalMeta,
  createStoreRef,
  createRefAuthority,
  deriveStorageId,
  deriveStoreId,
  metaToRecord,
  normalizeStoreId,
  toBytes,
  META_ALLOWLIST,
  STORE_ID_LENGTH,
  STORE_ID_PATTERN,
} from './ref.js';

export {
  createLossMarking,
  reasonFor,
  LossTracker,
  LOSS_CODES,
  LOSS_DIAGNOSTICS,
  LOSS_REASONS,
} from './loss.js';

/*
 * The contract surface. `StoreContractError` is exported once, above, from
 * `errors.js` — the single class of that name (F2). It is deliberately not
 * repeated here: a second binding for the same name would be a duplicate
 * export of the same module.
 */
export {
  assertStoreBackend,
  BACKEND_CONTRACT_REQUIREMENTS,
  JOURNAL_CONTRACT,
  STORE_BACKEND_METHODS,
  STORE_BACKEND_OPTIONAL_METHODS,
  STORE_CONTRACT_CODES,
  STORE_JOURNAL_DOMAIN,
  STORE_JOURNAL_ID,
} from './contract.js';
