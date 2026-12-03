/**
 * TK-14-R5 — the **usage of an aborted arm**.
 *
 * The third live run ended in `PILOT_OMP_FAILED` and wrote
 * `usage.observations: 0` into its artifact, although the arm's own session
 * carried **three** provider-reported turns. The run had spent those tokens;
 * the artifact said it had spent none. This suite is the regression test for
 * that: an arm which dies after the provider has already answered must still
 * carry the usage the provider reported.
 *
 * **No test in this file calls a provider.** The abort path is driven with a
 * substituted OMP runner and a hand-written session file, so the suite is
 * offline and deterministic.
 *
 * The cases are the three which matter:
 *
 * - an abort **after one** successful provider response;
 * - an abort **after several** successful provider responses;
 * - an abort **after none** — the usage stays empty, and stays *empty*,
 *   rather than being invented from the request count.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

import {
  PILOT_CODES,
  UsageLedger,
  accountSessionUsage,
  liveRun,
  parseSessionUsage,
} from '../../../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The helpers.
 * ===================================================================== */

/**
 * One **assistant turn** with a provider-reported usage, as the host
 * records it in the session.
 *
 * @param {{ input: number, output: number, cacheRead: number }} usage
 * @returns {object} the session entry
 */
function assistantTurn({ input, output, cacheRead }) {
  return {
    type: 'message',
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'call-1', name: 'bash', arguments: {} }],
      usage: {
        input,
        output,
        cacheRead,
        cacheWrite: 0,
        totalTokens: input + output + cacheRead,
      },
      stopReason: 'toolUse',
    },
  };
}

/**
 * The session file of an arm: one `.jsonl` line per turn.
 *
 * @param {object[]} turns the assistant turns
 * @returns {string} the file content
 */
function sessionContent(turns) {
  return `${turns.map((turn) => JSON.stringify(turn)).join('\n')}\n`;
}

/**
 * A **runner** which writes the arm's session file and then fails, the way
 * the third live run's host failed: the process exits non-zero.
 *
 * The session is written into the isolated agent home of the arm, so the
 * pilot reads the usage from the place it would read it in a real run.
 *
 * @param {object[]} turns the assistant turns the arm got
 * @returns {Function} the runner
 */
function failingRunner(turns) {
  return async ({ env }) => {
    const agentDir = env.PI_CODING_AGENT_DIR;
    await mkdir(join(agentDir, 'sessions'), { recursive: true });
    await writeFile(
      join(agentDir, 'sessions', 'session.jsonl'),
      sessionContent(turns),
      'utf8',
    );
    return {
      ok: false,
      latencyMs: 1,
      code: PILOT_CODES.OMP_FAILED,
      exitCode: 1,
      output: 'Thinking loop detected: the model repeated near-identical content.',
      usage: {
        inputTokens: null,
        outputTokens: null,
        cacheReadTokens: null,
        cacheCreationTokens: null,
        costUsd: null,
      },
    };
  };
}

/**
 * The **options** of a live run whose host always fails.
 *
 * The endpoint is an https one which is not a loopback address, because the
 * pilot refuses a loopback endpoint in the live mode. The run never reaches
 * it: the substituted runner replaces the host entirely.
 *
 * @param {Function} runner the runner
 * @returns {object} the options
 */
function failingRunOptions(runner) {
  return {
    mode: 'live',
    e3Approval: 'offline-test-token',
    humanE3Approved: true,
    budgetUsd: 1,
    maxRequests: 20,
    ompExe: 'C:/nonexistent/omp.exe',
    model: 'manifest/minimax/MiniMax-M3-subscription',
    accessModel: 'flat_rate',
    endpoint: 'https://provider.example/v1',
    taskCount: 1,
    runner,
  };
}

/* ===================================================================== *
 * The accounting seam.
 * ===================================================================== */

test('the accounting turns the provider\'s turns into one observation each', () => {
  const run = new UsageLedger();
  const arm = new UsageLedger();
  const accounted = accountSessionUsage({
    turns: parseSessionUsage([sessionContent([
      assistantTurn({ input: 2514, output: 157, cacheRead: 128 }),
      assistantTurn({ input: 163, output: 157, cacheRead: 2688 }),
    ])]).turns,
    ledgers: [arm, run],
  });
  assert.equal(accounted.observations, 2);
  assert.equal(arm.report().observations, 2);
  assert.equal(run.report().observations, 2);
  assert.equal(arm.report().inputTokens, 2677);
  assert.equal(arm.report().outputTokens, 314);
  assert.equal(arm.report().cacheReadTokens, 2816);
});

test('the accounting of an empty session invents nothing', () => {
  const run = new UsageLedger();
  const arm = new UsageLedger();
  const accounted = accountSessionUsage({ turns: [], ledgers: [arm, run] });
  assert.equal(accounted.observations, 0);
  assert.equal(arm.report().observations, 0);
  assert.equal(run.report().observations, 0);
  assert.equal(arm.report().inputTokens, 0);
  assert.equal(run.report().complete, true);
});

test('the accounting keeps an unreported figure unreported', () => {
  const run = new UsageLedger();
  const arm = new UsageLedger();
  const session = JSON.stringify({
    type: 'message',
    message: {
      role: 'assistant',
      content: [],
      // The provider reported an output count but **no** input count.
      usage: { output: 42 },
    },
  });
  accountSessionUsage({
    turns: parseSessionUsage([`${session}\n`]).turns,
    ledgers: [arm, run],
  });
  const report = arm.report();
  assert.equal(report.observations, 1);
  assert.equal(report.inputTokens, 0);
  assert.equal(report.outputTokens, 42);
  assert.equal(report.observationsWithoutInput, 1);
  assert.equal(report.complete, false);
});

/* ===================================================================== *
 * The negative cases: an aborted arm.
 * ===================================================================== */

test('an arm which aborts after one provider response still reports that response', async () => {
  const report = await liveRun(failingRunOptions(
    failingRunner([assistantTurn({ input: 2514, output: 157, cacheRead: 128 })]),
  ));
  assert.equal(report.abort.triggered, true);
  assert.equal(report.abort.code, PILOT_CODES.OMP_FAILED);
  assert.equal(report.usage.observations, 1);
  assert.equal(report.usage.inputTokens, 2514);
  assert.equal(report.usage.outputTokens, 157);
  assert.equal(report.usage.cacheReadTokens, 128);
  assert.equal(report.usage.billableTokens, 2671);
  assert.equal(report.usageByArm.bypass.observations, 1);
  assert.equal(report.usageByArm.bypass.inputTokens, 2514);
  // The **second** arm never ran, so it carries nothing.
  assert.equal(report.usageByArm.mco.observations, 0);
});

test('an arm which aborts after several provider responses reports all of them', async () => {
  const report = await liveRun(failingRunOptions(
    failingRunner([
      assistantTurn({ input: 2514, output: 157, cacheRead: 128 }),
      assistantTurn({ input: 163, output: 157, cacheRead: 2688 }),
      assistantTurn({ input: 129, output: 97, cacheRead: 2944 }),
    ]),
  ));
  assert.equal(report.abort.triggered, true);
  assert.equal(report.abort.code, PILOT_CODES.OMP_FAILED);
  assert.equal(report.usage.observations, 3);
  assert.equal(report.usage.inputTokens, 2806);
  assert.equal(report.usage.outputTokens, 411);
  assert.equal(report.usage.cacheReadTokens, 5760);
  assert.equal(report.usage.totalTokens, 8977);
  assert.equal(report.usage.billableTokens, 3217);
  assert.equal(report.usageByArm.bypass.observations, 3);
  assert.equal(report.usageByArm.bypass.inputTokens, 2806);
});

test('an arm which aborts before any provider response reports nothing', async () => {
  const report = await liveRun(failingRunOptions(failingRunner([])));
  assert.equal(report.abort.triggered, true);
  assert.equal(report.abort.code, PILOT_CODES.OMP_FAILED);
  assert.equal(report.usage.observations, 0);
  assert.equal(report.usage.inputTokens, 0);
  assert.equal(report.usage.outputTokens, 0);
  assert.equal(report.usage.cacheReadTokens, 0);
  assert.equal(report.usage.totalTokens, 0);
  assert.equal(report.usageByArm.bypass.observations, 0);
  assert.equal(report.usageByArm.mco.observations, 0);
});

test('the aborted arm\'s usage is the same figure in the run and in the arm', async () => {
  const report = await liveRun(failingRunOptions(
    failingRunner([
      assistantTurn({ input: 100, output: 20, cacheRead: 5 }),
      assistantTurn({ input: 200, output: 30, cacheRead: 15 }),
    ]),
  ));
  assert.equal(report.usage.observations, report.usageByArm.bypass.observations);
  assert.equal(report.usage.inputTokens, report.usageByArm.bypass.inputTokens);
  assert.equal(report.usage.outputTokens, report.usageByArm.bypass.outputTokens);
  assert.equal(report.usage.cacheReadTokens, report.usageByArm.bypass.cacheReadTokens);
});

test('the request which failed is still counted once', async () => {
  const report = await liveRun(failingRunOptions(
    failingRunner([assistantTurn({ input: 10, output: 1, cacheRead: 0 })]),
  ));
  assert.equal(report.providerCalls, 1);
  assert.equal(report.budget.requests, 1);
});
