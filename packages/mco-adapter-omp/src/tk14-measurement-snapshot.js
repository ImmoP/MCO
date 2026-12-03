/**
 * TK-14/R41 — the **measurement snapshot** of the local beta.
 *
 * ## What it is
 *
 * The beta's store purges the namespace of an ended session — by design,
 * so a finished session leaves nothing behind. That purge is **correct**
 * and it stays. But it also destroys the only evidence a measurement needs:
 * the **persisted original** the store held while the session was alive.
 *
 * A reader which looks at the store **after** the session ended therefore
 * finds nothing, and cannot tell whether the restore worked. This module
 * opens that window **inside** the session's lifetime: it copies the
 * session's originals into a snapshot **before** the purge runs, so the
 * round trip can be measured afterwards.
 *
 * ## What it is not
 *
 * - it is **not** a second store and **not** a backup: the snapshot is
 *   written to a path the caller names, outside the beta store, and it
 *   holds nothing but the bytes the store already held;
 * - it is **not** a product feature: the beta installs it **only** when the
 *   caller asks for it (`measurement.snapshotPath`). Without that opt-in
 *   there is no snapshot, no file, no behaviour change at all;
 * - it does **not** weaken the purge. The purge still runs, and the beta's
 *   own store is still empty afterwards.
 *
 * ## The shape of the snapshot
 *
 * ```json
 * {
 *   "schema": "mco-measurement-snapshot/v1",
 *   "sessionId": "…",
 *   "takenAt": "…",
 *   "purged": true,
 *   "entries": [{ "contentId": "…", "kind": "tool-result", "sizeBytes": 2026, "sha256": "…", "content": "<base64>" }]
 * }
 * ```
 *
 * The bytes are base64, so the snapshot is a **faithful** copy: the
 * comparison against the restored original is byte for byte, not a hash
 * comparison dressed up as one. The file itself is a **measurement
 * artefact** and belongs to the measurement, not to the product: the
 * caller owns it and removes it.
 *
 * @module @mco/adapter-omp/tk14-measurement-snapshot
 */

import { createHash } from 'node:crypto';
import { writeFile } from 'node:fs/promises';

/** The schema of the snapshot file. */
export const MEASUREMENT_SNAPSHOT_SCHEMA = 'mco-measurement-snapshot/v1';

/**
 * The **stable codes** of the snapshot. They are content-free: a code says
 * what happened, never what was in it.
 */
export const MEASUREMENT_SNAPSHOT_CODES = Object.freeze({
  /** The snapshot was written. */
  OK: 'MCO_MEASUREMENT_SNAPSHOT_OK',
  /** The caller named no path: there is nothing to do. */
  NO_PATH: 'MCO_MEASUREMENT_SNAPSHOT_NO_PATH',
  /** The store could not be read. */
  STORE_UNREADABLE: 'MCO_MEASUREMENT_SNAPSHOT_STORE_UNREADABLE',
  /** The snapshot could not be written. */
  WRITE_FAILED: 'MCO_MEASUREMENT_SNAPSHOT_WRITE_FAILED',
});

/**
 * Copies the originals of one session into a snapshot file.
 *
 * The copy happens **before** the purge, so the evidence of the session's
 * lifetime survives the purge. Everything the copy touches belongs to the
 * one session it is asked for: the store's own journal decides which
 * entries that are, and a foreign session's entry is never copied.
 *
 * @param {object} options
 * @param {string|null} [options.snapshotPath] where the snapshot is written
 * @param {object|null} [options.store] the store seam
 * @param {string|null} [options.sessionId] the session whose originals are copied
 * @returns {Promise<{ ok: boolean, code: string, entries: number, bytes: number }>}
 */
export async function takeMeasurementSnapshot({
  snapshotPath, store, sessionId,
} = {}) {
  if (typeof snapshotPath !== 'string' || snapshotPath.length === 0) {
    return { ok: true, code: MEASUREMENT_SNAPSHOT_CODES.NO_PATH, entries: 0, bytes: 0 };
  }
  if (store === null || store === undefined
      || typeof store.list !== 'function' || typeof store.get !== 'function') {
    return {
      ok: false, code: MEASUREMENT_SNAPSHOT_CODES.STORE_UNREADABLE, entries: 0, bytes: 0,
    };
  }
  if (typeof sessionId !== 'string' || sessionId.length === 0) {
    return {
      ok: false, code: MEASUREMENT_SNAPSHOT_CODES.STORE_UNREADABLE, entries: 0, bytes: 0,
    };
  }

  /** @type {any[]} */
  let refs = [];
  try {
    refs = await store.list();
  } catch {
    return {
      ok: false, code: MEASUREMENT_SNAPSHOT_CODES.STORE_UNREADABLE, entries: 0, bytes: 0,
    };
  }
  if (!Array.isArray(refs)) {
    return {
      ok: false, code: MEASUREMENT_SNAPSHOT_CODES.STORE_UNREADABLE, entries: 0, bytes: 0,
    };
  }

  /** @type {any[]} */
  const entries = [];
  let bytes = 0;
  for (const ref of refs) {
    // **Only** this session's own entries. The store's journal is the
    // authority on that; a foreign session's original is never copied.
    if (ref?.sessionId !== sessionId) continue;
    try {
      const found = await store.get(ref);
      if (found?.ok !== true) continue;
      // The store hands the original back as **bytes**. They go into the
      // snapshot as base64, so the copy is faithful for every byte — a
      // payload which is not valid UTF-8 survives the round trip too.
      const raw = found.content instanceof Uint8Array
        ? Buffer.from(found.content)
        : Buffer.from(String(found.content ?? ''), 'utf8');
      entries.push({
        contentId: String(ref.id ?? ''),
        kind: String(ref.kind ?? ''),
        sizeBytes: raw.byteLength,
        sha256: createHash('sha256').update(raw).digest('hex'),
        content: raw.toString('base64'),
      });
      bytes += raw.byteLength;
    } catch {
      // One unreadable entry does not cost the others their evidence.
    }
  }

  const snapshot = {
    schema: MEASUREMENT_SNAPSHOT_SCHEMA,
    sessionId,
    takenAt: new Date().toISOString(),
    entries,
  };
  try {
    await writeFile(snapshotPath, `${JSON.stringify(snapshot)}\n`, 'utf8');
  } catch {
    return {
      ok: false, code: MEASUREMENT_SNAPSHOT_CODES.WRITE_FAILED, entries: 0, bytes: 0,
    };
  }
  return {
    ok: true, code: MEASUREMENT_SNAPSHOT_CODES.OK, entries: entries.length, bytes,
  };
}
