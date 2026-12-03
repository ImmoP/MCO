/**
 * TK-14/R29 — MCO-V1: the selection façade.
 *
 * **What it is.** The pure part of MCO-V1: it takes a stored original and an
 * intention, and it says which passages the agent should see immediately,
 * how the excerpt is framed, and how a targeted restore is resolved.
 *
 * **What it is not.** It does not store, it does not touch the filesystem and
 * it does not call a model. The store and the host binding belong to the
 * adapter; everything here is a deterministic function of its input.
 *
 * **The published frame.** The agent receives three parts:
 *
 * ```text
 * [mco-v1 chunks=c0,c2,c6 lines=1-8,17-24,49-56 bytes=768/1994]
 * <the selected passages, byte for byte as they are stored>
 * [mco-v1 full=[mco-ref:…]]
 * ```
 *
 * The header says **what** was selected and **how much** of the original it
 * is, so a reader can always tell that lines are missing. The passages
 * themselves are byte-exact copies of the stored ranges. The footer is the
 * stable reference to the complete original; it is the only way to get the
 * rest, and it is never a substitute for the passages.
 *
 * **The frame's own bytes are the frame's.** The newline between the header
 * and the body, and the one between the body and the footer, belong to the
 * frame — not to the original. Every byte *inside* a passage belongs to the
 * original.
 */

import { chunkBytes, splitByteLines, V1_CHUNK_MAX_BYTES, V1_CHUNK_TARGET_BYTES } from './chunker.js';
import {
  buildIntent, scoreChunks, selectChunks, toolInputStrings, termsOf, literalsOf,
  V1_EXCERPT_BUDGET_BYTES, V1_MAX_EXCERPT_BYTES, V1_STOP_WORDS,
} from './selector.js';
import {
  salientLineFlags, diagnosticSalience, numericOutlierSalience, routineClassOfLine,
  V1_MIN_TABLE_ROWS, V1_MIN_COLUMN_VALUES, V1_FENCE_MULTIPLIER,
} from './salience.js';
import { formatStoreRef } from '../compression/contracts.js';
/** The marker which opens the published frame. */
export const V1_FRAME_MARKER = '[mco-v1';

/** The version of the published frame. */
export const V1_FRAME_VERSION = 'v1';

/** A chunk id: `c` and the ordinal of the chunk. */
const V1_CHUNK_ID = /^c([0-9]{1,6})$/;

/**
 * The line range of a chunk, as it is printed in the header.
 *
 * @param {object} chunk
 * @returns {string}
 */
function lineRangeOf(chunk) {
  return chunk.startLine === chunk.endLine
    ? String(chunk.startLine)
    : `${chunk.startLine}-${chunk.endLine}`;
}

/**
 * Renders the header of the frame.
 *
 * @param {readonly object[]} selected
 * @param {number} originalBytes
 * @returns {string}
 */
export function renderV1Header(selected, originalBytes) {
  const ids = selected.map((chunk) => chunk.id).join(',');
  const ranges = selected.map(lineRangeOf).join(',');
  const bytes = selected.reduce((sum, chunk) => sum + chunk.bytes, 0);
  return `${V1_FRAME_MARKER} chunks=${ids} lines=${ranges} bytes=${bytes}/${originalBytes}`;
}

/**
 * The length of the reference token the frame will carry.
 *
 * The token's length is known **before** the write: the content id and the
 * authority are 64 hex characters, the kind and the session id are known,
 * and the size is the size of the very bytes which are about to be stored.
 * The frame therefore knows its own overhead before the store is touched.
 *
 * @param {object} fields
 * @param {string} fields.sessionId
 * @param {number} fields.sizeBytes
 * @param {string} [fields.kind]
 * @returns {number}
 */
export function referenceLengthOf({ sessionId, sizeBytes, kind = 'tool-result' }) {
  return formatStoreRef({
    id: '0'.repeat(64),
    kind,
    sizeBytes,
    sessionId,
    authority: '0'.repeat(64),
  }).length;
}

/**
 * Renders the footer of the frame.
 *
 * @param {string} reference the stable reference to the complete original
 * @returns {string}
 */
export function renderV1Footer(reference) {
  return `${V1_FRAME_MARKER} full=${reference}`;
}

/**
 * Creates the selection façade.
 *
 * @param {object} [options]
 * @param {number} [options.budget] the byte budget of the published excerpt
 * @param {number} [options.targetBytes] the target size of a chunk
 * @param {number} [options.maxBytes] the maximum size of a chunk
 * @returns {object} the façade
 */
export function createV1Selection(options = {}) {
  const budget = options.budget ?? V1_EXCERPT_BUDGET_BYTES;
  const targetBytes = options.targetBytes ?? V1_CHUNK_TARGET_BYTES;
  const maxBytes = options.maxBytes ?? V1_CHUNK_MAX_BYTES;

  /**
   * Plans the publication of one original.
   *
   * @param {object} input
   * @param {string} input.text the stored (redacted) text
   * @param {object} [input.intent] the intention: `{ prompt, toolInput }`
   * @returns {object} the plan
   */
  function plan(input) {
    const text = typeof input?.text === 'string' ? input.text : '';
    const bytes = Buffer.from(text, 'utf8');
    const intent = buildIntent(input?.intent ?? {});
    const chunks = chunkBytes(bytes, { targetBytes, maxBytes });
    const selection = selectChunks({ bytes, chunks, intent, budget });
    const body = selection.selected
      .map((chunk) => Buffer.from(bytes.subarray(chunk.startByte, chunk.endByte)))
      .reduce((all, part) => Buffer.concat([all, part]), Buffer.alloc(0));
    // The frame's own overhead: the header, the footer with the reference
    // and the two newlines which separate them from the body.
    const referenceLength = input?.referenceLength ?? 0;
    const header = renderV1Header(selection.selected, bytes.length);
    const frameBytes = Buffer.byteLength(header, 'utf8')
      + 1
      + body.length
      + (body.length > 0 && !body.toString('utf8').endsWith('\n') ? 1 : 0)
      + Buffer.byteLength(renderV1Footer('x'.repeat(referenceLength)), 'utf8')
      + 1;
    // A publication which is **not smaller** than the original is no
    // publication at all: the agent would read more than it would have read
    // without MCO. The original stays.
    if (selection.status === 'selected' && frameBytes >= bytes.length) {
      return Object.freeze({
        status: 'unchanged',
        reason: 'MCO_V1_NOT_SMALLER',
        intent,
        chunks,
        selected: Object.freeze([]),
        omitted: selection.omitted,
        scores: selection.scores,
        originalBytes: bytes.length,
        excerptBytes: 0,
        frameBytes,
        body: Buffer.alloc(0),
        budget,
      });
    }
    return Object.freeze({
      status: selection.status,
      reason: selection.reason,
      intent,
      chunks,
      selected: selection.selected,
      omitted: selection.omitted,
      scores: selection.scores,
      originalBytes: bytes.length,
      excerptBytes: body.length,
      frameBytes,
      body,
      budget,
    });
  }

  /**
   * Renders the published text of a plan.
   *
   * @param {object} planResult
   * @param {string} reference the stable reference to the complete original
   * @returns {string}
   */
  function render(planResult, reference) {
    const header = renderV1Header(planResult.selected, planResult.originalBytes);
    const body = planResult.body.toString('utf8');
    const separator = body.endsWith('\n') ? '' : '\n';
    return `${header}\n${body}${separator}${renderV1Footer(reference)}\n`;
  }

  return Object.freeze({ plan, render, budget, targetBytes, maxBytes });
}

/**
 * Resolves a targeted restore request into a byte range of the stored
 * original.
 *
 * **No path is ever resolved.** The request names a range inside the content
 * the reference already identified; the store's own session and authority
 * check is what decides *whether* the content may be read at all.
 *
 * @param {object} options
 * @param {Uint8Array} options.bytes the stored bytes
 * @param {readonly object[]} options.chunks the chunks of that content
 * @param {string} [options.chunkId]
 * @param {number} [options.startLine]
 * @param {number} [options.endLine]
 * @param {number} [options.offset]
 * @param {number} [options.limit]
 * @returns {{ ok: true, start: number, end: number } | { ok: false, reason: string }}
 */
export function resolveV1Slice(options = {}) {
  const bytes = options.bytes ?? new Uint8Array(0);
  const chunks = options.chunks ?? [];

  if (typeof options.chunkId === 'string') {
    const match = V1_CHUNK_ID.exec(options.chunkId);
    if (match === null) return { ok: false, reason: 'MCO_V1_CHUNK_ID_INVALID' };
    const ordinal = Number.parseInt(match[1], 10);
    const chunk = chunks.find((entry) => entry.ordinal === ordinal);
    if (chunk === undefined) return { ok: false, reason: 'MCO_V1_CHUNK_UNKNOWN' };
    return { ok: true, start: chunk.startByte, end: chunk.endByte };
  }

  if (options.startLine !== undefined || options.endLine !== undefined) {
    const lines = splitByteLines(bytes);
    if (lines.length === 0) return { ok: false, reason: 'MCO_V1_LINE_RANGE_EMPTY' };
    const start = options.startLine ?? 1;
    const end = options.endLine ?? lines.length;
    if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start < 1 || end < start) {
      return { ok: false, reason: 'MCO_V1_LINE_RANGE_INVALID' };
    }
    if (start > lines.length) return { ok: false, reason: 'MCO_V1_LINE_RANGE_EMPTY' };
    const lastLine = Math.min(end, lines.length);
    return { ok: true, start: lines[start - 1].start, end: lines[lastLine - 1].end };
  }

  if (options.offset !== undefined || options.limit !== undefined) {
    const offset = options.offset ?? 0;
    const limit = options.limit ?? bytes.length;
    if (!Number.isSafeInteger(offset) || !Number.isSafeInteger(limit)
        || offset < 0 || limit < 0) {
      return { ok: false, reason: 'MCO_V1_BYTE_RANGE_INVALID' };
    }
    const start = Math.min(offset, bytes.length);
    const end = Math.min(offset + limit, bytes.length);
    return { ok: true, start, end };
  }

  return { ok: true, start: 0, end: bytes.length };
}

export {
  chunkBytes, splitByteLines, buildIntent, scoreChunks, selectChunks,
  toolInputStrings, termsOf, literalsOf, salientLineFlags, diagnosticSalience,
  numericOutlierSalience, routineClassOfLine,
  V1_CHUNK_MAX_BYTES, V1_CHUNK_TARGET_BYTES, V1_EXCERPT_BUDGET_BYTES,
  V1_MAX_EXCERPT_BYTES, V1_MIN_TABLE_ROWS, V1_MIN_COLUMN_VALUES,
  V1_FENCE_MULTIPLIER, V1_STOP_WORDS,
};
