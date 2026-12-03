/**
 * Original metadata: strict shapes for every **persisted** string.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.8` (the metadata written to the
 * store), `§5.10` (no host/provider knowledge in the core), and review
 * finding F3 — the metadata allowlist stops unknown fields, but not a secret
 * *inside* an allowed field.
 *
 * **Two layers, deliberately separate (decision A).**
 *
 * 1. This module is the *seam-side* layer. It knows no pattern catalogue and
 *    imports nothing from `src/redaction/`: it enforces a closed, printable
 *    shape per field. A field that does not match is refused with
 *    `StoreMetaError`, which names the **field** and never the value.
 * 2. The *content-aware* layer is injected (`sanitizeMeta`), so the store
 *    never imports the redaction module. `src/integration.js` supplies a
 *    detector-backed hook; the seam requires it in apply mode.
 *
 * A shape can be strict without being secret-proof — a `sessionId` of 40 `A`
 * characters is a legal shape. That is exactly why layer 2 exists and why
 * apply mode requires both.
 */

import { StoreMetaError } from './errors.js';

/**
 * The persisted fields and their closed shapes. Every rule bounds the length
 * and restricts the character set to printable ASCII, so no control
 * character, newline, quote or non-ASCII byte can reach the backend through
 * the metadata channel.
 *
 * `createdAt` must be the exact ISO-8601 UTC form the seam itself emits
 * (`new Date().toISOString()`), which is what the spec's metadata list calls
 * for.
 */
export const META_FIELD_RULES = Object.freeze({
  kind: Object.freeze({ maxLength: 64, pattern: /^[A-Za-z0-9._:-]+$/ }),
  toolName: Object.freeze({ maxLength: 64, pattern: /^[A-Za-z0-9._:-]+$/ }),
  toolCallId: Object.freeze({ maxLength: 128, pattern: /^[A-Za-z0-9._:-]+$/ }),
  sessionId: Object.freeze({ maxLength: 128, pattern: /^[A-Za-z0-9._:-]+$/ }),
  createdAt: Object.freeze({
    maxLength: 24,
    pattern: /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/,
  }),
});

/** The persisted string fields, in a stable order. */
export const META_STRING_FIELDS = Object.freeze(Object.keys(META_FIELD_RULES));

/**
 * Validates one persisted metadata string.
 *
 * @param {string} field a key of `META_FIELD_RULES`
 * @param {unknown} value
 * @throws {StoreMetaError} naming the field only — never the value
 */
export function validateMetaField(field, value) {
  const rule = META_FIELD_RULES[field];
  if (!rule) throw new StoreMetaError(field);
  if (typeof value !== 'string') throw new StoreMetaError(field);
  if (value.length === 0 || value.length > rule.maxLength) throw new StoreMetaError(field);
  if (!rule.pattern.test(value)) throw new StoreMetaError(field);
  if (field === 'createdAt') {
    // The shape alone admits 2026-13-45T99:99:99.999Z; a real instant does
    // not, and an unparseable timestamp would poison the journal.
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime()) || parsed.toISOString() !== value) {
      throw new StoreMetaError(field);
    }
  }
}


