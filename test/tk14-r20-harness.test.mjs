import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';

import { buildPlan } from '../scripts/tk14-r20-protocol.mjs';
import {
  R20_SCENARIOS,
  createOfflineRoot,
  removeOfflineRoot,
  runOfflineExperiment,
} from '../scripts/tk14-r20-harness.mjs';

async function withRoot(run) {
  const root = await createOfflineRoot('mco-r20-test-');
  try {
    return await run(root);
  } finally {
    await removeOfflineRoot(root);
  }
}

test('R20: the harness runs the planned cells in the preregistered order', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 2 });
    const result = await runOfflineExperiment({ root, plan });
    assert.equal(result.cells.length, plan.cells.length);
    for (const [index, cell] of result.cells.entries()) {
      assert.deepEqual(cell.order, plan.cells[index].order);
      assert.equal(cell.taskId, plan.cells[index].taskId);
      assert.equal(cell.repetition, plan.cells[index].repetition);
      assert.deepEqual(Object.keys(cell.arms).sort(), ['A', 'B']);
    }
    const orderEvents = result.events.filter((event) => event.type === 'cell-close');
    assert.equal(orderEvents.length, plan.cells.length);
    assert.deepEqual(orderEvents.map((event) => event.cell), plan.cells.map((cell) => cell.index));
  });
});

test('R20: every arm has an isolated workspace and the canonical fixture identity', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-c-small-bugfix'] });
    const result = await runOfflineExperiment({ root, plan });
    const directories = new Set();
    for (const cell of result.cells) {
      for (const arm of ['A', 'B']) {
        const record = cell.arms[arm];
        assert.equal(record.files.workspaceDir.includes(`${cell.taskId}`), false);
        directories.add(record.files.workspaceDir);
        assert.match(record.snapshotSha256, /^[0-9a-f]{64}$/);
        assert.equal(record.quality.status, 'solved');
      }
    }
    assert.equal(directories.size, 2);
  });
});

test('R20: the journal is incremental and carries the arm, quality and close events', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({ root, plan });
    const text = await readFile(result.eventFile, 'utf8');
    const lines = text.split('\n').filter((line) => line.length > 0);
    assert.equal(lines.length, result.events.length);
    assert.ok(result.events.some((event) => event.type === 'arm-start'));
    assert.ok(result.events.some((event) => event.type === 'quality'));
    assert.ok(result.events.some((event) => event.type === 'arm-close'));
    assert.ok(result.events.some((event) => event.type === 'fetch'));
    assert.ok(result.events.some((event) => event.type === 'response'));
    for (const [index, event] of result.events.entries()) {
      assert.equal(event.sequence, index + 1);
      assert.equal(Number.isFinite(event.monotonicMs), true);
    }
  });
});

test('R20: the passive diagnostics add no request and reconcile with the ledger', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({ root, plan });
    const fetches = result.events.filter((event) => event.type === 'fetch');
    const responses = result.events.filter((event) => event.type === 'response');
    assert.equal(fetches.length, responses.length);
    assert.equal(result.reconciliation.balanced, true);
    assert.equal(result.reconciliation.mockReceived, responses.length);
    assert.equal(result.reconciliation.ledgerDispatched, result.reconciliation.mockReceived);
  });
});

test('R20: the treatment is the compression, and it reaches the context of the arm', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({ root, plan });
    const armA = result.cells[0].arms.A;
    const armB = result.cells[0].arms.B;
    // The bypass arm reads the tool output unchanged.
    assert.equal(armA.behaviour.compressions, 0);
    assert.equal(armA.behaviour.originalBytes, armA.behaviour.compressedBytes);
    // The MCO arm compresses it with the strategy of the product.
    assert.ok(armB.behaviour.compressions > 0);
    assert.ok(armB.behaviour.compressedBytes < armB.behaviour.originalBytes);
    // Both arms do the **same** work: the number of reads is the same.
    assert.equal(armA.behaviour.toolCalls, armB.behaviour.toolCalls);
    // The context of the arms differs, so the provider reports different
    // token counts: the measurement has something to measure.
    assert.notEqual(armA.tokens.total, armB.tokens.total);
  });
});

test('R20: an arm accounts only for the permits which carry its own name', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({ root, plan });
    for (const cell of result.cells) {
      for (const arm of ['A', 'B']) {
        const attempts = cell.arms[arm].attempts;
        assert.ok(attempts.length > 0);
        for (const attempt of attempts) assert.equal(attempt.arm, arm);
      }
    }
  });
});

test('R20: the second arm of a slot meets the prefix the first arm warmed', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({ root, plan });
    const cell = result.cells[0];
    const first = cell.arms[cell.order[0]];
    const second = cell.arms[cell.order[1]];
    assert.equal(first.tokens.cacheRead, 0, 'the first arm meets a cold cache');
    assert.ok(second.tokens.cacheRead > 0, 'the second arm reads the warmed prefix');
  });
});

test('R20: a missing usage stays unknown and is never completed with zero', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({
      root,
      plan,
      scenario: { kind: 'missing-usage', arm: 'A', cellIndex: 0 },
    });
    const arm = result.cells[0].arms.A;
    assert.equal(arm.confidence.sumIsExact, false);
    assert.equal(arm.tokens.total, null);
    assert.ok(arm.tokens.knownSum >= 0);
    assert.equal(result.analysis.canClaimBenefit, false);
  });
});

test('R20: a refused request never reaches the route and the ledger survives reopening', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({
      root,
      plan,
      scenario: { kind: 'budget-exhausted', arm: 'A', cellIndex: 0, maxRequestsPerArm: 1 },
    });
    const refusals = result.events.filter((event) => event.type === 'budget-refusal');
    assert.equal(refusals.length, 1);
    assert.equal(refusals[0].refused, true);
    const permits = JSON.parse(await readFile(path.join(root, 'ledger', 'policy.json'), 'utf8'));
    assert.equal(permits.armLimits.A, 1);
    assert.equal(result.reconciliation.balanced, true);
  });
});

test('R20: a failed arm is retained in the balance and the analysis stays incomplete', async () => {
  await withRoot(async (root) => {
    const plan = buildPlan({ repetitions: 1, tasks: ['tk14-r14-a-log-diagnosis'] });
    const result = await runOfflineExperiment({
      root,
      plan,
      scenario: { kind: 'no-dispatch', arm: 'A', cellIndex: 0 },
    });
    const arm = result.cells[0].arms.A;
    assert.equal(arm.status, 'aborted');
    assert.equal(result.analysis.qualityGate.passed, false);
    assert.equal(result.analysis.canClaimBenefit, false);
    assert.equal(result.analysis.balance.arms.A.failedArms, 1);
  });
});

test('R20: every advertised scenario is accepted and unknown scenarios are refused', async () => {
  assert.deepEqual([...R20_SCENARIOS], [
    'normal',
    'no-dispatch',
    'no-response',
    'missing-usage',
    'host-cancellation',
    'budget-exhausted',
  ]);
  await withRoot(async (root) => {
    await assert.rejects(
      () => runOfflineExperiment({ root, scenario: { kind: 'live' } }),
      /unknown scenario/,
    );
  });
});

test('R20: the offline acceptance CLI refuses live and unknown options', async () => {
  const script = path.resolve('scripts/tk14-r20-offline-acceptance.mjs');
  const { spawn } = await import('node:child_process');
  const run = (args) => new Promise((resolve) => {
    const child = spawn(process.execPath, [script, ...args], { stdio: 'ignore' });
    child.on('close', (code) => resolve(code));
  });
  assert.notEqual(await run(['--live']), 0);
  assert.notEqual(await run(['--url=https://example.invalid']), 0);
});
