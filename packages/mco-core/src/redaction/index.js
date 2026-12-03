/**
 * Public surface of the secret-redaction module (`@mco/core` internals).
 *
 * The module redacts secret values from text before it is persisted or
 * previewed. Redaction is deterministic and irreversible: there is no API
 * in this module that returns a raw secret value.
 *
 * See `redact.js` for the documented section
 * „Grenzen der Erkennungsfähigkeit" (limits of detection capability).
 */

export {
  DEFAULT_PATTERNS,
  SENSITIVE_NAMES,
  PLACEHOLDER_VALUES,
  buildSensitiveNamePattern,
  BEARER_TOKEN_PATTERN,
  PREFIXED_API_KEY_PATTERN,
  AWS_ACCESS_KEY_PATTERN,
  JWT_PATTERN,
  PEM_PRIVATE_KEY_PATTERN,
  GITHUB_TOKEN_PATTERN,
  GITLAB_TOKEN_PATTERN,
  buildStructuredPairPattern,
} from './patterns.js';

export {
  buildPatternList,
  buildStrictPatternList,
  compilePattern,
  containsSecret,
  containsSecretOutsideMarkers,
  detectMatches,
  normalizePattern,
  redactionMarkerSpans,
} from './detect.js';

export {
  REDACTION_MARKER_PREFIX,
  REDACTION_MARKER_SUFFIX,
  buildMarker,
  composePatterns,
  createRedactor,
  redact,
  redactText,
} from './redact.js';

export {
  RedactionError,
  RedactionPatternError,
  RedactionContentError,
  MetaSecretError,
} from './errors.js';

export {
  decodeForRedaction,
  decodeLatin1,
  encodeLatin1,
} from './bytes.js';

export {
  createMetaSanitizer,
  redactBytesForStore,
  redactForStore,
  redactTextForStore,
  textContainsSecret,
} from './store-redaction.js';

export {
  DEFAULT_PREVIEW_LENGTH,
  PREVIEW_PLACEHOLDER,
  createSafePreview,
} from './preview.js';
