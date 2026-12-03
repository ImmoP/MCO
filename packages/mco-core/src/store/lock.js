/**
 * Single-writer protection for the `OriginalStore` seam.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §5.7` (one writer per backend) and
 * `§5.8` (fail-closed deletion), TK-05 architecture decision T6.
 *
 * **The journal is a read-modify-write document.** Two instances that load it,
 * modify it independently and write it back lose one another's references —
 * including `pendingDeletions`, which would turn a fail-closed deletion into a
 * silent leak. Serialising the *whole* operation (load → mutate → write) is
 * therefore the minimum requirement.
 *
 * **Two levels, both explicit.**
 *
 * 1. A backend that offers `acquireLock(owner)` / `releaseLock(owner)` is
 *    locked through the backend: the file backend with an exclusive lock file,
 *    the built-in SQLite backend with a single-row table. That is what makes
 *    the guarantee hold across processes.
 * 2. Any other backend is locked **in this process** through a `WeakMap` keyed
 *    by the backend object. A second writer is refused with `StoreLockError`;
 *    it is never silently admitted. A backend without a backend-level lock is
 *    documented as single-process only, and `stats().writerScope` reports
 *    which level is in force.
 *
 * Both levels are re-entrant for the same owner token, because the seam's
 * public deletion path calls its internal one.
 */

import { StoreLockError } from './errors.js';

/** @type {WeakMap<object, { owner: string, depth: number }>} */
const processLocks = new WeakMap();

/**
 * Acquires the writer role for one operation.
 *
 * @param {object} backend the injected backend
 * @param {string} owner a per-instance token; two live seams never share one
 * @returns {Promise<() => Promise<void>>} an idempotent release
 * @throws {StoreLockError} when another writer holds the role
 */
export async function acquireWriterLock(backend, owner) {
  if (typeof backend.acquireLock === 'function') {
    try {
      await backend.acquireLock(owner);
    } catch (error) {
      if (error?.code === 'MCO_STORE_LOCKED') throw new StoreLockError();
      throw error;
    }
    let released = false;
    return async () => {
      if (released) return;
      released = true;
      await backend.releaseLock?.(owner);
    };
  }

  const held = processLocks.get(backend);
  if (held !== undefined && held.owner !== owner) throw new StoreLockError();
  if (held !== undefined) {
    held.depth += 1;
  } else {
    processLocks.set(backend, { owner, depth: 1 });
  }
  let released = false;
  return async () => {
    if (released) return;
    released = true;
    const current = processLocks.get(backend);
    if (current === undefined || current.owner !== owner) return;
    current.depth -= 1;
    if (current.depth === 0) processLocks.delete(backend);
  };
}

/**
 * The scope of the protection actually in force, for `stats()`. Never a
 * promise the backend cannot keep.
 *
 * @param {object} backend
 * @returns {'backend' | 'process'}
 */
export function writerScope(backend) {
  return typeof backend.acquireLock === 'function' ? 'backend' : 'process';
}
