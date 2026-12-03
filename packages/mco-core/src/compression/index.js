/**
 * The compression core of `@mco/core` (TK-06): registry, dispatcher and
 * fail-safe orchestration.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.1`–`§5.6`, `§5.10`, `§6`, `§8`.
 *
 * **No strategy ships here.** Concrete compressors are TK-07/TK-10; this
 * module only defines the contracts they will satisfy. There is no catch-all
 * transform and no default strategy, so an empty registry makes every call an
 * `unclassified` bypass — that is the intended fail-safe state.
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
} from './contracts.js';

export {
  createCompressorRegistry,
  validateStrategy,
} from './registry.js';

export {
  DEFAULT_MIN_CONFIDENCE,
  createDispatcher,
} from './dispatcher.js';

export {
  DEFAULT_COMPRESSION_POLICY,
  PROTECTED_ROLES,
  createCompressionCore,
  validateCompressionPolicy,
} from './orchestration.js';

/*
 * TK-07, compressor set A: JSON array (L), diff (R), log/build (R). Registered
 * nothing by default — a caller builds the registry explicitly, exactly as
 * TK-06 requires — so the empty-registry fail-safe state is unchanged.
 */
export {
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
} from './strategies/index.js';

/*
 * TK-10, compressor set B: search result (R), tabular/config (R),
 * dense-line eliding (R) as the catch-all. The admissibility decision of
 * each member is a measurement; see `docs/development/tk-10-admissibility.md`.
 */
export {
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
} from './strategies/set-b.js';
