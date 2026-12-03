#!/usr/bin/env node
/**
 * TK-14 / R26 — die **Offline-Gates** der Wiederaufnahme.
 *
 * ## Was hier geprüft wird
 *
 * Der R25 hat die Wiederaufnahme **behauptet** und mit sieben Regressionstests
 * belegt. Der R26 prüft dieselben Zusagen **unabhängig**, mit einem
 * anderen Aufbau: das R26 prüft nicht die Rückgabewerte einer Methode, sondern
 * das **Verhalten** unter Abbruch, Wiederanlauf und Fehlbedienung — und er
 * prüft die vier Zusagen, die der R25 als Kern des Recoverys benannt hat:
 *
 * | # | Zusage | Test |
 * |---|---|---|
 * | **G1** | ein **unterbrochener** Arm wird **nie** automatisch erneut an den Provider geschickt | `an interrupted arm is never dispatched again` |
 * | **G2** | ein **abgeschlossener** Arm wird **wiederverwendet**, nicht wiederholt | `a completed arm is reused, never repeated` |
 * | **G3** | die Checkpoints sind **persistent** und überstehen einen Neustart des Prozesses | `the checkpoints survive a restart of the process` |
 * | **G4** | die **Arm-Isolation** hält: kein Arm sieht den Zustand eines anderen | `the arms are isolated from each other` |
 *
 * Der Test **G1** ist die wichtigste Zusage: eine Studie, die unterbrochene
 * Requests still wiederholt, verbrennt Budget und erzeugt Zufallszahlen.
 *
 * @module test/tk14-r26-recovery-gates
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, readFile, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R25_RECOVERY_CODES,
  atomicWriteJson,
  openRecoveryStore,
} from '../scripts/tk14-r25-recovery.mjs';

const EXPERIMENT_ID = 'r26-offline-gates';
const PLAN_DIGEST = 'r26-offline-gates-digest';
const CELLS = 4;

/**
 * Opens a store in a fresh directory.
 *
 * @param {string} stateDir the state directory
 * @param {object} [options] the options
 * @returns {Promise<object>} the store
 */
async function openStore(stateDir, options = {}) {
  return openRecoveryStore({
    stateDir,
    experimentId: EXPERIMENT_ID,
    planDigest: PLAN_DIGEST,
    plannedCellCount: CELLS,
    finalResultPath: path.join(stateDir, 'results', 'final.json'),
    ...options,
  });
}

/**
 * Creates a temporary directory for one test.
 *
 * @returns {Promise<{root: string, stateDir: string}>} the directories
 */
async function temporaryState() {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-gate-'));
  return { root, stateDir: path.join(root, 'state') };
}

test('TK-14-R26 G1: an interrupted arm is never dispatched again', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.start('A0', { taskId: 't', slot: 0, arm: 'A' });
    // The arm **broke**: its consumption is unknown.
    await store.interrupted('A0', { reason: 'the host was killed' });
    const [decision] = await store.decisions(['A0']);
    assert.equal(decision.decision, 'skip-interrupted');
    assert.equal(decision.usage, null);
    assert.equal(decision.result, null);
    await store.release();

    // The **restart** must reach the same verdict.
    const reopened = await openStore(stateDir, { resume: true });
    const [afterRestart] = await reopened.decisions(['A0']);
    assert.equal(afterRestart.decision, 'skip-interrupted');
    assert.equal(afterRestart.usage, null);
    await reopened.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 G1b: an arm which was running at the crash is never dispatched again', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.start('A1', { taskId: 't', slot: 1, arm: 'A' });
    // The process dies here: the checkpoint still says `running`.
    await store.release();

    const reopened = await openStore(stateDir, { resume: true });
    const checkpoint = reopened.state?.arms?.A1;
    assert.equal(checkpoint?.status, 'interrupted');
    assert.equal(checkpoint?.usage, null);
    const [decision] = await reopened.decisions(['A1']);
    assert.equal(decision.decision, 'skip-interrupted');
    await reopened.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 G2: a completed arm is reused, never repeated', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.start('A0', { taskId: 't', slot: 0, arm: 'A' });
    await store.complete('A0', { usage: { total: 1000 }, state: 'completed' }, { usage: { total: 1000 } });
    await store.release();

    const reopened = await openStore(stateDir, { resume: true });
    const [decision] = await reopened.decisions(['A0']);
    assert.equal(decision.decision, 'reuse');
    assert.equal(decision.usage.total, 1000);
    assert.deepEqual(decision.result, { usage: { total: 1000 }, state: 'completed' });
    await reopened.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 G3: the checkpoints survive a restart of the process', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.start('A0', { taskId: 't', slot: 0, arm: 'A' });
    await store.complete('A0', { usage: { total: 7 }, state: 'completed' }, { usage: { total: 7 } });
    await store.start('A1', { taskId: 't', slot: 1, arm: 'A' });
    await store.interrupted('A1', { reason: 'cut' });
    await store.release();

    // The **file** on the disk is the truth, not the memory of a process.
    const raw = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8'));
    assert.equal(raw.arms.A0.status, 'completed');
    assert.equal(raw.arms.A0.usage.total, 7);
    assert.equal(raw.arms.A1.status, 'interrupted');
    assert.equal(raw.arms.A1.usage, null);

    const reopened = await openStore(stateDir, { resume: true });
    assert.equal(reopened.state.arms.A0.status, 'completed');
    assert.equal(reopened.state.arms.A1.status, 'interrupted');
    await reopened.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 G4: the arms are isolated from each other', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.start('A0', { taskId: 't0', slot: 0, arm: 'A' });
    await store.complete('A0', { usage: { total: 111 }, state: 'completed' }, { usage: { total: 111 } });
    await store.start('B0', { taskId: 't0', slot: 0, arm: 'B' });
    await store.interrupted('B0', { reason: 'cut' });
    await store.release();

    const reopened = await openStore(stateDir, { resume: true });
    // The **verdict** of one arm never depends on the other.
    const decisions = await reopened.decisions(['A0', 'B0']);
    assert.equal(decisions[0].decision, 'reuse');
    assert.equal(decisions[0].usage.total, 111);
    assert.equal(decisions[1].decision, 'skip-interrupted');
    assert.equal(decisions[1].usage, null);
    // An **unknown** arm has no verdict of its own and borrows none.
    const [unknown] = await reopened.decisions(['C9']);
    assert.equal(unknown.decision, 'run');
    assert.equal(unknown.usage, null);
    await reopened.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26: a result file without its metadata is refused, not adopted', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    await mkdir(path.join(stateDir, 'results'), { recursive: true });
    await writeFile(path.join(stateDir, 'results', 'arm-A0.json'), '{"usage":1}', 'utf8');
    await assert.rejects(
      () => openStore(stateDir),
      (error) => error.code === R25_RECOVERY_CODES.UNREADABLE,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26: a state of another plan is refused', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.release();
    await assert.rejects(
      () => openStore(stateDir, { resume: true, planDigest: 'another-digest' }),
      (error) => error.code === R25_RECOVERY_CODES.MISMATCH,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26: an existing state requires an explicit resume', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await store.release();
    await assert.rejects(
      () => openStore(stateDir),
      (error) => error.code === R25_RECOVERY_CODES.RESUME_REQUIRED,
    );
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26: the lock is exclusive', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    await assert.rejects(
      () => openStore(stateDir, { resume: true }),
      (error) => error.code === R25_RECOVERY_CODES.LOCK_CONFLICT,
    );
    await store.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26: the atomic write leaves either the old or the new document', async () => {
  const { root } = await temporaryState();
  try {
    const target = path.join(root, 'doc.json');
    await atomicWriteJson(target, { generation: 1 });
    const first = await readFile(target, 'utf8');
    await atomicWriteJson(target, { generation: 2 });
    const second = await readFile(target, 'utf8');
    assert.notEqual(first, second);
    // The document on the disk is always a **complete** JSON document.
    assert.equal(JSON.parse(second).generation, 2);
    // No **temporary** file is left behind.
    const { readdir } = await import('node:fs/promises');
    const entries = await readdir(root);
    assert.deepEqual(entries.filter((name) => name.includes('.tmp')), []);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26: the final result is written atomically and is readable', async () => {
  const { root, stateDir } = await temporaryState();
  try {
    const store = await openStore(stateDir);
    const target = path.join(stateDir, 'results', 'final.json');
    await store.finalize({ ok: true, pairs: 2 }, target);
    const parsed = JSON.parse(await readFile(target, 'utf8'));
    assert.equal(parsed.ok, true);
    assert.equal(parsed.pairs, 2);
    await store.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
