/**
 * TK-14 / R8 — the **reference-bound restore comparison**.
 *
 * ## The defect this module fixes
 *
 * The live pilot compared the host's restore answer against
 * `stored[0]` — the **first entry of the store directory's listing**.
 * That is a *positional* comparison: it says nothing about **which**
 * original the host answered with. The store writes each original under
 * `deriveStorageId(contentId, sessionId)` — a hash over the content id
 * **and** the session id, with **no** publication order in it. The
 * directory order and the publication order are therefore independent, and
 * with seven originals the comparison compares two **different** originals
 * with a probability of 15 % (E3 live run 5, §40). A **healthy** store is
 * discarded by that check.
 *
 * ## The bound comparison
 *
 * This module resolves the **requested** reference to **its own** stored
 * original and compares the host's answer against **that** original, byte
 * for byte. The resolution is *authenticated*:
 *
 * 1. the reference token is parsed into its five fields — the content id,
 *    the kind, the size, the session and the opaque authority;
 * 2. the store's **journal** is read — it is the store's own record of
 *    which reference belongs to which session, with which authority;
 * 3. the journal entry is matched on **all three** of `contentId`,
 *    `sessionId` and `authority`. A `contentId` alone authorises
 *    **nothing**: two sessions may hold byte-identical content under
 *    different authorities, and only the triple names one original;
 * 4. the journal entry's `storageId` names the **file** the store wrote;
 *    the file's envelope carries the bytes and the content id;
 * 5. the envelope's bytes are checked against the **requested** content
 *    id — the store's own L4 check, reproduced here so a tampered file is
 *    a failure of this comparison and not a silent success.
 *
 * The **TTL** is not re-implemented here. The deadline lives in the
 * journal entry (`expiresAt`) and the store's own `get` refuses an
 * expired reference before it hands out bytes; this module only reports
 * **which** original a reference names and compares what the host
 * returned against it. An expired reference therefore still fails at the
 * store, and a reference whose journal entry is gone fails here as
 * "unresolvable".
 *
 * ## What never happens here
 *
 * - No comparison against a **position** in any listing. Every lookup is
 *   by identity.
 * - No authorisation from the `contentId` alone.
 * - No reconstruction of a missing original from a compressed summary.
 * - No content in a diagnostic: the reasons are static strings and the
 *   counts.
 *
 * ## The store layout this module reads
 *
 * The seam writes each original through the backend under its **storage
 * id** and keeps its bookkeeping in a **journal** under a reserved id.
 * The backend envelope is the file backend's own form:
 *
 * ```json
 * { "version": 1, "id": "<storageId>", "contentId": "<contentId>",
 *   "kind": "tool-result", "sizeBytes": 1234, "format": "text",
 *   "content": "<base64>", "meta": { … } }
 * ```
 *
 * The journal is an ordinary backend entry too, so it has the same
 * envelope shape; its decoded document is
 * `{ version, refs, pendingDeletions, deletedIds }`.
 */

import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

/**
 * The **canonical reference token** the store produces and the parser
 * accepts: `[mco-ref:<contentId>:<kind>:<sizeBytes>:<sessionId>:<authority>]`.
 *
 * The **bare** shape — the same token without its outer brackets — is
 * accepted too, because a model transcribes the token and the first live
 * run dropped the brackets on every one of six restore calls. Both shapes
 * are normalised into the canonical one before any check runs.
 */
export const REFERENCE_TOKEN_PATTERN = /^\[mco-ref:([0-9a-f]{64}):([^\]:]{1,64}):(\d{1,20}):([^\]:]{1,256}):([0-9a-f]{64})\]$/;

/** The bare shape: the canonical token without its outer brackets. */
export const BARE_REFERENCE_TOKEN_PATTERN = /^mco-ref:([0-9a-f]{64}):([^\]:]{1,64}):(\d{1,20}):([^\]:]{1,256}):([0-9a-f]{64})$/;

/** The **stable, content-free** diagnostics of this module. */
export const RESTORE_BINDING_CODES = Object.freeze({
  /** The reference token is not a reference at all — truncated or forged. */
  REFERENCE_INVALID: 'MCO_RB_REFERENCE_INVALID',
  /** The store's journal cannot be read. */
  JOURNAL_UNREADABLE: 'MCO_RB_JOURNAL_UNREADABLE',
  /** The reference names no entry of the journal — unknown or already deleted. */
  REFERENCE_UNRESOLVABLE: 'MCO_RB_REFERENCE_UNRESOLVABLE',
  /** The store's file for that entry cannot be read. */
  ORIGINAL_UNREADABLE: 'MCO_RB_ORIGINAL_UNREADABLE',
  /** The file's bytes do not hash to the requested content id. */
  ORIGINAL_INTEGRITY_FAILED: 'MCO_RB_ORIGINAL_INTEGRITY_FAILED',
  /** The host's answer is not the bytes of the referenced original. */
  RESTORE_MISMATCH: 'MCO_RB_RESTORE_MISMATCH',
});


/**
 * Parses a reference token into its five fields.
 *
 * The token is **not** authority by itself: it only says which original
 * was asked for. The authority check happens against the store's journal
 * in `resolveStoredOriginal`.
 *
 * @param {unknown} value the reference as it arrived
 * @returns {{ id: string, kind: string, sizeBytes: number,
 *   sessionId: string, authority: string }|null}
 */
export function parseReferenceToken(value) {
  if (typeof value !== 'string' || value.length === 0) return null;
  // The bare shape is normalised into the canonical one **before** any
  // check runs, so there is exactly one set of checks.
  const canonical = value.startsWith('mco-ref:') ? `[${value}]` : value;
  const match = REFERENCE_TOKEN_PATTERN.exec(canonical);
  if (match === null) return null;
  const sizeBytes = Number(match[3]);
  if (!Number.isSafeInteger(sizeBytes) || sizeBytes < 0) return null;
  return Object.freeze({
    id: match[1],
    kind: match[2],
    sizeBytes,
    sessionId: match[4],
    authority: match[5],
  });
}

/**
 * The **journal entry** of one reference — the store's own record of it.
 *
 * The match is on **all three** of the content id, the session id and
 * the authority. The content id alone authorises nothing: two sessions
 * may hold byte-identical content, and each copy has its own authority.
 *
 * @param {readonly object[]} refs the journal's ref records
 * @param {{ id: string, sessionId: string, authority: string }} reference
 * @returns {object|null} the matching journal entry
 */
export function journalEntryOf(refs, reference) {
  if (!Array.isArray(refs)) return null;
  for (const entry of refs) {
    if (entry === null || typeof entry !== 'object') continue;
    if (entry.id !== reference.id) continue;
    if (entry.sessionId !== reference.sessionId) continue;
    if (entry.authority !== reference.authority) continue;
    return entry;
  }
  return null;
}

/**
 * The **journal entries of one session**.
 *
 * @param {readonly object[]} refs the journal's ref records
 * @param {string} sessionId
 * @returns {readonly object[]}
 */
export function journalEntriesOfSession(refs, sessionId) {
  if (!Array.isArray(refs)) return [];
  return refs.filter((entry) => entry?.sessionId === sessionId);
}

/**
 * The **content id** of a decoded envelope.
 *
 * A version 1 envelope was content-addressed without a separate field, so
 * the envelope's own `id` is the content id in that case. The seam's own
 * `contentIdOf` does the same; this is the same rule, reproduced so the
 * comparison does not depend on a second codebase's reading of it.
 *
 * @param {object} envelope the decoded envelope
 * @returns {string|null} the content id
 */
export function contentIdOfEnvelope(envelope) {
  if (typeof envelope?.contentId === 'string' && /^[0-9a-f]{64}$/.test(envelope.contentId)) {
    return envelope.contentId;
  }
  if (typeof envelope?.id === 'string' && /^[0-9a-f]{64}$/.test(envelope.id)) {
    return envelope.id;
  }
  return null;
}

/**
 * The comparison of two byte strings.
 *
 * The comparison is **byte for byte**: the restored text must be the
 * persisted original exactly. A restore which returns a summary, a
 * summary with a trailing newline, or a different original is a broken
 * restore.
 *
 * @param {string} expected the persisted bytes, as text
 * @param {string} restored what the host answered
 * @returns {boolean}
 */
export function sameBytes(expected, restored) {
  if (typeof expected !== 'string' || typeof restored !== 'string') return false;
  if (expected.length !== restored.length) return false;
  return expected === restored;
}

/**
 * The **verdict** of a reference-bound comparison.
 *
 * The verdict names **what** was compared and **how many** originals the
 * store held, so a reader can see that the comparison was bound to one
 * reference and not to a position. It carries **no** content and **no**
 * reference token — a reference is a capability, and a report which
 * carried one would leak it.
 *
 * @param {boolean} ok
 * @param {string|null} code
 * @param {string} reason
 * @param {object} [extra]
 * @returns {{ ok: boolean, code: string|null, reason: string }}
 */
export function verdict(ok, code, reason, extra = {}) {
  return Object.freeze({ ok, code: ok ? null : code, reason, ...extra });
}

/**
 * Reads the **journal** of a store directory.
 *
 * The journal is the store's own bookkeeping: it names, for every
 * reference, the content id, the storage id, the session, the authority
 * and the deadline. It is the only place where the binding between a
 * published reference and a stored file is recorded — the file name
 * itself is a hash and says nothing about which reference it belongs to.
 *
 * @param {string} storeDirectory
 * @param {string} journalId the journal's reserved id
 * @returns {Promise<{ refs: readonly object[], pendingDeletions: readonly string[],
 *   deletedIds: readonly string[] }>}
 */
export async function readStoreJournal(storeDirectory, journalId) {
  try {
    const envelope = JSON.parse(
      await readFile(path.join(storeDirectory, `${journalId}.json`), 'utf8'),
    );
    const document = JSON.parse(Buffer.from(envelope.content, 'base64').toString('utf8'));
    return {
      refs: Array.isArray(document?.refs) ? document.refs : [],
      pendingDeletions: Array.isArray(document?.pendingDeletions) ? document.pendingDeletions : [],
      deletedIds: Array.isArray(document?.deletedIds) ? document.deletedIds : [],
    };
  } catch {
    return { refs: [], pendingDeletions: [], deletedIds: [] };
  }
}

/**
 * Reads the **original file** of one journal entry.
 *
 * The file name is the entry's `storageId` — the id the store wrote the
 * bytes under. The envelope carries the bytes and the content id; the
 * bytes are checked against the **requested** content id, so a tampered
 * or swapped file is a failure of this comparison and never a silent
 * success.
 *
 * @param {string} storeDirectory
 * @param {object} entry the journal entry
 * @returns {Promise<{ ok: boolean, code: string|null, text: string|null }>}
 */
export async function readBoundOriginal(storeDirectory, entry) {
  const storageId = typeof entry?.storageId === 'string' ? entry.storageId : null;
  if (storageId === null || !/^[0-9a-f]{64}$/.test(storageId)) {
    return { ok: false, code: RESTORE_BINDING_CODES.ORIGINAL_UNREADABLE, text: null };
  }
  let envelope;
  try {
    envelope = JSON.parse(
      await readFile(path.join(storeDirectory, `${storageId}.json`), 'utf8'),
    );
  } catch {
    return { ok: false, code: RESTORE_BINDING_CODES.ORIGINAL_UNREADABLE, text: null };
  }
  if (typeof envelope?.content !== 'string') {
    return { ok: false, code: RESTORE_BINDING_CODES.ORIGINAL_UNREADABLE, text: null };
  }
  const bytes = Buffer.from(envelope.content, 'base64');
  // The envelope must name the **requested** content id. This is the
  // store's own L4 check, reproduced here: the comparison decides whether
  // the host answered with the referenced original, and a file which
  // carries other bytes is not that original.
  const contentId = contentIdOfEnvelope(envelope);
  if (contentId === null || contentId !== entry.id) {
    return { ok: false, code: RESTORE_BINDING_CODES.ORIGINAL_INTEGRITY_FAILED, text: null };
  }
  if (createHash('sha256').update(bytes).digest('hex') !== contentId) {
    return { ok: false, code: RESTORE_BINDING_CODES.ORIGINAL_INTEGRITY_FAILED, text: null };
  }
  return { ok: true, code: null, text: bytes.toString('utf8') };
}

/**
 * Resolves one reference to **its own** stored original.
 *
 * The resolution is authenticated: the journal entry must match the
 * reference's content id, session id **and** authority. A reference
 * which names no entry — unknown, foreign, expired-and-purged, or
 * manipulated — resolves to nothing and is an error.
 *
 * @param {string} storeDirectory
 * @param {string} referenceToken the reference as it was asked for
 * @param {string} journalId the journal's reserved id
 * @returns {Promise<{ ok: boolean, code: string|null, reason: string,
 *   text: string|null, storedCount: number }>}
 */
export async function resolveStoredOriginal(storeDirectory, referenceToken, journalId) {
  const reference = parseReferenceToken(referenceToken);
  if (reference === null) {
    return {
      ok: false,
      code: RESTORE_BINDING_CODES.REFERENCE_INVALID,
      reason: 'the reference is not a complete store reference',
      text: null,
      storedCount: 0,
    };
  }
  const journal = await readStoreJournal(storeDirectory, journalId);
  if (journal.refs.length === 0) {
    return {
      ok: false,
      code: RESTORE_BINDING_CODES.JOURNAL_UNREADABLE,
      reason: 'the store\'s journal cannot be read',
      text: null,
      storedCount: 0,
    };
  }
  const entry = journalEntryOf(journal.refs, reference);
  if (entry === null) {
    return {
      ok: false,
      code: RESTORE_BINDING_CODES.REFERENCE_UNRESOLVABLE,
      reason: 'the reference names no stored original of this session',
      text: null,
      storedCount: journal.refs.length,
    };
  }
  const original = await readBoundOriginal(storeDirectory, entry);
  if (original.ok !== true) {
    return {
      ok: false,
      code: original.code,
      reason: 'the stored original of the reference cannot be read',
      text: null,
      storedCount: journal.refs.length,
    };
  }
  return {
    ok: true,
    code: null,
    reason: 'the reference names its own stored original',
    text: original.text,
    storedCount: journal.refs.length,
  };
}
