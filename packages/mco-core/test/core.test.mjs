import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import nodePath from 'node:path';

const packageRoot = fileURLToPath(new URL('..', import.meta.url));
const manifest = JSON.parse(await readFile(nodePath.join(packageRoot, 'package.json'), 'utf8'));
const barrelPath = nodePath.join(packageRoot, 'src', 'index.js');
const barrelSource = await readFile(barrelPath, 'utf8');

/**
 * The public surface TK-05 pins. The list is explicit on purpose: a missing
 * or accidentally renamed export is a breaking change of the package surface
 * and must fail here, not silently disappear from the barrel.
 */
const EXPECTED_EXPORTS = Object.freeze([
  'createOriginalStore',
  'createMemoryBackend',
  'normalizeTtl',
  'STORE_MODES',
  'DEFAULT_MAX_BYTES',
  'JOURNAL_ID',
  'JOURNAL_KIND',
  // The binding backend contract (F2). A backend author outside this package
  // needs the requirement list, the checker and the one reserved id; the
  // conformance suite is reusable only if those are on the public surface.
  'assertStoreBackend',
  'BACKEND_CONTRACT_REQUIREMENTS',
  'JOURNAL_CONTRACT',
  'STORE_BACKEND_METHODS',
  'STORE_BACKEND_OPTIONAL_METHODS',
  'STORE_CONTRACT_CODES',
  'STORE_JOURNAL_DOMAIN',
  'STORE_JOURNAL_ID',
  'createRefAuthority',
  'deriveStorageId',
  'StoreLockError',
  'StoreSessionRequiredError',
  'StoreBackendRequiredError',
  'StorePurgeScopeError',
  // The TK-03 bridge: the only module that may import a storage module, and
  // the one an integrator needs to give the seam a production backend.
  'createTk03BackendAdapter',
  'TK03_ADAPTER_CODES',
  // The TK-03 backends. They are on the public surface because an integrator
  // needs a production backend to hand to the seam: without them the only
  // way to obtain one is a deep import into the package source tree, which
  // bypasses the exports map.
  'FileOriginalStore',
  'SqliteOriginalStore',
  'createBackendSelector',
  'defaultOriginalStoreDirectory',
  'retryFileOperation',
  'StoreError',
  'StoreSizeError',
  'StoreBypassError',
  'StoreRedactionRequiredError',
  'StoreRedactionError',
  'StoreWriteError',
  'StoreMetaError',
  'StoreMetaSecretError',
  'StoreContractError',
  'StoreJournalError',
  'StoreReservedIdError',
  'STORE_DIAGNOSTICS',
  'storeDiagnostic',
  'backendCodeToken',
  'META_FIELD_RULES',
  'META_STRING_FIELDS',
  'validateMetaField',
  'JOURNAL_DOMAIN',
  'JOURNAL_VERSION',
  'MAX_TOMBSTONES',
  'createEmptyJournal',
  'parseJournal',
  'serializeJournal',
  'assertNotReservedId',
  'copyJournal',
  'addRef',
  'removeRefs',
  'addPending',
  'clearPending',
  'createOriginalMeta',
  'createStoreRef',
  'deriveStoreId',
  'metaToRecord',
  'normalizeStoreId',
  'toBytes',
  'META_ALLOWLIST',
  'STORE_ID_LENGTH',
  'STORE_ID_PATTERN',
  'createLossMarking',
  'reasonFor',
  'LossTracker',
  'LOSS_CODES',
  'LOSS_DIAGNOSTICS',
  'LOSS_REASONS',
  'DEFAULT_PATTERNS',
  'SENSITIVE_NAMES',
  'PLACEHOLDER_VALUES',
  'BEARER_TOKEN_PATTERN',
  'PREFIXED_API_KEY_PATTERN',
  'AWS_ACCESS_KEY_PATTERN',
  'JWT_PATTERN',
  'PEM_PRIVATE_KEY_PATTERN',
  'GITHUB_TOKEN_PATTERN',
  'GITLAB_TOKEN_PATTERN',
  'buildSensitiveNamePattern',
  'buildStructuredPairPattern',
  'buildPatternList',
  'buildStrictPatternList',
  'compilePattern',
  'containsSecret',
  'containsSecretOutsideMarkers',
  'detectMatches',
  'normalizePattern',
  'REDACTION_MARKER_PREFIX',
  'REDACTION_MARKER_SUFFIX',
  'buildMarker',
  'composePatterns',
  'createRedactor',
  'redact',
  'redactText',
  'RedactionError',
  'RedactionPatternError',
  'RedactionContentError',
  'MetaSecretError',
  'decodeForRedaction',
  'decodeLatin1',
  'encodeLatin1',
  'createMetaSanitizer',
  'redactBytesForStore',
  'redactTextForStore',
  'textContainsSecret',
  'DEFAULT_PREVIEW_LENGTH',
  'PREVIEW_PLACEHOLDER',
  'createSafePreview',
  'createRedactedStore',
  'redactForStore',
  'createCoreE2E',

  // The TK-06 compression core: registry, deterministic dispatcher and the
  // fail-safe orchestration. Pinned here because a caller that wires a
  // strategy needs the contracts, the closed diagnostics and the factories;
  // a missing one is a breaking change of the package surface.
  'ALLOWED_REVERSIBILITY',
  'AUTHORITY_PATTERN',
  'COMPRESSION_DIAGNOSTICS',
  'COMPRESSION_MODES',
  'CompressionContractError',
  'CONTENT_ID_PATTERN',
  'IDENTIFIER_PATTERN',
  'MAX_PROTECTED_HITS',
  'PROTECTED_RULE_TOKENS',
  'REVERSIBILITY_ALIASES',
  'RULE_TOKEN_PATTERN',
  'STORE_REF_TOKEN_PREFIX',
  'STRATEGY_ID_PATTERN',
  'TOOL_HINTS',
  'byteLengthOf',
  'bytesEqual',
  'compressionDiagnostic',
  'countStoreRefTokens',
  'formatStoreRef',
  'normalizeByteThreshold',
  'normalizeConfidence',
  'normalizeReversibility',
  'validateStoreRef',
  'createCompressorRegistry',
  'validateStrategy',
  'DEFAULT_MIN_CONFIDENCE',
  'createDispatcher',
  'DEFAULT_COMPRESSION_POLICY',
  'PROTECTED_ROLES',
  'createCompressionCore',
  'validateCompressionPolicy',

  // TK-07, compressor set A: the three strategies, their frozen ids and
  // markers, the set factory and the L inverse. The internal line-classification
  // helpers stay private: no caller outside the strategies uses them, and a
  // published helper is a compatibility promise the ticket did not ask for.
  'DIFF_OMISSION_MARKER',
  'DIFF_STRATEGY_ID',
  'DIFF_SUMMARY_MARKER',
  'JSON_ARRAY_STRATEGY_ID',
  'LOG_OMISSION_MARKER',
  'LOG_STRATEGY_ID',
  'LOG_SUMMARY_MARKER',
  'MAX_STRATEGY_INPUT',
  'createCompressorSetA',
  'createDiffStrategy',
  'createJsonArrayStrategy',
  'createLogBuildStrategy',
  'decodeJsonArray',

  // TK-10, compressor set B: search result, tabular/config, dense lines.
  'DENSE_LINE_OMISSION_MARKER',
  'DENSE_LINE_STRATEGY_ID',
  'DENSE_LINE_SUMMARY_MARKER',
  'SEARCH_ELISION_MARKER',
  'SEARCH_STRATEGY_ID',
  'SEARCH_SUMMARY_MARKER',
  'TABULAR_STRATEGY_ID',
  'TABULAR_SUMMARY_MARKER',
  'cellValue',
  'createCompressorSetB',
  'createDenseLineStrategy',
  'createSearchStrategy',
  'createTabularConfigStrategy',
  'isSearchMatchLine',
  'parseSearchMatch',
  'splitDelimitedRow',
  'canonicalDirectoryPath',
  'isCaseInsensitivePlatform',
  'isExistingDirectory',
  'sameDirectory',
  'validateIsolatedStoreDirectory',
  // The per-user locations of the three supported platforms. The store and
  // the configuration have to resolve the home directory by the same rule,
  // and an isolated run has to be able to redirect every per-user location
  // of a platform into a directory of its own (TK-14/R22).
  'SUPPORTED_PLATFORMS',
  'HOME_VARIABLE',
  'pathFlavour',
  'readEnvironmentValue',
  'resolveUserHome',
  'perUserRelativeDirectories',
  // TK-14/R29: the MCO-V1 selection — chunking, salience, the deterministic
  // selection and the slice resolution. The adapter needs them; the
  // offline comparison needs them; nothing else may grow here.
  'V1_FRAME_MARKER',
  'V1_FRAME_VERSION',
  'V1_EXCERPT_BUDGET_BYTES',
  'V1_MAX_EXCERPT_BYTES',
  'V1_CHUNK_MAX_BYTES',
  'V1_CHUNK_TARGET_BYTES',
  'V1_MIN_TABLE_ROWS',
  'V1_MIN_COLUMN_VALUES',
  'V1_FENCE_MULTIPLIER',
  'V1_STOP_WORDS',
  'buildIntent',
  'chunkBytes',
  'createV1Selection',
  'diagnosticSalience',
  'literalsOf',
  'numericOutlierSalience',
  'renderV1Footer',
  'renderV1Header',
  'resolveV1Slice',
  'routineClassOfLine',
  'salientLineFlags',
  'scoreChunks',
  'selectChunks',
  'splitByteLines',
  'termsOf',
  'referenceLengthOf',
  'toolInputStrings',
  'perUserDirectories',
  'isolatedUserEnvironment',
  'perUserEnvironmentVariables',
  'allPerUserEnvironmentVariables',
]);

test('@mco/core: the barrel exposes exactly the pinned store, redaction and integration surface', async () => {
  const namespace = await import('@mco/core');

  assert.deepEqual(
    Object.keys(namespace).sort(),
    [...EXPECTED_EXPORTS].sort(),
    'the public surface changed — a removed or renamed export is a breaking change',
  );

  // The factories are callable, not just present: a re-export that resolves
  // to `undefined` would satisfy a key check but break every caller.
  assert.equal(typeof namespace.createOriginalStore, 'function');
  assert.equal(typeof namespace.createRedactor, 'function');
  assert.equal(typeof namespace.createRedactedStore, 'function');
});

test('@mco/core: the package has no default export', async () => {
  const namespace = await import('@mco/core');
  assert.equal(
    namespace.default,
    undefined,
    'a default export is an interop trap for CommonJS consumers (spec §4.5)',
  );
  assert.ok(
    !('default' in namespace),
    'the default key must not exist at all, not merely be undefined',
  );
});

test('@mco/core: the barrel imports nothing outside the core package', () => {
  // A bare specifier (`node:…`) is a built-in, not a dependency; anything
  // else would be a package import and a runtime dependency (spec §4.2).
  const importSpecifiers = [...barrelSource.matchAll(/from\s+['"]([^'"]+)['"]/g)].map(
    (match) => match[1],
  );

  assert.ok(importSpecifiers.length > 0, 'the barrel must re-export from its internal modules');

  for (const specifier of importSpecifiers) {
    assert.ok(
      specifier.startsWith('./'),
      `the barrel must only import relative internal modules, found: ${specifier}`,
    );
    assert.ok(
      !specifier.includes('@mco/adapter'),
      `the core must not import an adapter package, found: ${specifier}`,
    );
    for (const forbidden of ['mco-adapter', 'mco-benchmarks', 'mco-config', '@mco/']) {
      assert.ok(
        !specifier.includes(forbidden),
        `the core must not import ${forbidden}, found: ${specifier}`,
      );
    }
  }
});

test('@mco/core: the barrel carries no host, provider or manifest knowledge', () => {
  // Spec §5.10: the core must not know about a host runtime, a wire
  // protocol, a gateway or a pricing model.
  //
  // The check runs on **code**, not on prose: the JSDoc is allowed to say
  // "compression" or to name the spec sections. A comment must not be able
  // to satisfy the rule, and an ordinary English word must not be able to
  // break it — so the comments are stripped and the remaining code is
  // scanned for whole identifiers.
  const codeOnly = barrelSource
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/^\s*\/\/.*$/gm, '');

  const forbiddenIdentifiers = [
    'omp',
    'ExtensionAPI',
    'registerTool',
    'manifest',
    'X-Manifest-',
    'cache_control',
    'anthropic',
    'openai',
    'gemini',
    'pi-agent',
  ];

  for (const identifier of forbiddenIdentifiers) {
    const pattern = new RegExp(`\\b${identifier.replace(/[-]/g, '\\-')}\\b`, 'i');
    assert.ok(
      !pattern.test(codeOnly),
      `the barrel code must not mention "${identifier}" (spec §5.10)`,
    );
  }
});

test('@mco/core: format contract is ESM-only with a dependency-free manifest', () => {
  assert.equal(manifest.name, '@mco/core');
  assert.equal(manifest.type, 'module');
  assert.equal(manifest.dependencies, undefined, 'core has zero runtime dependencies');
  assert.equal(manifest.engines, undefined, 'no engines field in mco-core');
  assert.equal(manifest.exports['.'], './src/index.js');
  assert.equal(manifest.main, undefined, 'ESM-only: no CommonJS entry point');
});
