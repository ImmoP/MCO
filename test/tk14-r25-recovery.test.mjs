#!/usr/bin/env node
/**
 * TK-14 / R25 — offline recovery semantics.
 *
 * These tests exercise only the durable module boundary. They create no task
 * workspace and perform no provider or network operation.
 *
 * @module test/tk14-r25-recovery.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R25_RECOVERY_CODES,
  RecoveryLockConflictError,
  RecoveryMismatchError,
  RecoveryResumeRequiredError,
  atomicWriteJson,
  openRecoveryStore,
} from '../scripts/tk14-r25-recovery.mjs';

const METADATA = Object.freeze({
  experimentId: 'offline-recovery-test',
  planDigest: 'sha256:test-plan',
  plannedCellCount: 2,
});

async function temporaryState() {
  return mkdtemp(path.join(tmpdir(), 'mco-r25-recovery-test-'));
}

test('R25 recovery requires an explicit resume and refuses changed metadata', async () => {
  const root = await temporaryState();
  const stateDir = path.join(root, 'state');
  try {
    const first = await openRecoveryStore({ stateDir, ...METADATA });
    await first.release();

    await assert.rejects(
      openRecoveryStore({ stateDir, ...METADATA }),
      (error) => error instanceof RecoveryResumeRequiredError
        && error.code === R25_RECOVERY_CODES.RESUME_REQUIRED,
    );
    await assert.rejects(
      openRecoveryStore({
        stateDir,
        ...METADATA,
        planDigest: 'sha256:a-different-plan',
        resume: true,
      }),
      (error) => error instanceof RecoveryMismatchError
        && error.code === R25_RECOVERY_CODES.MISMATCH,
    );

    const resumed = await openRecoveryStore({ stateDir, ...METADATA, resume: true });
    assert.deepEqual(await resumed.decisions(['cell-0/A']), [{
      armId: 'cell-0/A',
      decision: 'run',
      usage: null,
      result: null,
    }]);
    await resumed.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R25 recovery reuses a result committed before a checkpoint crash', async () => {
  const root = await temporaryState();
  const stateDir = path.join(root, 'state');
  try {
    const beforeCrash = await openRecoveryStore({ stateDir, ...METADATA });
    await beforeCrash.start('cell-0/A', { slot: 0, arm: 'A' });
    await beforeCrash.recordResult(
      'cell-0/A',
      { ok: true, measurement: { score: 7 }, usage: null },
      { usage: null, armState: 'succeeded' },
    );
    // The process ended after the standalone result was renamed into place,
    // but before checkpointComplete could run.
    await beforeCrash.release();

    const afterCrash = await openRecoveryStore({ stateDir, ...METADATA, resume: true });
    const [decision] = await afterCrash.decisions(['cell-0/A']);
    assert.equal(decision.decision, 'reuse');
    assert.equal(decision.usage, null);
    assert.deepEqual(decision.result, {
      ok: true,
      measurement: { score: 7 },
      usage: null,
    });
    assert.deepEqual(await afterCrash.readResult('cell-0/A'), decision.result);

    await assert.rejects(
      afterCrash.start('cell-0/A'),
      (error) => error.code === R25_RECOVERY_CODES.INVALID_TRANSITION,
      'a completed arm must never launch again',
    );
    // A late interruption signal must not destroy an already committed result.
    const retained = await afterCrash.interrupted('cell-0/A', { signal: 'SIGTERM' });
    assert.equal(retained.status, 'completed');
    assert.deepEqual(await afterCrash.readResult('cell-0/A'), decision.result);
    await afterCrash.release();

    const state = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8'));
    assert.equal(state.arms['cell-0/A'].status, 'completed');
    assert.equal(state.arms['cell-0/A'].usage, null);
    const resultNames = await readdir(path.join(stateDir, 'results'));
    assert.equal(resultNames.length, 1);
    const resultFile = await readFile(
      path.join(stateDir, 'results', resultNames[0]),
      'utf8',
    );
    assert.doesNotThrow(() => JSON.parse(resultFile));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R25 recovery turns stale running arms into unknown interruptions and skips them', async () => {
  const root = await temporaryState();
  const stateDir = path.join(root, 'state');
  try {
    const interruptedProcess = await openRecoveryStore({ stateDir, ...METADATA });
    await interruptedProcess.start('cell-0/B', { slot: 0, arm: 'B' });
    await interruptedProcess.release();

    const resumed = await openRecoveryStore({
      stateDir,
      ...METADATA,
      explicitResume: true,
    });
    assert.deepEqual(await resumed.decisions(['cell-0/B', 'cell-1/A']), [
      {
        armId: 'cell-0/B',
        decision: 'skip-interrupted',
        usage: null,
        result: null,
      },
      {
        armId: 'cell-1/A',
        decision: 'run',
        usage: null,
        result: null,
      },
    ]);
    assert.equal(await resumed.readResult('cell-0/B'), null);
    await assert.rejects(
      resumed.start('cell-0/B'),
      (error) => error.code === R25_RECOVERY_CODES.INVALID_TRANSITION,
      'an interrupted arm is unknown and must not be auto-rerun',
    );
    await resumed.release();

    const checkpoint = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8'));
    assert.equal(checkpoint.arms['cell-0/B'].status, 'interrupted');
    assert.equal(checkpoint.arms['cell-0/B'].usage, null);
    assert.equal(checkpoint.arms['cell-0/B'].armState, null);
    assert.equal(checkpoint.arms['cell-0/B'].resultState, null);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R25 recovery completion keeps absent usage null and final JSON atomic/readable', async () => {
  const root = await temporaryState();
  const stateDir = path.join(root, 'state');
  const finalResultPath = path.join(root, 'output', 'study.json');
  try {
    const store = await openRecoveryStore({
      stateDir,
      finalResultPath,
      ...METADATA,
    });
    await store.start('cell-1/B');
    await store.complete('cell-1/B', { ok: true, record: { exitCode: 0 } });
    const decision = await store.decision('cell-1/B');
    assert.equal(decision.decision, 'reuse');
    assert.equal(decision.usage, null);

    const report = {
      ok: true,
      pairs: [{ armId: 'cell-1/B', result: decision.result }],
      releaseTrustBasis: null,
    };
    assert.equal(await store.finalize(report), path.resolve(finalResultPath));
    await store.release();

    assert.deepEqual(JSON.parse(await readFile(finalResultPath, 'utf8')), report);
    const checkpoint = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8'));
    assert.equal(checkpoint.arms['cell-1/B'].usage, null);
    assert.equal(checkpoint.arms['cell-1/B'].armState, null);
    assert.equal(checkpoint.arms['cell-1/B'].resultState, null);
    assert.equal(checkpoint.final.path, path.resolve(finalResultPath));
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R25 recovery lock is exclusive and atomicWriteJson always leaves valid JSON', async () => {
  const root = await temporaryState();
  const stateDir = path.join(root, 'state');
  const standalone = path.join(root, 'atomic', 'value.json');
  try {
    const owner = await openRecoveryStore({ stateDir, ...METADATA });
    await assert.rejects(
      openRecoveryStore({ stateDir, ...METADATA, resume: true }),
      (error) => error instanceof RecoveryLockConflictError
        && error.code === R25_RECOVERY_CODES.LOCK_CONFLICT,
    );

    await atomicWriteJson(standalone, { revision: 1, complete: true });
    assert.deepEqual(JSON.parse(await readFile(standalone, 'utf8')), {
      revision: 1,
      complete: true,
    });
    await atomicWriteJson(standalone, { revision: 2, values: [1, 2, 3] });
    assert.deepEqual(JSON.parse(await readFile(standalone, 'utf8')), {
      revision: 2,
      values: [1, 2, 3],
    });
    assert.deepEqual(
      (await readdir(path.dirname(standalone))).sort(),
      ['value.json'],
      'same-directory temporary files are removed after rename',
    );
    await owner.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
