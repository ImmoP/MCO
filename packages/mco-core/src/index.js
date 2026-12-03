/**
 * `@mco/core` — the public surface of the MCO core package.
 *
 * The barrel is the only entry point (`package.json#exports`). Everything it
 * re-exports is internal to the package; there is no default export and no
 * CommonJS entry point (spec §4.5).
 *
 * Three groups:
 *
 * 1. **Store seam** (`src/store/`) — persistence, TTL, fail-closed deletion,
 *    the durable journal, loss conditions. Storage-neutral by construction.
 * 2. **Secret redaction** (`src/redaction/`) — deterministic detection and
 *    replacement, the strict pattern set, the preview channel.
 * 3. **Integration** (`src/integration.js`) — the one place where both meet.
 */

// --- Store seam -------------------------------------------------------------

export {
  createOriginalStore,
  createMemoryBackend,
  normalizeTtl,
  STORE_MODES,
  DEFAULT_MAX_BYTES,
  JOURNAL_ID,
  JOURNAL_KIND,
} from './store/index.js';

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
  STORE_DIAGNOSTICS,
  storeDiagnostic,
  backendCodeToken,
  StoreLockError,
  StoreSessionRequiredError,
  StoreBackendRequiredError,
  StorePurgeScopeError,
} from './store/index.js';

export {
  META_FIELD_RULES,
  META_STRING_FIELDS,
  validateMetaField,
} from './store/index.js';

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
} from './store/index.js';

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
} from './store/index.js';

export {
  createLossMarking,
  reasonFor,
  LossTracker,
  LOSS_CODES,
  LOSS_DIAGNOSTICS,
  LOSS_REASONS,
} from './store/index.js';

/*
 * The binding backend contract (F2). This is a **deliberate widening** of the
 * public surface: a backend that is written outside this package must be able
 * to (a) learn which methods are required, (b) validate itself with the same
 * checker the seam uses, and (c) know the one reserved id — the seam's journal
 * — that a content-addressed backend has to be told about. Exposing the
 * requirement map keeps the conformance suite reusable by a backend author.
 *
 * `StoreContractError` is already exported above from `./store/errors.js`; it
 * is the single class of that name and is not re-exported here.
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
} from './store/index.js';

/*
 * The TK-03 bridge. This is the **only** module in the package that knows both
 * vocabularies (`write`/`read`/`remove` and `put`/`get`/`delete`), and the only
 * one that may import a storage module. It is on the public surface because an
 * integrator has to be able to open a TK-03 backend for the seam: without it
 * `createOriginalStore({ backend })` has no production backend to take.
 */
export { createTk03BackendAdapter, TK03_ADAPTER_CODES } from './store/backends/tk03.js';

/*
 * The TK-03 backends themselves. They are on the public surface for the same
 * reason the bridge above is: an integrator needs a *production* backend to
 * hand to `createOriginalStore({ backend })`. Without them the only way to
 * obtain one is a deep import into this package's source tree, which bypasses
 * the exports map and is not a supported entry point.
 *
 * The seam never imports this module; the dependency direction of spec §4.2
 * is unchanged. `createBackendSelector` implements the backend selection rule
 * of spec §5.7 and `defaultOriginalStoreDirectory` the path rules of §9.1.
 */
export {
  FileOriginalStore,
  SqliteOriginalStore,
  createBackendSelector,
  defaultOriginalStoreDirectory,
  retryFileOperation,
} from './store-backends.js';

/*
 * The canonical store-path identities. The host adapters use one shared
 * implementation so a laboratory path cannot alias the productive store
 * differently in Pi and OMP.
 */
export {
  canonicalDirectoryPath,
  isCaseInsensitivePlatform,
  isExistingDirectory,
  sameDirectory,
  validateIsolatedStoreDirectory,
} from './store-paths.js';

// --- Secret redaction ------------------------------------------------------

export {
  DEFAULT_PATTERNS,
  SENSITIVE_NAMES,
  PLACEHOLDER_VALUES,
  BEARER_TOKEN_PATTERN,
  PREFIXED_API_KEY_PATTERN,
  AWS_ACCESS_KEY_PATTERN,
  JWT_PATTERN,
  PEM_PRIVATE_KEY_PATTERN,
  GITHUB_TOKEN_PATTERN,
  GITLAB_TOKEN_PATTERN,
  buildSensitiveNamePattern,
  buildStructuredPairPattern,
} from './redaction/index.js';

export {
  buildPatternList,
  buildStrictPatternList,
  compilePattern,
  containsSecret,
  containsSecretOutsideMarkers,
  detectMatches,
  normalizePattern,
} from './redaction/index.js';

export {
  REDACTION_MARKER_PREFIX,
  REDACTION_MARKER_SUFFIX,
  buildMarker,
  composePatterns,
  createRedactor,
  redact,
  redactText,
} from './redaction/index.js';

export {
  RedactionError,
  RedactionPatternError,
  RedactionContentError,
  MetaSecretError,
} from './redaction/index.js';

export {
  decodeForRedaction,
  decodeLatin1,
  encodeLatin1,
} from './redaction/index.js';

export {
  createMetaSanitizer,
  redactBytesForStore,
  redactTextForStore,
  textContainsSecret,
} from './redaction/index.js';

export {
  DEFAULT_PREVIEW_LENGTH,
  PREVIEW_PLACEHOLDER,
  createSafePreview,
} from './redaction/index.js';

// --- Integration layer -----------------------------------------------------

export {
  createRedactedStore,
  redactForStore,
} from './integration.js';

// TK-09 adapter-neutral end-to-end path; adapters call the same restore function.
export { createCoreE2E } from './core-e2e.js';

/*
 * TK-14/R29: the MCO-V1 selection — "store and select" instead of "store and
 * compress". The pure part: chunking, salience and the deterministic
 * selection. It has no store, no host and no model; the adapter binds it.
 */
export {
  V1_FRAME_MARKER,
  V1_FRAME_VERSION,
  V1_EXCERPT_BUDGET_BYTES,
  V1_MAX_EXCERPT_BYTES,
  V1_CHUNK_MAX_BYTES,
  V1_CHUNK_TARGET_BYTES,
  V1_MIN_TABLE_ROWS,
  V1_MIN_COLUMN_VALUES,
  V1_FENCE_MULTIPLIER,
  V1_STOP_WORDS,
  buildIntent,
  chunkBytes,
  createV1Selection,
  diagnosticSalience,
  literalsOf,
  numericOutlierSalience,
  referenceLengthOf,
  renderV1Footer,
  renderV1Header,
  resolveV1Slice,
  routineClassOfLine,
  salientLineFlags,
  scoreChunks,
  selectChunks,
  splitByteLines,
  termsOf,
  toolInputStrings,
} from './selection/index.js';

/*
 * The per-user locations of the three supported platforms. The store and the
 * configuration have to resolve the home directory by the **same** rule, and
 * an isolated run has to be able to redirect every per-user location of a
 * platform into a directory of its own.
 */
export {
  SUPPORTED_PLATFORMS,
  HOME_VARIABLE,
  pathFlavour,
  readEnvironmentValue,
  resolveUserHome,
  perUserRelativeDirectories,
  perUserDirectories,
  isolatedUserEnvironment,
  perUserEnvironmentVariables,
  allPerUserEnvironmentVariables,
} from './platform-home.js';

// --- Compression core ------------------------------------------------------

/*
 * TK-06: registry, deterministic dispatcher and fail-safe orchestration.
 * TK-07 adds compressor set A (JSON array, diff, log/build). Registration is
 * still explicit: the default registry stays empty, so an unwired caller keeps
 * the fail-safe "unclassified" bypass.
 */
export {
  ALLOWED_REVERSIBILITY,
  AUTHORITY_PATTERN,
  COMPRESSION_DIAGNOSTICS,
  COMPRESSION_MODES,
  CompressionContractError,
  CONTENT_ID_PATTERN,
  IDENTIFIER_PATTERN,
  MAX_PROTECTED_HITS,
  PROTECTED_RULE_TOKENS,
  REVERSIBILITY_ALIASES,
  RULE_TOKEN_PATTERN,
  STORE_REF_TOKEN_PREFIX,
  STRATEGY_ID_PATTERN,
  TOOL_HINTS,
  byteLengthOf,
  bytesEqual,
  compressionDiagnostic,
  countStoreRefTokens,
  formatStoreRef,
  normalizeByteThreshold,
  normalizeConfidence,
  normalizeReversibility,
  validateStoreRef,
  createCompressorRegistry,
  validateStrategy,
  DEFAULT_MIN_CONFIDENCE,
  createDispatcher,
  DEFAULT_COMPRESSION_POLICY,
  PROTECTED_ROLES,
  createCompressionCore,
  validateCompressionPolicy,

  // TK-07, compressor set A: JSON array (L), diff (R), log/build (R).
  DIFF_OMISSION_MARKER,
  DIFF_STRATEGY_ID,
  DIFF_SUMMARY_MARKER,
  JSON_ARRAY_STRATEGY_ID,
  LOG_OMISSION_MARKER,
  LOG_STRATEGY_ID,
  LOG_SUMMARY_MARKER,
  MAX_STRATEGY_INPUT,
  createCompressorSetA,
  createDiffStrategy,
  createJsonArrayStrategy,
  createLogBuildStrategy,
  decodeJsonArray,

  // TK-10, compressor set B: search (R), tabular/config (R), dense lines (R).
  DENSE_LINE_OMISSION_MARKER,
  DENSE_LINE_STRATEGY_ID,
  DENSE_LINE_SUMMARY_MARKER,
  SEARCH_ELISION_MARKER,
  SEARCH_STRATEGY_ID,
  SEARCH_SUMMARY_MARKER,
  TABULAR_STRATEGY_ID,
  TABULAR_SUMMARY_MARKER,
  cellValue,
  createCompressorSetB,
  createDenseLineStrategy,
  createSearchStrategy,
  createTabularConfigStrategy,
  isSearchMatchLine,
  parseSearchMatch,
  splitDelimitedRow,
} from './compression/index.js';
