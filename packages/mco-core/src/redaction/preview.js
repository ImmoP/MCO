/**
 * The log-preview channel: a bounded, secret-free excerpt.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.8` (redaction before anything leaves
 * the store path), `§6.6` (secret rules), and the TK-05 acceptance doc's open
 * point — criterion 12 ("no secrets in metadata **or log previews**") was
 * previously an architectural claim without a tested surface. Review finding
 * F3 closes that: this module is the preview surface, and it is tested.
 *
 * **Order matters: redact first, truncate second.** Truncating first can cut
 * a secret in half, and a half-secret is still a secret (`sk-0123456789` is as
 * usable as the whole key when the rest was already logged elsewhere); worse,
 * it can cut *before* the part a pattern needs to recognise it, so the half
 * that survives is never detected. Redaction runs over the complete text, then
 * the excerpt is taken from the already-redacted text.
 *
 * The preview never throws on content it cannot decode: an unusable payload
 * yields a static placeholder, because a logging path that throws is a logging
 * path that gets removed.
 */

import { decodeForRedaction } from './bytes.js';
import { redactText } from './redact.js';

/** The default excerpt length, in code points. */
export const DEFAULT_PREVIEW_LENGTH = 200;

/** What a preview says when the content is not text at all. */
export const PREVIEW_PLACEHOLDER = '[unavailable]';

/**
 * Truncates by **code points**, so a surrogate pair is never split and the
 * result cannot end in a lone high surrogate (which would render as U+FFFD).
 *
 * @param {string} text
 * @param {number} maxLength
 * @returns {string}
 */
function truncateCodePoints(text, maxLength) {
  if (text.length <= maxLength) return text;
  let count = 0;
  let index = 0;
  while (index < text.length && count < maxLength) {
    const code = text.codePointAt(index);
    index += code > 0xffff ? 2 : 1;
    count += 1;
  }
  return text.slice(0, index);
}

/**
 * Builds a bounded, secret-free preview.
 *
 * @param {string | Uint8Array | unknown} content
 * @param {{ maxLength?: number }} [options]
 * @returns {{ preview: string, redacted: boolean, truncated: boolean,
 *   redactionCount: number, patternIds: string[] }}
 */
export function createSafePreview(content, options = {}) {
  const requested = options?.maxLength;
  const maxLength = Number.isInteger(requested) && requested > 0
    ? requested
    : DEFAULT_PREVIEW_LENGTH;

  let text;
  if (typeof content === 'string') {
    text = content;
  } else if (content instanceof Uint8Array) {
    // The byte view is invertible and, for a text payload, identical to the
    // UTF-8 decoding, so the preview is faithful for both.
    text = decodeForRedaction(content).text;
  } else if (content === null || content === undefined) {
    return {
      preview: '',
      redacted: false,
      truncated: false,
      redactionCount: 0,
      patternIds: [],
    };
  } else {
    // An arbitrary object is not content. Its `String()` form may contain a
    // secret in a field the detector would not see through, so it is not
    // echoed at all.
    return {
      preview: PREVIEW_PLACEHOLDER,
      redacted: false,
      truncated: false,
      redactionCount: 0,
      patternIds: [],
    };
  }

  const result = redactText(text);
  const preview = truncateCodePoints(result.text, maxLength);

  return {
    preview,
    redacted: result.redacted,
    truncated: result.text.length > preview.length,
    redactionCount: result.redactionCount,
    patternIds: [...result.patternIds],
  };
}
