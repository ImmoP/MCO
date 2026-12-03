/**
 * Bounded JSON structure scanner for **safe replacement intervals**.
 *
 * The redaction module works on raw text: its patterns are regexes over bytes,
 * and a `name: value` pair is matched without knowing whether the value is a
 * JSON string, a number, a boolean, `null`, or a container.
 *
 * That is fine for detection and fatal for replacement, because a marker is
 * bare text:
 *
 * ```text
 * {"password":12345678}   ->  {"password":[REDACTED:...]}   // invalid JSON
 * {"password":true}       ->  {"password":[REDACTED:...]}   // invalid JSON
 * ```
 *
 * This module answers exactly one question: **given a hit span in a document
 * that parses as JSON, which bytes must be replaced so that the result is
 * still valid JSON?** It never decides whether something is a secret — that
 * stays with the detector catalogue.
 *
 * Design constraints, all deliberate:
 *
 * - **No normalisation.** The document is never re-serialised. Only the byte
 *   ranges that must be replaced are computed; every other byte, including key
 *   order, escape spelling and number formatting, survives untouched.
 * - **Bounded.** Length, nesting depth and node count are capped. Over budget
 *   means "no structural answer" (`ok: false`), never "assume safe".
 * - **Strict.** The whole input must be one JSON value followed by whitespace
 *   only. A JSON object embedded in prose is not a JSON document.
 *
 * Returning `ok: false` is not an error: the caller falls back to raw-text
 * redaction, which still removes the secret bytes.
 */

/** Largest document the scanner will analyse. */
export const MAX_JSON_STRUCTURE_LENGTH = 1024 * 1024;
/** Deepest nesting that still counts as structure. */
export const MAX_JSON_STRUCTURE_DEPTH = 64;
/** Node budget, so a pathological document cannot exhaust time or memory. */
export const MAX_JSON_STRUCTURE_NODES = 200_000;

/**
 * @typedef {object} JsonToken
 * @property {'string' | 'number' | 'literal' | 'object' | 'array'} kind
 * @property {number} start first code unit of the token (the quote, for strings)
 * @property {number} end one past the last code unit
 * @property {string} [key] decoded member name, for values of an object member
 * @property {boolean} [sensitiveKey] the owning key is a sensitive field name
 */

/**
 * Scans a JSON document and returns its tokens.
 *
 * `tokens` is ordered by `start` and covers every JSON token in the document,
 * including nested ones. `sensitiveValues` is the subset that are the direct
 * value of an object member whose **decoded** name is sensitive; those are the
 * ranges that must be replaced wholesale to keep the document valid.
 *
 * @param {string} text
 * @param {{ isSensitiveKey?: (name: string) => boolean }} [options]
 * @returns {{ ok: true, tokens: JsonToken[], sensitiveValues: JsonToken[] }
 *   | { ok: false, reason: string }}
 */
export function scanJsonStructure(text, options = {}) {
  const isSensitiveKey = typeof options.isSensitiveKey === 'function'
    ? options.isSensitiveKey
    : () => false;

  if (typeof text !== 'string') return { ok: false, reason: 'not-text' };
  if (text.length > MAX_JSON_STRUCTURE_LENGTH) return { ok: false, reason: 'oversize' };

  const tokens = [];
  const sensitiveValues = [];
  let nodes = 0;
  let i = 0;
  const n = text.length;

  const budget = () => {
    nodes += 1;
    if (nodes > MAX_JSON_STRUCTURE_NODES) throw new RangeError('node-budget');
  };
  const skipWs = () => {
    while (i < n) {
      const c = text.charCodeAt(i);
      if (c === 0x20 || c === 0x09 || c === 0x0a || c === 0x0d) i += 1;
      else break;
    }
  };

  /** Reads a JSON string token; returns its decoded value and range. */
  const readString = () => {
    const start = i;
    i += 1; // opening quote
    let decoded = '';
    while (i < n) {
      const ch = text[i];
      if (ch === '"') {
        i += 1;
        return { start, end: i, value: decoded };
      }
      if (ch === '\\') {
        const esc = text[i + 1];
        if (esc === undefined) break;
        if (esc === 'u') {
          const hex = text.slice(i + 2, i + 6);
          if (!/^[0-9a-fA-F]{4}$/u.test(hex)) throw new SyntaxError('bad-escape');
          decoded += String.fromCharCode(parseInt(hex, 16));
          i += 6;
        } else {
          const map = { '"': '"', '\\': '\\', '/': '/', b: '\b', f: '\f', n: '\n', r: '\r', t: '\t' };
          if (!Object.hasOwn(map, esc)) throw new SyntaxError('bad-escape');
          decoded += map[esc];
          i += 2;
        }
        continue;
      }
      if (text.charCodeAt(i) < 0x20) throw new SyntaxError('control-char');
      decoded += ch;
      i += 1;
    }
    throw new SyntaxError('unterminated-string');
  };

  const readNumber = () => {
    const start = i;
    const re = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/uy;
    re.lastIndex = i;
    const m = re.exec(text);
    if (m === null) throw new SyntaxError('bad-number');
    i = re.lastIndex;
    return { start, end: i };
  };

  const readLiteral = () => {
    const start = i;
    for (const literal of ['true', 'false', 'null']) {
      if (text.startsWith(literal, i)) {
        i += literal.length;
        return { start, end: i, literal };
      }
    }
    throw new SyntaxError('bad-literal');
  };

  /**
   * Reads one value. `owner` carries the decoded member name and whether it is
   * sensitive, so the value token can be recorded as a wholesale replacement.
   */
  const readValue = (depth, owner) => {
    if (depth > MAX_JSON_STRUCTURE_DEPTH) throw new RangeError('depth-budget');
    budget();
    skipWs();
    if (i >= n) throw new SyntaxError('unexpected-end');
    const c = text[i];
    if (c === '{') return readObject(depth + 1, owner);
    if (c === '[') return readArray(depth + 1, owner);
    if (c === '"') {
      const token = readString();
      const record = { kind: 'string', start: token.start, end: token.end };
      if (owner !== null) {
        record.key = owner.key;
        record.sensitiveKey = owner.sensitive;
      }
      tokens.push(record);
      if (owner !== null && owner.sensitive) sensitiveValues.push(record);
      return record;
    }
    if (c === '-' || (c >= '0' && c <= '9')) {
      const token = readNumber();
      const record = { kind: 'number', start: token.start, end: token.end };
      if (owner !== null) {
        record.key = owner.key;
        record.sensitiveKey = owner.sensitive;
      }
      tokens.push(record);
      if (owner !== null && owner.sensitive) sensitiveValues.push(record);
      return record;
    }
    const token = readLiteral();
    const record = { kind: 'literal', start: token.start, end: token.end };
    if (owner !== null) {
      record.key = owner.key;
      record.sensitiveKey = owner.sensitive;
    }
    tokens.push(record);
    if (owner !== null && owner.sensitive) sensitiveValues.push(record);
    return record;
  };

  const readObject = (depth, owner) => {
    const start = i;
    i += 1; // {
    const record = { kind: 'object', start, end: -1 };
    skipWs();
    if (text[i] === '}') {
      i += 1;
      record.end = i;
      tokens.push(record);
      if (owner !== null && owner.sensitive) sensitiveValues.push(record);
      else if (owner === null) { /* root: nothing to mark */ }
      return record;
    }
    for (;;) {
      skipWs();
      if (text[i] !== '"') throw new SyntaxError('expected-key');
      const key = readString();
      skipWs();
      if (text[i] !== ':') throw new SyntaxError('expected-colon');
      i += 1;
      readValue(depth, { key: key.value, sensitive: isSensitiveKey(key.value) });
      skipWs();
      if (text[i] === ',') { i += 1; continue; }
      if (text[i] === '}') { i += 1; break; }
      throw new SyntaxError('expected-comma-or-close');
    }
    record.end = i;
    tokens.push(record);
    if (owner !== null && owner.sensitive) sensitiveValues.push(record);
    return record;
  };

  const readArray = (depth, owner) => {
    const start = i;
    i += 1; // [
    const record = { kind: 'array', start, end: -1 };
    skipWs();
    if (text[i] === ']') {
      i += 1;
      record.end = i;
      tokens.push(record);
      if (owner !== null && owner.sensitive) sensitiveValues.push(record);
      return record;
    }
    for (;;) {
      readValue(depth, null);
      skipWs();
      if (text[i] === ',') { i += 1; continue; }
      if (text[i] === ']') { i += 1; break; }
      throw new SyntaxError('expected-comma-or-close');
    }
    record.end = i;
    tokens.push(record);
    if (owner !== null && owner.sensitive) sensitiveValues.push(record);
    return record;
  };

  try {
    skipWs();
    readValue(0, null);
    skipWs();
    if (i !== n) return { ok: false, reason: 'trailing-content' };
  } catch (error) {
    // Budget exhaustion and syntax errors both mean "no structural answer".
    // The caller falls back to raw-text redaction, which still removes the
    // secret bytes; it never treats the document as safe.
    return { ok: false, reason: error instanceof RangeError ? 'budget' : 'malformed' };
  }

  tokens.sort((a, b) => a.start - b.start || a.end - b.end);
  sensitiveValues.sort((a, b) => a.start - b.start || a.end - b.end);
  return { ok: true, tokens, sensitiveValues };
}

/**
 * Computes the byte interval that must be replaced for one detected hit so the
 * document stays valid JSON.
 *
 * Rules, in order:
 *
 * 1. The hit lies in a sensitive member's value → replace **that whole value**.
 *    The replacement is a JSON string, so string, number, boolean, `null`,
 *    array and object values all remain valid. This is the only unavoidable
 *    type change, and it is documented in `redact.js`.
 * 2. Otherwise the hit lies inside a JSON string → replace just the hit; a
 *    marker is ASCII-safe inside a string.
 * 3. Otherwise the hit lies in a number or literal → replace the whole token,
 *    because a marker is not a valid number or literal.
 * 4. Otherwise (the hit straddles structure) the hit span is returned and the
 *    caller's post-condition check decides.
 *
 * @param {{ tokens: JsonToken[], sensitiveValues: JsonToken[] }} structure
 * @param {number} start
 * @param {number} end
 * @returns {{ start: number, end: number, quoted: boolean }}
 */
export function planJsonReplacement(structure, start, end) {
  const overlaps = (token) => token.start < end && token.end > start;

  for (const value of structure.sensitiveValues) {
    if (!overlaps(value)) continue;
    if (value.kind === 'string') {
      // The hit already sits between a string value's quotes, so a marker needs
      // no quotes of its own. Widening is only needed when the hit covers less
      // than the whole content (a partial value must not survive in pieces).
      const contentStart = value.start + 1;
      const contentEnd = value.end - 1;
      const whole = start === contentStart && end === contentEnd;
      return whole
        ? { start, end, quoted: false }
        : { start: value.start, end: value.end, quoted: true };
    }
    // Number, boolean, null, array or object: a marker is not a legal value of
    // that type, so the whole token is replaced by a JSON string.
    return { start: value.start, end: value.end, quoted: true };
  }
  for (const token of structure.tokens) {
    if (token.kind === 'string' && start === token.start + 1 && end === token.end - 1) {
      return { start, end, quoted: false };
    }
  }
  for (const token of structure.tokens) {
    if (token.kind === 'string' && start >= token.start && end <= token.end) {
      return { start, end, quoted: false };
    }
  }
  for (const token of structure.tokens) {
    if ((token.kind === 'number' || token.kind === 'literal') && overlaps(token)) {
      return { start: token.start, end: token.end, quoted: true };
    }
  }
  return { start, end, quoted: false };
}
