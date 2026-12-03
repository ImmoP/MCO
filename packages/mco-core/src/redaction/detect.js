/**
 * Detection logic for the secret-redaction module.
 *
 * Detection is deterministic: the pattern order is fixed, no timestamp, no
 * randomness, no locale-dependent comparison beyond ASCII-safe sorting, and
 * no Set/Map iteration order is observable in the result.
 *
 * **Two construction modes** (review finding F5):
 *
 * - `buildPatternList(extra, base)` is **lenient**: an unusable definition is
 *   skipped. This is the historical behaviour and stays available for callers
 *   that assemble a catalogue out of untrusted fragments (`redactText` with a
 *   caller-supplied list keeps working).
 * - `buildStrictPatternList(extra, base)` is **fail-fast**: any definition
 *   that cannot be normalised *and compiled* throws `RedactionPatternError`.
 *   It is what the production redactor (`createRedactor({ strict: true })`,
 *   which is what `createRedactedStore` wires) uses, so a malformed pattern
 *   can never silently disable a rule.
 *
 * **No dependency-map exemption is applied here (Issue #44 decision).**
 * Phase 2 added an exemption for version-shaped values inside npm dependency
 * maps and Phase 2.1 removed it from every decision path. A valid JSON shape
 * with `name`, `version` and `dependencies` is a *structural* hint; it is not
 * evidence that a value is not a credential, and nothing at this seam can
 * distinguish a real `package.json` from an untrusted document that merely
 * looks like one. `"password": "12345678"` is a realistic weak password and a
 * syntactically valid version reference, so the exemption would have removed a
 * real detection. The false positive on `"cookie": "^0.7.1"` is therefore
 * **retained on purpose**: it fails closed.
 *
 * `json-dependency-context.js` still exists, but only as an *analysis* helper
 * for diagnostics (counting how much of a corpus is affected). It is not
 * imported by this module and it cannot change a detection verdict; a test
 * pins that separation.
 */

import { DEFAULT_PATTERNS } from './patterns.js';
import { RedactionPatternError } from './errors.js';
import { hasUnterminatedPemPrivateKey } from './pem-scanner.js';

/**
 * @typedef {object} RedactionPattern
 * @property {string} id Stable identifier of the pattern.
 * @property {string} name Stable short name used inside the marker.
 * @property {string|RegExp} pattern Regular expression source or instance.
 * @property {string} [flags] Regular-expression flags (default `g`).
 * @property {number} [group] Capture group whose value is replaced.
 * @property {(text: string) => Iterable<{ start: number, end: number }>} [scanner]
 *   Finds the spans instead of `pattern`, for a rule whose language has no
 *   linear regular expression (H-4). **Authoritative**: a scanner-backed rule
 *   never executes its `pattern` source, so the documented expression cannot
 *   reintroduce the super-linear behaviour it was replaced for. A scanner
 *   expresses whole-span rules only (`group: 0`), which is enforced where the
 *   list is normalised.
 * @property {boolean} [requiresStructure] The captured span is a JSON

/**
 * @typedef {object} DetectionMatch
 * @property {string} id Pattern id.
 * @property {string} name Pattern name.
 * @property {number} start Start offset in the (UTF-16 code unit) input.
 * @property {number} end End offset in the (UTF-16 code unit) input.
 * @property {boolean} requiresStructure See `RedactionPattern`.
 */

/**
 * Normalises one pattern definition into a stable internal shape.
 * Invalid definitions are skipped instead of throwing.
 *
 * @param {unknown} pattern
 * @returns {RedactionPattern | null}
 */
export function normalizePattern(pattern) {
  if (!pattern || typeof pattern !== 'object') {
    return null;
  }

  const id = typeof pattern.id === 'string' && pattern.id.length > 0 ? pattern.id : null;
  const name = typeof pattern.name === 'string' && pattern.name.length > 0 ? pattern.name : id;
  if (!id || !name) {
    return null;
  }

  const source = pattern.pattern;
  if (typeof source !== 'string' && !(source instanceof RegExp)) {
    return null;
  }

  const flags = typeof pattern.flags === 'string' ? pattern.flags : 'g';
  // A scanner yields whole spans, so it can only express a `group: 0` rule. A
  // non-zero group with a scanner is a contradiction: honouring the scanner
  // would silently replace the wrong bytes, so the definition is unusable.
  const requestedGroup = pattern.group;
  const group = Number.isInteger(requestedGroup) && requestedGroup >= 0 ? requestedGroup : 0;
  const requiresStructure = pattern.requiresStructure === true;
  // A non-function value is not a scanner: it is ignored rather than trusted,
  // and the regex source stays in charge — a malformed hook must never be able
  // to widen or narrow a detection.
  const scanner = typeof pattern.scanner === 'function' ? pattern.scanner : null;
  if (scanner !== null && group !== 0) {
    return null;
  }

  return { id, name, pattern: source, flags, group, requiresStructure, scanner };
}

/**
 * Builds a stable, ordered pattern list.
 *
 * @param {RedactionPattern[]} [extraPatterns]
 * @param {RedactionPattern[]} [basePatterns]
 * @returns {RedactionPattern[]}
 */
export function buildPatternList(extraPatterns = [], basePatterns = DEFAULT_PATTERNS) {
  const candidates = [];
  if (Array.isArray(basePatterns)) {
    candidates.push(...basePatterns);
  }
  if (Array.isArray(extraPatterns)) {
    candidates.push(...extraPatterns);
  }

  const seen = new Set();
  const result = [];
  for (const candidate of candidates) {
    const normalized = normalizePattern(candidate);
    if (!normalized) {
      continue;
    }
    const key = `${normalized.id}${normalized.name}${String(normalized.pattern)}${normalized.flags}${normalized.group}`;
    if (seen.has(key)) {
      continue;
    }
    seen.add(key);
    result.push(normalized);
  }
  return result;
}

/**
 * Builds a stable, ordered pattern list and **fails fast** on an unusable
 * definition (review finding F5).
 *
 * In strict mode the caller has declared that the catalogue is trustworthy
 * configuration, so anything that cannot be normalised and compiled is a
 * configuration error, not something to skip. Skipping would silently remove a
 * rule — the exact class of failure that makes a redactor look like it works
 * while it does not.
 *
 * The error carries the **index** of the offending entry only: a pattern
 * source may itself contain a secret.
 *
 * @param {RedactionPattern[]} [extraPatterns]
 * @param {RedactionPattern[]} [basePatterns]
 * @returns {RedactionPattern[]}
 * @throws {import('./errors.js').RedactionPatternError}
 */
export function buildStrictPatternList(extraPatterns = [], basePatterns = DEFAULT_PATTERNS) {
  const candidates = [];
  if (!Array.isArray(basePatterns)) throw new RedactionPatternError(0);
  if (!Array.isArray(extraPatterns)) throw new RedactionPatternError(basePatterns.length);
  candidates.push(...basePatterns);
  candidates.push(...extraPatterns);

  const seen = new Set();
  const result = [];
  for (let index = 0; index < candidates.length; index += 1) {
    const normalized = normalizePattern(candidates[index]);
    if (!normalized) throw new RedactionPatternError(index);
    // A pattern that normalises but does not compile would be dropped later
    // by `detectMatches` — in strict mode that is an error now, not silence.
    if (!compilePattern(normalized)) throw new RedactionPatternError(index);
    const key = `${normalized.id}${normalized.name}${String(normalized.pattern)}${normalized.flags}${normalized.group}`;
    if (seen.has(key)) continue;
    seen.add(key);
    result.push(normalized);
  }
  if (result.length === 0) throw new RedactionPatternError(0);
  return result;
}

/**
 * Compiles a normalised pattern into a RegExp with the `g` flag guaranteed.
 *
 * @param {RedactionPattern} pattern
 * @returns {RegExp | null}
 */
export function compilePattern(pattern) {
  try {
    const source = pattern.pattern instanceof RegExp ? pattern.pattern.source : pattern.pattern;
    const flags = pattern.pattern instanceof RegExp
      ? pattern.flags.replace(/[gy]/g, '') + 'g'
      : pattern.flags.includes('g') ? pattern.flags : pattern.flags + 'g';
    // Node >=22 supports RegExp indices (/d). Use exact capture spans:
    // indexOf(captured) can select a same-valued key earlier in the match,
    // redacting the key while accidentally persisting the credential value.
    return new RegExp(source, flags.includes('d') ? flags : flags + 'd');
  } catch {
    return null;
  }
}

/**
 * Finds all matches of the given patterns in the text.
 *
 * The returned list is ordered by start offset. When two patterns match the
 * same value, the one with the larger surrounding context wins (a
 * structured `name: value` pair therefore beats a bare value shape such as
 * `sk-…`). Ties are broken by the stable pattern name. The result is
 * therefore independent of the input's line endings and of any hash-map
 * iteration order.
 *
 * A **scanner-backed** rule contributes the spans its scanner yields, and its
 * `pattern` source is never compiled: the scanner is the authority on that
 * rule's spans (H-4). A scanner error is not swallowed here — skipping the rule
 * would look like "nothing found", the one answer a guard must never invent.
 * Callers that cannot fail closed catch it: `redactText` keeps its documented
 * never-throws contract, and the compression guard turns it into a `PROTECTED`
 * bypass.
 *
 * @param {string} text
 * @param {RedactionPattern[]} patterns
 * @returns {DetectionMatch[]}
 */
export function detectMatches(text, patterns) {
  if (typeof text !== 'string' || text.length === 0) {
    return [];
  }
  if (!Array.isArray(patterns) || patterns.length === 0) {
    return [];
  }

  const candidates = [];

  for (const pattern of patterns) {
    if (typeof pattern.scanner === 'function') {
      // A scanner yields whole spans, so it can only express a `group: 0`
      // rule. This is re-checked here because `detectMatches` also accepts a
      // raw catalogue; `normalizePattern` refuses the same contradiction.
      if (Number.isInteger(pattern.group) && pattern.group !== 0) continue;
      let count = 0;
      for (const span of pattern.scanner(text)) {
        count += 1;
        if (count > 100000) break;
        const start = span.start;
        const end = span.end;
        // A scanner is untrusted in the same sense a pattern source is: a span
        // that is not a forward, non-empty range inside the text is ignored
        // instead of being allowed to corrupt a replacement offset.
        if (!Number.isInteger(start) || !Number.isInteger(end)) continue;
        if (start < 0 || end <= start || end > text.length) continue;
        candidates.push({
          id: pattern.id,
          name: pattern.name,
          start,
          end,
          span: end - start,
          requiresStructure: pattern.requiresStructure === true,
        });
      }
      continue;
    }

    const regex = compilePattern(pattern);
    if (!regex) {
      continue;
    }
    regex.lastIndex = 0;
    let match;
    let guard = 0;
    while ((match = regex.exec(text)) !== null) {
      guard += 1;
      if (guard > 100000) {
        break;
      }
      const group = Math.min(pattern.group, match.length - 1);
      const captured = match[group];
      if (captured === undefined || captured.length === 0) {
        if (match[0].length === 0) {
          regex.lastIndex += 1;
        }
        continue;
      }
      // Never find a capture by searching its text inside the full match.
      // The same bytes can occur in both the key and the value.
      const [start, end] = match.indices[group];
      candidates.push({
        id: pattern.id,
        name: pattern.name,
        start,
        end,
        span: match[0].length,
        requiresStructure: pattern.requiresStructure === true,
      });
      if (match[0].length === 0) {
        regex.lastIndex += 1;
      }
    }
  }

  candidates.sort(
    (a, b) =>
      a.start - b.start ||
      b.span - a.span ||
      a.end - b.end ||
      // Codepoint comparison, not `localeCompare`: the ordering must not
      // depend on the host locale (spec §5.2 rule 1).
      (a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  );

  const accepted = [];
  let cursor = -1;
  for (const candidate of candidates) {
    if (candidate.start < cursor) {
      continue;
    }
    accepted.push(candidate);
    cursor = candidate.end;
  }

  return accepted;
}

/**
 * Detects whether the text contains at least one redaction candidate.
 *
 * There is no exemption parameter (Issue #44 decision): this predicate gates
 * the compressor, so a version-shaped password must be treated exactly like any
 * other candidate. See the module header.
 *
 * @param {string} text
 * @param {RedactionPattern[]} [patterns]
 * @returns {boolean}
 */
export function containsSecret(text, patterns = DEFAULT_PATTERNS) {
  // An incomplete PEM key has no safe replacement span. Treat it as a
  // protected payload irrespective of custom pattern lists; the store also
  // refuses it instead of attempting partial redaction.
  if (hasUnterminatedPemPrivateKey(text)) return true;
  return detectMatches(text, buildPatternList([], patterns)).length > 0;
}

/**
 * The redaction marker as a span source.
 *
 * The marker is `[REDACTED:<pattern-name>]` with a name restricted to
 * `[A-Za-z0-9_-]` (`buildMarker`). The expression below therefore matches
 * **exactly** the markers this module produces — and nothing else, because the
 * character class excludes `]`, `:`, `[` and every other byte a caller could
 * not have produced by a real redaction.
 */
const REDACTION_MARKER_PATTERN = /\[REDACTED:[A-Za-z0-9_-]+\]/g;

/**
 * The spans of the redaction markers in a text.
 *
 * @param {string} text
 * @returns {Array<{ start: number, end: number }>}
 */
export function redactionMarkerSpans(text) {
  if (typeof text !== 'string' || text.length === 0) return [];
  const spans = [];
  REDACTION_MARKER_PATTERN.lastIndex = 0;
  let match;
  while ((match = REDACTION_MARKER_PATTERN.exec(text)) !== null) {
    spans.push({ start: match.index, end: match.index + match[0].length });
    if (match[0].length === 0) REDACTION_MARKER_PATTERN.lastIndex += 1;
  }
  return spans;
}

/**
 * The names a marker may carry and still be trusted.
 *
 * A marker is **not** a proof of provenance. The marker text lives in the
 * very payload the redactor is supposed to clean, and untrusted input can
 * put any byte sequence there. `buildMarker` writes the name of the pattern
 * that fired, so the set of names a *real* redaction can produce is exactly
 * the set of pattern names in the effective catalogue.
 *
 * A name outside that set is therefore a **forged** marker: something wrote
 * `[REDACTED:…]` itself. The forged marker may well enclose a live secret,
 * so it must not be discounted.
 *
 * @param {RedactionPattern[]} effective the effective catalogue
 * @returns {Set<string>} the sanitised names a trusted marker may carry
 */
function trustedMarkerNames(effective) {
  const names = new Set();
  for (const pattern of effective) {
    // The same sanitisation `buildMarker` applies, so the set is exactly the
    // set of markers the redactor can emit.
    names.add(String(pattern.name).replace(/[^A-Za-z0-9_-]/g, '-'));
  }
  return names;
}

/**
 * The name a marker carries, or `null` when the span is not a marker.
 *
 * @param {string} text
 * @param {number} start
 * @param {number} end
 * @returns {string | null}
 */
function markerName(text, start, end) {
  const raw = text.slice(start, end);
  const match = /^\[REDACTED:([A-Za-z0-9_-]+)\]$/.exec(raw);
  return match === null ? null : match[1];
}

/**
 * Whether the text carries a secret **outside** the redaction markers.
 *
 * **Why this exists.** A redaction marker can itself match a rule: the
 * structured-pair rule matches `<sensitive-name>: [REDACTED:…]`, because the
 * marker has the shape of a value. A pipeline that re-then-checks its own
 * output would therefore keep refusing the payload it had just cleaned, and
 * the raw secret would stay where it was. This predicate separates the two
 * questions:
 *
 * - `containsSecret(text)` — "is there a secret in here?" The **guard**
 *   question. Its answer is deliberately unchanged: a marker next to a
 *   sensitive name is still a hit, so a payload that merely *looks* redacted
 *   is refused.
 * - `containsSecretOutsideMarkers(text)` — "is there a secret that the
 *   redaction did **not** already remove?" The **pipeline** question. It
 *   answers about the redacted text, so the marker is not a secret and
 *   everything else still is.
 *
 * **What counts as "already removed".** A match is discounted only when it
 * is the marker **and nothing else**:
 *
 1. the match span must be **exactly** a marker span — the marker is the
    whole matched value. A match that merely *overlaps* a marker is not
    discounted: the structured-pair rule matches the whole
    `<name>: <value>` and its span runs past the marker whenever the value
    continues, so an overlap alone would hide a secret that follows the
 *    marker on the same pair.
 2. the marker's name must be one the **catalogue** can produce. A marker
    whose name is not a pattern name of the effective catalogue was written
    by somebody else — untrusted input can forge `[REDACTED:<secret>]`, and
    the forged marker must not launder the secret it encloses.
 *
 * Both conditions together mean: only a marker this redactor could have
 * produced, standing exactly where the secret was, is discounted. A secret
 * immediately before or after a marker does not overlap the marker's span
 * and is still detected; a secret **inside** a marker-shaped region is
 * detected, because the forged name is not a catalogue name.
 *
 * @param {string} text
 * @param {RedactionPattern[]} [patterns]
 * @returns {boolean}
 */
export function containsSecretOutsideMarkers(text, patterns = DEFAULT_PATTERNS) {
  if (typeof text !== 'string' || text.length === 0) return false;
  // An incomplete PEM key has no safe replacement span and no marker: it is
  // a secret outside any marker, exactly as for `containsSecret`.
  if (hasUnterminatedPemPrivateKey(text)) return true;
  const markers = redactionMarkerSpans(text);
  if (markers.length === 0) {
    // Without a marker there is nothing to discount: the answer is the
    // guard's answer.
    return containsSecret(text, patterns);
  }
  // The effective catalogue, built **once**: the trusted marker names and
  // the detection runs both need it, and it is the same list in both.
  const effective = buildPatternList([], patterns);
  const trusted = trustedMarkerNames(effective);
  const matches = detectMatches(text, effective);
  for (const match of matches) {
    // The marker must be the **whole** matched value.
    const exactMarker = markers.some(
      (marker) => marker.start === match.start && marker.end === match.end,
    );
    if (!exactMarker) return true;
    // And it must be a marker this catalogue could have produced.
    const name = markerName(text, match.start, match.end);
    if (name === null || !trusted.has(name)) return true;
  }
  return false;
}
