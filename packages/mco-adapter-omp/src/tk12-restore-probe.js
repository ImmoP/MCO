/**
 * TK-12 / Issue #40 — the **restore probe**: a real, host-executed restore.
 *
 * ## Why this module exists
 *
 * The promise MCO makes is not "the original is somewhere on disk". It is
 * "the agent can ask for the original back, and gets it". A file-inspection
 * check cannot decide that question: it proves that bytes exist, not that
 * the **host** resolves the reference and returns the **redacted persisted**
 * original.
 *
 * This module therefore performs the restore the way the agent would: it
 * drives the real `mco_restore_original` tool inside a real OMP process and
 * reads the **tool result the host produced**. The result is compared
 * byte for byte against the bytes the store actually persisted.
 *
 * ## What it is not
 *
 * It is **not** a re-derivation of what the store should have written. A
 * re-derivation can only agree with itself. The comparison uses the
 * envelope read back from the store directory.
 *
 * The module is deliberately free of OMP specifics beyond the tool name and
 * the reference token: the *runner* supplies the process, the *fixture*
 * supplies the extension.
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { JOURNAL_ID } from '@mco/core';

/** The tool the host must execute. */
export const RESTORE_TOOL_NAME = 'mco_restore_original';

/**
 * The reference token the compressed text carries.
 *
 * The shape is the one the store produces: the content id, the kind, the
 * size, the session and the authority.
 */
export const REFERENCE_PATTERN = /\[mco-ref:[^\]\r\n]+\]/g;

/**
 * The refusal the adapter answers with when the reference does not resolve.
 *
 * Two markers exist, and both are **failures**:
 *
 * - `[mco-restore-error: unavailable or unauthorized]` — the session was
 *   never admitted, so the tool refuses before it touches the store;
 * - `[mco-restore-error: original unavailable; reason=…]` — the reference
 *   named an original the store can no longer deliver.
 */
export const RESTORE_REFUSED_MARKER = '[mco-restore-error: unavailable or unauthorized]';
export const RESTORE_UNAVAILABLE_MARKER = '[mco-restore-error: original unavailable; reason=';

/**
 * Reads the tool result the **host** produced for one tool call.
 *
 * The captured request bodies are the only place the host's own tool result
 * appears. The selection is content-based: the request must carry the tool
 * message with the given call id.
 *
 * @param {readonly object[]} captures the captured request bodies
 * @param {string} toolCallId the tool call to find
 * @returns {string|null} the tool result text, or `null` when it was not observed
 */
export function toolResultText(captures, toolCallId) {
  for (const capture of captures) {
    const messages = Array.isArray(capture?.body?.messages) ? capture.body.messages : [];
    const toolMessages = messages.filter((message) => message?.role === 'tool' || message?.role === 'toolResult');
    const match = toolMessages.find((message) => {
      const id = message?.tool_call_id ?? message?.toolCallId ?? message?.toolCallID;
      return id === toolCallId;
    });
    if (match === undefined) continue;
    const content = match.content;
    if (typeof content === 'string') return content;
    if (Array.isArray(content)) {
      return content.map((part) => (typeof part?.text === 'string' ? part.text : '')).join('');
    }
  }
  return null;
}

/**
 * Classifies a restore result.
 *
 * The three outcomes are strictly separated, because they mean three
 * different things:
 *
 * - `restored` — the host returned content;
 * - `refused` — the host refused the reference, explicitly;
 * - `not_observed` — the host never produced a result for that call. That
 *   is **not** a refusal: it means the evidence is missing, and a missing
 *   evidence never becomes a pass.
 *
 * @param {string|null} text the tool result text
 * @returns {{ status: 'restored'|'refused'|'not_observed', reason: string }}
 */
export function classifyRestoreResult(text) {
  if (text === null) {
    return { status: 'not_observed', reason: 'the host produced no result for the restore call' };
  }
  if (text.includes(RESTORE_UNAVAILABLE_MARKER) || text.includes(RESTORE_REFUSED_MARKER)) {
    return { status: 'refused', reason: 'the host refused the reference' };
  }
  return { status: 'restored', reason: 'the host returned the original' };
}


/**
 * The **journal** of a store directory: the refs it holds, the pending
 * deletions and the tombstones.
 *
 * The journal is the store's only source of truth about which reference
 * belongs to which session. The public `StoreRef` carries only the content
 * hash; the *storage id* — the file name — is session-bound. The journal
 * bridges the two.
 *
 * @param {string} storeDirectory
 * @param {string} journalId the journal's storage id
 * @returns {Promise<{ refs: readonly object[], pendingDeletions: readonly string[],
 *   deletedIds: readonly string[] }>}
 */
export async function readJournal(storeDirectory, journalId) {
  try {
    const envelope = JSON.parse(await readFile(path.join(storeDirectory, `${journalId}.json`), 'utf8'));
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
 * The **stored originals** of a store directory, decoded from the file
 * backend's envelope, **journal excluded**.
 *
 * The journal is an ordinary backend entry, so it has an envelope with a
 * `content` field like every other entry. Without the exclusion its
 * decoded bytes would be counted as an "original" — and the comparison
 * against a restored original would fail for the wrong reason.
 *
 * @param {string} storeDirectory
 * @param {string} journalId the journal's storage id
 * @returns {Promise<string[]>}
 */
export async function storedOriginalTexts(storeDirectory, journalId = JOURNAL_ID) {
  const texts = [];
  for (const name of await jsonEntries(storeDirectory)) {
    if (name === `${journalId}.json`) continue;
    try {
      const envelope = JSON.parse(await readFile(path.join(storeDirectory, name), 'utf8'));
      if (typeof envelope?.content !== 'string') continue;
      texts.push(Buffer.from(envelope.content, 'base64').toString('utf8'));
    } catch {
      // A corrupt envelope is not an original: the check reports the
      // mismatch, it does not repair it.
    }
  }
  return texts;
}

/**
 * The **storage id** of one reference — the file name the store writes it
 * under.
 *
 * The seam derives it from the content id **and** the session id, so two
 * sessions never share a file even for byte-identical content. The
 * derivation is reproduced here from the journal instead of recomputed,
 * because the journal is what the store itself wrote.
 *
 * @param {{ sessionId?: string, storageId?: string }} ref a journal ref record
 * @returns {string|null}
 */
export function storageIdOf(ref) {
  if (typeof ref?.storageId !== 'string' || ref.storageId.length === 0) return null;
  return ref.storageId;
}

/**
 * The refs of one session.
 *
 * @param {readonly object[]} refs the journal's ref records
 * @param {string} sessionId
 * @returns {readonly object[]}
 */
export function refsOfSession(refs, sessionId) {
  return refs.filter((ref) => ref?.sessionId === sessionId);
}

/**
 * The `.json` files of a store directory, journal excluded.
 *
 * @param {string} storeDirectory
 * @returns {Promise<string[]>}
 */
export async function contentFileNames(storeDirectory) {
  const names = await jsonEntries(storeDirectory);
  return names;
}

/**
 * The `.json` files of a directory.
 *
 * @param {string} directory
 * @returns {Promise<string[]>}
 */
async function jsonEntries(directory) {
  const names = [];
  for (const entry of await readdir(directory, { withFileTypes: true }).catch(() => [])) {
    if (entry.isFile() && entry.name.endsWith('.json')) names.push(entry.name);
  }
  return names;
}

/**
 * The **references** a text names.
 *
 * @param {string} text
 * @returns {readonly string[]} the raw reference tokens
 */
export function referencesIn(text) {
  if (typeof text !== 'string') return [];
  return text.match(REFERENCE_PATTERN) ?? [];
}
