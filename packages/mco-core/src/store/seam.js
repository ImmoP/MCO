/**
 * The `OriginalStore` seam — persistence of originals plus loss detection.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (the interface sketch),
 * `§5.8` (what is written, TTL, fail-closed deletion, analyse mode),
 * `§5.3` (L1–L4), `§5.5` (original before compression), `§13` NF-11/NF-12/NF-13,
 * `§11.7` (store path traps), `docs/planning/draft-05-laufzeit-storage-ci.md
 * §4.3` (seam), `§4.5` (backend/IO traps), `§4.6` (store contents), and the
 * TK-05 security review (findings F1, F3, F4, F5, F6).
 *
 * **The seam is backend-neutral.** The public surface below mentions no
 * storage type: a reader of this file cannot tell whether the bytes end up
 * in a database, in files or nowhere at all. The concrete backends are
 * injected (TK-03); the in-memory backend shipped here is a **test double**,
 * not a production backend.
 *
 * **Redaction is injected, not imported** (decision A): `src/store/` never
 * imports `src/redaction/`. The seam calls the injected redactor *before* the
 * write (NF-12) and validates the injected metadata hook *before* the write
 * (F3). Apply mode **requires both** — a store that could silently persist
 * unredacted bytes is unconstructable, not merely discouraged (F1).
 *
 * **Bookkeeping is durable** (F4): the seam's index of references, TTL
 * deadlines and pending deletions lives in one reserved backend entry
 * (see `journal.js`), written through the ordinary `write`/`read`/`remove`
 * contract. `start()` therefore retries a failed deletion in a *new process*,
 * `expire()` honours a deadline it never saw being set, and `purge()` finds a
 * session it never wrote.
 *
 * **One content id may carry several references** (F6): the id stays the hash
 * of the redacted bytes (spec §5.3); the session and the TTL belong to the
 * reference in the journal. The content is deleted when its **last** reference
 * goes, never before.
 */

import {
  createOriginalMeta,
  createStoreRef,
  createRefAuthority,
  deriveStorageId,
  deriveStoreId,
  metaToRecord,
  META_ALLOWLIST,
  normalizeStoreId,
  toBytes,
} from './ref.js';

import { acquireWriterLock, writerScope } from './lock.js';

import { LossTracker } from './loss.js';

import {
  StoreBackendRequiredError,
  StoreBypassError,
  StoreJournalError,
  StoreLockError,
  StorePurgeScopeError,
  StoreSessionRequiredError,
  StoreMetaSecretError,
  StoreRedactionError,
  StoreRedactionRequiredError,
  StoreSizeError,
  StoreWriteError,
  backendCodeToken,
  storeDiagnostic,
} from './errors.js';

import { assertStoreBackend } from './contract.js';

import { META_STRING_FIELDS, validateMetaField } from './meta.js';

import {
  JOURNAL_ID,
  JOURNAL_KIND,
  addPending,
  addRef,
  addTombstone,
  assertNotReservedId,
  clearPending,
  copyJournal,
  createJournalChannel,
  removeRefs,
} from './journal.js';

/** Operating modes of the seam (spec §8.1, §8.2). */
export const STORE_MODES = Object.freeze({
  ANALYZE: 'analyze',
  APPLY: 'apply',
});

/** Default ceiling for a single stored value — an oversized value is refused. */
export const DEFAULT_MAX_BYTES = 8 * 1024 * 1024;

/**
 * The backend contract the seam expects. Deliberately free of any storage
 * type — a backend is anything that can write, read and remove byte entries
 * under a lowercase-hex id.
 *
 * `write`/`read`/`remove` are the **whole** binding contract. `list` and `has`
 * are strictly optional: the seam never needs them for correctness, because
 * its index of references, TTL deadlines and pending deletions is stored as a
 * reserved backend entry through `write`/`read` (see `journal.js`). A backend
 * without `list` therefore supports `purge`, `expire` and `start` after a
 * restart just as well as one with it. `list` is used for one extra
 * best-effort sweep of *unreferenced* content entries in `start()`.
 *
 * Every backend failure is caught by the seam and reduced to a code of the
 * closed `STORE_DIAGNOSTICS` taxonomy (plus at most a short `backendCode`
 * token). A backend message never reaches a caller.
 *
 * @typedef {object} StoreBackend
 * @property {(entry: { id: string, bytes: Uint8Array, meta: object }) => Promise<void>} write
 *   writes (or overwrites) one entry under `id`
 * @property {(id: string) => Promise<Uint8Array | undefined>} read
 *   returns the bytes or `undefined` when the entry does not exist
 * @property {(id: string) => Promise<void>} remove
 *   deletes the entry; must resolve even when the entry is absent
 * @property {() => Promise<Array<{ id: string, bytes?: Uint8Array, meta: object }>>} [list]
 *   optional enumeration, used only for the unreferenced-content sweep
 * @property {(id: string) => Promise<boolean>} [has]
 *   optional existence probe, used only to avoid rewriting identical content
 */

/**
 * An in-memory backend — a **test double**, not a production backend.
 *
 * It implements only the binding contract plus the optional `list`/`has`
 * helpers; the journal is stored in it as an ordinary entry, so a restart test
 * over one shared instance really reconstructs the seam's state from bytes.
 *
 * @param {{ seed?: Array<{ id: string, bytes: Uint8Array, meta?: object }> }} [options]
 */
export function createMemoryBackend(options = {}) {
  /** @type {Map<string, { bytes: Uint8Array, meta: object }>} */
  const entries = new Map();
  for (const entry of options.seed ?? []) {
    entries.set(normalizeStoreId(entry.id), { bytes: entry.bytes, meta: entry.meta ?? {} });
  }

  return {
    /** @type {StoreBackend['write']} */
    async write(entry) {
      entries.set(normalizeStoreId(entry.id), { bytes: entry.bytes, meta: entry.meta });
    },
    /** @type {StoreBackend['read']} */
    async read(id) {
      const entry = entries.get(normalizeStoreId(id));
      return entry ? entry.bytes : undefined;
    },
    /** @type {StoreBackend['remove']} */
    async remove(id) {
      entries.delete(normalizeStoreId(id));
    },
    async list() {
      return [...entries.entries()].map(([id, entry]) => ({
        id,
        bytes: entry.bytes,
        meta: entry.meta,
      }));
    },
    async has(id) {
      return entries.has(normalizeStoreId(id));
    },
  };
}

/**
 * Builds the `OriginalStore` seam.
 *
 * @param {object} [options]
 * @param {StoreBackend} [options.backend] the injected backend; defaults to the
 *   in-memory test double
 * @param {'analyze' | 'apply'} [options.mode] **`analyze` is the default** and
 *   persists nothing at all (spec §8.1)
 * @param {(content: string | Uint8Array) => string | Uint8Array | Promise<string | Uint8Array>} [options.redactor]
 *   the injected redactor, called with the content and nothing else. It is
 *   called **before** the write, so the store only ever sees redacted bytes
 *   (NF-12). **Required** in apply mode: constructing an apply store without
 *   it throws `StoreRedactionRequiredError` (F1).
 * @param {(record: object) => void} [options.sanitizeMeta]
 *   the injected metadata check, called with the allowlisted metadata as it
 *   would be persisted. It must throw when a field still contains a secret.
 *   **Required** in apply mode (F3).
 * @param {number} [options.maxBytes] ceiling for a single stored value
 * @param {() => number} [options.now] clock in epoch milliseconds
 * @param {() => string} [options.timestamp] ISO timestamp source
 * @returns {object} the store seam
 */
export function createOriginalStore(options = {}) {
  // Only an **absent** backend means "use the default" in analyse mode, which
  // persists nothing. `null` is a value the caller passed and is validated —
  // `??` would silently substitute the in-memory double for it, turning a
  // wiring mistake into a store that looks healthy and loses everything on
  // exit.
  const mode = options.mode ?? STORE_MODES.ANALYZE;
  if (mode !== STORE_MODES.ANALYZE && mode !== STORE_MODES.APPLY) {
    throw new RangeError(`unknown store mode: ${mode}`);
  }
  const backend = options.backend === undefined ? createMemoryBackend() : options.backend;
  const maxBytes = options.maxBytes ?? DEFAULT_MAX_BYTES;
  const now = options.now ?? (() => Date.now());
  const timestamp = options.timestamp ?? (() => new Date(now()).toISOString());

  if (!Number.isInteger(maxBytes) || maxBytes < 0) {
    throw new TypeError('maxBytes must be a non-negative integer');
  }

  // --- redaction enforcement (F1) -----------------------------------------
  // A supplied option must be a function; an absent option is only allowed in
  // analyse mode, which writes nothing. The check runs at **construction**,
  // before any backend call: a misconfigured store cannot be used at all.
  const missing = [];
  for (const name of ['redactor', 'sanitizeMeta']) {
    const supplied = options[name];
    if (supplied === undefined) {
      if (mode === STORE_MODES.APPLY) missing.push(name);
      continue;
    }
    if (typeof supplied !== 'function') missing.push(name);
  }
  if (missing.length > 0) throw new StoreRedactionRequiredError(missing);

  // Apply mode persists, so it must not be constructible on the in-memory test
  // double: a caller who forgot to wire the production backend would get a
  // store that confirms every write and loses it with the process (review
  // finding P2, round 2). The check runs at construction, before any backend
  // call, and cannot be waived by an option. Analyse mode keeps the implicit
  // double because it persists nothing; the redaction gate above runs first so
  // a doubly misconfigured store still names the missing hooks.
  if (mode === STORE_MODES.APPLY && options.backend === undefined) {
    throw new StoreBackendRequiredError();
  }

  // The backend is validated at **construction** (F2), in both modes: a shape
  // that does not satisfy the contract must not reach the seam, where the
  // failure would surface much later as a lost original. The check is
  // synchronous, content-free and free of side effects, so deferring it buys
  // nothing — and an analyse store carries the same object a caller may later
  // rebuild as apply.
  assertStoreBackend(backend);

  /** @type {(content: string | Uint8Array) => unknown} */
  const redactor = options.redactor;
  /** @type {((record: object) => void) | undefined} */
  const sanitizeMeta = options.sanitizeMeta;


  const losses = new LossTracker();
  const writerOwner = createRefAuthority();

  /**
   * Runs one journal mutation as the sole writer.
   *
   * Two levels, both required:
   *
   * 1. **Within this instance** the operations are queued, because the lock
   *    below is re-entrant for one owner: two overlapping `put`s would each
   *    load the journal, mutate their own copy and save it — the later save
   *    would drop the earlier reference.
   * 2. **Against other instances** the backend lock or the process-wide lock
   *    in `lock.js` applies; a second writer is refused with `StoreLockError`
   *    rather than corrupting the index (T6).
   *
   * The journal cache is dropped inside the critical section, so the mutation
   * always starts from a fresh read.
   */
  let mutationQueue = Promise.resolve();
  function withWriter(operation) {
    const run = mutationQueue.then(async () => {
      const release = await acquireWriterLock(backend, writerOwner);
      try {
        journal.invalidate();
        return await operation();
      } finally {
        await release();
      }
    });
    // Keep the chain alive after a rejection: the next operation must still run.
    mutationQueue = run.then(() => undefined, () => undefined);
    return run;
  }

  const journal = createJournalChannel({
    backend,
    timestamp,
    metaFor(bytes) {
      return { kind: JOURNAL_KIND, sizeBytes: bytes.byteLength, createdAt: timestamp() };
    },
  });

  /**
   * Content ids written by this instance whose journal record could not be
   * persisted. They are unreachable by any reference, so the next successful
   * journal write marks them as pending deletions instead of leaking them.
   *
   * @type {Set<string>}
   */
  const unrecordedContent = new Set();

  // --- helpers ------------------------------------------------------------

  function diagnosticResult(code, backendCode) {
    const diagnostic = storeDiagnostic(code, backendCode);
    return Object.freeze({
      ok: false,
      pending: false,
      code: diagnostic.code,
      message: diagnostic.message,
      ...(diagnostic.backendCode ? { backendCode: diagnostic.backendCode } : {}),
    });
  }

  /**
   * A loss marking carries the `kind` **the store recorded** for the id, never
   * the one the caller put on the reference. A caller-supplied string is
   * unvalidated input: echoing it into a durable marking (and from there into a
   * log) would reopen the metadata channel F3 closes.
   */
  function markLoss({ code, id, kind, detailCode, extra }) {
    const diagnostic = storeDiagnostic(detailCode);
    return losses.record({
      code,
      id,
      kind,
      at: timestamp(),
      detail: diagnostic.message,
      diagnostic,
      ...(extra ?? {}),
    });
  }

  /**
   * The unrecorded content this instance may still delete: the ids its failed
   * `put` wrote whose storage key the freshly loaded journal does **not**
   * reference any more.
   *
   * `unrecordedContent` is local bookkeeping from a put whose journal write
   * failed. Between that failure and the next journal write, another instance
   * may store the identical redacted bytes into the same session: that reuses
   * `deriveStorageId`, and the journal then holds a live reference under a new
   * authority. Absorbing the local observation blindly would queue a deletion
   * of that live copy — the same snapshot-to-lock race as the expired read, on
   * the pending-marker path (review finding P1, round 3). The journal under the
   * writer lock decides, and a storage key that is still referenced is not an
   * orphan.
   */
  function orphanedUnrecorded(state) {
    return [...unrecordedContent].filter(
      (id) => !state.refs.some((entry) => entry.storageId === id),
    );
  }

  /** Persists a journal state, absorbing any unrecorded content first. */
  async function saveJournal(next) {
    for (const id of orphanedUnrecorded(next)) addPending(next, id);
    await journal.save(next);
    // After a successful save every id is discharged: the orphans are durable
    // obligations, the referenced ones belong to a live reference and must not
    // be retried here.
    unrecordedContent.clear();
  }

  async function loadJournal() {
    return journal.load();
  }

  /** Whether the backend already holds the content. Optimisation only. */
  async function contentExists(id) {
    if (typeof backend.has === 'function') {
      try {
        return (await backend.has(id)) === true;
      } catch {
        return false;
      }
    }
    return false;
  }

  // --- put ----------------------------------------------------------------

  /**
   * Persists an original.
   *
   * Order: analyse-mode refusal → metadata allowlist → **strict shape** →
   * **secret check of the metadata** → redaction → size check → id derivation
   * → content write → journal reference. Every step before the first write can
   * only throw, so a refused value leaves the backend byte-identical.
   *
   * @param {string | Uint8Array} content
   * @param {object} meta
   * @param {number | null} [meta.ttlSeconds] `null` means unlimited until the
   *   session ends; a positive value acts **additionally** — the earlier
   *   expiry wins (spec §5.8)
   * @returns {Promise<{ id: string, kind: string, sizeBytes: number }>}
   */
  async function put(content, meta) {
    if (mode === STORE_MODES.ANALYZE) {
      // Analyse-Modus: nothing is persisted, the store does not even come
      // into existence (spec §5.8, §8.1). No id, no entry, no write.
      throw new StoreBypassError();
    }

    if (meta === null || typeof meta !== 'object') {
      throw new TypeError('put requires an original metadata object');
    }

    // Only the declared metadata is accepted — provider, manifest, model or
    // cost metadata must not be smuggled into the store (spec §5.8).
    //
    // The rejected **names** are not echoed: a key is a caller-supplied string
    // and may itself carry a secret. The count is enough to diagnose a wiring
    // mistake, and the message stays static (F3).
    const unknown = Object.keys(meta).filter(
      (key) => !META_ALLOWLIST.includes(key) && key !== 'ttlSeconds',
    );
    if (unknown.length > 0) {
      const error = new TypeError(
        `unknown original metadata: ${unknown.length} field(s) outside the allowlist`,
      );
      error.fields = unknown.length;
      throw error;
    }

    // F3 layer 1: the closed shape of every persisted string. This runs
    // before anything is written, and the error names the field only.
    for (const field of ['kind', 'toolName', 'toolCallId', 'sessionId']) {
      if (meta[field] !== undefined) validateMetaField(field, meta[field]);
    }
    const createdAt = meta.createdAt ?? timestamp();
    validateMetaField('createdAt', createdAt);

    const ttlSeconds = normalizeTtl(meta.ttlSeconds);
    const expiresAt = ttlSeconds === null ? null : now() + ttlSeconds * 1000;

    // F3 layer 2: the injected, content-aware check. A secret inside an
    // allowed field rejects the whole put — the metadata is never rewritten.
    const draft = {
      kind: meta.kind,
      createdAt,
      ...(meta.toolName !== undefined ? { toolName: meta.toolName } : {}),
      ...(meta.toolCallId !== undefined ? { toolCallId: meta.toolCallId } : {}),
      ...(meta.sessionId !== undefined ? { sessionId: meta.sessionId } : {}),
    };
    try {
      await sanitizeMeta(draft);
    } catch (error) {
      if (error instanceof StoreMetaSecretError) throw error;
      const field = META_STRING_FIELDS.includes(error?.field) ? error.field : undefined;
      throw new StoreMetaSecretError(field);
    }

    // F5: the redactor is a hard gate. A throw, a rejection or a value that
    // is neither string nor bytes fails the put **before** any write, and the
    // failure carries no content.
    let redacted;
    try {
      // The redactor is called with the content **only** — a second positional
      // argument would collide with the signature of a plain
      // `redact(text, patterns)` and silently disable the redaction.
      redacted = await redactor(content);
    } catch {
      throw new StoreRedactionError();
    }

    let bytes;
    try {
      bytes = toBytes(redacted);
    } catch {
      throw new StoreRedactionError();
    }
    if (bytes.byteLength > maxBytes) {
      throw new StoreSizeError(bytes.byteLength, maxBytes);
    }

    if (draft.sessionId === undefined) throw new StoreSessionRequiredError();
    const id = deriveStoreId(bytes);
    assertNotReservedId(id);
    const storageId = deriveStorageId(id, draft.sessionId);

    const record = createOriginalMeta({
      kind: draft.kind,
      createdAt,
      sizeBytes: bytes.byteLength,
      ...(draft.toolName !== undefined ? { toolName: draft.toolName } : {}),
      ...(draft.toolCallId !== undefined ? { toolCallId: draft.toolCallId } : {}),
      sessionId: draft.sessionId,
    });

    return withWriter(async () => {
      let state;
      try {
        state = copyJournal(await loadJournal());
      } catch (error) {
        throw journalFailure(error);
      }
      let wroteContent = false;
      if (!(await contentExists(storageId))) {
        try {
          await backend.write({ id: storageId, bytes, meta: metaToRecord(record) });
        } catch (error) {
          throw new StoreWriteError(backendCodeToken(error));
        }
        wroteContent = true;
      }
      const existingRef = state.refs.find((entry) => entry.storageId === storageId);
      const authority = existingRef?.authority ?? createRefAuthority();
      addRef(state, {
        id,
        storageId,
        authority,
        sessionId: draft.sessionId,
        kind: record.kind,
        sizeBytes: bytes.byteLength,
        createdAt: record.createdAt,
        expiresAt,
      });
      try {
        await saveJournal(state);
      } catch (error) {
        if (wroteContent) {
          try {
            await backend.remove(storageId);
          } catch {
            unrecordedContent.add(storageId);
          }
        }
        throw journalFailure(error);
      }
      return createStoreRef({
        id,
        kind: record.kind,
        sizeBytes: bytes.byteLength,
        sessionId: draft.sessionId,
        authority,
      });
    });
  }

  // --- get ----------------------------------------------------------------

  /** Reads an original only through its session-bound authority. */
  async function get(ref) {
    const id = normalizeStoreId(ref?.id ?? '');
    const authority = normalizeStoreId(ref?.authority ?? '');
    const sessionId = ref?.sessionId;

    if (id.length === 0 || id === JOURNAL_ID || typeof sessionId !== 'string' || authority.length !== 64) {
      return lostResult(markLoss({
        code: 'L3', id, detailCode: 'MCO_STORE_UNKNOWN_REF',
      }));
    }
    let state;
    try {
      // Read-through: a store that has been open across another instance's
      // write must not answer from a stale in-memory document.
      state = await journal.reload();
    } catch (error) {
      const failure = journalFailure(error);
      return {
        ok: false,
        code: failure.code,
        message: failure.message,
        ...(failure.backendCode ? { backendCode: failure.backendCode } : {}),
        lost: markLoss({ code: 'L2', id, detailCode: 'MCO_STORE_JOURNAL_READ_FAILED' }),
      };
    }

    // The authority is bound to id and session; caller-supplied kind is
    // descriptive metadata, never an authorization field or a loss-message
    // source. Always derive trusted kind from the matched journal entry.
    const matched = state.refs.find(
      (entry) => entry.id === id && entry.sessionId === sessionId && entry.authority === authority,
    );
    if (!matched) {
      const known = state.deletedIds.includes(deriveStorageId(id, sessionId));
      return lostResult(markLoss({
        code: known ? 'L1' : 'L3', id,
        detailCode: known ? 'MCO_STORE_MISSING' : 'MCO_STORE_UNKNOWN_REF',
      }));
    }
    const kind = matched.kind;

    // §5.8 — the deadline is a bound, not a suggestion. `get` must not hand out
    // an original whose TTL has passed, even when `expire()` has not run in this
    // process: relying on a separate call would make the read path a bypass of
    // the retention rule (review finding P2a, round 2).
    //
    // The snapshot above decides **whether to refuse**; it must never decide
    // **what to delete**. `matched` was read before the writer lock, so between
    // that read and the lock a second instance can purge this session and
    // re-put the same redacted bytes under the same
    // `deriveStorageId(id, sessionId)` with a new authority. A deletion keyed
    // only on `storageId` would then destroy the newer, live copy (review
    // finding P1, round 3). The predicate below **is** the authorisation and
    // the freshness check: `id + sessionId + authority` are re-matched and the
    // deadline is re-confirmed as due against the journal the lock protects.
    // If the record was replaced or purged, nothing matches and nothing is
    // deleted; the read stays refused either way, because the caller's own
    // reference has expired.
    if (matched.expiresAt !== null && matched.expiresAt <= now()) {
      const queued = await deleteByPredicate((entry) => {
        if (entry.id !== id
          || entry.sessionId !== sessionId
          || entry.authority !== authority) return false;
        // Freshness is decided on the locked document, not on the snapshot: a
        // record whose deadline moved (a later re-put under the same authority
        // collapses to the earlier deadline, but another instance may run a
        // different clock) is not deleted by a stale read.
        return entry.expiresAt !== null && entry.expiresAt <= now();
      });
      const loss = markLoss({ code: 'L1', id, kind, detailCode: 'MCO_STORE_MISSING' });
      if (queued.ok) return lostResult(loss);
      // The deletion did not happen. The read stays refused either way; the
      // `pending` flag reports whether the durable obligation exists, exactly
      // as on the ordinary deletion path.
      return {
        ok: false,
        pending: queued.failed.length > 0,
        code: queued.code,
        message: queued.message,
        ...(queued.backendCode ? { backendCode: queued.backendCode } : {}),
        lost: loss,
      };
    }

    let bytes;
    try {
      bytes = await backend.read(matched.storageId);
    } catch (error) {
      // L2 — unreadable: the entry exists but cannot be read.
      const token = backendCodeToken(error);
      return {
        ok: false,
        ...pickDiagnostic('MCO_STORE_UNREADABLE', token),
        lost: markLoss({ code: 'L2', id, kind, detailCode: 'MCO_STORE_UNREADABLE' }),
      };
    }

    if (bytes === undefined) {
      return lostResult(markLoss({
        code: 'L1',
        id,
        kind,
        detailCode: 'MCO_STORE_MISSING',
      }));
    }

    const restored = bytes instanceof Uint8Array ? bytes : toBytes(bytes);

    // L4 — mismatch: the restore does not return the content that was
    // persisted. The id **is** the content hash, so hashing the restored
    // bytes and comparing them with the id is the strongest check and it
    // survives a restart: the reference alone is enough to detect it. The
    // declared size is the secondary signal.
    const restoredId = deriveStoreId(restored);
    const declaredSize = Number.isInteger(ref?.sizeBytes) ? ref.sizeBytes : undefined;
    if (restoredId !== id) {
      return lostResult(markLoss({
        code: 'L4',
        id,
        kind,
        detailCode: 'MCO_STORE_MISMATCH',
        extra: { expectedId: id, restoredId },
      }));
    }
    if (declaredSize !== undefined && declaredSize !== restored.byteLength) {
      return lostResult(markLoss({
        code: 'L4',
        id,
        kind,
        detailCode: 'MCO_STORE_MISMATCH',
        extra: { expectedSize: declaredSize, restoredSize: restored.byteLength },
      }));
    }

    return { ok: true, content: restored };
  }

  // --- deletion -----------------------------------------------------------

  /**
   * The one deletion path: persist the pending marker **first**, delete the
   * content, then drop the references.
   *
   * Fail-closed means the obligation is durable before the attempt: if the
   * marker cannot be persisted, the operation fails and nothing is claimed
   * (F4). If the delete itself fails, the marker is already on disk, the refs
   * are kept and the id is reported pending — that is a *real* protection, not
   * a hopeful one.
   *
   * @param {(ref: object) => boolean} predicate which isolated records to delete
   * @returns {Promise<{ ok: boolean, deleted: string[], pending: string[],
   *   failed: object[], code?: string, message?: string, backendCode?: string }>}
   */
  async function deleteByPredicate(predicate) {
    try {
      return await withWriter(() => deleteByPredicateLocked(predicate));
    } catch (error) {
      if (!(error instanceof StoreLockError)) throw error;
      return {
        ok: false, deleted: [], pending: [], failed: [],
        code: error.code, message: error.message,
      };
    }
  }

  async function deleteByPredicateLocked(predicate) {
    let state;
    try {
      state = copyJournal(await loadJournal());
    } catch (error) {
      const failure = journalFailure(error);
      return { ok: false, deleted: [], pending: [], failed: [], ...failureResult(failure) };
    }

    const targets = state.refs.filter(predicate);
    if (targets.length === 0) return { ok: true, deleted: [], pending: [], failed: [] };
    for (const entry of targets) addPending(state, entry.storageId);

    try {
      await saveJournal(state);
    } catch (error) {
      // The marker did not reach the backend: no fail-closed protection was
      // established, so the operation reports failure — not `pending: true`.
      const failure = journalFailure(error);
      return { ok: false, deleted: [], pending: [], failed: [], ...failureResult(failure) };
    }

    const deleted = [];
    const pending = [];
    const failed = [];

    for (const target of targets) {
      try {
        await backend.remove(target.storageId);
      } catch (error) {
        pending.push(target.id);
        failed.push({
          id: target.id,
          ...pickDiagnostic('MCO_STORE_DELETE_FAILED', backendCodeToken(error)),
        });
        continue;
      }
      removeRefs(state, (entry) => entry.storageId === target.storageId);
      clearPending(state, target.storageId);
      addTombstone(state, target.storageId);
      deleted.push(target.id);
    }

    try {
      await saveJournal(state);
    } catch (error) {
      const failure = journalFailure(error);
      // Conservative: a state that could not be written is reported as a
      // failure, and the durable marker keeps the obligation alive.
      return { ok: false, deleted, pending, failed, ...failureResult(failure) };
    }

    return {
      ok: failed.length === 0,
      deleted,
      pending,
      failed,
      ...(failed.length === 0
        ? {}
        : {
          code: failed[0].code,
          message: failed[0].message,
          ...(failed[0].backendCode ? { backendCode: failed[0].backendCode } : {}),
        }),
    };
  }

  /**
   * Deletes only the isolated copy named by a valid session-bound ref.
   *
   * The authorisation is decided **inside** the writer lock against the journal
   * that lock protects, and it **is** the deletion predicate: `id + sessionId +
   * authority` are re-matched in the freshly loaded document, so the record
   * deleted is exactly the one the caller holds. A snapshot read before the
   * lock is never reused — that was the TOCTOU window in which an old authority
   * could delete a newer copy of the same session-namespace entry (review
   * finding P1, round 2).
   */
  async function remove(ref) {
    const id = normalizeStoreId(ref?.id ?? '');
    const authority = normalizeStoreId(ref?.authority ?? '');
    const sessionId = ref?.sessionId;
    if (id.length === 0 || id === JOURNAL_ID || typeof sessionId !== 'string' || authority.length !== 64) {
      return diagnosticResult('MCO_STORE_UNKNOWN_REF');
    }

    // Written by the predicate, which runs under the writer lock against the
    // freshly loaded journal; never by a read taken before the lock.
    // `evaluated` separates "the journal was read and nothing matched" (a
    // refusal) from "the journal was never read" (a failure that keeps its own
    // code). `matched` is the authorisation the caller's ref really carries.
    let evaluated = false;
    let matched = false;
    const result = await deleteByPredicate((entry) => {
      evaluated = true;
      const hit = entry.id === id
        && entry.sessionId === sessionId
        && entry.authority === authority;
      if (hit) matched = true;
      return hit;
    });

    if (result.ok) {
      // "No matching record" is a refusal, not a deletion: returning `ok: true`
      // here would confirm a deletion that never happened.
      return matched
        ? { ok: true, pending: false }
        : diagnosticResult('MCO_STORE_UNKNOWN_REF');
    }
    if (evaluated && result.failed.length === 0 && !matched) {
      return diagnosticResult('MCO_STORE_UNKNOWN_REF');
    }
    if (result.failed.length > 0) {
      const [failure] = result.failed;
      return {
        ok: false,
        pending: true,
        code: failure.code,
        message: failure.message,
        ...(failure.backendCode ? { backendCode: failure.backendCode } : {}),
      };
    }
    // A journal failure: the obligation could not be recorded durably, so the
    // deletion is **not** protected and must not be reported as pending.
    return {
      ok: false,
      pending: false,
      code: result.code,
      message: result.message,
      ...(result.backendCode ? { backendCode: result.backendCode } : {}),
    };
  }

  // --- lifecycle ----------------------------------------------------------

  /**
   * Starts the store: retries every pending deletion a previous run left
   * behind and completes the deletions a crash interrupted (F4).
   *
   * @returns {Promise<{ ok: boolean, retried: string[], stillPending: string[],
   *   orphans: string[], durable: boolean, code?: string, message?: string }>}
   */
  async function start() {
    if (mode === STORE_MODES.ANALYZE) {
      return { ok: true, retried: [], stillPending: [], orphans: [], durable: false };
    }
    try {
      return await withWriter(startLocked);
    } catch (error) {
      if (!(error instanceof StoreLockError)) throw error;
      return {
        ok: false, retried: [], stillPending: [], orphans: [], durable: journal.durable,
        code: error.code, message: error.message,
      };
    }
  }

  async function startLocked() {
    let state;
    try {
      state = copyJournal(await loadJournal());
    } catch (error) {
      const failure = journalFailure(error);
      return {
        ok: false,
        retried: [],
        stillPending: [],
        orphans: [],
        durable: false,
        code: failure.code,
        message: failure.message,
        ...(failure.backendCode ? { backendCode: failure.backendCode } : {}),
      };
    }

    for (const id of orphanedUnrecorded(state)) addPending(state, id);

    const retried = [];
    const stillPending = [];
    for (const id of [...state.pendingDeletions].sort()) {
      try {
        await backend.remove(id);
      } catch {
        stillPending.push(id);
        continue;
      }
      removeRefs(state, (entry) => entry.storageId === id);
      clearPending(state, id);
      addTombstone(state, id);
      retried.push(id);
    }

    // Best-effort sweep for content entries no reference and no pending marker
    // covers (a backend that crashed between the content write and the journal
    // write). It requires enumeration, which is optional; the journal remains
    // the sole source of truth for everything else.
    const orphans = [];
    if (typeof backend.list === 'function') {
      let listed = [];
      try {
        listed = await backend.list();
      } catch {
        listed = [];
      }
      const referenced = new Set(state.refs.map((entry) => entry.storageId));
      for (const entry of listed) {
        const id = normalizeStoreId(entry.id);
        if (id === JOURNAL_ID) continue;
        if (referenced.has(id)) continue;
        if (state.pendingDeletions.includes(id)) continue;
        try {
          await backend.remove(id);
          addTombstone(state, id);
          orphans.push(id);
        } catch {
          addPending(state, id);
          stillPending.push(id);
        }
      }
    }

    try {
      await saveJournal(state);
    } catch (error) {
      const failure = journalFailure(error);
      return {
        ok: false,
        retried,
        stillPending,
        orphans,
        durable: journal.durable,
        code: failure.code,
        message: failure.message,
      };
    }

    return {
      ok: true,
      retried,
      stillPending,
      orphans,
      durable: journal.durable,
    };
  }

  /**
   * Purges a session (or everything) at session end.
   *
   * Only the named session's references are dropped. The content is deleted
   * when its **last** reference goes — another session that redacted to the
   * same bytes keeps its ref restorable (F6).
   *
   * A scope that names neither a session nor `all` is **refused**. The session
   * end of an adapter is a mandatory cleanup, so a malformed call must not come
   * back as `{ ok: true, deleted: [] }`: that reads as a confirmed deletion of
   * everything the session held (review finding P1, round 2).
   *
   * @param {{ sessionId?: string, all?: boolean }} [scope]
   * @returns {Promise<object>}
   */
  async function purge(scope = {}) {
    if (mode === STORE_MODES.ANALYZE) {
      // Analyse mode persists nothing, so there is nothing to delete and no
      // session to name. This is the one scope-less success that is honest —
      // and `deleteByPredicate` would refuse to run here anyway.
      return { ok: true, deleted: [], pending: [], failed: [] };
    }
    if (scope === null || typeof scope !== 'object') {
      const failure = new StorePurgeScopeError();
      return { ok: false, deleted: [], pending: [], failed: [], ...failureResult(failure) };
    }
    if (!scope.all) {
      const sessionId = scope.sessionId;
      if (typeof sessionId !== 'string' || sessionId.length === 0) {
        const failure = new StorePurgeScopeError();
        return { ok: false, deleted: [], pending: [], failed: [], ...failureResult(failure) };
      }
      // A malformed session id cannot match anything either; refusing it is
      // the honest answer, and it is refused as a purge-scope failure rather
      // than thrown, so a session-end hook sees one result shape.
      try {
        validateMetaField('sessionId', sessionId);
      } catch {
        const failure = new StorePurgeScopeError();
        return { ok: false, deleted: [], pending: [], failed: [], ...failureResult(failure) };
      }
    }
    const predicate = scope.all
      ? () => true
      : (entry) => entry.sessionId === scope.sessionId;
    return deleteByPredicate(predicate);
  }

  /**
   * Removes the references whose TTL deadline has passed.
   *
   * A `ttlSeconds > 0` acts **additionally** to the session-end deletion, so
   * the earlier of the two wins: a reference expires when its own deadline has
   * passed **or** when its session was purged. Deadlines live in the journal,
   * so `expire()` works in a process that never performed the `put` (F4).
   *
   * @returns {Promise<object>}
   */
  async function expire() {
    if (mode === STORE_MODES.ANALYZE) {
      return { ok: true, deleted: [], pending: [], failed: [] };
    }
    const deadline = now();
    return deleteByPredicate(
      (entry) => entry.expiresAt !== null && entry.expiresAt <= deadline,
    );
  }

  /**
   * The references the store holds.
   *
   * The durable journal is the source of truth — a backend's `list` is not
   * needed, so a backend without enumeration still supports purge and expiry
   * after a restart. The `expiresAt` deadline is part of the ref record.
   *
   * @returns {Promise<Array<{ id: string, sessionId: string | null, kind: string,
   *   sizeBytes: number, createdAt: string, expiresAt: number | null }>>}
   */
  async function listEntries() {
    const state = await journal.reload();
    return state.refs.map((entry) => ({ ...entry }));
  }

  /**
   * The `originals_lost` counter, the `lost` markings and the durability
   * state. Nothing here carries content or a backend message.
   *
   * `entries` counts live **references** (the same content may be referenced
   * by several sessions). Before the first operation loads the journal,
   * `loaded` is `false` and `entries` is `0` — a fresh instance does not claim
   * knowledge it has not read yet.
   */
  function stats() {
    const state = journal.state;
    return {
      originals_lost: losses.originalsLost,
      lost: losses.markings,
      mode,
      entries: state ? state.refs.length : 0,
      pendingDeletions: state
        ? [...new Set([...state.pendingDeletions, ...unrecordedContent])].sort()
        : [...unrecordedContent].sort(),
      durable: journal.durable,
      loaded: journal.loaded,
      writerScope: writerScope(backend),
    };
  }

  return {
    put,
    get,
    delete: remove,
    remove,
    start,
    purge,
    expire,
    list: listEntries,
    stats,
    losses,
    get mode() {
      return mode;
    },
    get pendingDeletions() {
      const state = journal.state;
      return state
        ? [...new Set([...state.pendingDeletions, ...unrecordedContent])].sort()
        : [...new Set([...unrecordedContent])].sort();
    },
    get durable() {
      return journal.durable;
    },
  };
}

/**
 * Normalises the TTL: `null` means unlimited until the session ends, a
 * positive number is the additional lifetime, anything else is invalid.
 *
 * @param {unknown} ttlSeconds
 * @returns {number | null}
 */
export function normalizeTtl(ttlSeconds) {
  if (ttlSeconds === null || ttlSeconds === undefined) return null;
  if (!Number.isFinite(ttlSeconds) || ttlSeconds <= 0) {
    throw new RangeError('ttlSeconds must be null or a positive number of seconds');
  }
  return ttlSeconds;
}

// --- small helpers --------------------------------------------------------

function lostResult(marking) {
  return { ok: false, lost: marking };
}

function pickDiagnostic(code, backendCode) {
  const diagnostic = storeDiagnostic(code, backendCode);
  return {
    code: diagnostic.code,
    message: diagnostic.message,
    ...(diagnostic.backendCode ? { backendCode: diagnostic.backendCode } : {}),
  };
}

function failureResult(failure) {
  return {
    code: failure.code,
    message: failure.message,
    ...(failure.backendCode ? { backendCode: failure.backendCode } : {}),
  };
}

/** Re-wraps a journal failure without touching its (static) message. */
function journalFailure(error) {
  if (error instanceof StoreJournalError) return error;
  return new StoreJournalError('read');
}

/** The journal's reserved id and kind — internal, exported for tests and tooling. */
export { JOURNAL_ID, JOURNAL_KIND } from './journal.js';
