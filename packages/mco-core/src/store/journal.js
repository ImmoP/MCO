/**
 * The durable seam journal — bookkeeping that survives a process restart,
 * stored through the **ordinary** backend contract.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.8` (persisted metadata, TTL,
 * fail-closed deletion that is "beim nächsten Start erneut versucht"),
 * `§5.3` (the content id is the only key to the content), and review
 * findings F4 (durability) and F6 (two originals may redact to one id).
 *
 * **Why a reserved backend entry rather than new backend methods.**
 * The binding backend contract is small on purpose — `write({id, bytes, meta})`,
 * `read(id)`, `remove(id)`, optionally `has(id)`/`list()`. A journal that
 * needed `setJournal`/`getJournal` would make every backend — including the
 * ones TK-03 already ships — either non-conforming or special-cased. The
 * journal is therefore *content*: one reserved id, one JSON document, written
 * and read through exactly the same three calls as an original. Every backend
 * that can store an original can store the journal, and the seam's bookkeeping
 * is exercised by the same contract test set.
 *
 * **The reserved id** is the sha256 of a fixed domain-separation string. It is
 * length-constant lowercase hex, so it is a valid store id on every backend
 * and can never collide with a content id by accident (collision would require
 * a sha256 preimage of that constant). It is **internal**: never returned as a
 * `StoreRef`, and content whose hash equals it is refused.
 *
 * **The document.** `{ version, refs, pendingDeletions, deletedIds }`:
 *
 * - `refs` — one record per *(content id, sessionId)* pair: `kind`,
 *   `sizeBytes`, `createdAt`, `expiresAt`. The id stays the content hash
 *   (spec §5.3); the session and the TTL live here, so two sessions can hold
 *   the same content with different deadlines (F6).
 * - `pendingDeletions` — content ids whose deletion was not confirmed. Written
 *   **before** the delete attempt, so a crash cannot lose the obligation.
 * - `deletedIds` — a bounded tombstone list, so `get` can still answer L1
 *   ("was written, is gone") after the last reference was dropped.
 *
 * The serialised form is deterministic (sorted refs, sorted lists) so the same
 * state always yields the same bytes.
 */

import { STORE_ID_PATTERN } from './ref.js';
import { StoreJournalError, StoreReservedIdError, backendCodeToken } from './errors.js';
import { validateMetaField } from './meta.js';
import { STORE_JOURNAL_DOMAIN, STORE_JOURNAL_ID } from './contract.js';

/**
 * Domain separation for the reserved journal id — **one definition**, owned by
 * `./contract.js` because the id is a fact about the backend contract (the one
 * id outside the content namespace), not about this document format.
 * Re-exported under the name the seam and its tests already use.
 */
export const JOURNAL_DOMAIN = STORE_JOURNAL_DOMAIN;

/**
 * The reserved backend id. Internal: never a `StoreRef`, never a caller-facing
 * value. Exported for tests and for a future backend admin path.
 */
export const JOURNAL_ID = STORE_JOURNAL_ID;

/** Journal document version. Version 2 binds every record to one storage namespace. */
export const JOURNAL_VERSION = 2;

/** The `kind` recorded on the journal's own backend entry. */
export const JOURNAL_KIND = 'store-journal';

/** Upper bound for the tombstone list, so the journal cannot grow without limit. */
export const MAX_TOMBSTONES = 256;

/** The empty journal: a first run, or a backend that has never been written to. */
export function createEmptyJournal() {
  return { version: JOURNAL_VERSION, refs: [], pendingDeletions: [], deletedIds: [] };
}

/**
 * Throws when an id must not be used as an original id — the journal's own id.
 *
 * Exported so the guard is directly testable: a content id is a sha256, so a
 * preimage of the journal id cannot be constructed in a test.
 *
 * @param {string} id normalised id
 * @throws {StoreReservedIdError}
 */
export function assertNotReservedId(id) {
  if (normalize(id) === JOURNAL_ID) throw new StoreReservedIdError();
}

function normalize(id) {
  return String(id).trim().toLowerCase();
}

/**
 * Validates one ref record. A malformed record means the journal is corrupt,
 * which is an explicit failure — never "empty".
 *
 * @param {unknown} ref
 * @returns {{ id: string, storageId: string, authority: string, sessionId: string, kind: string, sizeBytes: number, createdAt: string, expiresAt: number | null }}
 */
function normalizeRef(ref) {
  if (ref === null || typeof ref !== 'object') throw new TypeError('ref must be an object');
  const id = normalize(ref.id);
  const storageId = normalize(ref.storageId);
  const authority = normalize(ref.authority);
  if (!STORE_ID_PATTERN.test(id)) throw new TypeError('ref id must be hex');
  if (!STORE_ID_PATTERN.test(storageId)) throw new TypeError('ref storageId must be hex');
  if (!STORE_ID_PATTERN.test(authority) || authority.length !== 64) {
    throw new TypeError('ref authority must be 64 hex characters');
  }
  validateMetaField('sessionId', ref.sessionId);
  validateMetaField('kind', ref.kind);
  if (!Number.isInteger(ref.sizeBytes) || ref.sizeBytes < 0) {
    throw new TypeError('ref sizeBytes must be a non-negative integer');
  }
  validateMetaField('createdAt', ref.createdAt);
  const expiresAt = ref.expiresAt ?? null;
  if (expiresAt !== null && !Number.isFinite(expiresAt)) {
    throw new TypeError('ref expiresAt must be null or a finite number');
  }
  return {
    id,
    storageId,
    authority,
    sessionId: ref.sessionId,
    kind: ref.kind,
    sizeBytes: ref.sizeBytes,
    createdAt: ref.createdAt,
    expiresAt,
  };
}

/**
 * Parses and validates a journal document. Throws on anything unexpected: a
 * journal that exists but cannot be read must never be mistaken for an empty
 * one — that would silently forget pending deletions (F4).
 *
 * @param {Uint8Array} bytes
 * @returns {{ version: number, refs: object[], pendingDeletions: string[], deletedIds: string[] }}
 * @throws {StoreJournalError} with `direction: 'read'`
 */
export function parseJournal(bytes) {
  let parsed;
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    parsed = JSON.parse(text);
  } catch (error) {
    throw journalError('read', error);
  }
  try {
    if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new TypeError('journal must be an object');
    }
    if (parsed.version !== JOURNAL_VERSION) throw new TypeError('unsupported journal version');
    for (const key of ['refs', 'pendingDeletions', 'deletedIds']) {
      if (!Array.isArray(parsed[key])) throw new TypeError(`${key} must be an array`);
    }
    const state = createEmptyJournal();
    for (const ref of parsed.refs) addRef(state, normalizeRef(ref));
    for (const id of parsed.pendingDeletions) state.pendingDeletions.push(normalizeIdEntry(id));
    for (const id of parsed.deletedIds) state.deletedIds.push(normalizeIdEntry(id));
    state.deletedIds = state.deletedIds.slice(-MAX_TOMBSTONES);
    return state;
  } catch (error) {
    throw journalError('read', error);
  }
}

function normalizeIdEntry(id) {
  const normalized = normalize(id);
  if (!STORE_ID_PATTERN.test(normalized)) throw new TypeError('journal id must be hex');
  return normalized;
}

/**
 * Serialises the journal deterministically: refs sorted by physical storage id,
 * lists sorted. The same state always yields the same bytes.
 *
 * @param {{ refs: object[], pendingDeletions: string[], deletedIds: string[] }} state
 * @returns {Uint8Array}
 */
export function serializeJournal(state) {
  const refs = [...state.refs]
    .map((ref) => normalizeRef(ref))
    .sort((a, b) => (a.storageId < b.storageId ? -1 : a.storageId > b.storageId ? 1 : 0));
  const document = {
    version: JOURNAL_VERSION,
    refs,
    pendingDeletions: [...new Set(state.pendingDeletions.map(normalize))].sort(),
    deletedIds: state.deletedIds.map(normalize).slice(-MAX_TOMBSTONES),
  };
  return new TextEncoder().encode(JSON.stringify(document));
}

/** A defensive copy, so a failed save never leaves a half-mutated state behind. */
export function copyJournal(state) {
  return {
    version: JOURNAL_VERSION,
    refs: state.refs.map((ref) => ({ ...ref })),
    pendingDeletions: [...state.pendingDeletions],
    deletedIds: [...state.deletedIds],
  };
}

/**
 * The earlier of two deadlines wins; `null` means "no deadline".
 *
 * @param {number | null} a
 * @param {number | null} b
 * @returns {number | null}
 */
export function minDeadline(a, b) {
  if (a === null) return b;
  if (b === null) return a;
  return Math.min(a, b);
}

/**
 * Adds a ref. Repeated puts in the same session namespace collapse into one
 * record whose deadline is the earlier of the two.
 *
 * @returns {object} the stored ref
 */
export function addRef(state, ref) {
  const existing = state.refs.find((candidate) => candidate.storageId === ref.storageId);
  if (existing) {
    existing.expiresAt = minDeadline(existing.expiresAt, ref.expiresAt);
    return existing;
  }
  const stored = { ...ref };
  state.refs.push(stored);
  return stored;
}

/**
 * Removes every ref matching the predicate.
 *
 * @returns {object[]} the removed refs
 */
export function removeRefs(state, predicate) {
  const removed = state.refs.filter(predicate);
  if (removed.length > 0) state.refs = state.refs.filter((ref) => !predicate(ref));
  return removed;
}

/** Marks a content id as awaiting deletion. */
export function addPending(state, id) {
  const normalized = normalize(id);
  if (!state.pendingDeletions.includes(normalized)) state.pendingDeletions.push(normalized);
}

/** Clears a content id from the pending list. */
export function clearPending(state, id) {
  const normalized = normalize(id);
  state.pendingDeletions = state.pendingDeletions.filter((entry) => entry !== normalized);
}

/** Records a confirmed deletion as a bounded tombstone (proof for L1 vs L3). */
export function addTombstone(state, id) {
  const normalized = normalize(id);
  state.deletedIds = state.deletedIds.filter((entry) => entry !== normalized);
  state.deletedIds.push(normalized);
  if (state.deletedIds.length > MAX_TOMBSTONES) {
    state.deletedIds = state.deletedIds.slice(-MAX_TOMBSTONES);
  }
}

/** Builds a typed journal failure carrying a whitelisted backend token only. */
export function journalError(direction, error) {
  const failure = new StoreJournalError(direction);
  const token = backendCodeToken(error);
  if (token) failure.backendCode = token;
  failure.direction = direction;
  return failure;
}

/**
 * The journal channel: loads, caches and persists the journal through the
 * injected backend's ordinary `read`/`write` calls.
 *
 * `durable` is **earned, not assumed**: it becomes true only when a journal
 * document was actually read from the backend or successfully written to it.
 * An instance that has never persisted anything — or a backend whose journal
 * write throws — reports `durable: false` instead of pretending fail-closed
 * protection exists.
 *
 * @param {{ backend: object, timestamp: () => string, metaFor: (bytes: Uint8Array) => object }} options
 */
export function createJournalChannel({ backend, timestamp, metaFor }) {
  /** @type {ReturnType<typeof createEmptyJournal> | null} */
  let state = null;
  let durable = false;

  return {
    get state() {
      return state;
    },
    get loaded() {
      return state !== null;
    },
    get durable() {
      return durable;
    },
    /**
     * Reads the journal. An **absent** entry is an empty journal (first run);
     * an entry that cannot be read or parsed is a typed failure.
     *
     * @throws {StoreJournalError}
     */
    async load() {
      if (state !== null) return state;
      let bytes;
      try {
        bytes = await backend.read(JOURNAL_ID);
      } catch (error) {
        throw journalError('read', error);
      }
      if (bytes === undefined) {
        state = createEmptyJournal();
        return state;
      }
      state = parseJournal(bytes);
      durable = true;
      return state;
    },
    /**
     * Persists the journal. The cached state only advances after the write
     * succeeded, so a failure leaves the previous state intact.
     *
     * @param {object} next
     * @throws {StoreJournalError}
     */
    async save(next) {
      const bytes = serializeJournal(next);
      try {
        await backend.write({ id: JOURNAL_ID, bytes, meta: metaFor(bytes) });
      } catch (error) {
        throw journalError('write', error);
      }
      state = next;
      durable = true;
      return next;
    },
    /**
     * Drops the cached document so the next load reads it from the backend.
     *
     * The journal is a read-modify-write document. Trusting a copy read before
     * another writer committed would lose that writer's references and pending
     * deletions, so every mutation runs under the writer lock and re-reads.
     */
    invalidate() {
      state = null;
    },
    /**
     * Re-reads the journal unconditionally and replaces the cached document.
     *
     * Reads use this so a long-lived store sees what another instance committed.
     * The read is a single backend read and a backend write is atomic, so the
     * document is always a complete snapshot — never a half-written one.
     *
     * @throws {StoreJournalError}
     */
    async reload() {
      let bytes;
      try {
        bytes = await backend.read(JOURNAL_ID);
      } catch (error) {
        throw journalError('read', error);
      }
      if (bytes === undefined) {
        state = createEmptyJournal();
        return state;
      }
      state = parseJournal(bytes);
      durable = true;
      return state;
    },
  };
}
