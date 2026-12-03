/**
 * TK-14/R29 — MCO-V1: the byte-level chunker.
 *
 * **What it does.** It splits a stored original into deterministic, line
 * aligned chunks and marks the lines which are *salient*.
 *
 * **Why byte level.** The published excerpt must be a copy of **stored**
 * bytes, and the store holds UTF-8 bytes. A chunk therefore carries byte
 * offsets into that byte string, not character offsets into a JavaScript
 * string: a JavaScript string and its UTF-8 encoding disagree on every
 * surrogate, and a chunk boundary in the middle of that disagreement would
 * publish bytes the agent never had.
 *
 * **Line handling.** `LF`, `CRLF` and a bare `CR` all terminate a line, and
 * the terminator belongs to the line it ends. A file with no terminator at
 * all is one line. A line longer than the maximum chunk size is split at a
 * **code point** boundary — never inside a multi-byte sequence — and the
 * split is recorded, so the agent can tell a broken line from a whole one.
 *
 * **Salience** is decided in `salience.js`; the chunker only carries the
 * verdict of a line into the chunk which holds it.
 *
 * **No state, no I/O, no throw.** The chunker is a pure function of its
 * input: the same bytes always produce the same chunks with the same ids.
 */

import { salientLineFlags } from './salience.js';

/** The default target size of a chunk, in bytes. */
export const V1_CHUNK_TARGET_BYTES = 256;

/** The default maximum size of a chunk, in bytes. */
export const V1_CHUNK_MAX_BYTES = 1024;

const LF = 0x0a;
const CR = 0x0d;

/**
 * Splits a byte string into lines. Every line carries its own terminator, so
 * the concatenation of all lines is the input byte for byte.
 *
 * @param {Uint8Array} bytes
 * @returns {{ start: number, end: number, terminator: string }[]}
 */
export function splitByteLines(bytes) {
  const lines = [];
  let start = 0;
  for (let index = 0; index < bytes.length; index += 1) {
    const byte = bytes[index];
    if (byte === LF) {
      lines.push({ start, end: index + 1, terminator: '\n' });
      start = index + 1;
      continue;
    }
    if (byte !== CR) continue;
    // A CR ends a line. When the next byte is an LF, the LF belongs to the
    // same terminator: `CRLF` is one terminator, not two.
    if (index + 1 < bytes.length && bytes[index + 1] === LF) {
      lines.push({ start, end: index + 2, terminator: '\r\n' });
      index += 1;
    } else {
      lines.push({ start, end: index + 1, terminator: '\r' });
    }
    start = index + 1;
  }
  if (start < bytes.length) lines.push({ start, end: bytes.length, terminator: '' });
  return lines;
}

/**
 * The index of the first code point boundary at or after `index`.
 *
 * @param {Uint8Array} bytes
 * @param {number} index
 * @returns {number}
 */
function codePointBoundary(bytes, index) {
  let cursor = index;
  // A UTF-8 continuation byte is `10xxxxxx`. A boundary is the first byte
  // which is not a continuation byte.
  while (cursor < bytes.length && (bytes[cursor] & 0xc0) === 0x80) cursor += 1;
  return cursor;
}

/**
 * Splits one over-long line into pieces at code point boundaries.
 *
 * @param {Uint8Array} bytes
 * @param {{ start: number, end: number }} line
 * @param {number} maxBytes
 * @returns {{ start: number, end: number }[]}
 */
function splitOversizedLine(bytes, line, maxBytes) {
  const pieces = [];
  let cursor = line.start;
  while (cursor < line.end) {
    let stop = Math.min(cursor + maxBytes, line.end);
    if (stop < line.end) stop = codePointBoundary(bytes, stop);
    if (stop <= cursor) stop = Math.min(cursor + maxBytes, line.end);
    pieces.push({ start: cursor, end: stop });
    cursor = stop;
  }
  return pieces;
}

/**
 * Chunks a stored original.
 *
 * @param {Uint8Array} bytes the stored bytes
 * @param {object} [options]
 * @param {number} [options.targetBytes]
 * @param {number} [options.maxBytes]
 * @returns {readonly object[]} the chunks, in document order
 */
export function chunkBytes(bytes, options = {}) {
  const targetBytes = options.targetBytes ?? V1_CHUNK_TARGET_BYTES;
  const maxBytes = options.maxBytes ?? V1_CHUNK_MAX_BYTES;
  if (bytes.length === 0) return Object.freeze([]);

  const lines = splitByteLines(bytes);
  const decoder = new TextDecoder('utf-8', { fatal: false, ignoreBOM: true });
  const lineTexts = lines.map((line) => decoder.decode(
    bytes.subarray(line.start, line.end - line.terminator.length),
  ));
  const salient = salientLineFlags(lineTexts);

  // The line ranges are cut at the maximum size before the chunks are
  // formed: an over-long line becomes several ranges, each of which is a
  // whole code point sequence.
  const ranges = [];
  for (let index = 0; index < lines.length; index += 1) {
    const line = lines[index];
    const length = line.end - line.start;
    if (length <= maxBytes) {
      ranges.push({ start: line.start, end: line.end, line: index + 1, split: false });
      continue;
    }
    const pieces = splitOversizedLine(bytes, line, maxBytes);
    for (const piece of pieces) {
      ranges.push({
        start: piece.start,
        end: piece.end,
        line: index + 1,
        split: pieces.length > 1,
      });
    }
  }

  const chunks = [];
  let current = null;
  for (const range of ranges) {
    const rangeBytes = range.end - range.start;
    if (current === null) {
      current = {
        id: 'c' + chunks.length,
        ordinal: chunks.length,
        startByte: range.start,
        endByte: range.end,
        startLine: range.line,
        endLine: range.line,
        bytes: rangeBytes,
        salient: salient[range.line - 1] === true,
        split: range.split,
      };
    } else {
      const wouldBe = current.bytes + rangeBytes;
      if (wouldBe > targetBytes) {
        chunks.push(Object.freeze(current));
        current = {
          id: 'c' + chunks.length,
          ordinal: chunks.length,
          startByte: range.start,
          endByte: range.end,
          startLine: range.line,
          endLine: range.line,
          bytes: rangeBytes,
          salient: salient[range.line - 1] === true,
          split: range.split,
        };
      } else {
        current.endByte = range.end;
        current.endLine = range.line;
        current.bytes = wouldBe;
        current.split = current.split || range.split;
        if (salient[range.line - 1] === true) current.salient = true;
      }
    }
    if (current.bytes >= targetBytes) {
      chunks.push(Object.freeze(current));
      current = null;
    }
  }
  if (current !== null) chunks.push(Object.freeze(current));
  return Object.freeze(chunks);
}
