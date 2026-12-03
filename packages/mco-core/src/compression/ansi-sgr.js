/**
 * Strict ANSI-SGR view for classification and security checks.
 * Never use this value as a persisted or emitted replacement.
 * Unknown escape sequences are refused.
 *
 * **Unpaired surrogates are refused too.** The view's contract is "a string a
 * strategy may classify", and classification feeds `byteLengthOf`,
 * `detectSecret` and eventually the store. A lone UTF-16 surrogate is not
 * representable in UTF-8: `TextEncoder` silently substitutes U+FFFD, so the
 * persist acknowledgement's own size/content check fails and the compression
 * is refused with `MCO_COMPRESS_PERSISTENCE_INVALID` — a diagnostic that
 * blames storage for a content defect, and one a hostile tool result can
 * trigger at will. Refusing at the view keeps the failure where it belongs:
 * a `MCO_COMPRESS_PROTECTED` bypass before any callback runs.
 *
 * The check runs on the **input**, not on the stripped view: removing an SGR
 * sequence can bring two surrogate halves together, so a view that looks well
 * formed does not prove that the bytes it came from survive a round trip.
 *
 * `\uFFFD` itself stays valid: it is what a decoder produces for bytes that
 * were already lost, and it is representable.
 */

/** A high or low surrogate that is not paired with its counterpart. */
const UNPAIRED_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/;

export function ansiSgrView(text) {
  if (typeof text !== 'string') return null;
  if (UNPAIRED_SURROGATE.test(text)) return null;

  const view = text.replace(/\u001b\[[0-9;]*m/g, '');

  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(view) ? null : view;
}
