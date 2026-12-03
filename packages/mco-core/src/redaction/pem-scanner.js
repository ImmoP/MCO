/**
 * Linear scanner for PEM private-key blocks (TK-07 audit finding **H-4**).
 *
 * **Why this is not a regular expression.** The shipped rule was
 *
 * ```text
 * -----BEGIN(?:[A-Z0-9 ]+)?PRIVATE KEY-----[\s\S]*?-----END(?:[A-Z0-9 ]+)?PRIVATE KEY-----
 * ```
 *
 * Without a terminator the lazy `[\s\S]*?` runs to end-of-text from **every**
 * `BEGIN` offset, so cost is quadratic in the number of markers (measured on
 * the audit commit, Node 24.18.0/Windows: 94.5 ms at 64 KiB, 1 561.9 ms at
 * 256 KiB, 24 848.7 ms at 1 MiB, 377 357 ms at 4 MiB). That is a denial of
 * service on a guard path: the rule is the first entry of the catalogue and
 * runs twice per tool result.
 *
 * There is no regular expression with the same span semantics that is safe
 * here. The obvious rewrite — `(?:(?!-----BEGIN)[\s\S])*?` — is linear but
 * changes *which* spans match: it refuses to cross a second `BEGIN`, so a key
 * behind an unterminated marker is no longer found at all (measured by the
 * audit: 0 matches instead of 1). Its mirror image — a greedy `[\s\S]*` — is
 * still quadratic in the failing case. So the rule is executed by this
 * scanner, which is linear by construction, and its spans were differentially
 * fuzzed against the regex it replaces (`test/tk07-audit-h4-pem.test.mjs §B`).
 *
 * **Semantics, exactly as the regex behaved:**
 *
 * - A `BEGIN` marker is `-----BEGIN`, an optional label of `[A-Z0-9 ]+`, then
 *   `PRIVATE KEY-----`. The label is *not* required to be non-empty or to agree
 *   with the `END` label; requiring either would lose detections the catalogue
 *   has always made.
 * - A match starts at the **earliest** `BEGIN` offset whose following text
 *   reaches an `END`. Markers before the one that opens the block are therefore
 *   inside the span and are removed with it.
 * - A match ends after the **first** `END` marker after the `BEGIN`. Lazy
 *   matching takes the nearest terminator, never the last one.
 * - Matching resumes **after** the end of an accepted span, so spans never
 *   overlap and the order is ascending.
 * - An unterminated `BEGIN` is not a *complete redaction span*, so this
 *   scanner still does not yield it. The separate
 *   `hasUnterminatedPemPrivateKey` predicate triggers a strict bypass and
 *   persistence refusal instead of silently permitting a partial key.
 *
 * **Linearity.** `BEGIN` and `END` occurrences are disjoint (the marker's own
 * text contains no `-----BEGIN`/`-----END`), and a marker's label run stops at
 * the first character outside `[A-Z0-9 ]`, so label scans cannot overlap. The
 * two search cursors only move forward, and a failed terminator search ends the
 * scan — no later `BEGIN` can have an `END` after it either. Each character is
 * examined a constant number of times.
 *
 * **Totality.** The scanner never throws on any string, whatever its content:
 * it is a guard-path component, and a detector that throws is a guard that can
 * be bypassed. It allocates only the spans it returns.
 */

/** The literal that opens a PEM envelope. */
const BEGIN_MARKER = '-----BEGIN';
/** The literal that closes a PEM envelope. */
const END_MARKER = '-----END';
/**
 * The suffix a marker has to end with: the literal key words plus the closing
 * dashes. Checking it ending at the end of the label run compares the words and
 * the dashes in one `startsWith`, which is what keeps the label scan single
 * pass.
 */
const KEY_TAIL = 'PRIVATE KEY-----';

/**
 * End offset (exclusive) of a marker starting at `position`, or `-1`.
 *
 * Replicates `-----BEGIN(?:[A-Z0-9 ]+)?PRIVATE KEY-----` exactly. The label is
 * greedy in the regex, but back-tracking can only shorten it to a position
 * still inside the `[A-Z0-9 ]` run, where no dash can follow — so the only
 * position that can satisfy the rest of the marker is the end of the run.
 *
 * @param {string} text
 * @param {number} position
 * @param {string} prefix `BEGIN_MARKER` or `END_MARKER`
 * @returns {number} exclusive end offset, or `-1`
 */
function markerEnd(text, position, prefix) {
  if (!text.startsWith(prefix, position)) return -1;
  const labelStart = position + prefix.length;
  let cursor = labelStart;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    // [A-Z0-9 ]
    if ((code < 0x41 || code > 0x5a) && (code < 0x30 || code > 0x39) && code !== 0x20) break;
    cursor += 1;
  }
  // `cursor` is the first character that cannot be part of the label, so for a
  // real marker it is the first closing dash. The tail must end five characters
  // later — after the dashes — and must start no earlier than the label did.
  const tailStart = cursor + 5 - KEY_TAIL.length;
  if (tailStart < labelStart) return -1;
  if (!text.startsWith(KEY_TAIL, tailStart)) return -1;
  return cursor + 5;
}

/**
 * Finds the next marker at or after `from`.
 *
 * A candidate whose shape does not hold is skipped by one code unit: a `BEGIN`
 * inside a longer run of dashes is not a marker, but a marker can start one
 * code unit later.
 *
 * @param {string} text
 * @param {number} from
 * @param {string} prefix
 * @returns {{ start: number, end: number } | null}
 */
function findMarker(text, from, prefix) {
  let cursor = from;
  for (;;) {
    const position = text.indexOf(prefix, cursor);
    if (position === -1) return null;
    const end = markerEnd(text, position, prefix);
    if (end !== -1) return { start: position, end };
    cursor = position + 1;
  }
}

/**
 * Yields every PEM private-key block in `text`, in ascending order.
 *
 * @param {string} text
 * @returns {Generator<{ start: number, end: number }>}
 */
export function* scanPemPrivateKeys(text) {
  if (typeof text !== 'string' || text.length === 0) return;
  let search = 0;
  for (;;) {
    const begin = findMarker(text, search, BEGIN_MARKER);
    if (begin === null) return;
    const end = findMarker(text, begin.end, END_MARKER);
    // No terminator after this `BEGIN` means none after a later one either:
    // `BEGIN` occurrences are disjoint and ascending, so every later search
    // starts further right and would scan a subset of this failed search.
    if (end === null) return;
    yield { start: begin.start, end: end.end };
    // Resume after the accepted span, exactly like `RegExp.prototype.exec`
    // continues from `lastIndex`.
    search = end.end;
  }
}

/**
 * Detects an unterminated PEM private-key envelope in linear time.
 *
 * A complete block is processed by scanPemPrivateKeys as before. Once a
 * syntactically valid BEGIN has no later END, the remaining payload is
 * untrusted and cannot be safely redacted by replacing only its header.
 * Apply-mode storage must refuse the entire body; compression must bypass.
 *
 * This check shares the exact marker grammar and search order of the H-4
 * scanner. It returns only a boolean; it never echoes or retains a key.
 * An END without a preceding BEGIN does not create a secret hit.
 *
 * @param {unknown} text
 * @returns {boolean}
 */
export function hasUnterminatedPemPrivateKey(text) {
  if (typeof text !== 'string' || text.length === 0) return false;
  let search = 0;
  for (;;) {
    const begin = findMarker(text, search, BEGIN_MARKER);
    if (begin === null) return false;
    const end = findMarker(text, begin.end, END_MARKER);
    if (end === null) return true;
    search = end.end;
  }
}

export default scanPemPrivateKeys;
