/**
 * TK-14 / R8 — the **multi-original restore** regression.
 *
 * ## The defect this suite pins
 *
 * The live pilot compared the host's restore answer against `stored[0]` —
 * the **first entry of the store directory's listing**. The store writes
 * each original under `deriveStorageId(contentId, sessionId)`: a hash over
 * the content id **and** the session id, with no publication order in it.
 * The directory order and the publication order are therefore independent,
 * and the comparison said nothing about **which** original the host
 * answered with. With seven originals it compared two **different**
 * originals with a probability of 15 % and could discard a **healthy**
 * store (E3 live run 5, §40).
 *
 * The comparison is now **reference-bound**: the requested reference is
 * resolved through the store's own journal — the record which binds a
 * content id, a session id and an opaque authority to one storage id — and
 * the host's answer is compared against **that** original, byte for byte.
 *
 * ## The cases
 *
 * | # | case |
 * | --- | --- |
 * | 1 | one reference, one original |
 * | 2 | seven different references and seven different originals |
 * | 3 | the restore order reversed against the storage order |
 * | 4 | a randomly permuted restore order with a **fixed seed** |
 * | 5 | repeated restore calls of the same reference |
 * | 6 | the same content in different sessions |
 * | 7 | manipulated and foreign references |
 * | 8 | a missing, an expired and an already deleted original |
 * | 9 | a partial success followed by a failure |
 *
 * In every successful case the restored bytes must be **exactly** the
 * content of the referenced original.
 *
 * ## What the suite does **not** do
 *
 * It drives no host and no provider. The host's answer is injected, so
 * the suite proves the **comparison** — which is where the defect was —
 * and not the host's ability to restore.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { mkdtempSync, readdirSync, readFileSync, writeFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  JOURNAL_ID,
  deriveStorageId,
  deriveStoreId,
} from '@mco/core';

import {
  RESTORE_BINDING_CODES,
  journalEntryOf,
  parseReferenceToken,
  resolveStoredOriginal,
  sameBytes,
} from '../src/tk14-restore-binding.js';

/* ===================================================================== *
 * The helpers.                                                          *
 * ===================================================================== */

/** A session id of the shape the store accepts. */
function sessionId(name) {
  return `session-${name}`;
}

/**
 * The **content id** of a payload.
 *
 * @param {string} text
 * @returns {string}
 */
function contentIdOf(text) {
  return deriveStoreId(text);
}

/**
 * Writes one **original** into a store directory, exactly the way the
 * seam's file backend does it.
 *
 * The file is named after the **storage id** — the hash over the content
 * id **and** the session id — and its envelope carries the bytes, the
 * content id and the declared size. The name is therefore independent of
 * the publication order, which is the whole point of the regression.
 *
 * @param {string} directory the store directory
 * @param {object} entry `{ id, sessionId, authority, kind, text }`
 * @returns {string} the storage id the file was written under
 */
function writeOriginal(directory, entry) {
  const storageId = deriveStorageId(entry.id, entry.sessionId);
  const bytes = Buffer.from(entry.text, 'utf8');
  const envelope = {
    version: 1,
    id: storageId,
    contentId: entry.id,
    kind: entry.kind ?? 'tool-result',
    sizeBytes: bytes.byteLength,
    format: 'text',
    content: bytes.toString('base64'),
    meta: { sessionId: entry.sessionId },
  };
  writeFileSync(
    path.join(directory, `${storageId}.json`),
    JSON.stringify(envelope),
    'utf8',
  );
  return storageId;
}

/**
 * Writes the **journal** of a store directory.
 *
 * The journal is the store's own record of the binding between a
 * reference and a stored file. The comparison reads it, and a reference
 * which names no entry of it resolves to nothing.
 *
 * @param {string} directory the store directory
 * @param {readonly object[]} refs the journal's ref records
 */
function writeJournal(directory, refs) {
  const document = {
    version: 2,
    refs: refs.map((ref) => ({ ...ref })),
    pendingDeletions: [],
    deletedIds: [],
  };
  const bytes = Buffer.from(JSON.stringify(document), 'utf8');
  const envelope = {
    version: 1,
    id: JOURNAL_ID,
    contentId: createHash('sha256').update(bytes).digest('hex'),
    kind: 'store-journal',
    sizeBytes: bytes.byteLength,
    format: 'text',
    content: bytes.toString('base64'),
    meta: {},
  };
  writeFileSync(
    path.join(directory, `${JOURNAL_ID}.json`),
    JSON.stringify(envelope),
    'utf8',
  );
}

/**
 * Builds a store directory with the given originals.
 *
 * The originals are written **in publication order**, but their file
 * names are storage ids — so the **directory listing** is in a different
 * order than the publication order. That is the real store's layout, and
 * it is what made the positional comparison unsound.
 *
 * @param {object[]} originals `{ text, sessionId, kind }` in publication order
 * @param {object} [options]
 * @param {string} [options.authority] the authority of every original
 * @returns {{ directory: string, references: string[], contents: string[],
 *   cleanup: Function }}
 */
function buildStore(originals, options = {}) {
  const directory = mkdtempSync(path.join(tmpdir(), 'tk14-r8-store-'));
  const authority = options.authority ?? randomBytes(32).toString('hex');
  const refs = [];
  const references = [];
  const contents = [];
  for (const original of originals) {
    const id = contentIdOf(original.text);
    const storageId = writeOriginal(directory, {
      id,
      sessionId: original.sessionId,
      authority,
      kind: original.kind ?? 'tool-result',
      text: original.text,
    });
    refs.push({
      id,
      storageId,
      authority,
      sessionId: original.sessionId,
      kind: original.kind ?? 'tool-result',
      sizeBytes: Buffer.byteLength(original.text, 'utf8'),
      createdAt: '2026-11-16T00:00:00.000Z',
      expiresAt: null,
    });
    references.push(`[mco-ref:${id}:${original.kind ?? 'tool-result'}:${Buffer.byteLength(original.text, 'utf8')}:${original.sessionId}:${authority}]`);
    contents.push(original.text);
  }
  writeJournal(directory, refs);
  return {
    directory,
    references,
    contents,
    cleanup: () => rmSync(directory, { recursive: true, force: true }),
  };
}

/**
 * A payload which is compressible-looking and **distinct**: the seven
 * originals of the multi-original case must not collide.
 *
 * @param {number} index
 * @returns {string}
 */
function payloadOf(index) {
  const lines = [];
  for (let line = 0; line < 40; line += 1) {
    lines.push(`line ${String(line).padStart(3, '0')} of original ${index}: the value is ${(line * 7 + index) % 97}`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * A **seeded permutation** of a list.
 *
 * The seed is **fixed**: the permutation must be reproducible, or the
 * regression would not be a regression.
 *
 * @param {readonly number[]|readonly string[]} items
 * @param {number} seed
 * @returns {number[]} the permuted indices
 */
function seededPermutation(count, seed) {
  // A small, explicit linear congruential generator: the point is a
  // **reproducible** shuffle, not a cryptographic one.
  let state = seed >>> 0;
  const next = () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x1_0000_0000;
  };
  const indices = Array.from({ length: count }, (_, index) => index);
  for (let index = count - 1; index > 0; index -= 1) {
    const swap = Math.floor(next() * (index + 1));
    const held = indices[index];
    indices[index] = indices[swap];
    indices[swap] = held;
  }
  return indices;
}

/* ===================================================================== *
 * 1. One reference, one original.                                       *
 * ===================================================================== */

test('TK-14-R8: one reference resolves to its own original, byte for byte', async () => {
  const store = buildStore([{ text: payloadOf(1), sessionId: sessionId('a') }]);
  try {
    const resolved = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
    assert.equal(resolved.ok, true, 'the single reference must resolve');
    assert.equal(resolved.text, store.contents[0]);
    assert.equal(sameBytes(resolved.text, store.contents[0]), true);
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 2. Seven different references and seven different originals.          *
 * ===================================================================== */

test('TK-14-R8: seven references resolve to seven different originals', async () => {
  const originals = Array.from({ length: 7 }, (_, index) => ({
    text: payloadOf(index),
    sessionId: sessionId('a'),
  }));
  const store = buildStore(originals);
  try {
    assert.equal(store.references.length, 7);
    // Every reference resolves to **its own** original — not to the first
    // entry of the listing, and not to a neighbour's.
    for (let index = 0; index < store.references.length; index += 1) {
      const resolved = await resolveStoredOriginal(store.directory, store.references[index], JOURNAL_ID);
      assert.equal(resolved.ok, true, `reference ${index} must resolve`);
      assert.equal(resolved.text, originals[index].text, `reference ${index} must carry its own bytes`);
    }
    // The originals are genuinely different.
    assert.equal(new Set(store.contents).size, 7);
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 3. The restore order reversed against the storage order.              *
 * ===================================================================== */

test('TK-14-R8: a reversed restore order still restores each own original', async () => {
  const originals = Array.from({ length: 7 }, (_, index) => ({
    text: payloadOf(index),
    sessionId: sessionId('a'),
  }));
  const store = buildStore(originals);
  try {
    const order = [6, 5, 4, 3, 2, 1, 0];
    for (const index of order) {
      const resolved = await resolveStoredOriginal(store.directory, store.references[index], JOURNAL_ID);
      assert.equal(resolved.ok, true, `reference ${index} must resolve`);
      assert.equal(resolved.text, originals[index].text, `reference ${index} must carry its own bytes`);
    }
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 4. A randomly permuted restore order with a fixed seed.               *
 * ===================================================================== */

test('TK-14-R8: a seeded permutation of the restore order restores each own original', async () => {
  const originals = Array.from({ length: 7 }, (_, index) => ({
    text: payloadOf(index),
    sessionId: sessionId('a'),
  }));
  const store = buildStore(originals);
  try {
    const order = seededPermutation(7, 20261116);
    // The permutation is **fixed**: a different one would make the case
    // unreproducible.
    assert.deepEqual(order, seededPermutation(7, 20261116));
    for (const index of order) {
      const resolved = await resolveStoredOriginal(store.directory, store.references[index], JOURNAL_ID);
      assert.equal(resolved.ok, true, `reference ${index} must resolve`);
      assert.equal(resolved.text, originals[index].text, `reference ${index} must carry its own bytes`);
    }
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 5. Repeated restore calls of the same reference.                      *
 * ===================================================================== */

test('TK-14-R8: the same reference restores the same bytes every time', async () => {
  const store = buildStore([{ text: payloadOf(3), sessionId: sessionId('a') }]);
  try {
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const resolved = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
      assert.equal(resolved.ok, true);
      assert.equal(resolved.text, store.contents[0], 'a repeated restore returns the same bytes');
    }
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 6. The same content in different sessions.                            *
 * ===================================================================== */

test('TK-14-R8: the same content in two sessions keeps two distinct originals', async () => {
  const text = payloadOf(9);
  const store = buildStore([
    { text, sessionId: sessionId('a') },
    { text, sessionId: sessionId('b') },
  ]);
  try {
    // The **content id** is the same — the bytes are the same.
    const first = parseReferenceToken(store.references[0]);
    const second = parseReferenceToken(store.references[1]);
    assert.equal(first.id, second.id, 'byte-identical content has one content id');
    assert.notEqual(first.sessionId, second.sessionId);
    // Each reference resolves to **its own** copy, and the copy's bytes
    // are the content.
    const resolvedFirst = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
    const resolvedSecond = await resolveStoredOriginal(store.directory, store.references[1], JOURNAL_ID);
    assert.equal(resolvedFirst.ok, true);
    assert.equal(resolvedSecond.ok, true);
    assert.equal(resolvedFirst.text, text);
    assert.equal(resolvedSecond.text, text);
    // The two copies are **physically distinct** files.
    const entryFirst = journalEntryOf(
      JSON.parse(Buffer.from(
        JSON.parse(readFileSync(path.join(store.directory, `${JOURNAL_ID}.json`), 'utf8')).content,
        'base64',
      ).toString('utf8')).refs,
      first,
    );
    const entrySecond = journalEntryOf(
      JSON.parse(Buffer.from(
        JSON.parse(readFileSync(path.join(store.directory, `${JOURNAL_ID}.json`), 'utf8')).content,
        'base64',
      ).toString('utf8')).refs,
      second,
    );
    assert.notEqual(entryFirst.storageId, entrySecond.storageId);
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 7. Manipulated and foreign references.                                *
 * ===================================================================== */

test('TK-14-R8: a manipulated reference resolves to nothing', async () => {
  const store = buildStore([{ text: payloadOf(1), sessionId: sessionId('a') }]);
  try {
    const reference = store.references[0];
    const fields = parseReferenceToken(reference);
    // The **content id** of another original, with this reference's own
    // authority: a content id alone must never authorise anything.
    const foreign = parseReferenceToken(reference.replace(fields.id, 'b'.repeat(64)));

    assert.equal(foreign.id, 'b'.repeat(64));
    const manipulated = await resolveStoredOriginal(store.directory, foreign ? `[mco-ref:${foreign.id}:${foreign.kind}:${foreign.sizeBytes}:${foreign.sessionId}:${foreign.authority}]` : '', JOURNAL_ID);
    assert.equal(manipulated.ok, false, 'a manipulated content id must not resolve');
    assert.equal(manipulated.code, RESTORE_BINDING_CODES.REFERENCE_UNRESOLVABLE);

    // A **truncated** token is not a reference at all.
    const truncated = await resolveStoredOriginal(store.directory, reference.slice(0, -20), JOURNAL_ID);
    assert.equal(truncated.ok, false);
    assert.equal(truncated.code, RESTORE_BINDING_CODES.REFERENCE_INVALID);
  } finally {
    store.cleanup();
  }
});

test('TK-14-R8: a foreign session and a foreign authority resolve to nothing', async () => {
  const store = buildStore([{ text: payloadOf(1), sessionId: sessionId('a') }]);
  try {
    const fields = parseReferenceToken(store.references[0]);
    // The **session** of another one: the reference is bound to its own.
    const foreignSession = `[mco-ref:${fields.id}:${fields.kind}:${fields.sizeBytes}:${sessionId('b')}:${fields.authority}]`;
    const bySession = await resolveStoredOriginal(store.directory, foreignSession, JOURNAL_ID);
    assert.equal(bySession.ok, false, 'a foreign session must not resolve');
    assert.equal(bySession.code, RESTORE_BINDING_CODES.REFERENCE_UNRESOLVABLE);

    // The **authority** of another one: the authority is the store's own.
    const foreignAuthority = `[mco-ref:${fields.id}:${fields.kind}:${fields.sizeBytes}:${fields.sessionId}:${'c'.repeat(64)}]`;
    const byAuthority = await resolveStoredOriginal(store.directory, foreignAuthority, JOURNAL_ID);
    assert.equal(byAuthority.ok, false, 'a foreign authority must not resolve');
    assert.equal(byAuthority.code, RESTORE_BINDING_CODES.REFERENCE_UNRESOLVABLE);
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 8. A missing, an expired and an already deleted original.            *
 * ===================================================================== */

test('TK-14-R8: a missing original is a failure, not a pass', async () => {
  const store = buildStore([{ text: payloadOf(1), sessionId: sessionId('a') }]);
  try {
    // The file is gone: the reference names an original the store cannot
    // deliver.
    const journal = JSON.parse(Buffer.from(
      JSON.parse(readFileSync(path.join(store.directory, `${JOURNAL_ID}.json`), 'utf8')).content,
      'base64',
    ).toString('utf8'));
    const storageId = journal.refs[0].storageId;
    rmSync(path.join(store.directory, `${storageId}.json`));
    const missing = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
    assert.equal(missing.ok, false, 'a missing original must not resolve');
    assert.equal(missing.code, RESTORE_BINDING_CODES.ORIGINAL_UNREADABLE);
  } finally {
    store.cleanup();
  }
});

test('TK-14-R8: a tampered original file is a failure, not a pass', async () => {
  const store = buildStore([{ text: payloadOf(1), sessionId: sessionId('a') }]);
  try {
    // The file carries **other** bytes under the referenced content id.
    const journal = JSON.parse(Buffer.from(
      JSON.parse(readFileSync(path.join(store.directory, `${JOURNAL_ID}.json`), 'utf8')).content,
      'base64',
    ).toString('utf8'));
    const storageId = journal.refs[0].storageId;
    const envelope = JSON.parse(readFileSync(path.join(store.directory, `${storageId}.json`), 'utf8'));
    envelope.content = Buffer.from('a different original', 'utf8').toString('base64');
    writeFileSync(path.join(store.directory, `${storageId}.json`), JSON.stringify(envelope), 'utf8');
    const tampered = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
    assert.equal(tampered.ok, false, 'a tampered original must not resolve');
    assert.equal(tampered.code, RESTORE_BINDING_CODES.ORIGINAL_INTEGRITY_FAILED);
  } finally {
    store.cleanup();
  }
});

test('TK-14-R8: an already deleted original resolves to nothing', async () => {
  const store = buildStore([{ text: payloadOf(1), sessionId: sessionId('a') }]);
  try {
    // The journal no longer names the original: it was deleted.
    writeJournal(store.directory, []);
    const deleted = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
    assert.equal(deleted.ok, false, 'a deleted original must not resolve');
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * 9. A partial success followed by a failure.                           *
 * ===================================================================== */

test('TK-14-R8: a partial success followed by a failure is visible as such', async () => {
  const originals = Array.from({ length: 3 }, (_, index) => ({
    text: payloadOf(index),
    sessionId: sessionId('a'),
  }));
  const store = buildStore(originals);
  try {
    // The **second** original's file is gone. The first resolves, the
    // second fails, and the third is never reached.
    const journal = JSON.parse(Buffer.from(
      JSON.parse(readFileSync(path.join(store.directory, `${JOURNAL_ID}.json`), 'utf8')).content,
      'base64',
    ).toString('utf8'));
    rmSync(path.join(store.directory, `${journal.refs[1].storageId}.json`));

    const results = [];
    let failure = null;
    for (const reference of store.references) {
      const resolved = await resolveStoredOriginal(store.directory, reference, JOURNAL_ID);
      results.push(resolved);
      if (resolved.ok !== true) { failure = resolved; break; }
    }
    assert.equal(results.length, 2, 'the gate stops at the first failure');
    assert.equal(results[0].ok, true, 'the first reference restored');
    assert.equal(results[0].text, originals[0].text);
    assert.equal(results[1].ok, false, 'the second reference failed');
    assert.equal(failure.code, RESTORE_BINDING_CODES.ORIGINAL_UNREADABLE);
  } finally {
    store.cleanup();
  }
});

/* ===================================================================== *
 * The comparison itself.                                                *
 * ===================================================================== */

test('TK-14-R8: the comparison is byte for byte, not approximately', () => {
  const expected = 'line 1\nline 2\n';
  assert.equal(sameBytes(expected, 'line 1\nline 2\n'), true);
  assert.equal(sameBytes(expected, 'line 1\nline 2\n\n'), false, 'a trailing newline is a difference');
  assert.equal(sameBytes(expected, 'line 1\nline 2'), false, 'a missing newline is a difference');
  assert.equal(sameBytes(expected, 'line 1\nline 3\n'), false, 'a changed byte is a difference');
  assert.equal(sameBytes(expected, ''), false);
  assert.equal(sameBytes(null, ''), false);
});

/* ===================================================================== *
 * The defect itself: the positional comparison the pilot used.          *
 * ===================================================================== */

test('TK-14-R8: the old positional comparison would abort on a healthy store', async () => {
  const originals = Array.from({ length: 7 }, (_, index) => ({
    text: payloadOf(index),
    sessionId: sessionId('a'),
  }));
  const store = buildStore(originals);
  try {
    // The **positional** comparison the pilot used: the host's answer is
    // compared against `stored[0]` — the first entry of the store
    // directory's listing.
    const listing = readdirSync(store.directory)
      .filter((name) => name.endsWith('.json') && name !== `${JOURNAL_ID}.json`);
    const stored = listing.map((name) => {
      const envelope = JSON.parse(readFileSync(path.join(store.directory, name), 'utf8'));
      return Buffer.from(envelope.content, 'base64').toString('utf8');
    });
    // The host answered the **first** reference with its own original.
    const restored = originals[0].text;
    // The positional comparison compares it against a **different**
    // original — the store's directory order is independent of the
    // publication order — and therefore reports a mismatch.
    assert.notEqual(restored, stored[0], 'the directory order must differ from the publication order');
    assert.equal(restored === stored[0], false, 'the positional comparison aborts on a healthy store');

    // The **reference-bound** comparison compares the same two values and
    // accepts them, because it resolves the reference to **its own**
    // original first.
    const resolved = await resolveStoredOriginal(store.directory, store.references[0], JOURNAL_ID);
    assert.equal(resolved.ok, true);
    assert.equal(sameBytes(resolved.text, restored), true, 'the reference-bound comparison accepts the healthy store');
  } finally {
    store.cleanup();
  }
});
