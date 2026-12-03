#!/usr/bin/env node
/**
 * TK-14 / R25 — the offline recovery scenario.
 *
 * One scenario walks the whole recovery surface without a provider:
 *
 * | # | Situation | What must hold |
 * |---|---|---|
 * | 1 | an arm finished and its result was committed | the result is reused after a restart, the arm is **not** run again |
 * | 2 | an arm was interrupted before its result | the arm is skipped, its consumption stays **unknown**, never zero |
 * | 3 | a provider answer was cut off after the headers | the usage stays unknown; the sum is a lower bound, not a zero |
 * | 4 | the process is restarted | the completed arm is reused, the interrupted arm stays interrupted |
 *
 * @module test/tk14-r25-recovery-scenario.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  openRecoveryStore,
} from '../scripts/tk14-r25-recovery.mjs';
import { R25_REQUEST_STATE, stateOf } from '../scripts/tk14-r25-consumption.mjs';

const METADATA = Object.freeze({
  experimentId: 'offline-recovery-scenario',
  planDigest: 'sha256:scenario-plan',
  plannedCellCount: 2,
});

async function temporaryState() {
  return mkdtemp(path.join(tmpdir(), 'mco-r25-scenario-'));
}

test('R25 recovery scenario: a finished arm is reused, an interrupted arm stays unknown', async () => {
  const root = await temporaryState();
  const stateDir = path.join(root, 'state');
  try {
    // **Run 1** — arm `A0` finishes, arm `B0` is interrupted before it
    // produced a result.
    const first = await openRecoveryStore({ stateDir, ...METADATA });
    await first.start('A0', { slot: 0, arm: 'A' });
    await first.complete('A0', {
      requestsSpent: 4,
      answered: 4,
      withoutUsage: 0,
      usage: { inputTokens: 100, outputTokens: 20, reportedTotalTokens: 120 },
      ledger: { requests: 4, dispatched: 4 },
    }, { usage: { inputTokens: 100, outputTokens: 20, reportedTotalTokens: 120 } });

    await first.start('B0', { slot: 0, arm: 'B' });
    await first.interrupted('B0', { reason: 'the process ended before the result' });
    await first.release();

    // **Run 2** — the restart must not repeat the finished arm and must
    // not repeat the interrupted one either.
    const second = await openRecoveryStore({ stateDir, ...METADATA, resume: true });
    const decisions = await second.decisions(['A0', 'B0', 'A1']);
    assert.equal(decisions[0].decision, 'reuse');
    assert.equal(decisions[0].result.requestsSpent, 4);
    assert.deepEqual(decisions[0].usage, {
      inputTokens: 100,
      outputTokens: 20,
      reportedTotalTokens: 120,
    });
    assert.equal(decisions[1].decision, 'skip-interrupted');
    assert.equal(decisions[1].usage, null);
    assert.equal(decisions[1].result, null);
    assert.equal(decisions[2].decision, 'run');

    // The interrupted arm keeps **no** usage figure: unknown is not zero.
    const state = JSON.parse(await readFile(path.join(stateDir, 'state.json'), 'utf8'));
    assert.equal(state.arms.B0.status, 'interrupted');
    assert.equal(state.arms.B0.usage, null);
    assert.equal(state.arms.A0.status, 'completed');
    await second.release();
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R25 recovery scenario: an interrupted provider answer is unknown, never a zero', () => {
  const cutOff = stateOf({
    outcome: 'abandoned',
    status: null,
    dispatched: true,
    usage: null,
  });
  assert.equal(cutOff.state, R25_REQUEST_STATE.ABANDONED_BEFORE_RESPONSE);
  assert.equal(cutOff.usage, null);

  const answeredButUnread = stateOf({
    outcome: 'abandoned',
    status: 200,
    dispatched: true,
    usage: null,
  });
  assert.equal(answeredButUnread.state, R25_REQUEST_STATE.ABANDONED_AFTER_RESPONSE);
  assert.equal(answeredButUnread.usage, null);

  // A confirmed request and an unknown one do not add up to the same
  // total: the unknown figure keeps the sum a lower bound.
  const confirmed = stateOf({
    outcome: 'ok',
    status: 200,
    dispatched: true,
    usage: { inputTokens: 10, outputTokens: 5, reportedTotalTokens: 15 },
  });
  assert.equal(confirmed.state, R25_REQUEST_STATE.CONFIRMED);
  const sum = [confirmed.usage?.reportedTotalTokens ?? null, cutOff.usage].filter(
    (value) => value !== null,
  ).reduce((total, value) => total + value, 0);
  assert.equal(sum, 15);
});
