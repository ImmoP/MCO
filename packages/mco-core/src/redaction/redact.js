/**
 * Replacement logic for the secret-redaction module.
 *
 * The marker is stable and deterministic and never contains the secret
 * value: `[REDACTED:<pattern-name>]`.
 *
 * Grenzen der Erkennungsfähigkeit
 * ------------------------------
 *
 * Diese Heuristik erkennt Secret-Werte anhand einer begrenzten Mustermenge.
 * Sie ist eine Schadensbegrenzung, **keine Sicherheitsgarantie**. Aus der
 * Heuristik allein folgt ausdrücklich keine Aussage darüber, dass ein Text
 * frei von Secrets ist.
 *
 * Bekannte Grenzen:
 *
 * 1. **Obfuskierte oder umbrochene Secrets.** Werden ein Token um Zeilenumbrüche
 *    getrennt, in Base64/ROT/Unicode-Escape verpackt, in Hex zerlegt, mit
 *    homoglyphen oder Null-Bytes versehen oder absichtlich mit harmlosen
 *    Zeichen vermischt, erkennt die Heuristik den Wert in der Regel nicht.
 *    Ebenso erkennt sie keinen Wert, der auf mehrere unabhängige Felder
 *    aufgeteilt wurde (z. B. „erste Hälfte“ + „zweite Hälfte“).
 * 2. **Verschachtelte Formate.** Die Erkennung arbeitet auf dem rohen Text und
 *    kennt keine Dateiformate. In JSON/YAML/XML eingebettete Werte werden
 *    dann erkannt, wenn der umgebende Text auf die Muster passt; zusätzlich
 *    kodierte, komprimierte oder verschachtelte Container (z. B. ein Base64-
 *    Blob, der wiederum JSON enthält) bleiben unerkannt. Verschachtelte
 *    Strukturvarianten desselben Geheimnisses an mehreren Stellen werden
 *    einzeln redigiert, aber nicht miteinander korreliert.
 * 3. **Unbekannte Formate.** Proprietäre, herstellerspezifische oder
 *    selbstdefinierte Credential-Formate, für die es kein Muster in diesem
 *    Katalog gibt, werden nicht erkannt. Das gilt auch für Werte, die
 *    unterhalb der Mindestlängen-Schwellen liegen.
 *
 * Weitere bewusste Grenzen: Die Muster sind auf ASCII-Zeichen und auf
 * Values mit mindestens vier sichtbaren Zeichen ausgelegt. Sehr kurze oder
 * leere Geheimnisse, Werte mit ausschließlich ungewöhnlichen
 * Unicode-Zeichen sowie Werte ohne erkennbaren Kontext werden nicht
 * redigiert.
 *
 * Da die Erkennung erweiterbar ist, können zusätzliche Muster über
 * `createRedactor({ extraPatterns })` oder `composePatterns(...)` ergänzt
 * werden. Auch mit erweiterten Mustern bleibt die Grenze bestehen: Eine
 * vollständige Abdeckung unbekannter Formate ist nicht erreichbar.
 */

import { DEFAULT_PATTERNS, SENSITIVE_NAMES } from './patterns.js';
import { buildPatternList, buildStrictPatternList, detectMatches } from './detect.js';
import { RedactionPatternError } from './errors.js';
import { hasUnterminatedPemPrivateKey } from './pem-scanner.js';
import {
  MAX_JSON_STRUCTURE_LENGTH,
  planJsonReplacement,
  scanJsonStructure,
} from './json-structure.js';

/**
 * Ceiling for the post-redaction re-parse. A result larger than this is not
 * re-parsed at all; the verification then reports "undecided" and the caller
 * fails closed (see `isJsonDocumentUnbounded`). The bound exists so a hostile 8 MiB
 * document cannot turn one write into an unbounded parse.
 */
const MAX_JSON_VERIFY_LENGTH = 8 * 1024 * 1024;

/**
 * The stable replacement marker prefix. The marker never contains the
 * secret value.
 */
export const REDACTION_MARKER_PREFIX = '[REDACTED:';
export const REDACTION_MARKER_SUFFIX = ']';

/**
 * Contract of a redaction result on **valid JSON input**.
 *
 * `jsonValidity` states what the caller may rely on:
 *
 * - `not-json` — the input is not a single JSON document (prose, a log line,
 *   malformed JSON, or over the scanner's budget). The raw-text contract
 *   applies: secret bytes are removed, but no structural promise is made.
 * - `preserved` — the input parsed as JSON and the output still parses. Every
 *   non-sensitive byte outside the replaced spans is unchanged, including key
 *   order, escape spelling and number formatting. The document is never
 *   re-serialised.
 * - `refused` — the input was unsafe to return: either valid JSON
 *   required an inexpressible rewrite, or it contains an unterminated
 *   private-key PEM marker. `text` is then **empty**: callers must treat
 *   the content as unpersistable, not as "nothing to redact". The store
 *   raises a typed `RedactionContentError` instead of writing.
 *
 * The one deliberate type change in `preserved`: a sensitive member's value of
 * any JSON type becomes a JSON **string** holding the marker, because a marker
 * is not a valid number, boolean, `null`, array or object. No other byte of the
 * document changes.
 *
 * @typedef {object} RedactionResult
 * @property {string} text The redacted text (byte-identical to the input
 *   when nothing was redacted; empty when `jsonValidity` is `refused`).
 * @property {number} redactionCount Number of replaced values.
 * @property {boolean} redacted Whether at least one value was replaced.
 * @property {string[]} patternIds Ids of the patterns that matched, in
 *   stable order (first occurrence).
 * @property {'not-json' | 'preserved' | 'refused'} jsonValidity
 * @property {boolean} jsonRepaired `true` when at least one replacement span
 *   was widened to a whole JSON value or token to keep the document valid.
 */

/**
 * Builds the stable marker for a pattern name.
 *
 * @param {string} name
 * @returns {string}
 */
export function buildMarker(name) {
  const safeName = String(name).replace(/[^A-Za-z0-9_-]/g, '-');
  return `${REDACTION_MARKER_PREFIX}${safeName}${REDACTION_MARKER_SUFFIX}`;
}

/**
 * Composes custom patterns with the default catalogue.
 *
 * @param {Array<object>} extraPatterns
 * @param {Array<object>} [basePatterns]
 * @returns {Array<object>}
 */
export function composePatterns(extraPatterns = [], basePatterns = DEFAULT_PATTERNS) {
  return buildPatternList(extraPatterns, basePatterns);
}

/**
 * Creates a reusable redactor.
 *
 * @param {object} [options]
 * @param {Array<object>} [options.extraPatterns] Additional patterns.
 * @param {Array<object>} [options.patterns] Replacement list for the default
 *   catalogue (defaults to the built-in catalogue).
 * @param {string} [options.markerPrefix]
 * @param {string} [options.markerSuffix]
 * @param {boolean} [options.strict] Fail fast at construction when a pattern
 *   cannot be normalised and compiled (`RedactionPatternError`). The
 *   production factory (`createRedactedStore`) always passes `true`; the
 *   default stays lenient so existing callers keep their documented behaviour
 *   (review finding F5).
 * @returns {{ redact: (input: unknown) => RedactionResult, patterns: Array<object> }}
 * @throws {import('./errors.js').RedactionPatternError} in strict mode
 */
export function createRedactor(options = {}) {
  const settings = options && typeof options === 'object' ? options : {};
  const basePatterns = Array.isArray(settings.patterns) ? settings.patterns : DEFAULT_PATTERNS;
  const extraPatterns = Array.isArray(settings.extraPatterns) ? settings.extraPatterns : [];
  // An explicitly supplied non-array is a configuration error in strict mode:
  // silently treating it as "no extra patterns" would disable the caller's
  // intent.
  if (settings.strict === true) {
    if (settings.patterns !== undefined && !Array.isArray(settings.patterns)) {
      throw new RedactionPatternError(0);
    }
    if (settings.extraPatterns !== undefined && !Array.isArray(settings.extraPatterns)) {
      throw new RedactionPatternError(basePatterns.length);
    }
  }
  const patterns = settings.strict === true
    ? buildStrictPatternList(extraPatterns, basePatterns)
    : buildPatternList(extraPatterns, basePatterns);
  const markerPrefix = typeof settings.markerPrefix === 'string' ? settings.markerPrefix : REDACTION_MARKER_PREFIX;
  const markerSuffix = typeof settings.markerSuffix === 'string' ? settings.markerSuffix : REDACTION_MARKER_SUFFIX;
  return {
    patterns,
    redact(input) {
      return redactText(input, patterns, { markerPrefix, markerSuffix });
    },
  };
}

/**
 * Whether the text is one JSON document and nothing else.
 *
 * `JSON.parse` accepts surrounding whitespace only; "JSON embedded in prose"
 * is explicitly not a document, so the raw-text contract applies there.
 *
 * @param {string} text
 * @returns {boolean}
 */
function isJsonDocument(text) {
  if (text.length === 0 || text.length > MAX_JSON_STRUCTURE_LENGTH) return false;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether the text is one JSON document, **without** the scanner's analysis
 * budget.
 *
 * The bounded scanner in `json-structure.js` answers `ok:false` for malformed
 * input, prose *and* anything over its length/depth/node budget. This predicate
 * deliberately ignores that budget: it asks only whether the contract's
 * precondition held, never whether the document could be analysed.
 *
 * `undefined` means "not decided" — larger than the verification ceiling, so
 * re-parsing it could itself become the unbounded work the budget exists to
 * prevent. The caller must then fail closed instead of assuming the text is
 * fine.
 *
 * @param {string} text
 * @returns {boolean | undefined}
 */
function isJsonDocumentUnbounded(text) {
  if (text.length === 0) return false;
  if (text.length > MAX_JSON_VERIFY_LENGTH) return undefined;
  try {
    JSON.parse(text);
    return true;
  } catch {
    return false;
  }
}

/**
 * Whether a **decoded** JSON member name is one of the sensitive field names.
 *
 * Reuses the same catalogue, separators and minimum-length rule as the
 * structured-pair regex, so the structural planner and the detector agree on
 * what "sensitive" means. Matching is case-insensitive and treats `-`/`_` as
 * the same field separator, exactly like `buildSensitiveNamePattern`.
 *
 * @param {string} name
 * @returns {boolean}
 */
const SENSITIVE_NAME_SET = new Set(
  SENSITIVE_NAMES
    .filter((name) => typeof name === 'string' && name.length >= 3)
    .flatMap((name) => [name.toLowerCase(), name.toLowerCase().replace(/-/g, '_')]),
);

function isSensitiveKey(name) {
  if (typeof name !== 'string') return false;
  const normalized = name.toLowerCase();
  return SENSITIVE_NAME_SET.has(normalized)
    || SENSITIVE_NAME_SET.has(normalized.replace(/-/g, '_'));
}

/**
 * Redacts secrets in the given text.
 *
 * The function never throws: malformed input yields a safe result whose
 * `text` is the stringified input and whose count is `0`.
 *
 * On a valid JSON document the structural contract applies: replacements are
 * widened to whole JSON values where necessary and the result is re-parsed
 * before it is returned. If that check fails, the result is a typed refusal
 * (`jsonValidity: 'refused'`, empty `text`) rather than invalid JSON.
 *
 * @param {unknown} input
 * @param {Array<object>} [patterns]
 * @param {object} [options]
 * @param {string} [options.markerPrefix]
 * @param {string} [options.markerSuffix]
 * @returns {RedactionResult}
 */
export function redactText(input, patterns = DEFAULT_PATTERNS, options = {}) {
  const markerPrefix = typeof options?.markerPrefix === 'string' ? options.markerPrefix : REDACTION_MARKER_PREFIX;
  const markerSuffix = typeof options?.markerSuffix === 'string' ? options.markerSuffix : REDACTION_MARKER_SUFFIX;
  if (typeof input !== 'string') {
    return {
      text: typeof input === 'undefined' || input === null ? '' : String(input),
      redactionCount: 0,
      redacted: false,
      patternIds: [],
      jsonValidity: 'not-json',
      jsonRepaired: false,
    };
  }

  // An incomplete private-key PEM envelope cannot be made safe by redacting
  // its BEGIN marker: the unbounded remaining payload might contain key
  // material. Refuse the WHOLE output (including previews and byte writes).
  // This extends the existing typed-refusal contract to a non-JSON safety
  // case; the store already refuses jsonValidity:'refused' before persisting.
  if (hasUnterminatedPemPrivateKey(input)) {
    return {
      text: '',
      redactionCount: 1,
      redacted: true,
      patternIds: ['pem-unterminated'],
      jsonValidity: 'refused',
      jsonRepaired: false,
    };
  }

  let matches;
  try {
    matches = detectMatches(input, buildPatternList([], patterns));
  } catch {
    return {
      text: input,
      redactionCount: 0,
      redacted: false,
      patternIds: [],
      jsonValidity: 'not-json',
      jsonRepaired: false,
    };
  }

  if (matches.length === 0) {
    // Nothing to replace: return the input byte-identically and report honestly
    // whether it is a JSON document, so a caller can tell "clean JSON" from
    // "unparseable input that happened to match nothing".
    return {
      text: input,
      redactionCount: 0,
      redacted: false,
      patternIds: [],
      jsonValidity: isJsonDocument(input) ? 'preserved' : 'not-json',
      jsonRepaired: false,
    };
  }

  // Structural planning applies only to a single JSON document. Everything
  // else keeps the raw-text behaviour, which still removes the secret bytes.
  const structure = scanJsonStructure(input, { isSensitiveKey });
  const planned = structure.ok ? structure : null;
  // The scanner answers `ok:false` for malformed input, prose **and** for
  // anything over its length/depth/node budget. Those are different contracts:
  // malformed input was never promised valid JSON out, while a *valid* document
  // the scanner refused to analyse must not have its result presented as safe.
  const validJsonWithoutStructure = planned === null && isJsonDocumentUnbounded(input);

  let result = '';
  let cursor = 0;
  const patternIds = [];
  const seenIds = new Set();
  let jsonRepaired = false;
  // Set when a hit exists that no available span can express safely. Such a hit
  // must never be "redacted" by deleting part of the structure: the rest of the
  // container, including the credential, would stay behind. The whole result is
  // then a typed refusal.
  let unexpressible = false;

  for (const match of matches) {
    if (match.end <= match.start) continue;
    const span = planned === null
      ? { start: match.start, end: match.end, quoted: false }
      : planJsonReplacement(planned, match.start, match.end);

    // A structural hit is only safe once the scanner widened it to a whole JSON
    // value. `span.start/end` are the matched bytes when no widening happened,
    // so this asks exactly "did the planner recognise the container this hit
    // opens?". Without a scanner answer (`planned === null`) the question is
    // unanswerable — which is the case that used to emit the broken JSON.
    if (match.requiresStructure
      && (planned === null || (span.start === match.start && span.end === match.end))) {
      unexpressible = true;
      continue;
    }

    if (span.end <= cursor) continue;
    const from = Math.max(span.start, cursor);
    result += input.slice(cursor, from);
    const marker = `${markerPrefix}${match.name.replace(/[^A-Za-z0-9_-]/g, '-')}${markerSuffix}`;
    // A marker is only legal inside a JSON string. A widened span therefore
    // supplies its own quotes; a span that already sits inside a quoted string
    // keeps that string's quotes.
    result += span.quoted ? `"${marker}"` : marker;
    // "Repaired" means the result would not have been expressible with the raw
    // hit span: either the span was widened to a whole JSON value/token, or the
    // marker had to supply its own quotes because the hit was an unquoted atom.
    if (span.start !== match.start || span.end !== match.end || span.quoted) {
      jsonRepaired = true;
    }
    cursor = span.end;
    if (!seenIds.has(match.id)) {
      seenIds.add(match.id);
      patternIds.push(match.id);
    }
  }
  result += input.slice(cursor);

  let jsonValidity;
  if (unexpressible) {
    jsonValidity = 'refused';
  } else if (planned === null) {
    jsonValidity = 'not-json';
    // Valid JSON the scanner refused to analyse (size/depth/node budget). The
    // raw-text contract still removed the secret bytes, but `not-json` says
    // nothing about the output being usable. Verify it; if the result is not
    // provably valid JSON, refuse rather than hand back a document the contract
    // promised would parse (issue #49 acceptance item 4).
    if (validJsonWithoutStructure !== false && isJsonDocumentUnbounded(result) !== true) {
      jsonValidity = 'refused';
    }
  } else {
    jsonValidity = isJsonDocument(result) ? 'preserved' : 'refused';
  }

  if (jsonValidity === 'refused') {
    // No expressible safe replacement. Refuse with an empty text so no caller
    // can read this as "nothing to redact"; the secret bytes are absent from
    // the result entirely.
    return { text: '', redactionCount: matches.length, redacted: true, patternIds,
      jsonValidity, jsonRepaired };
  }

  return { text: result, redactionCount: matches.length, redacted: true, patternIds,
    jsonValidity, jsonRepaired };
}

/**
 * Convenience wrapper returning only the redacted text.
 *
 * @param {unknown} input
 * @param {Array<object>} [patterns]
 * @returns {string}
 */
export function redact(input, patterns = DEFAULT_PATTERNS) {
  return redactText(input, patterns).text;
}

