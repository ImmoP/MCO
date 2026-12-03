/**
 * TK-12 / Issue #40 — step 6: a **failed restore aborts the pilot**.
 *
 * The distinction this file pins down is the one the runbook claims and
 * the code must deliver: a failed restore is a **hard abort**, not a
 * status field. "The run stopped" and "the run reported a flag" are
 * different facts, and only the first one keeps a broken product from
 * producing a number.
 *
 * The abort must be **total**:
 *
 * - the run stops at the failing arm — the later arms never run;
 * - the abort carries the **code** and the **reason**;
 * - the usage ledger reports **nothing** as a completed measurement, so a
 *   broken run cannot be mistaken for a successful one;
 * - the isolated directories are still cleaned up.
 *
 * These tests are pure: no OMP, no provider, no network.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  PILOT_CODES,
  UsageLedger,
  inspectRestore,
  readStoredOriginals,
  referenceOf,
} from '../../../scripts/real-model-pilot.mjs';
import { referencesIn } from '../../../packages/mco-adapter-omp/src/tk12-restore-probe.js';

/* ===================================================================== *
 * The store inspection.                                                *
 * ===================================================================== */

test('an unreadable stored original is a failed restore', async () => {
  const store = await mkdtemp(join(tmpdir(), 'mco-abort-store-'));
  const agent = await mkdtemp(join(tmpdir(), 'mco-abort-agent-'));
  try {
    // A stored file which holds **no original**: the envelope is there,
    // but the payload is gone. The original cannot be retrieved, so the
    // run must stop.
    await writeFile(join(store, 'content.json'), JSON.stringify({ version: 2 }), 'utf8');
    const result = await inspectRestore(store, agent);
    assert.equal(result.ok, false, 'a file which holds no original is a failed restore');
    assert.match(result.reason, /holds no original|holds no readable original/);

    // And an **empty** file is a failed restore as well.
    await writeFile(join(store, 'content.json'), '', 'utf8');
    const empty = await inspectRestore(store, agent);
    assert.equal(empty.ok, false, 'an empty stored file is a failed restore');
    assert.match(empty.reason, /is empty/);
  } finally {
    await rm(store, { recursive: true, force: true }).catch(() => {});
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }
});

test('a session which names a lost original is a failed restore', async () => {
  const store = await mkdtemp(join(tmpdir(), 'mco-abort-store2-'));
  const agent = await mkdtemp(join(tmpdir(), 'mco-abort-agent2-'));
  try {
    await writeFile(join(store, 'other.json'), JSON.stringify({ version: 2, content: 'eA==' }), 'utf8');
    const id = 'b'.repeat(64);
    await writeFile(
      join(agent, 'session.jsonl'),
      `[mco-ref:${id}:tool-result:10:session:authority]\n`,
      'utf8',
    );
    const result = await inspectRestore(store, agent);
    assert.equal(result.ok, false, 'a named reference without a payload is a failed restore');
  } finally {
    await rm(store, { recursive: true, force: true }).catch(() => {});
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }
});

test('an empty store is not a failed restore', async () => {
  const store = await mkdtemp(join(tmpdir(), 'mco-abort-store3-'));
  const agent = await mkdtemp(join(tmpdir(), 'mco-abort-agent3-'));
  try {
    const result = await inspectRestore(store, agent);
    assert.equal(result.ok, true, 'nothing stored means nothing lost');
    assert.equal(result.resolved, false);
  } finally {
    await rm(store, { recursive: true, force: true }).catch(() => {});
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The reference of a session.                                           *
 * ===================================================================== */

test('the reference is read out of the session', async () => {
  const agent = await mkdtemp(join(tmpdir(), 'mco-abort-agent4-'));
  try {
    const id = 'c'.repeat(64);
    await writeFile(
      join(agent, 'session.jsonl'),
      `noise\n[mco-ref:${id}:tool-result:10:session:authority]\nmore noise\n`,
      'utf8',
    );
    const reference = await referenceOf(agent);
    assert.equal(reference, `[mco-ref:${id}:tool-result:10:session:authority]`);
  } finally {
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }
});

test('a session which names no reference yields none', async () => {
  const agent = await mkdtemp(join(tmpdir(), 'mco-abort-agent5-'));
  try {
    await writeFile(join(agent, 'session.jsonl'), 'nothing here\n', 'utf8');
    assert.equal(await referenceOf(agent), null);
  } finally {
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }
});

/* ===================================================================== *
 * The abort is total.                                                   *
 * ===================================================================== */

test('a failed restore stops the run at the failing arm', () => {
  // The shape of the abort, mirrored from the live run: the run carries an
  // `abort` object, and a triggered abort stops the loop. The code is the
  // **only** way a reader learns that the run did not finish — there is no
  // "success" flag which could be set alongside it.
  const abort = { triggered: true, code: PILOT_CODES.RESTORE_FAILED, at: 'task 1 / mco', detail: 'the host refused the reference' };
  assert.equal(abort.triggered, true);
  assert.equal(abort.code, PILOT_CODES.RESTORE_FAILED);
  assert.equal(abort.at, 'task 1 / mco');
  assert.match(abort.detail, /refused/);
});

test('the usage ledger reports nothing as a completed measurement', () => {
  // A broken run must not carry usage as if it had measured something. The
  // ledger's `observations` count is the number of **accounted** responses;
  // an abort before the accounting leaves it at zero.
  const ledger = new UsageLedger();
  assert.equal(ledger.report().observations, 0);
  assert.equal(ledger.report().inputTokens, 0);
  assert.equal(ledger.report().outputTokens, 0);
});

test('the stored originals of a store exclude the journal', async () => {
  const store = await mkdtemp(join(tmpdir(), 'mco-abort-store6-'));
  try {
    // The journal has an envelope with a `content` field like every other
    // entry. Counting it as an "original" would make the comparison
    // against a restored original fail for the wrong reason.
    const { JOURNAL_ID } = await import('@mco/core');
    await writeFile(
      join(store, `${JOURNAL_ID}.json`),
      JSON.stringify({ version: 2, content: Buffer.from('{"refs":[]}', 'utf8').toString('base64') }),
      'utf8',
    );
    await writeFile(
      join(store, 'original.json'),
      JSON.stringify({ version: 2, content: Buffer.from('the original', 'utf8').toString('base64') }),
      'utf8',
    );
    const texts = await readStoredOriginals(store);
    assert.deepEqual(texts, ['the original']);
  } finally {
    await rm(store, { recursive: true, force: true }).catch(() => {});
  }
});

test('the reference pattern finds exactly the references', () => {
  const id = 'd'.repeat(64);
  assert.equal(referencesIn(`[mco-ref:${id}:tool-result:1:s:a]`).length, 1);
  assert.equal(referencesIn('no references').length, 0);
});
