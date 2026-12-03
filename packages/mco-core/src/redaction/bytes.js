/**
 * Invertible byte ⇄ text codec for the redaction step.
 *
 * The redaction module works on text, the store works on bytes, and the
 * restore must return the **persisted** bytes exactly (spec §5.3: byte-wise
 * round trip of what was stored). So the decode has to be invertible and the
 * encode has to undo it exactly.
 *
 * Sources: review finding F5 (binary round-trip).
 *
 * **UTF-8 when it round-trips.** A valid UTF-8 buffer decodes and re-encodes
 * to the identical bytes, so a text payload survives untouched.
 *
 * **A true latin1 codec as the fallback.** `new TextDecoder('latin1')` is
 * **not** latin1: per the Encoding Standard it is windows-1252, so bytes
 * 0x80–0x9F decode to `€`, `‚`, `ƒ`… and a `charCodeAt(i) & 0xff` encode
 * maps them back to *different* bytes (0x80 → U+20AC → 0xAC). That silently
 * corrupts every binary payload containing such a byte. This module therefore
 * uses `String.fromCharCode`/`charCodeAt` directly, which is a bijection over
 * 0x00–0xFF, and UTF-8-decoding only when the round trip proves lossless.
 */

/** Chunk size for `String.fromCharCode.apply` — stays below argument limits. */
const CHUNK = 0x8000;

/**
 * Decodes `latin1` bytes: every byte is exactly one code unit `0x00`–`0xFF`.
 *
 * @param {Uint8Array} bytes
 * @returns {string}
 */
export function decodeLatin1(bytes) {
  let text = '';
  for (let offset = 0; offset < bytes.length; offset += CHUNK) {
    const slice = bytes.subarray(offset, Math.min(offset + CHUNK, bytes.length));
    text += String.fromCharCode(...slice);
  }
  return text;
}

/**
 * Encodes a string as `latin1`: inverse of `decodeLatin1` for every code unit
 * produced by it. Code units above 0xFF are written as their low byte, which
 * cannot happen for text this module decoded — the redaction markers are
 * ASCII.
 *
 * @param {string} text
 * @returns {Uint8Array}
 */
export function encodeLatin1(text) {
  const out = new Uint8Array(text.length);
  for (let index = 0; index < text.length; index += 1) {
    out[index] = text.charCodeAt(index) & 0xff;
  }
  return out;
}

/**
 * Decodes bytes for redaction while guaranteeing that every byte outside the
 * redacted spans can be restored exactly.
 *
 * @param {Uint8Array} bytes
 * @returns {{ text: string, encode: (value: string) => Uint8Array }}
 */
export function decodeForRedaction(bytes) {
  const decoder = new TextDecoder('utf-8', { fatal: false });
  const utf8 = decoder.decode(bytes);
  const reencoded = new TextEncoder().encode(utf8);
  if (reencoded.byteLength === bytes.byteLength) {
    let identical = true;
    for (let index = 0; index < bytes.byteLength; index += 1) {
      if (reencoded[index] !== bytes[index]) {
        identical = false;
        break;
      }
    }
    if (identical) {
      // A valid UTF-8 buffer: decode/encode is a proven bijection here. The
      // encode side drops a lone surrogate, which cannot occur in this text —
      // it came from a decoder that emits U+FFFD instead.
      return { text: utf8, encode: (value) => new TextEncoder().encode(value) };
    }
  }
  // Anything else — invalid sequences, lone continuation bytes, embedded
  // NUL/0xFF — goes through the byte-exact latin1 view.
  return { text: decodeLatin1(bytes), encode: encodeLatin1 };
}
