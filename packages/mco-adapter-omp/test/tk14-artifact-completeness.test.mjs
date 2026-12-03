/**
 * TK-14 / R8 — the **result artifact** must survive the restore-gate
 * abort.
 *
 * ## The gap this suite pins
 *
 * The restore gate runs **before** the quality checks and **before** the
 * compression validation. An arm which aborted there used to carry
 *
 * ```json
 * { "quality": null, "solution": null, "diagnosis": null, "compressionGate": null }
 * ```
 *
 * — the values the artifact was **promised** to carry were gone, even
 * though the transcript which determines them was already on disk. The
 * task quality of the other arm was UNKNOWN for a reason which had
 * nothing to do with the data: the check never ran.
 *
 * The artifact now carries an **evidence block** which is computed from
 * the transcript, whatever happened to the arm. A value the transcript
 * does not determine is marked **`UNKNOWN`** — an explicit marker, never
 * `null` and never a guess.
 *
 * ## What this suite proves
 *
 * 1. An abort at the restore gate still publishes the provider usage, the
 *    task quality, the compression diagnosis, the restore diagnosis, the
 *    turns and the tool calls, the route and the fallback status, and the
 *    abort cause.
 * 2. A value the transcript does not determine is **`UNKNOWN`** and is
 *    named in the gaps — never `null`.
 * 3. The **measured** tokens are not removed by the abort.
 * 4. The artifact never claims completeness it does not have: a gap is
 *    always named.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { PILOT_CODES, liveRun } from '../../../scripts/real-model-pilot.mjs';
import { UNKNOWN } from '../../../scripts/tk14-evidence-completeness.mjs';

/* ===================================================================== *
 * The helpers.                                                          *
 * ===================================================================== */

/**
 * One **assistant turn** with a provider-reported usage.
 *
 * @param {object} [options]
 * @returns {object} the session entry
 */
function assistantTurn({
  id = 'call-1',
  tool = 'bash',
  args = { command: 'cat add100.ts' },
  text = null,
  input = 900,
  output = 120,
  cacheRead = 40,
  stopReason = 'toolUse',
} = {}) {
  return {
    type: 'message',
    message: {
      role: 'assistant',
      content: [
        { type: 'toolCall', name: tool, id, arguments: args },
        ...(text === null ? [] : [{ type: 'text', text }]),
      ],
      usage: { input, output, cacheRead, cacheWrite: 0 },
      stopReason,
    },
  };
}

/**
 * One **tool result** of the host.
 *
 * @param {string} id the call id
 * @param {string} text the result
 * @returns {object} the session entry
 */
function toolResult(id, text) {
  return {
    type: 'message',
    message: {
      role: 'toolResult',
      toolName: 'bash',
      toolCallId: id,
      content: [{ type: 'text', text }],
      isError: false,
    },
  };
}

/**
 * The **session file** of an arm.
 *
 * @param {readonly object[]} entries
 * @returns {string}
 */
function sessionContent(entries) {
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

/**
 * A **runner** which plays the host of one arm.
 *
 * It writes the session, the extension's report and — optionally — a
 * store file which holds no readable original, so the restore gate
 * refuses the arm.
 *
 * @param {object} [options]
 * @returns {Function} the runner
 */
function hostRunner({
  entries = [],
  extension = null,
  store = null,
  solve = false,
} = {}) {
  return async ({ env, cwd }) => {
    const agentDir = env.PI_CODING_AGENT_DIR;
    if (entries.length > 0) {
      await mkdir(path.join(agentDir, 'sessions'), { recursive: true });
      await writeFile(
        path.join(agentDir, 'sessions', 'session.jsonl'),
        sessionContent(entries),
        'utf8',
      );
    }
    if (extension !== null) {
      await writeFile(
        path.join(agentDir, 'mco-pilot-extension.json'),
        JSON.stringify(extension),
        'utf8',
      );
    }
    if (store !== null) {
      await writeFile(
        path.join(env.MCO_PILOT_STORE_DIR, 'broken.json'),
        store,
        'utf8',
      );
    }
    if (solve) {
      const file = path.join(cwd, 'add100.ts');
      const { readFile } = await import('node:fs/promises');
      const content = await readFile(file, 'utf8').catch(() => '');
      await writeFile(file, content.replace(/\* \d+/, '* 2'), 'utf8');
    }
    return {
      ok: true,
      latencyMs: 1234,
      exitCode: 0,
      output: '',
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
 * The **options** of a live run whose host is replaced.
 *
 * @param {Function} runner the runner
 * @param {object} [extra]
 * @returns {object} the options
 */
function runOptions(runner, extra = {}) {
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
    extensionPath: 'C:/nonexistent/laboratory-extension.ts',
    ...extra,
  };
}

/**
 * The **arm entry** of a report.
 *
 * @param {object} report the report
 * @param {string} arm the arm
 * @returns {object} the arm entry
 */
function armOf(report, arm) {
  assert.equal(report.tasks.length, 1, 'the pair must be published even when it aborted');
  const entry = report.tasks[0].arms[arm];
  assert.notEqual(entry, undefined, `the arm ${arm} must have an entry`);
  return entry;
}

/* ===================================================================== *
 * 1. The restore-gate abort keeps the evidence.                         *
 * ===================================================================== */

test('TK-14-R8: an abort at the restore gate still publishes the evidence', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 700, output: 90, cacheRead: 20 }),
      toolResult('call-1', 'the original, which the agent read'),
    ],
    extension: {
      diagnosis: {
        toolResultsObserved: 2,
        compressionEligible: 1,
        compressionAttempted: 1,
        compressionApplied: 1,
        bypassReasons: {},
        coreReasons: {},
        strategyIds: ['log-build'],
        storeWritesConfirmed: 1,
        referencesPublished: 1,
        restoreCalls: 0,
        restoreSuccesses: 0,
        restoreFailures: 0,
        events: [{ tool: 'bash', bytes: 39325 }],
        eventsDropped: 0,
      },
    },
    // A stored file which holds **no original**: the store check refuses.
    store: JSON.stringify({ contentId: 'x', note: 'no content field' }),
  })));
  // The run aborted at the restore gate.
  assert.equal(report.abort.code, PILOT_CODES.RESTORE_FAILED);
  const arm = armOf(report, 'bypass');
  assert.equal(arm.status, 'aborted');
  assert.equal(arm.abort.code, PILOT_CODES.RESTORE_FAILED);

  // The **evidence block** exists and is filled.
  assert.notEqual(arm.evidence, undefined, 'the artifact must carry an evidence block');
  assert.notEqual(arm.evidence, null, 'the evidence block must not be null');

  // The **provider usage** is on the record.
  assert.notEqual(arm.evidence.providerUsage, UNKNOWN);
  assert.equal(arm.evidence.providerUsage.observations, 1);
  assert.equal(arm.evidence.providerUsage.inputTokens, 700);

  // The **task quality** is determined by the transcript.
  assert.notEqual(arm.evidence.taskQuality, UNKNOWN);
  assert.notEqual(arm.evidence.taskQuality.taskSuccess, undefined);

  // The **compression diagnosis** is on the record.
  assert.notEqual(arm.evidence.compressionDiagnosis, UNKNOWN);
  assert.equal(arm.evidence.compressionDiagnosis.compressionApplied, 1);

  // The **restore diagnosis** is on the record.
  assert.notEqual(arm.evidence.restoreDiagnosis, UNKNOWN);

  // The **turns** and the **tool calls** are counted.
  assert.equal(arm.evidence.agentTurns, 1);
  assert.equal(arm.evidence.toolCalls, 1);
  assert.equal(arm.evidence.toolCallsByTool.bash, 1);

  // The **route** and the **fallback** are on the record.
  assert.notEqual(arm.evidence.route, undefined);
  assert.ok(Array.isArray(arm.evidence.fallback));

  // The **abort cause** is on the record.
  assert.notEqual(arm.evidence.abortCause, UNKNOWN);
  assert.equal(arm.evidence.abortCause.code, PILOT_CODES.RESTORE_FAILED);
});

/* ===================================================================== *
 * 2. The measured tokens are not removed by the abort.                   *
 * ===================================================================== */

test('TK-14-R8: the abort does not remove a single measured token', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 700, output: 90, cacheRead: 20 }),
    ],
    store: JSON.stringify({ contentId: 'x', note: 'no content field' }),
  })));
  const arm = armOf(report, 'bypass');
  assert.equal(arm.abort.code, PILOT_CODES.RESTORE_FAILED);
  // The **usage** of the arm is still counted, at the same figures.
  assert.equal(arm.usage.observations, 1);
  assert.equal(arm.usage.inputTokens, 700);
  assert.equal(arm.usage.outputTokens, 90);
  assert.equal(arm.usage.cacheReadTokens, 20);
  // And the **evidence block** carries the same figures.
  assert.equal(arm.evidence.providerUsage.inputTokens, 700);
  assert.equal(arm.evidence.providerUsage.outputTokens, 90);
  // The run's total is the sum of its arms.
  assert.equal(
    report.usage.observations,
    report.usageByArm.bypass.observations + report.usageByArm.mco.observations,
  );
});

/* ===================================================================== *
 * 3. A value the transcript does not determine is UNKNOWN, not null.    *
 * ===================================================================== */

test('TK-14-R8: an undeterminable value is UNKNOWN and the gap is named', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 700, output: 90, cacheRead: 20 }),
    ],
    // **No** extension report: the compression counters do not exist, so
    // the compression diagnosis is not determinable.
    extension: null,
    store: JSON.stringify({ contentId: 'x', note: 'no content field' }),
  })));
  const arm = armOf(report, 'bypass');
  // The compression diagnosis could not be determined.
  assert.equal(arm.evidence.compressionDiagnosis, UNKNOWN);
  // The gap is **named** — the artifact never claims completeness it does
  // not have.
  assert.ok(arm.evidenceGaps.includes('compressionDiagnosis'));
  assert.equal(arm.evidenceComplete, false);
  // The values which **are** determinable are not degraded by the gap.
  assert.notEqual(arm.evidence.providerUsage, UNKNOWN);
  assert.equal(arm.evidence.agentTurns, 1);
});

/* ===================================================================== *
 * 4. A completed arm carries a complete evidence block.                 *
 * ===================================================================== */

test('TK-14-R8: a completed arm carries the evidence too', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 900, output: 120, cacheRead: 40 }),
      toolResult('call-1', 'the original, which the agent read'),
    ],
    extension: {
      diagnosis: {
        toolResultsObserved: 2,
        compressionEligible: 1,
        compressionAttempted: 1,
        compressionApplied: 1,
        bypassReasons: {},
        coreReasons: {},
        strategyIds: ['log-build'],
        storeWritesConfirmed: 1,
        referencesPublished: 1,
        restoreCalls: 0,
        restoreSuccesses: 0,
        restoreFailures: 0,
        events: [{ tool: 'bash', bytes: 39325 }],
        eventsDropped: 0,
      },
    },
    solve: true,
  })));
  const arm = armOf(report, 'bypass');
  // The arm may still abort at the compression gate, but it carries the
  // evidence either way.
  assert.notEqual(arm.evidence, null);
  assert.equal(arm.evidence.providerUsage.observations, 1);
  assert.equal(arm.evidence.agentTurns, 1);
  assert.equal(arm.evidence.toolCalls, 1);
});
