/**
 * Adapter: a TK-03-style backend (`put` / `get` / `delete` / `close`) exposed
 * through the **binding backend contract** (`write` / `read` / `remove` /
 * `close`) of `../contract.js`.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (all backends pass the same
 * contract test set), `§5.8` (fail-closed deletion), `§13` NF-13;
 * `docs/development/tk-05-backend-contract.md`.
 *
 * **Why an adapter and not a rename.** TK-03 (`src/store-backends.js`) ships
 * its backends against one vocabulary — content-addressed `put(content, meta)`
 * that returns the derived ref, `get(ref)`, `delete(ref)`. The seam speaks a
 * different one: `write({id, bytes, meta})`, `read(id)`, `remove(id)`. The two
 * vocabularies stay separate: the adapter is the only place that translates
 * between them, so the seam never imports a storage module and the backends
 * never learn the seam's vocabulary.
 *
 * **The reserved id.** The seam keeps its journal as an ordinary entry under a
 * reserved id (`STORE_JOURNAL_ID`), which is by definition not the hash of the
 * journal bytes. A backend that only content-addresses cannot store it, so
 * TK-03 gained an optional explicit-id form of `put` (see
 * `docs/development/tk-05-backend-contract.md §5a`). The adapter declares that
 * capability explicitly — never by sniffing `put.length`, which is unreliable
 * — and hands the backend a predicate that authorises **only**
 * `STORE_JOURNAL_ID`. A backend without the capability keeps the strict
 * content-addressed behaviour: the write is refused instead of landing under
 * the wrong id.
 *
 * **What this file deliberately does not contain.** No redaction import, no
 * filesystem or database driver import — only the backend object that was
 * handed in. A backend is anything with `put` / `get` / `delete`; where it
 * puts the bytes is not this module's business.
 */

import { assertStoreBackend, STORE_JOURNAL_ID, StoreContractError } from '../contract.js';
import { deriveStorageId, deriveStoreId, META_ALLOWLIST } from '../ref.js';

/** Stable `code` values of the adapter. Messages never carry a value. */
export const TK03_ADAPTER_CODES = Object.freeze({
  LEGACY_OBJECT: 'MCO_STORE_ADAPTER_LEGACY_OBJECT',
  LEGACY_METHOD_MISSING: 'MCO_STORE_ADAPTER_LEGACY_METHOD_MISSING',
  LEGACY_METHOD_NOT_FUNCTION: 'MCO_STORE_ADAPTER_LEGACY_METHOD_NOT_FUNCTION',
  ID_MISMATCH: 'MCO_STORE_ADAPTER_ID_MISMATCH',
  READ_RESULT_TYPE: 'MCO_STORE_ADAPTER_READ_RESULT_TYPE',
  WRITE_RESULT_TYPE: 'MCO_STORE_ADAPTER_WRITE_RESULT_TYPE',
});

const MESSAGES = Object.freeze({
  LEGACY_OBJECT: 'a legacy store backend must be an object',
  LEGACY_METHOD_MISSING: 'a legacy store backend is missing a required method',
  LEGACY_METHOD_NOT_FUNCTION: 'a legacy store backend method is not a function',
  ID_MISMATCH: 'the legacy store backend stored the value under a different id',
  ID_NOT_CONTENT_ADDRESSED: 'the legacy store backend is content-addressed and cannot store this id',
  READ_RESULT_TYPE: 'the legacy store backend returned an unsupported value type',
  WRITE_RESULT_TYPE: 'the legacy store backend did not return a store reference',
});

const HEX_ID = /^[0-9a-f]{64}$/;
const encoder = new TextEncoder();

/**
 * Wraps a TK-03-style backend in the binding contract.
 *
 * @param {{ put: Function, get: Function, delete: Function, close?: Function }} legacy
 * @param {object} [options]
 * @param {() => Promise<void>} [options.close] finaliser, defaults to
 *   forwarding to `legacy.close()`
 * @param {boolean} [options.supportsExplicitId=false] the backend accepts the
 *   explicit-id form of `put` (TK-03 with the reserved-namespace argument).
 *   Capability is declared, never sniffed: `put.length` is unreliable and a
 *   probe would issue a real write.
 * @returns {{ write: Function, read: Function, remove: Function, close: Function }}
 *   an object that has already passed `assertStoreBackend`
 */
export function createTk03BackendAdapter(legacy, options = {}) {
  assertLegacyBackend(legacy);
  const finalClose = options.close ?? (() => forwardClose(legacy));
  const supportsExplicitId = options.supportsExplicitId === true;

  /** `close` is forwarded at most once, however often it is called. */
  let closing;

  const adapter = {
    /**
     * Stores bytes under the id the seam derived.
     *
     * Two paths, decided by the declared capability:
     *
     * - **Content entry.** The id must be `sha256(bytes)`. A backend that
     *   returns another id means the two derivations disagree, which is a hard
     *   failure: accepting it would hand out a reference that reads back under
     *   a different id.
     * - **The reserved entry.** With `supportsExplicitId`, the seam's journal
     *   id is passed through to the backend's explicit-id `put`. It is the only
     *   id outside the content namespace the adapter will ever pass, and the
     *   backend's predicate confirms it.
     *
     * Either way the returned ref id must equal the requested id. The
     * rejection is content-free by construction: ids are hashes of the content,
     * so the message is a fixed sentence; the code says what happened and
     * `returnedIdWellFormed` says whether the value the backend returned was
     * even shaped like an id. The two ids themselves are never placed in the
     * error.
     *
     * @param {{ id: string, bytes: Uint8Array, meta: object }} entry
     * @returns {Promise<void>}
     */
    async write(entry) {
      const id = normalizeId(entry?.id);
      const bytes = toBytes(entry?.bytes);
      const meta = allowlistedMeta(entry?.meta);

      // Exactly three id classes are accepted: the content address, a
      // session-isolated key derived from that address and the metadata's
      // session, and the single reserved journal id on an explicit-id backend.
      const contentId = deriveStoreId(bytes);
      const contentAddressed = contentId === id;
      const scoped = contentAddressed
        || (typeof meta.sessionId === 'string'
          && deriveStorageId(contentId, meta.sessionId) === id);
      const reserved = supportsExplicitId && id === STORE_JOURNAL_ID;
      if (!scoped && !reserved) {
        throw new StoreContractError(MESSAGES.ID_NOT_CONTENT_ADDRESSED, {
          code: TK03_ADAPTER_CODES.ID_MISMATCH,
          method: 'write',
          field: 'id',
        });
      }

      const ref = await legacy.put(
        bytes,
        meta,
        supportsExplicitId
          ? { contentId, id, isReservedId: (candidate) => candidate === id }
          : undefined,
      );
      const returned = typeof ref?.id === 'string' ? ref.id.toLowerCase() : undefined;

      if (returned === undefined) {
        throw new StoreContractError(MESSAGES.WRITE_RESULT_TYPE, {
          code: TK03_ADAPTER_CODES.WRITE_RESULT_TYPE,
          method: 'write',
        });
      }
      // Belt and braces: a backend that canonicalises or salts its ids still
      // must not store this value under a different one.
      if (returned !== id) {
        throw new StoreContractError(MESSAGES.ID_MISMATCH, {
          code: TK03_ADAPTER_CODES.ID_MISMATCH,
          method: 'write',
          field: 'id',
          returnedIdWellFormed: HEX_ID.test(returned),
        });
      }
    },

    /**
     * Reads the bytes stored under `id`.
     *
     * TK-03's backends return a `string` when the value was written as text
     * and a `Uint8Array` (a `Buffer`, in practice) when it was written as
     * bytes. A `string` is re-encoded as UTF-8, which is exactly how the text
     * was encoded on the way in: a UTF-8 text payload and the byte-identical
     * blob therefore decode to the same bytes, and `read` stays
     * byte-oriented for the seam. `undefined` is the **only** absence signal —
     * an empty result is an error, not a miss.
     *
     * @param {string} id
     * @returns {Promise<Uint8Array | undefined>}
     */
    async read(id) {
      const value = await legacy.get({ id: normalizeId(id) });
      if (value === undefined) return undefined;
      if (typeof value === 'string') return encoder.encode(value);
      if (value instanceof Uint8Array) return Uint8Array.from(value);
      throw new StoreContractError(MESSAGES.READ_RESULT_TYPE, {
        code: TK03_ADAPTER_CODES.READ_RESULT_TYPE,
        method: 'read',
      });
    },

    /**
     * Removes the entry under `id`.
     *
     * TK-03's backends already treat a missing entry as a successful no-op
     * (`delete` of an absent id is not an error). Every other error is passed
     * through untouched: the seam counts a failed deletion as **not deleted**
     * and retries it on the next start (spec §5.8), so swallowing an error
     * here would turn a fail-closed deletion into a silent leak.
     *
     * @param {string} id
     * @returns {Promise<void>}
     */
    async remove(id) {
      await legacy.delete({ id: normalizeId(id) });
    },

    /** Forwards `close` once; later calls resolve without touching `legacy`. */
    async close() {
      closing ??= (async () => {
        await finalClose();
      })();
      return closing;
    },
  };

  // Optional capabilities are forwarded only when the backend offers them.
  // Enumeration is what lets the seam sweep an entry a crash left without a
  // journal reference; a lock is what makes the single-writer rule real across
  // processes instead of only inside this one.
  if (typeof legacy.list === 'function') {
    adapter.list = async () => (await legacy.list()).map((entry) => ({
      id: normalizeId(entry.id),
      meta: entry.meta ?? {},
    }));
  }
  if (typeof legacy.acquireLock === 'function') {
    adapter.acquireLock = (owner) => legacy.acquireLock(owner);
    adapter.releaseLock = (owner) => legacy.releaseLock(owner);
  }

  // Fail fast: a shape that does not satisfy the contract must not reach the
  // seam, where the failure would surface much later as a lost original.
  return assertStoreBackend(adapter);
}

/**
 * Validates the legacy vocabulary. Only shape is checked — `put`/`get`/
 * `delete` must be functions, `close` must be a function when present.
 *
 * @param {unknown} legacy
 */
function assertLegacyBackend(legacy) {
  if (legacy === null || typeof legacy !== 'object') {
    throw new StoreContractError(MESSAGES.LEGACY_OBJECT, {
      code: TK03_ADAPTER_CODES.LEGACY_OBJECT,
    });
  }
  for (const method of ['put', 'get', 'delete']) {
    const value = legacy[method];
    if (typeof value === 'function') continue;
    if (value === undefined) {
      throw new StoreContractError(MESSAGES.LEGACY_METHOD_MISSING, {
        code: TK03_ADAPTER_CODES.LEGACY_METHOD_MISSING,
        method,
      });
    }
    throw new StoreContractError(MESSAGES.LEGACY_METHOD_NOT_FUNCTION, {
      code: TK03_ADAPTER_CODES.LEGACY_METHOD_NOT_FUNCTION,
      method,
    });
  }
  if (legacy.close !== undefined && typeof legacy.close !== 'function') {
    throw new StoreContractError(MESSAGES.LEGACY_METHOD_NOT_FUNCTION, {
      code: TK03_ADAPTER_CODES.LEGACY_METHOD_NOT_FUNCTION,
      method: 'close',
    });
  }
}

/** Forwards to the legacy finaliser, if it has one. */
function forwardClose(legacy) {
  return typeof legacy.close === 'function' ? legacy.close() : undefined;
}

/** Lowercase-hex, and nothing about the content. */
function normalizeId(id) {
  return String(id).trim().toLowerCase();
}

/** Bytes are accepted as `Uint8Array`/`Buffer`; a string is UTF-8 encoded. */
function toBytes(bytes) {
  if (typeof bytes === 'string') return encoder.encode(bytes);
  if (bytes instanceof Uint8Array) return bytes;
  throw new TypeError('store entry bytes must be a Uint8Array or a string');
}

/**
 * Only the declared metadata travels on to the backend. The seam already
 * restricts the metadata it hands over; the adapter repeats the restriction so
 * that a direct caller of the adapter cannot smuggle provider, manifest, model
 * or cost data past the seam (spec §5.8).
 */
function allowlistedMeta(meta) {
  const record = {};
  if (meta === null || typeof meta !== 'object') return record;
  for (const key of META_ALLOWLIST) {
    if (meta[key] !== undefined) record[key] = meta[key];
  }
  return record;
}
