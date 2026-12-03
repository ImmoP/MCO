/**
 * TK-12: the persistent, session-bound `OriginalStore` for the OMP adapter.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (backend-neutral `OriginalStore`,
 * one writer per backend), `§5.8` (what is written, session isolation,
 * fail-closed deletion, the durable deletion marker), `§11.7` (store path
 * traps), GitHub issues #24 and #25, and the TK-05/TK-03 store architecture.
 *
 * **Why this module exists.** The `OriginalStore` seam (TK-05) already knows
 * how to persist an original, how to keep a durable journal of references and
 * pending deletions, and how to fail closed. The TK-03 backends already know
 * how to write those bytes durably on disk or in SQLite. What did **not**
 * exist is the one place where the two meet for the OMP adapter: a store that
 * (a) is built over a *persistent* TK-03 backend, (b) runs the seam's
 * recovery pass before the first write, and (c) is closed deterministically so
 * the backend lock and the SQLite handle are released.
 *
 * **This module builds no new store architecture.** It composes the existing
 * pieces — `createTk03BackendAdapter()` translates the TK-03 vocabulary into
 * the seam's binding contract, `createRedactedStore()` attaches the real
 * redactor and the real metadata sanitiser, and the seam's own `start()`,
 * `purge()` and `expire()` provide the lifecycle. There is no second journal,
 * no second id derivation and no second copy of the session-isolation rule.
 *
 * **The store is fail-closed at every step.**
 *
 * - A backend that cannot be opened or does not satisfy the binding contract
 *   is refused at construction. There is no fallback to the in-memory double:
 *   a store that confirms every write and loses it with the process is exactly
 *   the failure this module exists to prevent.
 * - `open()` runs the seam's recovery pass. If the journal cannot be read or
 *   parsed, the store is **not** opened: a corrupt journal must never be
 *   mistaken for an empty one, because that would silently forget pending
 *   deletions (spec §5.8).
 * - `purgeSession()` reports the seam's own answer. A failed deletion is
   `ok: false, pending: true` — it is durable work that the next `open()`
   retries — and is never reported as a confirmed deletion. A purge is only
   admitted on a fully opened store: in `new` or `opening` the recovery
   sweep has not run, so a deletion could race it.
 * - `close()` drains the operations which were admitted before the
   shutdown and releases the backend once. A failed release stays failed:
   `closed` remains false and no later call upgrades it to a success.
 *
 * **Session isolation is the seam's rule, not this module's.** The physical
 * key of a copy is derived from the content id *and* the session id, and the
 * returned `StoreRef` carries the session id plus an opaque authority. A
 * reference handed to another session does not resolve, and this module does
 * not add a path that could make it resolve.
 *
 * **Not a production surface.** Like `tk12-reference-adapter.js`, this module
 * is a source-only lab component: it is deliberately not exported from
 * `index.js`, and the OMP extension bundle must not contain it until the
 * native C1-C11 acceptance and the production gate exist.
 */

import {
  FileOriginalStore,
  SqliteOriginalStore,
  STORE_MODES,
  createBackendSelector,
  createRedactedStore,
  createTk03BackendAdapter,
  defaultOriginalStoreDirectory,
} from '@mco/core';

import { canonicalDirectoryPath } from './tk12-release-gate.js';

/**
 * The **canonical** form of a store directory.
 *
 * `realpathSync` resolves a Windows junction and a symbolic link, so one
 * directory has exactly one name in the isolation proof. The directory
 * does not have to exist yet: the **deepest existing ancestor** is
 * resolved and the rest is appended, so a store which is created by the
 * first write still gets a stable name. A path which cannot be resolved
 * at all yields `null` — an unnamed store can never prove an isolation.
 *
 * **There is one canonical form, not two.** This module used to carry its
 * own copy of the resolution. A second copy of the same rule is the thing
 * that drifts: the release gate's copy and this one had to agree, and
 * nothing made them. The release gate owns the definition — it is where
 * the isolation proof is made — so this module imports it.
 *
 * @param {unknown} directory the directory the backend was asked to open
 * @returns {string|null}
 */
function canonicalStoreDirectory(directory) {
  return canonicalDirectoryPath(directory);
}

/**
 * The stable `code` values of this module. Codes, never raw values: a
 * message must never carry a path, an id, a session name or a backend
 * message, because it can end up in a log.
 */
export const TK12_STORE_CODES = Object.freeze({
  BACKEND_UNAVAILABLE: 'MCO_OMP_STORE_BACKEND_UNAVAILABLE',
  RECOVERY_FAILED: 'MCO_OMP_STORE_RECOVERY_FAILED',
  PURGE_NOT_CONFIRMED: 'MCO_OMP_PURGE_NOT_CONFIRMED',
  STORE_CLOSED: 'MCO_OMP_STORE_CLOSED',
  STORE_NOT_OPEN: 'MCO_OMP_STORE_NOT_OPEN',
  CLOSE_FAILED: 'MCO_OMP_STORE_CLOSE_FAILED',
});

/** Fixed messages, so no caller-visible text can carry a value. */
const MESSAGES = Object.freeze({
  BACKEND_UNAVAILABLE: 'the durable store backend could not be opened',
  RECOVERY_FAILED: 'the durable store could not recover its journal',
  PURGE_NOT_CONFIRMED: 'the session purge was not confirmed',
  STORE_CLOSED: 'the durable store is closed',
  STORE_NOT_OPEN: 'the durable store is not open',
  CLOSE_FAILED: 'the durable store backend could not be released',
});

function outcome(ok, code, text) {
  return Object.freeze({ ok, code, text });
}

/**
 * Builds a **persistent** `OriginalStore` for the OMP adapter.
 *
 * The backend is a TK-03 backend (`FileOriginalStore` or
 * `SqliteOriginalStore`) behind `createTk03BackendAdapter()`, which
 * translates the two vocabularies and authorises exactly three id classes:
 * the content address, the session-isolated namespace key and the reserved
 * journal id.
 *
 * The result is a **handle**, not a bare store: the backend has to be
 * released deterministically. A SQLite backend that is never closed keeps
 * the database file open, and on Windows that makes the file undeletable —
 * the store directory could never be removed. `close()` is idempotent and
 * forwards the backend finaliser at most once.
 *
 * @param {object} [options]
 * @param {string} [options.directory] where the store lives; defaults to the
 *   platform's per-user originals directory (spec §9.1)
 * @param {'auto' | 'files' | 'node-sqlite'} [options.preference] backend
 *   preference; `auto` follows the selection rule in spec §5.7
 * @param {number} [options.maxBytes] ceiling for a single stored value, in
 *   bytes. It is the **stored** (post-redaction) size the seam measures, and
 *   it is handed to `createRedactedStore()` unchanged. Omitting it keeps the
 *   seam's own default (`DEFAULT_MAX_BYTES`); an invalid value is refused at
 *   construction by the seam, not silently ignored here.
 * @returns {Promise<{ store: object, close: () => Promise<boolean> }>}
 */
export async function createDurableStore(options = {}) {
  const directory = options.directory ?? defaultOriginalStoreDirectory();
  const preference = options.preference ?? 'auto';

  // The selection rule of spec §5.7 lives in the core (`createBackendSelector`),
  // not here: this module must not grow a second, divergent notion of which
  // backend is used. `node:sqlite` first, then the file backend as the
  // guaranteed fallback path.
  const selectBackend = createBackendSelector({ directory, preference });
  const legacy = await selectBackend();

  const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
  // `maxBytes` is a **store** property, not a backend one: the seam compares
  // the redacted byte length against it before anything is written. It must
  // therefore reach `createRedactedStore()`, which forwards it to the seam.
  //
  // An **absent** value (`undefined` or `null`) is omitted rather than passed
  // through, because the seam resolves the ceiling with `maxBytes ?? default`
  // and would treat `null` as "use the default" anyway. Mirroring that rule
  // here means there is exactly **one** notion of an unset limit. A **present**
  // value is passed through unchanged and validated by the seam: an invalid
  // limit must fail at construction, because a store whose ceiling was
  // silently dropped is unbounded while it reports itself as bounded.
  const store = createRedactedStore({
    backend,
    mode: STORE_MODES.APPLY,
    ...(options.maxBytes === undefined || options.maxBytes === null
      ? {}
      : { maxBytes: options.maxBytes }),
  });
  let closing;
  // The selected backend is part of the runtime evidence: a file backend in
  // OMP's Bun process is a measured fact, not an assumption.
  const backendName = legacy instanceof FileOriginalStore ? 'files'
    : legacy instanceof SqliteOriginalStore ? 'node-sqlite' : 'unknown';
  return Object.freeze({
    store,
    backend: backendName,
    /**
     * The directory this handle really opened.
     *
     * It is the **canonical** path of the directory which was requested,
     * and it is the ground truth of the isolation proof: a caller which
     * declared one directory but opened another can compare this value
     * against the declaration and see the difference. A handle which
     * cannot name its directory carries `null` — an unnamed store can
     * never prove an isolation.
     */
    directory: canonicalStoreDirectory(directory),
    /**
     * Releases the backend. Idempotent: the finaliser runs at most once.
     * A backend that throws or resolves `false` is a failed release; the
     * cached result is never upgraded to success by a later call.
     *
     * @returns {Promise<boolean>} whether the backend was released
     */
    async close() {
      closing ??= (async () => {
        try {
          const result = await backend.close();
          return result !== false;
        } catch {
          return false;
        }
      })();
      return closing;
    },
  });
}

/**
 * The durable lifecycle around a persistent store: recovery on open,
 * deterministic close, and a purge that reports the seam's own answer.
 *
 * The adapter (`tk12-reference-adapter.js`) owns *when* a session ends; this
 * object owns *what a durable store does* around that. Splitting it this way
 * keeps the adapter free of storage details while making the storage
 * guarantees testable on their own.
 *
 * **Admission and drain.** The lifecycle owns an admission lock: the
 * shutdown closes it, so no store operation may start afterwards. Every
 * operation which was admitted before is drained before the backend is
 * released. A `close()` therefore never reports success while a purge is
 * still running against a backend which is about to disappear.
 *
 * **Fail-closed close.** A release which failed is not a confirmed close:
 * `closed` stays false and every later `close()` reports the same failure.
 * A `close()` after a failed recovery releases the backend nevertheless —
 * the recovery failed, the release did not.
 *
 * @param {object} options
 * @param {object} options.store the store seam, built by
   `createRedactedStore()` — or `handle.store` from `createDurableStore()`
 * @param {object} [options.handle] the handle returned by
   `createDurableStore()`. When it is supplied, its `close()` releases the
   backend (the SQLite handle, the file lock); without it the lifecycle has
   no backend to release.
 * @param {() => Promise<void>} [options.closeBackend] an explicit backend
   finaliser. It is forwarded at most once.
 */
export function createDurableStoreLifecycle({ store, handle, closeBackend } = {}) {
  const seam = store ?? handle?.store;
  if (!seam || typeof seam.start !== 'function' || typeof seam.purge !== 'function') {
    throw new TypeError('the durable store lifecycle requires a store with start() and purge()');
  }
  const finaliser = typeof closeBackend === 'function'
    ? closeBackend
    : (typeof handle?.close === 'function' ? handle.close : null);
  const close = finaliser ?? (async () => true);
  let state = 'new';
  let opening;
  let closing;
  // Admission lock. As soon as the shutdown begins, no new store
  // operation may enter; the operations which were admitted before are
  // drained before the backend is released (see `drain()`).
  let admitting = true;
  let inFlight = 0;
  let drained = Promise.resolve();
  let resolveDrained;

  /**
   * Admits one store operation. Returns `null` when the admission is
   * closed — the caller must not touch the backend then.
   */
  function admit() {
    if (!admitting) return null;
    if (inFlight === 0) {
      drained = new Promise((resolve) => { resolveDrained = resolve; });
    }
    inFlight += 1;
    let done = false;
    return () => {
      if (done) return;
      done = true;
      inFlight -= 1;
      if (inFlight === 0) resolveDrained?.();
    };
  }

  /** Waits until every admitted operation has settled. */
  function drain() {
    return inFlight === 0 ? Promise.resolve() : drained;
  }

  return Object.freeze({
    /**
     * Runs the seam's recovery pass exactly once. A failed recovery is
     * terminal for this lifecycle instance: it can never be upgraded to an
     * open store by a later call.
     *
     * A `close()` which has already begun cannot be undone: `open()`
     * reports the store as closed and never re-activates the backend.
     *
     * @returns {Promise<{ ok: boolean, code?: string, message?: string }>}
     */
    async open() {
      if (state === 'new') {
        state = 'opening';
        opening = (async () => {
          let started;
          try {
            started = await seam.start();
          } catch {
            state = 'failed';
            return outcome(false, TK12_STORE_CODES.RECOVERY_FAILED, MESSAGES.RECOVERY_FAILED);
          }
          if (started?.ok !== true) {
            state = 'failed';
            return outcome(false, TK12_STORE_CODES.RECOVERY_FAILED, MESSAGES.RECOVERY_FAILED);
          }
          // A shutdown which began during the recovery pass wins: the
          // backend is about to be released, so the store never becomes
          // an operable one again.
          if (state !== 'closing') {
            state = 'open';
            return Object.freeze({
              ok: true,
              code: 'MCO_OMP_STORE_OPENED',
              retried: [...(started.retried ?? [])],
              stillPending: [...(started.stillPending ?? [])],
              orphans: [...(started.orphans ?? [])],
              durable: started.durable === true,
            });
          }
          return outcome(false, TK12_STORE_CODES.STORE_CLOSED, MESSAGES.STORE_CLOSED);
        })();
      }
      if (state === 'opening') return opening;
      if (state === 'open') return Object.freeze({ ok: true, code: 'MCO_OMP_STORE_OPENED' });
      if (state === 'failed') {
        return outcome(false, TK12_STORE_CODES.RECOVERY_FAILED, MESSAGES.RECOVERY_FAILED);
      }
      return outcome(false, TK12_STORE_CODES.STORE_CLOSED, MESSAGES.STORE_CLOSED);
    },

    /**
     * Purges one session and reports whether the deletion is **confirmed**.
     *
     * Only a fully opened store may start a purge: in `new` or `opening`
     * the recovery pass has not run, so a deletion would race the
     * recovery sweep and could resurrect a pending deletion. The answer
     * is fail-closed (`MCO_OMP_STORE_NOT_OPEN`), never a silent success.
     *
     * @param {string} sessionId
     * @returns {Promise<{ ok: boolean, code?: string, message?: string }>}
     */
    async purgeSession(sessionId) {
      if (state !== 'open') {
        // Not open yet (`new`, `opening`) is a different fact than "the
        // store is closed" (`closing`, `closed`, `failed`). Both are
        // fail-closed, but only one of them is a closed store.
        const isClosed = state === 'closing' || state === 'closed' || state === 'failed';
        return isClosed
          ? outcome(false, TK12_STORE_CODES.STORE_CLOSED, MESSAGES.STORE_CLOSED)
          : outcome(false, TK12_STORE_CODES.STORE_NOT_OPEN, MESSAGES.STORE_NOT_OPEN);
      }
      if (typeof sessionId !== 'string' || sessionId.length === 0) {
        return outcome(false, TK12_STORE_CODES.PURGE_NOT_CONFIRMED, MESSAGES.PURGE_NOT_CONFIRMED);
      }
      // The purge is admitted as a store operation: the shutdown waits
      // for it before the backend is released.
      const release = admit();
      if (release === null) {
        return outcome(false, TK12_STORE_CODES.STORE_CLOSED, MESSAGES.STORE_CLOSED);
      }
      try {
        let answer;
        try {
          answer = await seam.purge({ sessionId });
        } catch {
          return outcome(false, TK12_STORE_CODES.PURGE_NOT_CONFIRMED, MESSAGES.PURGE_NOT_CONFIRMED);
        }
        if (answer?.ok !== true) {
          return outcome(false, TK12_STORE_CODES.PURGE_NOT_CONFIRMED, MESSAGES.PURGE_NOT_CONFIRMED);
        }
        return Object.freeze({ ok: true, code: 'MCO_OMP_SESSION_PURGED' });
      } finally {
        release();
      }
    },

    /**
     * Releases the backend after the recovery/open operation and every
     * admitted store operation have settled.
     *
     * A failed release remains failed for every later call: the result is
     * never upgraded to a success. A `close()` after a failed recovery
     * releases the backend as well — the recovery failed, not the release.
     */
    async close() {
      if (closing) return closing;
      const wasOpening = state === 'opening';
      // Admission closes before anything else: no new store operation may
      // start while the shutdown runs.
      admitting = false;
      state = 'closing';
      closing = (async () => {
        if (wasOpening) await opening.catch(() => undefined);
        // Every operation which was admitted before the shutdown has to
        // be finished before the backend goes away.
        await drain();
        let released = false;
        try {
          released = await close() !== false;
        } catch {
          released = false;
        }
        state = released ? 'closed' : 'failed';
        return released
          ? Object.freeze({ ok: true, code: 'MCO_OMP_STORE_CLOSED', text: MESSAGES.STORE_CLOSED })
          : outcome(false, TK12_STORE_CODES.CLOSE_FAILED, MESSAGES.CLOSE_FAILED);
      })();
      return closing;
    },

    /**
     * Whether the backend has been released.
     *
     * A **failed** release is not a confirmed close: `closed` stays false
     * so no caller mistakes a broken release for a clean shutdown.
     */
    get closed() {
      return state === 'closed';
    },

    /** Current lifecycle state: new, opening, open, closing, closed or failed. */
    get state() {
      return state;
    },
  });
}
