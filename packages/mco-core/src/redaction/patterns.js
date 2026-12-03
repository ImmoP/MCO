/**
 * Default pattern catalogue for the secret-redaction module.
 *
 * Every pattern is a plain object so that callers can extend the catalogue
 * without changing the core:
 *
 * - `id`: stable identifier (used for tracing, never for the marker value)
 * - `name`: stable pattern used in the replacement marker
 * - `pattern`: a regular expression source string (or a RegExp instance)
 * - `flags`: optional regular-expression flags (default: `g`)
 * - `group`: optional capture group whose value is replaced (default: `0`)
 * - `scanner`: optional `(text) => Iterable<{ start, end }>` that finds the
 *   spans instead of `pattern`, for a rule whose language has no linear regular
 *   expression (H-4). The scanner is authoritative: when it is present,
 *   `pattern` is documentation and is never executed.
 *
 * The catalogue is intentionally conservative: value shapes require a
 * minimum length or a recognisable prefix so that harmless prose and code
 * fragments survive byte-identically.
 */

import { scanPemPrivateKeys } from './pem-scanner.js';

/**
 * Sensitive field names. A structured pair is only redacted when the name
 * matches one of these names (case-insensitive).
 */
export const SENSITIVE_NAMES = Object.freeze([
  'authorization',
  'cookie',
  'set-cookie',
  'proxy-authorization',
  'x-api-key',
  'api-key',
  'apikey',
  'x-auth-token',
  'x-access-token',
  'x-session-token',
  'x-secret',
  'x-secret-key',
  'secret',
  'secret-key',
  'password',
  'passwd',
  'pwd',
  'token',
  'access-token',
  'refresh-token',
  'id-token',
  'private-key',
  'client-secret',
]);

/**
 * Builds the alternation of sensitive names.
 *
 * The alternatives are sorted deterministically (longest first, then
 * lexicographic) so that the generated regular expression is stable across
 * runs and platforms.
 *
 * @param {string[]} [names]
 * @returns {string}
 */
export function buildSensitiveNamePattern(names = SENSITIVE_NAMES) {
  const alternatives = [...new Set(names)]
    .filter((name) => typeof name === 'string' && name.length >= 3)
    .map((name) =>
      name
        .replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
        // `set-cookie` und `set_cookie` bezeichnen dasselbe Feld.
        .replace(/[-_]/g, '[-_]'),
    )
    .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));

  return alternatives.join('|');
}

/** Pattern: a bearer token in an Authorization header. */
export const BEARER_TOKEN_PATTERN = Object.freeze({
  id: 'bearer-token',
  name: 'bearer-token',
  pattern: '(?:\\bBearer\\s+)[A-Za-z0-9._~+/=-]{12,}',
  flags: 'gi',
  group: 0,
});

/** Pattern: `sk-`-style prefixed API keys. */
export const PREFIXED_API_KEY_PATTERN = Object.freeze({
  id: 'prefixed-api-key',
  name: 'prefixed-api-key',
  pattern: '\\bsk-[A-Za-z0-9_-]{16,}',
  flags: 'g',
  group: 0,
});

/** Pattern: AWS-style access key ids (`AKIA`/`ASIA` + 16 uppercase alnum). */
export const AWS_ACCESS_KEY_PATTERN = Object.freeze({
  id: 'aws-access-key-id',
  name: 'aws-access-key-id',
  pattern: '\\b(?:AKIA|ASIA)[0-9A-Z]{16}\\b',
  flags: 'g',
  group: 0,
});

/** Pattern: JSON Web Tokens. */
export const JWT_PATTERN = Object.freeze({
  id: 'jwt',
  name: 'jwt',
  pattern: '\\beyJ[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}\\.[A-Za-z0-9_-]{8,}',
  flags: 'g',
  group: 0,
});

/**
 * Pattern: PEM private-key blocks (GitHub/OpenSSH/Generic RSA/EC).
 *
 * The whole block is replaced, including the `BEGIN`/`END` envelope, so that
 * no part of the key material survives.
 *
 * **This rule is executed by a scanner, not by `pattern`.** The expression it
 * used to carry was quadratic without an `END` (TK-07 audit finding H-4: 24.8 s
 * at 1 MiB, 377 s at 4 MiB), and no rewrite with the same span semantics is
 * linear — see `pem-scanner.js`. `pattern` stays as the documented description
 * of the accepted language and as the definition strict mode still validates;
 * `detectMatches` consults `scanner` instead of compiling it. Calling
 * `compilePattern(PEM_PRIVATE_KEY_PATTERN)` directly is an explicit opt-in to
 * the documented expression, i.e. to the slow (and, without an `END`,
 * quadratic) matcher — no production path does that.
 */
export const PEM_PRIVATE_KEY_PATTERN = Object.freeze({
  id: 'pem-private-key',
  name: 'pem-private-key',
  pattern:
    '-----BEGIN(?:[A-Z0-9 ]+)?PRIVATE KEY-----[\\s\\S]*?-----END(?:[A-Z0-9 ]+)?PRIVATE KEY-----',
  flags: 'g',
  group: 0,
  // Linear, span-identical replacement for the expression above. Contract:
  // `(text) => Iterable<{ start, end }>`.
  scanner: scanPemPrivateKeys,
});

/** Pattern: GitHub personal-access / app tokens (`ghp_`, `gho_`, …). */
export const GITHUB_TOKEN_PATTERN = Object.freeze({
  id: 'github-token',
  name: 'github-token',
  pattern: '\\bgh[pousr]_[A-Za-z0-9]{16,}',
  flags: 'g',
  group: 0,
});

/** Pattern: GitLab personal-access tokens (`glpat-`). */
export const GITLAB_TOKEN_PATTERN = Object.freeze({
  id: 'gitlab-token',
  name: 'gitlab-token',
  pattern: '\\bglpat-[A-Za-z0-9_-]{16,}',
  flags: 'g',
  group: 0,
});

/**
 * Pattern: structured secret/value pairs.
 *
 * Covers `name: value`, `name = value`, `"name": "value"` and
 * `'name': 'value'`. Named groups: `name`, `nameQuote`, `sep`,
 * `valueQuote`, `value`, `valueQuoteEnd`. Only the value (group `value`)
 * is replaced.
 *
 * Two value shapes are supported:
 *
 * - an authentication scheme followed by credentials
 *   (`Basic dXNlcjpwYXNzd29yZA==`, `Bearer eyJ…`), and
 * - an opaque value of at least four visible characters.
 *
 * Obvious placeholders (`<value>`, `{token}`, `changeme`, `example`, …)
 * are deliberately **not** redacted: over-redaction destroys content the
 * agent needs.
 */
export const PLACEHOLDER_VALUES = Object.freeze([
  '<value>',
  '<your-value>',
  '<token>',
  '<secret>',
  '<password>',
  '{value}',
  '{token}',
  '{secret}',
  '{password}',
  '...',
  '***',
  'xxxx',
  'xxxxx',
  'xxxxxx',
  'xxxxxxx',
  'xxxxxxxx',
  'redacted',
  'removed',
  'masked',
  'hidden',
  'changeme',
  'change-me',
  'replace-me',
  'replaceme',
  'example',
  'example-value',
  'placeholder',
  'dummy',
  'dummy-value',
  'none',
  'null',
  'undefined',
  'todo',
]);

/**
 * Builds the regular expression for one structured-pair pattern.
 *
 * @param {string[]} [names]
 * @returns {string}
 */
export function buildStructuredPairPattern(names = SENSITIVE_NAMES) {
  const alternatives = buildSensitiveNamePattern(names);
  const placeholders = [...PLACEHOLDER_VALUES]
    .map((value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .sort((a, b) => b.length - a.length || (a < b ? -1 : a > b ? 1 : 0));
  const placeholderAlternatives = placeholders.join('|');
  return (
    '(?<name>\\b(?:' +
    alternatives +
    ')\\b)(?<nameQuote>["\']?)\\s*(?<sep>[:=])\\s*(?<valueQuote>["\']?)' +
    '(?<value>(?!(?:' +
    placeholderAlternatives +
    ')(?=["\'\\s,;"\\r\\n]|$))(?:(?:Basic|Bearer|Token|Digest|Negotiate)\\s+[A-Za-z0-9._~+/=-]{8,}|[^\\s,;"\'\\r\\n]{4,}))' +
    '(?<valueQuoteEnd>["\']?)'
  );
}

/**
 * Pattern: a JSON member whose name is sensitive and whose value is a
 * container (`{…}` or `[…]`), spelled **literally** (SEC #49).
 *
 * Why a separate rule, and why it captures one byte:
 *
 * - `buildStructuredPairPattern` cannot express this value shape. Its opaque
 *   branch stops at `"` and `,`, so `"password":{"nested":"…"}` and
 *   `"password":[1,2,3]` were invisible to the detector while the *escaped*
 *   spelling was covered. Detection and protection must not depend on how the
 *   name is spelled.
 * - The capture is the opening delimiter only, exactly like the escaped
 *   container branch. Deciding where the container ends is JSON parsing, and
 *   that already has one owner: the bounded scanner in `json-structure.js`.
 *   A second interpretation here could disagree with it.
 *
 * `requiresStructure` states the consequence: this hit is only safe once the
 * structural planner has widened it to the whole value. Where no structural
 * answer exists (prose, malformed JSON, over the size/depth/node budget) the
 * redactor **refuses** instead of deleting a lone `{` and leaving the
 * container body, secret included, in place.
 *
 * Literal names only: an escaped spelling cannot match this alternation, so
 * the existing `escaped-json-secret-name*` rules keep their exact spans,
 * markers and ordering.
 *
 * @param {string[]} [names]
 * @returns {string}
 */
function buildJsonContainerPairPattern(names = SENSITIVE_NAMES) {
  return (
    '"(?<name>(?:' + buildSensitiveNamePattern(names) + '))"\\s*:\\s*(?<value>[\\[{])'
  );
}

/**
 * A raw-text compatibility rule for JSON keys whose *name* contains \uXXXX
 * escapes (e.g. "pass\u0077ord"). The ordinary structured-pair regex sees
 * no literal "password" token and can miss a real credential.
 *
 * This stays inside the default strict pattern catalogue: no dependency-map
 * exemption, no JSON.parse trust assumption, no conditional store bypass.
 *
 * Three forms are necessary because the replacement span must contain the
 * specific JSON VALUE, not the key or its quotes:
 *  - quoted JSON string (including backslash-escaped characters)
 *  - container opener (`{`/`[`): only the scanner can say where it ends
 *  - unquoted JSON atom (numbers, boolean and null)
 *
 * A Unicode escape is mandatory in the name, avoiding any changes to the
 * original literal-name structured-secret-pair's match ordering.
 * In ambiguous/malformed documents, matching an escaped name is deliberate
 * fail-closed over-redaction, not evidence that the source is trustworthy.
 */
function buildEscapedJsonPairPattern(form) {
  const names = SENSITIVE_NAMES.map((name) =>
    [...name].map((character) => {
      // The fixed catalogue contains only ASCII letters and hyphens;
      // the normal matcher also treats hyphen and underscore as aliases.
      const literal = character === '-' ? '[-_]' : character;
      const variants = character === '-'
        ? ['-', '_']
        : [character.toLowerCase(), character.toUpperCase()];
      const encoded = [...new Set(variants)].map(
        (value) => '\\\\u' + value.codePointAt(0).toString(16).padStart(4, '0'),
      );
      return '(?:' + [literal, ...encoded].join('|') + ')';
    }).join(''),
  ).join('|');
  const prefix =
    '"(?<name>(?=[^"\\r\\n]*\\\\u[0-9a-f]{4}[^"\\r\\n]*")' +
    '(?:' + names + '))"\\s*:\\s*';
  if (form === 'quoted') {
    // Capture inside quotes and preserve JSON quoting in the redacted result.
    // An escaped quote is part of the value, not the end of the string.
    return prefix + '"(?<value>(?:\\\\(?:["\\\\/bfnrt]|u[0-9a-f]{4})|[^"\\\\\\r\\n])+)"';
  }
  if (form === 'container') {
    // The value behind the escaped name opens a container. Only the opening
    // delimiter is captured: the span is a single structural byte, so a
    // replacement can never claim to have inspected the container's contents.
    // The result is safe only once the bounded scanner has widened the span to
    // the whole value, which is why the catalogue marks this rule
    // `requiresStructure` and the redactor refuses when no structural answer
    // exists. Deleting a lone `{` would leave the container body — and the
    // secret inside it — in place.
    return prefix + '(?<value>[\\[{])';
  }
  // Scalar atoms (numbers, `true`, `false`, `null`). The whole atom is the
  // capture, so replacing it removes every byte of the value even without a
  // structural answer.
  return prefix + '(?<value>[^\\s,"{}\\[\\]]+)';
}

/**
 * The default catalogue. The structured-pair pattern is built from
 * `SENSITIVE_NAMES` and therefore stays in sync with it.
 */
export const DEFAULT_PATTERNS = Object.freeze([
  BEARER_TOKEN_PATTERN,
  PREFIXED_API_KEY_PATTERN,
  AWS_ACCESS_KEY_PATTERN,
  JWT_PATTERN,
  PEM_PRIVATE_KEY_PATTERN,
  GITHUB_TOKEN_PATTERN,
  GITLAB_TOKEN_PATTERN,
  Object.freeze({
    id: 'structured-secret-pair',
    name: 'structured-secret-pair',
    pattern: buildStructuredPairPattern(SENSITIVE_NAMES),
    flags: 'gi',
    group: 5,
  }),
  Object.freeze({
    // SEC #49: same policy and marker as the scalar rule above, different value
    // shape. `name` is shared on purpose so the user-visible marker and the
    // ordering tie-break stay one rule; `id` is distinct because the span is.
    id: 'json-secret-container-pair',
    name: 'structured-secret-pair',
    pattern: buildJsonContainerPairPattern(SENSITIVE_NAMES),
    flags: 'gi',
    group: 2,
    requiresStructure: true,
  }),
  Object.freeze({
    id: 'escaped-json-secret-name-quoted',
    name: 'escaped-json-secret-name',
    pattern: buildEscapedJsonPairPattern('quoted'),
    flags: 'gi',
    group: 2,
  }),
  Object.freeze({
    id: 'escaped-json-secret-name-container',
    name: 'escaped-json-secret-name',
    pattern: buildEscapedJsonPairPattern('container'),
    flags: 'gi',
    group: 2,
    requiresStructure: true,
  }),
  Object.freeze({
    id: 'escaped-json-secret-name-atom',
    name: 'escaped-json-secret-name',
    pattern: buildEscapedJsonPairPattern('atom'),
    flags: 'gi',
    group: 2,
  }),
]);

export default DEFAULT_PATTERNS;
