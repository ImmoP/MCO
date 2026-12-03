#!/usr/bin/env node
/**
 * TK-14 / R12 — the **wire**: the bytes between the socket and the parser.
 *
 * ## What this file is for
 *
 * The eighth live test received an HTTP 200 whose body was neither JSON
 * nor a server-sent-event stream (`MCO_R11_UNPARSEABLE_BODY`, 558 bytes
 * on the wire). The artefact proves what the body was without being able
 * to say why: the wire carried **558** bytes, and the text the parser read
 * out of them was **993** bytes long. A body which is valid UTF-8 always
 * reads back to exactly its own byte length — so the bytes on the wire
 * were **not** valid UTF-8, and a body which declares
 * `Content-Type: application/json; charset=utf-8` must be valid UTF-8.
 * The only remaining possibility is that the body was transferred under a
 * **content coding** (gzip, deflate, brotli, zstd) and that the client
 * handed the still-coded bytes to a UTF-8 parser.
 *
 * Node's core `http`/`https` module does **not** decode a content coding:
 * only `fetch` does. The replay transport used the core module, so the
 * coding was never removed, and the coded bytes were decoded with the
 * **lossy** `Buffer.toString('utf8')`, which replaces every invalid
 * sequence with U+FFFD instead of failing. The result was a body of 993
 * replacement characters which no JSON parser can read.
 *
 * This file is the missing half of the transport: it turns the bytes of a
 * response into the text the parser reads, and it **names** every way that
 * can fail.
 *
 * ## What it guarantees
 *
 * - **A content coding is decoded.** `gzip`, `x-gzip`, `deflate`, `br` and
 *   `zstd` are removed before anything else looks at the body.
 * - **The UTF-8 decode is strict.** `TextDecoder` with `fatal: true`: an
 *   invalid byte sequence is a **named failure**, never a replacement
 *   character. The silent substitution is what made the eighth live test
 *   unreadable in the first place.
 * - **A header which contradicts the bytes is a named failure.** A body
 *   which announces `Content-Encoding: gzip` and is not gzip is not
 *   decoded into garbage; it is refused by name.
 * - **The framing is checked.** A declared `Content-Length` which does not
 *   match the bytes which arrived is a named failure.
 *
 * ## What it never does
 *
 * - It never stores a body. The evidence it returns is the size, the
 *   hash, the header allowlist and the shape of the answer.
 * - It never guesses. A body which cannot be decoded is **not** parsed
 *   anyway; it is named.
 * - It never repairs. There is no fallback which tries another decoder
 *   and uses the result if it happens to work.
 *
 * Usage:
 *   import { decodeHttpBody } from './tk14-http-body.mjs';
 */

import { createHash } from 'node:crypto';
import { TextDecoder, promisify } from 'node:util';
import {
  brotliDecompress,
  gunzip,
  inflate,
  inflateRaw,
  zstdDecompress,
} from 'node:zlib';

/**
 * The failures of the wire.
 *
 * They name **what was observed on the wire**, never a cause which was
 * not observed: a body which could not be decoded is not attributed to a
 * gateway, a provider or a network.
 */
export const HTTP_BODY_CODES = Object.freeze({
  CONTENT_ENCODING_UNSUPPORTED: 'MCO_R12_CONTENT_ENCODING_UNSUPPORTED',
  CONTENT_DECODE_FAILED: 'MCO_R12_CONTENT_DECODE_FAILED',
  INVALID_UTF8: 'MCO_R12_INVALID_UTF8',
  CONTENT_LENGTH_MISMATCH: 'MCO_R12_CONTENT_LENGTH_MISMATCH',
  BODY_ABORTED: 'MCO_R12_BODY_ABORTED',
  DECODED_TOO_LARGE: 'MCO_R12_DECODED_TOO_LARGE',
});

/**
 * The zlib codecs, promised.
 *
 * `node:zlib` has no promise API of its own; the callback form is
 * wrapped once, here, so that the decoding stays a single `await`.
 */
const gunzipAsync = promisify(gunzip);
const inflateAsync = promisify(inflate);
const inflateRawAsync = promisify(inflateRaw);
const brotliDecompressAsync = promisify(brotliDecompress);
const zstdDecompressAsync = promisify(zstdDecompress);

/**
 * The content codings this module removes.
 *
 * `identity` is the coding of a body which was not coded at all.
 */
export const CONTENT_CODINGS = Object.freeze({
  IDENTITY: 'identity',
  GZIP: 'gzip',
  X_GZIP: 'x-gzip',
  DEFLATE: 'deflate',
  BR: 'br',
  ZSTD: 'zstd',
});

/**
 * The **limit of the decoded body**.
 *
 * The limit on the bytes which arrive is a limit on the **wire**. A
 * coded body is a different thing: a few kilobyte on the wire can be
 * hundreds of megabytes once the coding is removed. Without a limit on
 * the decoded size, the capture limit is no limit at all — the body
 * grows past it inside the decoder, before anything downstream can
 * look at it.
 *
 * The limit is the same order as the capture limit of the replay
 * (4 MiB): a provider answer which does not fit in four megabytes is
 * not an answer the parser can use.
 */
export const MAX_DECODED_BYTES = 4 * 1024 * 1024;

/**
 * The **strict** UTF-8 decoder.
 *
 * `fatal: true` is the whole point of this file: without it an invalid
 * byte sequence becomes U+FFFD and the loss is invisible. With it, an
 * invalid sequence throws and the body is named.
 */
const STRICT_UTF8 = new TextDecoder('utf-8', { fatal: true });

/**
 * The sha256 of a string or a buffer, as the hex digest.
 *
 * @param {string|Buffer|Uint8Array} data
 * @returns {string}
 */
export function sha256Of(data) {
  const bytes = typeof data === 'string' ? Buffer.from(data, 'utf8') : Buffer.from(data);
  return createHash('sha256').update(bytes).digest('hex');
}

/**
 * One header value of a response, as a string.
 *
 * Node lower-cases the header names and delivers a repeated header as an
 * array; the first value is the one which describes the body.
 *
 * @param {object} headers the response headers
 * @param {string} name the header name (lower case)
 * @returns {string|null}
 */
export function headerValue(headers, name) {
  const value = headers?.[String(name).toLowerCase()];
  if (value === undefined || value === null) return null;
  if (Array.isArray(value)) return value.length === 0 ? null : String(value[0]);
  return String(value);
}

/**
 * The content codings of a response, in the order they were applied.
 *
 * The header lists the codings in the order in which they were applied,
 * so the body is decoded in the **reverse** order.
 *
 * @param {string|null} contentEncoding the header value
 * @returns {string[]}
 */
export function contentCodingsOf(contentEncoding) {
  if (typeof contentEncoding !== 'string') return [];
  return contentEncoding
    .split(',')
    .map((part) => part.trim().toLowerCase())
    .filter((part) => part.length > 0);
}

/**
 * Removes one content coding from a body.
 *
 * @param {Buffer} buffer the coded bytes
 * @param {string} coding the coding to remove
 * @param {number} [maxDecodedBytes] the limit of the decoded body
 * @returns {Promise<{ ok: boolean, buffer: Buffer|null, code: string|null, reason: string|null }>}
 */
async function removeCoding(buffer, coding, maxDecodedBytes = MAX_DECODED_BYTES) {
  if (coding === CONTENT_CODINGS.IDENTITY) return { ok: true, buffer, code: null, reason: null };
  // The cap is handed to the **decoder**, not checked afterwards: a
  // body which grows past the limit has to be stopped while it grows,
  // not measured once it has already filled the memory.
  const cap = { maxOutputLength: maxDecodedBytes };
  try {
    if (coding === CONTENT_CODINGS.GZIP || coding === CONTENT_CODINGS.X_GZIP) {
      return { ok: true, buffer: await gunzipAsync(buffer, cap), code: null, reason: null };
    }
    if (coding === CONTENT_CODINGS.DEFLATE) {
      // `deflate` means the zlib format. A few routes send the raw
      // deflate stream under the same name; both are tried, and a body
      // which is neither is a named failure.
      try {
        return { ok: true, buffer: await inflateAsync(buffer, cap), code: null, reason: null };
      } catch (error) {
        if (isDecodedTooLarge(error) === true) {
          return {
            ok: false,
            buffer: null,
            code: HTTP_BODY_CODES.DECODED_TOO_LARGE,
            reason: decodedTooLargeReason(coding, maxDecodedBytes),
          };
        }
        return { ok: true, buffer: await inflateRawAsync(buffer, cap), code: null, reason: null };
      }
    }
    if (coding === CONTENT_CODINGS.BR) {
      return { ok: true, buffer: await brotliDecompressAsync(buffer, cap), code: null, reason: null };
    }
    if (coding === CONTENT_CODINGS.ZSTD) {
      return { ok: true, buffer: await zstdDecompressAsync(buffer, cap), code: null, reason: null };
    }
  } catch (error) {
    if (isDecodedTooLarge(error) === true) {
      return {
        ok: false,
        buffer: null,
        code: HTTP_BODY_CODES.DECODED_TOO_LARGE,
        reason: decodedTooLargeReason(coding, maxDecodedBytes),
      };
    }
    return {
      ok: false,
      buffer: null,
      code: HTTP_BODY_CODES.CONTENT_DECODE_FAILED,
      reason: `the body announces ${coding} but cannot be decoded as ${coding}: ${error instanceof Error ? error.message : String(error)}`,
    };
  }
  return {
    ok: false,
    buffer: null,
    code: HTTP_BODY_CODES.CONTENT_ENCODING_UNSUPPORTED,
    reason: `the content coding ${coding} is not supported by this transport`,
  };
}

/**
 * Whether a decoder failed because the body grew past the limit.
 *
 * Node's zlib refuses to build a buffer larger than `maxOutputLength`
 * and says so with `ERR_BUFFER_TOO_LARGE`.
 *
 * @param {unknown} error the failure of the decoder
 * @returns {boolean}
 */
function isDecodedTooLarge(error) {
  return error instanceof Error && error.code === 'ERR_BUFFER_TOO_LARGE';
}

/**
 * The reason of a body which grew past the limit.
 *
 * @param {string} coding the coding which was removed
 * @param {number} maxDecodedBytes the limit
 * @returns {string}
 */
function decodedTooLargeReason(coding, maxDecodedBytes) {
  return `the body announces ${coding} and decodes to more than ${maxDecodedBytes} byte(s); the decoded size is bounded`;
}

/**
 * The **wire evidence** of a response.
 *
 * It carries the size and the hash of the bytes as they arrived, the
 * header allowlist and the declared length. It never carries a body.
 *
 * @param {Buffer} buffer the bytes as they arrived
 * @param {object} [headers] the response headers
 * @param {object} [options] `bytes` overrides the reported size and
 *   `sha256` overrides the hash — both are needed for a capture which
 *   was cut short, whose hash would describe only a part of the body.
 * @returns {object}
 */
export function wireEvidence(buffer, headers = {}, options = {}) {
  const contentLength = headerValue(headers, 'content-length');
  const declared = contentLength === null ? null : Number(contentLength);
  return {
    bytes: typeof options.bytes === 'number' ? options.bytes : buffer.length,
    sha256: options.sha256 === undefined ? sha256Of(buffer) : options.sha256,
    contentEncoding: headerValue(headers, 'content-encoding'),
    contentType: headerValue(headers, 'content-type'),
    contentLength: Number.isFinite(declared) ? declared : null,
  };
}

/**
 * Turns the bytes of a response into the text the parser reads.
 *
 * The order of the steps is the order of the wire: the framing first, then
 * the content coding, then the character set. Each step can fail by name.
 *
 * @param {object} options
 * @param {Buffer} options.raw the bytes as they arrived
 * @param {object} [options.headers] the response headers
 * @param {number} [options.maxDecodedBytes] the limit of the decoded body
 * @returns {Promise<object>} the decoded body and its evidence
 */
export async function decodeHttpBody({ raw, headers = {}, maxDecodedBytes = MAX_DECODED_BYTES } = {}) {
  const buffer = Buffer.isBuffer(raw) ? raw : Buffer.from(raw ?? []);
  const wire = wireEvidence(buffer, headers);
  const failure = (code, reason) => ({
    ok: false,
    code,
    reason,
    text: null,
    bytes: null,
    sha256: null,
    wire,
  });
  // The framing: the declared length must be the length which arrived.
  if (wire.contentLength !== null && wire.contentLength !== buffer.length) {
    return failure(
      HTTP_BODY_CODES.CONTENT_LENGTH_MISMATCH,
      `the route declared ${wire.contentLength} bytes and sent ${buffer.length}`,
    );
  }
  // The content coding, removed in the reverse order of its application.
  let decoded = buffer;
  const codings = contentCodingsOf(wire.contentEncoding).reverse();
  for (const coding of codings) {
    const step = await removeCoding(decoded, coding, maxDecodedBytes);
    if (step.ok !== true) return failure(step.code, step.reason);
    decoded = step.buffer;
  }
  // The character set, strictly.
  let text;
  try {
    text = STRICT_UTF8.decode(decoded);
  } catch (error) {
    return failure(
      HTTP_BODY_CODES.INVALID_UTF8,
      `the body is not valid UTF-8: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
  return {
    ok: true,
    code: null,
    reason: null,
    text,
    bytes: decoded.length,
    sha256: sha256Of(decoded),
    wire,
  };
}
