/**
 * TK-12 / Issue #40 — the **restore probe** and the pilot's **real restore
 * check**.
 *
 * The probe is the piece that decides what a restore *means*: it reads the
 * tool result the **host** produced, and it classifies it into exactly three
 * outcomes. The third one — `not_observed` — is the one a naive
 * implementation gets wrong: a missing tool result is not a success, and it
 * is not a refusal either. It is a missing evidence.
 *
 * These tests are pure: no OMP, no provider, no network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  RESTORE_REFUSED_MARKER,
  RESTORE_TOOL_NAME,
  RESTORE_UNAVAILABLE_MARKER,
  classifyRestoreResult,
  readJournal,
  refsOfSession,
  referencesIn,
  storageIdOf,
  storedOriginalTexts,
  toolResultText,
} from '../../../packages/mco-adapter-omp/src/tk12-restore-probe.js';

/* ===================================================================== *
 * The tool result the host produced.
 * ===================================================================== */

test('the tool result is read from the request the host sent', () => {
  const captures = [{
    body: {
      messages: [
        { role: 'user', content: 'irrelevant' },
        { role: 'tool', tool_call_id: 'call_1', content: 'the original text' },
      ],
    },
  }];
  assert.equal(toolResultText(captures, 'call_1'), 'the original text');
  assert.equal(toolResultText(captures, 'call_other'), null);
});

test('the tool result is read from the structured content form too', () => {
  const captures = [{
    body: {
      messages: [{
        role: 'toolResult',
        toolCallId: 'call_1',
        content: [{ type: 'text', text: 'structured original' }],
      }],
    },
  }];
  assert.equal(toolResultText(captures, 'call_1'), 'structured original');
});

test('a request without the tool message yields no result', () => {
  const captures = [{ body: { messages: [{ role: 'user', content: 'hello' }] } }];
  assert.equal(toolResultText(captures, 'call_1'), null);
});

/* ===================================================================== *
 * The three outcomes.
 * ===================================================================== */

test('a restored original is distinguished from a refusal and from a missing result', () => {
  assert.deepEqual(
    classifyRestoreResult('the original bytes'),
    { status: 'restored', reason: 'the host returned the original' },
  );
  assert.equal(classifyRestoreResult(null).status, 'not_observed');
  assert.equal(classifyRestoreResult(RESTORE_REFUSED_MARKER).status, 'refused');
  assert.equal(
    classifyRestoreResult(`${RESTORE_UNAVAILABLE_MARKER}L1, MCO_STORE_MISSING`).status,
    'refused',
  );
});

test('a missing tool result is never a success', () => {
  // This is the check a naive implementation gets wrong: "no error, no
  // result" must not read as "the restore worked".
  const outcome = classifyRestoreResult(null);
  assert.equal(outcome.status, 'not_observed');
  assert.notEqual(outcome.status, 'restored');
});

/* ===================================================================== *
 * The journal.
 * ===================================================================== */

test('the journal maps a session to its storage id', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mco-probe-journal-'));
  try {
    const journalId = 'a'.repeat(64);
    const document = {
      version: 2,
      refs: [
        { id: '1'.repeat(64), storageId: '2'.repeat(64), authority: '3'.repeat(64), sessionId: 'session-a', kind: 'tool-result', sizeBytes: 10, createdAt: '2026-11-15T00:00:00.000Z', expiresAt: null },
        { id: '1'.repeat(64), storageId: '4'.repeat(64), authority: '5'.repeat(64), sessionId: 'session-b', kind: 'tool-result', sizeBytes: 10, createdAt: '2026-11-15T00:00:00.000Z', expiresAt: null },
      ],
      pendingDeletions: [],
      deletedIds: [],
    };
    await writeFile(
      join(directory, `${journalId}.json`),
      JSON.stringify({ version: 2, id: journalId, content: Buffer.from(JSON.stringify(document), 'utf8').toString('base64') }),
      'utf8',
    );
    const journal = await readJournal(directory, journalId);
    assert.equal(journal.refs.length, 2);
    // The two sessions own **different** storage ids, so they can never
    // share a file even for identical content.
    const refsA = refsOfSession(journal.refs, 'session-a');
    const refsB = refsOfSession(journal.refs, 'session-b');
    assert.equal(refsA.length, 1);
    assert.equal(refsB.length, 1);
    assert.notEqual(storageIdOf(refsA[0]), storageIdOf(refsB[0]));
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

test('an unreadable journal yields an empty document, never a crash', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mco-probe-journal-bad-'));
  try {
    await writeFile(join(directory, `${'a'.repeat(64)}.json`), 'not json', 'utf8');
    const journal = await readJournal(directory, 'a'.repeat(64));
    assert.deepEqual(journal.refs, []);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The stored originals.
 * ===================================================================== */

test('the stored originals are decoded from the file backend envelope', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mco-probe-stored-'));
  try {
    await writeFile(
      join(directory, 'content.json'),
      JSON.stringify({ version: 2, id: 'x', content: Buffer.from('the original bytes', 'utf8').toString('base64') }),
      'utf8',
    );
    const texts = await storedOriginalTexts(directory);
    assert.deepEqual(texts, ['the original bytes']);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

test('a corrupt envelope is not an original', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'mco-probe-stored-bad-'));
  try {
    await writeFile(join(directory, 'content.json'), 'not json', 'utf8');
    assert.deepEqual(await storedOriginalTexts(directory), []);
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The references.
 * ===================================================================== */

test('the references of a text are found', () => {
  const id = 'a'.repeat(64);
  const text = `[mco-log-summary:v1]\n[mco-ref:${id}:tool-result:10:session:authority]\n`;
  assert.deepEqual(referencesIn(text), [`[mco-ref:${id}:tool-result:10:session:authority]`]);
  assert.deepEqual(referencesIn('no reference here'), []);
  assert.deepEqual(referencesIn(null), []);
});

test('the restore tool name is the one the host registers', () => {
  assert.equal(RESTORE_TOOL_NAME, 'mco_restore_original');
});
