/**
 * TK-07, compressor 1 of 3 — **JSON array**, class **L** (lossless).
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.1`–`§5.4`, `§5.9`, `§6.1`, `§6.3`,
 * `§6.5`, `§10.5.4` (Q3 for JSON arrays),
 * `docs/planning/draft-03-kompressionskern.md §5.1` (position 1), `§6.1`
 * (byte-exact losslessness), `docs/development/tk-07-implementation.md`.
 *
 * **What it compresses.** A tool result that is one JSON array of flat objects
 * in the **canonical 2-space pretty layout** — exactly what
 * `JSON.stringify(value, null, 2)` produces, with one trailing newline. That is
 * the shape of an API dump or a list endpoint, and the bytes it spends on
 * indentation are pure syntax: `N × K` lines are each prefixed with four
 * spaces that carry no information.
 *
 * **What it emits.** The **minified form of the same array**, one line, plus a
 * trailing newline. That is what makes this strategy admissible under Q3: the
 * result is still a JSON array, still machine-parseable, the element count is
 * unchanged and every key and id is still present. A tab-separated encoding
 * would save more bytes but would no longer be JSON, and Q3 would fail.
 *
 * **Why the inverse is exact without a store.** Both directions work on raw
 * lexemes, never on `JSON.parse` values, so number spelling (`1.0`, `1e3`,
 * `-0`), escape sequences (`\u00e9` vs `é`), duplicate keys and key order
 * survive verbatim. `decode` re-applies the canonical layout to the lexemes it
 * scans. Anything that is not in the canonical form is **declined**, not
 * guessed: the encoder renders the canonical form of its own parse and requires
 * it to equal the input byte for byte.
 *
 * **Self-verification (§5.4).** `compress` decodes its own output and compares
 * it with the input before returning; a mismatch is `kind: 'error'`, which the
 * orchestration turns into the verbatim original. A defect can therefore cost
 * bytes, never content.
 *
 * **Documented limits.** Only 2-space indentation; only flat objects (scalar
 * values); only a uniform key schema; only a single trailing newline. Everything
 * else bypasses — the strategy has no lossy fallback.
 */

import { byteLengthOf } from '../contracts.js';
import { MAX_STRATEGY_INPUT } from './line-rules.js';

/** Stable id, part of the registry contract. */
export const JSON_ARRAY_STRATEGY_ID = 'json-array';

/** The indentation the canonical layout uses, in spaces per level. */
export const JSON_ARRAY_INDENT = 2;

const NEWLINE = '\n';
const INDENT_UNIT = ' '.repeat(JSON_ARRAY_INDENT);
const ITEM_INDENT = INDENT_UNIT;
const FIELD_INDENT = INDENT_UNIT.repeat(2);

function isWhitespace(char) {
  return char === ' ' || char === '\t' || char === '\n' || char === '\r';
}

/** Reads a run of JSON whitespace; returns the index after it. */
function skipWhitespace(text, index) {
  let cursor = index;
  while (cursor < text.length && isWhitespace(text[cursor])) cursor += 1;
  return cursor;
}

/**
 * Scans one JSON string literal, returning the index after the closing quote or
 * `-1`. A raw control character inside the literal means the input is not JSON.
 */
function scanString(text, index) {
  let cursor = index + 1;
  while (cursor < text.length) {
    const code = text.charCodeAt(cursor);
    if (code === 0x22) return cursor + 1;
    if (code === 0x5c) {
      cursor += 2;
      continue;
    }
    if (code < 0x20) return -1;
    cursor += 1;
  }
  return -1;
}

const NUMBER_PATTERN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;

/** Scans one JSON atom (string, number, `true`, `false`, `null`). */
function scanAtom(text, index) {
  if (text[index] === '"') return scanString(text, index);
  for (const keyword of ['true', 'false', 'null']) {
    if (text.startsWith(keyword, index)) return index + keyword.length;
  }
  NUMBER_PATTERN.lastIndex = index;
  const match = NUMBER_PATTERN.exec(text);
  return match === null ? -1 : index + match[0].length;
}

/**
 * Parses one flat object element into raw key and value lexemes.
 * Returns `null` for anything that is not `{"k": atom, …}` with whitespace
 * between the tokens; the caller enforces the canonical layout by round trip.
 */
function parseElement(text, index) {
  if (text[index] !== '{') return null;
  let cursor = skipWhitespace(text, index + 1);
  const keys = [];
  const values = [];
  if (text[cursor] === '}') return { keys, values, end: cursor + 1 };

  for (;;) {
    if (text[cursor] !== '"') return null;
    const keyEnd = scanString(text, cursor);
    if (keyEnd === -1) return null;
    keys.push(text.slice(cursor, keyEnd));
    cursor = skipWhitespace(text, keyEnd);
    if (text[cursor] !== ':') return null;
    cursor = skipWhitespace(text, cursor + 1);
    const valueEnd = scanAtom(text, cursor);
    if (valueEnd === -1) return null;
    values.push(text.slice(cursor, valueEnd));
    cursor = skipWhitespace(text, valueEnd);
    if (text[cursor] === ',') {
      cursor = skipWhitespace(text, cursor + 1);
      continue;
    }
    break;
  }
  if (text[cursor] !== '}') return null;
  return { keys, values, end: cursor + 1 };
}

function sameList(left, right) {
  if (left.length !== right.length) return false;
  for (let index = 0; index < left.length; index += 1) {
    if (left[index] !== right[index]) return false;
  }
  return true;
}

/**
 * Parses a JSON array of flat objects, whatever its whitespace.
 *
 * @param {string} text
 * @returns {readonly { keys: readonly string[], values: readonly string[] }[] | null}
 */
export function parseJsonArrayOfFlatObjects(text) {
  if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return null;
  let cursor = skipWhitespace(text, 0);
  if (text[cursor] !== '[') return null;
  cursor = skipWhitespace(text, cursor + 1);
  const rows = [];
  if (text[cursor] === ']') {
    return skipWhitespace(text, cursor + 1) === text.length ? rows : null;
  }
  for (;;) {
    const element = parseElement(text, cursor);
    if (element === null) return null;
    rows.push(element);
    cursor = skipWhitespace(text, element.end);
    if (text[cursor] === ',') {
      cursor = skipWhitespace(text, cursor + 1);
      if (text[cursor] !== '{') return null;
      continue;
    }
    break;
  }
  if (text[cursor] !== ']') return null;
  return skipWhitespace(text, cursor + 1) === text.length ? rows : null;
}

/** Renders the **minified** array. This is the compressed form. */
export function renderMinifiedJsonArray(rows) {
  const elements = rows.map((row) => `{${row.keys.map((key, index) => `${key}:${row.values[index]}`).join(',')}}`);
  return `[${elements.join(',')}]`;
}

/**
 * Renders the **canonical 2-space pretty layout** for one array.
 *
 * @param {readonly { keys: readonly string[], values: readonly string[] }[]} rows
 * @returns {string}
 */
export function renderPrettyJsonArray(rows) {
  if (rows.length === 0) return `[]${NEWLINE}`;
  const elements = rows.map((row) => {
    if (row.keys.length === 0) return `${ITEM_INDENT}{}`;
    const fields = row.keys.map((key, index) => `${FIELD_INDENT}${key}: ${row.values[index]}`);
    return `${ITEM_INDENT}{\n${fields.join(`,\n`)}\n${ITEM_INDENT}}`;
  });
  return `[\n${elements.join(`,\n`)}\n]${NEWLINE}`;
}

/**
 * Decodes the minified form back to the canonical layout.
 *
 * Throws on anything it did not produce: a malformed or hand-edited input is a
 * failed self-check, never a lossy decode.
 *
 * @param {string} encoded
 * @returns {string}
 */
export function decodeJsonArray(encoded) {
  if (typeof encoded !== 'string') throw new TypeError('not a json-array encoding');
  const rows = parseJsonArrayOfFlatObjects(encoded.endsWith(NEWLINE) ? encoded.slice(0, -1) : encoded);
  if (rows === null) throw new TypeError('unreadable minified array');
  if (rows.length === 0) throw new TypeError('empty array is not compressed');
  // Uniform schema is what makes the layout reconstructible; it is re-checked
  // here because `decode` is on the public contract and may be called alone.
  const keys = rows[0].keys;
  if (keys.length === 0) throw new TypeError('an empty object carries no schema');
  for (const row of rows) {
    if (!sameList(row.keys, keys)) throw new TypeError('heterogeneous schema');
  }
  return renderPrettyJsonArray(rows);
}

/**
 * The protected rules the payload references, as members of
 * `PROTECTED_RULE_TOKENS`. The strategy removes nothing, so these are
 * informational (§6.5).
 */
function hitsOf(text) {
  const hits = [];
  if (/[A-Za-z0-9_./\\-]+\.[A-Za-z0-9]+:\d+(?::\d+)?/.test(text)) hits.push('paths.file-line');
  if (/\bcall_[A-Za-z0-9]{6,}\b/.test(text)) hits.push('tool-call-ids');
  return Object.freeze(hits);
}

/**
 * The canonical form this strategy can invert, or `null`.
 *
 * Canonical means: the array's canonical 2-space rendering equals the input
 * byte for byte. Any other whitespace, an unsupported layout or a heterogeneous
 * schema fails this test and the strategy declines.
 *
 * @param {string} text
 * @returns {readonly object[] | null}
 */
function canonicalRows(text) {
  const rows = parseJsonArrayOfFlatObjects(text);
  if (rows === null || rows.length === 0) return null;
  const keys = rows[0].keys;
  if (keys.length === 0) return null;
  for (const row of rows) {
    if (!sameList(row.keys, keys)) return null;
  }
  if (renderPrettyJsonArray(rows) !== text) return null;
  return rows;
}

/**
 * Builds the JSON-array strategy.
 *
 * @returns {Readonly<object>} a strategy satisfying the TK-06 contract
 */
export function createJsonArrayStrategy() {
  return Object.freeze({
    id: JSON_ARRAY_STRATEGY_ID,
    reversibility: 'L',

    /**
     * Confidence that this text is a canonical, indented JSON array of flat
     * objects. A recognised but unprofitable array stays below the selection
     * threshold, so no storage write is spent on a transform that cannot win.
     */
    detect(text) {
      if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) return 0;
      if (text[skipWhitespace(text, 0)] !== '[') return 0;
      const rows = canonicalRows(text);
      if (rows === null) return 0;
      return byteLengthOf(renderMinifiedJsonArray(rows)) < byteLengthOf(text) ? 0.9 : 0.2;
    },

    compress(input) {
      try {
        const text = input?.text;
        const byteLength = input?.byteLength;
        if (typeof text !== 'string' || text.length === 0 || text.length > MAX_STRATEGY_INPUT) {
          return { kind: 'error', reversibility: 'L', originalBytes: byteLength ?? 0 };
        }
        const rows = canonicalRows(text);
        if (rows === null) {
          return { kind: 'error', reversibility: 'L', originalBytes: byteLength };
        }
        const encoded = `${renderMinifiedJsonArray(rows)}${NEWLINE}`;
        // No reduction means no claim: the original is the honest answer.
        if (byteLengthOf(encoded) >= byteLength) {
          return { kind: 'error', reversibility: 'L', originalBytes: byteLength };
        }
        // §5.4: prove the inverse before publishing it.
        if (decodeJsonArray(encoded) !== text) {
          return { kind: 'error', reversibility: 'L', originalBytes: byteLength };
        }
        return {
          kind: 'ok',
          reversibility: 'L',
          text: encoded,
          originalBytes: byteLength,
          compressedBytes: byteLengthOf(encoded),
          protectedHits: hitsOf(text),
        };
      } catch {
        return { kind: 'error', reversibility: 'L', originalBytes: input?.byteLength ?? 0 };
      }
    },

    decode: decodeJsonArray,
  });
}
