/**
 * Store references and original metadata — the value types of the
 * `OriginalStore` seam.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (interface sketch), `§5.3`
 * (id derived from the content, lowercase-hex), `§5.8` (what is written to
 * the store), `§11.7` (c) case-insensitivity, (d) short ids for MAX_PATH.
 *
 * The id is a **content hash**: same bytes ⇒ same id, different bytes ⇒
 * different id. It deliberately does **not** depend on `createdAt` or any
 * other timestamp, so a re-run over the same content yields the same id and
 * the same bytes (determinism, spec §13 NF-9). Sessions and TTL deadlines are
 * *references* to that id and live in the seam's journal (`journal.js`), so
 * two sessions can hold the same content without either owning the id (F6).
 */

import { createHash, randomBytes } from 'node:crypto';

import { StoreMetaError } from './errors.js';
import { validateMetaField } from './meta.js';

/**
 * The metadata fields the seam declares. Everything outside this list is
 * rejected — no provider, manifest, model or cost metadata may be smuggled
 * into the store (spec §5.8, `docs/planning/draft-05-laufzeit-storage-ci.md
 * §4.6`).
 */
export const META_ALLOWLIST = Object.freeze([
  'kind',
  'toolName',
  'toolCallId',
  'sessionId',
  'createdAt',
  'sizeBytes',
]);

/** Length of the derived id in hex characters (sha256 ⇒ 64). */
export const STORE_ID_LENGTH = 64;

/** Lowercase-hex check — ids are case-insensitive by construction. */
export const STORE_ID_PATTERN = /^[0-9a-f]+$/;

/**
 * Converts content into the bytes that are hashed and persisted.
 *
 * `string` content is encoded as UTF-8; `Uint8Array` content is used
 * verbatim. The encoding is explicit so the same content always yields the
 * same bytes on every platform.
 *
 * @param {string | Uint8Array} content
 * @returns {Uint8Array}
 */
export function toBytes(content) {
  if (typeof content === 'string') return new TextEncoder().encode(content);
  if (content instanceof Uint8Array) return content;
  throw new TypeError('content must be a string or a Uint8Array');
}

/**
 * Derives the store id from the content: lowercase-hex sha256.
 *
 * The id is the **only** key to the resolution (spec §5.3, invariant V1) and
 * is short enough to be used as a file name without hitting `MAX_PATH`
 * (spec §11.7 (d)).
 *
 * @param {string | Uint8Array} content
 * @returns {string} lowercase-hex id
 */
export function deriveStoreId(content) {
  return createHash('sha256').update(toBytes(content)).digest('hex');
}

/**
 * Derives the physical backend key for one session-owned copy. The public id
 * remains the SHA-256 content id; the storage key binds it to an unguessable
 * session authority so a bare hash cannot address another session's bytes.
 */
export function deriveStorageId(contentId, sessionId) {
  const id = normalizeStoreId(contentId);
  return createHash('sha256')
    .update('mco:originals:session:v1\0', 'utf8')
    .update(String(sessionId), 'utf8')
    .update('\0', 'utf8')
    .update(id, 'utf8')
    .digest('hex');
}

/** Generates the opaque authority carried by a session-bound StoreRef. */
export function createRefAuthority() {
  return randomBytes(32).toString('hex');
}

/**
 * Normalises an id for lookup: lowercase hex, no surrounding whitespace.
 *
 * Windows and macOS are case-insensitive filesystems, so the lookup must be
 * case-insensitive too (spec §11.7 (c)).
 *
 * @param {string} id
 * @returns {string}
 */
export function normalizeStoreId(id) {
  return String(id).trim().toLowerCase();
}

/**
 * Builds a session-bound `StoreRef`. `id` remains the SHA-256 content id;
 * `sessionId` plus the opaque authority select exactly one isolated copy.
 *
 * @param {{ id: string, kind: string, sizeBytes: number, sessionId?: string, authority?: string }} fields
 */
export function createStoreRef({ id, kind, sizeBytes, sessionId, authority }) {
  const normalized = normalizeStoreId(id);
  if (!STORE_ID_PATTERN.test(normalized)) throw new TypeError('store id must be lowercase-hex');
  if (typeof kind !== 'string' || kind.length === 0) {
    throw new TypeError('store ref requires a kind');
  }
  if (!Number.isInteger(sizeBytes) || sizeBytes < 0) {
    throw new TypeError('store ref requires a non-negative integer sizeBytes');
  }
  const ref = { id: normalized, kind, sizeBytes };
  if (sessionId !== undefined || authority !== undefined) {
    validateMetaField('sessionId', sessionId);
    if (typeof authority !== 'string' || !/^[0-9a-f]{64}$/.test(authority)) {
      throw new TypeError('store ref authority must be 64 lowercase-hex characters');
    }
    ref.sessionId = sessionId;
    ref.authority = authority;
  }
  return Object.freeze(ref);
}

/**
 * Builds an `OriginalMeta`, enforcing the allowlist **and** the strict shape
 * of every persisted string (review finding F3).
 *
 * Unknown fields are **rejected** rather than silently dropped: a caller that
 * smuggles provider metadata in must learn about it, not have it vanish. A
 * field that violates its documented shape is rejected with `StoreMetaError`,
 * which names the field and never echoes the value.
 *
 * @param {object} fields
 * @returns {Readonly<object>}
 * @throws {StoreMetaError}
 */
export function createOriginalMeta(fields) {
  if (fields === null || typeof fields !== 'object') {
    throw new TypeError('original meta must be an object');
  }
  const unknown = Object.keys(fields).filter((key) => !META_ALLOWLIST.includes(key));
  if (unknown.length > 0) {
    throw new TypeError(`unknown original metadata: ${unknown.join(', ')}`);
  }
  if (typeof fields.kind !== 'string' || fields.kind.length === 0) {
    throw new StoreMetaError('kind');
  }
  if (!Number.isInteger(fields.sizeBytes) || fields.sizeBytes < 0) {
    throw new TypeError('original meta requires a non-negative integer sizeBytes');
  }
  validateMetaField('kind', fields.kind);
  const meta = {
    kind: fields.kind,
    createdAt: fields.createdAt ?? new Date(0).toISOString(),
    sizeBytes: fields.sizeBytes,
  };
  validateMetaField('createdAt', meta.createdAt);
  for (const field of ['toolName', 'toolCallId', 'sessionId']) {
    if (fields[field] === undefined) continue;
    validateMetaField(field, fields[field]);
    meta[field] = fields[field];
  }
  return Object.freeze(meta);
}

/**
 * The metadata as it is handed to the backend: exactly the allowlisted
 * fields, in a stable order, and nothing else.
 *
 * @param {object} meta
 * @returns {object}
 */
export function metaToRecord(meta) {
  const record = {};
  for (const key of META_ALLOWLIST) {
    if (meta[key] !== undefined) record[key] = meta[key];
  }
  return record;
}
