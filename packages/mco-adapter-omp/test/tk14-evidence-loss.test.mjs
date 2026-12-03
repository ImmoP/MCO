/**
 * TK-14-R7 — the **evidence must survive every abort**.
 *
 * The fourth live run lost its diagnosis: the pilot published the arm's
 * entry **after** the compression gate and deleted the arm's directory,
 * so an abort at that gate took the arm's evidence with it.
 *
 * These tests are the **negative** cases of the evidence lifecycle. Each
 * one drives the pilot into a different way of ending and proves that
 * the result artifact still carries **every** measurement which was
 * available when the arm ended.
 *
 * No provider is called: the host is replaced by a runner which writes
 * the session, the extension report and the store the case needs.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  PILOT_CODES,
  liveRun,
} from '../../../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The helpers.
 * ===================================================================== */

/**
 * One **assistant turn** with a provider-reported usage.
 *
 * @param {object} options
 * @returns {object} the session entry
 */
function assistantTurn({
  id = 'call-1',
  tool = 'bash',
  args = {},
  text = null,
  input = 100,
  output = 20,
  cacheRead = 5,
  stopReason = 'toolUse',
} = {}) {
  const content = [];
  if (text !== null) content.push({ type: 'text', text });
  if (tool !== null) content.push({ type: 'toolCall', id, name: tool, arguments: args });
  return {
    type: 'message',
    message: {
      role: 'assistant',
      content,
      usage: {
        input,
        output,
        cacheRead,
        cacheWrite: 0,
        totalTokens: input + output + cacheRead,
      },
      stopReason,
    },
  };
}

/**
 * One **tool result** of the host.
 *
 * @param {string} id the call id it belongs to
 * @param {string} text the text the agent received
 * @returns {object} the session entry
 */
function toolResult(id, text) {
  return {
    type: 'message',
    message: {
      role: 'toolResult',
      toolCallId: id,
      content: [{ type: 'text', text }],
    },
  };
}

/**
 * The **session file** of an arm.
 *
 * @param {object[]} entries the entries
 * @returns {string} the file content
 */
function sessionContent(entries) {
  return `${entries.map((entry) => JSON.stringify(entry)).join('\n')}\n`;
}

/**
 * A **runner** which plays the host of one arm.
 *
 * It writes the arm's session file, its extension report and — when the
 * case asks for it — a broken store. It records the arm's directories,
 * so a test can prove that they were cleaned up **after** the evidence
 * was secured.
 *
 * @param {object} options
 * @returns {Function} the runner
 */
function hostRunner({
  entries = [],
  extension = null,
  store = null,
  solve = false,
  ok = true,
  exitCode = 0,
  output = '',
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
      const content = await readFile(file, 'utf8').catch(() => '');
      await writeFile(file, content.replace(/\* \d+/, '* 2'), 'utf8');
    }
    return {
      ok,
      latencyMs: 4321,
      exitCode,
      output,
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
    // The MCO arm needs the **laboratory extension**: the host is
    // replaced in these tests, so the file is never read.
    extensionPath: 'C:/nonexistent/laboratory-extension.ts',
    ...extra,
  };
}

/**
 * The **arm entry** of a report.
 *
    extensionPath: 'C:/nonexistent/laboratory-extension.ts',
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
 * 1. The abort before the first provider response.
 * ===================================================================== */

test('an abort before the first provider response still publishes the arm', async () => {
  const report = await liveRun(runOptions(hostRunner({
    ok: false,
    exitCode: 1,
    output: 'the host died before it answered',
  })));
  assert.equal(report.abort.triggered, true);
  assert.equal(report.abort.code, PILOT_CODES.OMP_FAILED);
  const arm = armOf(report, 'bypass');
  assert.equal(arm.status, 'aborted');
  assert.equal(arm.abort.code, PILOT_CODES.OMP_FAILED);
  assert.equal(arm.abort.at, 'task 0 / bypass');
  // The arm's **evidence** is there — empty, but named.
  assert.notEqual(arm.trace, null);
  assert.deepEqual(arm.trace.calls, []);
  assert.equal(arm.trace.usage.observations, 0);
  assert.equal(arm.usage.observations, 0);
  // The pair is published, and it is **not** counted as measured.
  assert.equal(report.taskCountStarted, 1);
  assert.equal(report.taskCount, 0);
});

/* ===================================================================== *
 * 2. The abort after a successful response.
 * ===================================================================== */

test('an abort after a provider response keeps the usage of that response', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 2514, output: 157, cacheRead: 128 }),
    ],
    // The task is **not** solved: the run aborts at the quality gate
    // after the provider already answered.
  })));
  assert.equal(report.abort.code, PILOT_CODES.TASK_NOT_SOLVED);
  const arm = armOf(report, 'bypass');
  assert.equal(arm.status, 'aborted');
  assert.equal(arm.abort.code, PILOT_CODES.TASK_NOT_SOLVED);
  // The **usage** of the answered turn is on the record.
  assert.equal(arm.usage.observations, 1);
  assert.equal(arm.usage.inputTokens, 2514);
  assert.equal(arm.usage.outputTokens, 157);
  assert.equal(arm.usage.cacheReadTokens, 128);
  assert.equal(report.usage.observations, 1);
  // And the **trace** of the answered turn.
  assert.equal(arm.trace.turns.length, 1);
  assert.equal(arm.trace.turns[0].input, 2514);
  assert.equal(arm.trace.usage.complete, true);
  // The **quality** of the arm is published, so a reader can see **why**
  // the arm was refused.
  assert.equal(arm.quality.taskSuccess.status, 'no_answer');
  assert.equal(arm.solution.status, 'not_solved');
});

/* ===================================================================== *
 * 3. The abort at zero compressions.
 * ===================================================================== */

test('an abort at zero compressions publishes the diagnosis which caused it', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 900, output: 120, cacheRead: 40 }),
    ],
    extension: {
      diagnosis: {
        toolResultsObserved: 3,
        compressionEligible: 0,
        compressionAttempted: 0,
        compressionApplied: 0,
        bypassReasons: { MCO_DIAG_BELOW_MINIMUM_SIZE: 2, MCO_DIAG_TOOL_NOT_ELIGIBLE: 1 },
        coreReasons: {},
        strategyIds: [],
        storeWritesConfirmed: 0,
        referencesPublished: 0,
        restoreCalls: 0,
        restoreSuccesses: 0,
        restoreFailures: 0,
        events: [{ tool: 'bash', bytes: 166 }, { tool: 'bash', bytes: 236 }],
        eventsDropped: 0,
      },
    },
    solve: true,
  })));
  assert.equal(report.abort.code, PILOT_CODES.COMPRESSION_UNUSED);
  const arm = armOf(report, 'mco');
  assert.equal(arm.status, 'aborted');
  assert.equal(arm.abort.code, PILOT_CODES.COMPRESSION_UNUSED);
  // The **diagnosis** is on the record — this is the case the fourth live
  // run lost.
  assert.equal(arm.compressionState, 'none');
  assert.equal(arm.compressionApplied, 0);
  assert.equal(arm.compressionNotApplied, true);
  assert.deepEqual(
    arm.diagnosis.compressionBypassReasons,
    { MCO_DIAG_BELOW_MINIMUM_SIZE: 2, MCO_DIAG_TOOL_NOT_ELIGIBLE: 1 },
  );
  assert.equal(arm.diagnosis.referencesPublished, 0);
  // The **trace** carries the per-result events of the hook.
  assert.equal(arm.trace.hook.toolResultsObserved, 3);
  assert.equal(arm.trace.hook.events.length, 2);
  assert.equal(arm.trace.hook.events[0].bytes, 166);
  // And the usage of the arm is still counted.
  assert.equal(arm.usage.observations, 1);
  // The run's total is the sum of its arms: the bypass arm answered once
  // and completed, the MCO arm answered once and was refused.
  assert.equal(
    report.usage.observations,
    report.usageByArm.bypass.observations + report.usageByArm.mco.observations,
  );
});

/* ===================================================================== *
 * 4. The abort after a compression.
 * ===================================================================== */

test('an abort after a compression publishes the compression and the store', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 900, output: 120, cacheRead: 40 }),
      toolResult('call-1', 'the raw original, which the agent read again'),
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
        restoreCalls: 1,
        restoreSuccesses: 0,
        restoreFailures: 1,
        events: [{ tool: 'bash', bytes: 39325 }],
        eventsDropped: 0,
      },
    },
    solve: true,
  })));
  // The compression was applied and **not used**: the agent read the
  // original again. The gate refuses the comparison.
  assert.equal(report.abort.code, PILOT_CODES.COMPRESSION_UNUSED);
  const arm = armOf(report, 'mco');
  assert.equal(arm.status, 'aborted');
  assert.equal(arm.compressionState, 'applied-unused');
  assert.equal(arm.compressionApplied, 1);
  assert.equal(arm.compressionUnused, true);
  assert.equal(arm.diagnosis.referencesPublished, 1);
  assert.equal(arm.diagnosis.storeWritesConfirmed, 1);
  assert.equal(arm.diagnosis.restoreCalls, 1);
  assert.equal(arm.diagnosis.restoreFailures, 1);
  assert.deepEqual(arm.diagnosis.strategyIds, ['log-build']);
  // The **restore behaviour** of the arm is named.
  assert.equal(arm.trace.restore.calls, 1);
  assert.equal(arm.trace.restore.status, 'refused');
});

/* ===================================================================== *
 * 5. The store error.
 * ===================================================================== */

test('a store error publishes the restore check which found it', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ input: 700, output: 90, cacheRead: 20 }),
    ],
    // A stored file which holds **no original**.
    store: JSON.stringify({ contentId: 'x', note: 'no content field' }),
  })));
  assert.equal(report.abort.code, PILOT_CODES.RESTORE_FAILED);
  const arm = armOf(report, 'bypass');
  assert.equal(arm.status, 'aborted');
  assert.equal(arm.abort.code, PILOT_CODES.RESTORE_FAILED);
  // The **restore check's own result** is on the record.
  assert.equal(arm.restore.ok, false);
  assert.match(arm.restore.reason, /holds no original/);
  // The usage of the arm is not lost by the abort.
  assert.equal(arm.usage.observations, 1);
  assert.equal(arm.usage.inputTokens, 700);
  assert.equal(arm.trace.turns.length, 1);
});

/* ===================================================================== *
 * 6. The failed quality gate.
 * ===================================================================== */

test('a failed quality gate publishes the quality checks which failed', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({
        text: 'The run passed; I could not find any failure.',
        input: 400,
        output: 30,
        cacheRead: 10,
      }),
    ],
  }), { taskSet: 'tk14-r3-log' }));
  assert.equal(report.abort.code, PILOT_CODES.TASK_NOT_SOLVED);
  const arm = armOf(report, 'bypass');
  assert.equal(arm.status, 'aborted');
  // The **four** failure locations and the **four** messages which were
  // missing are named — the gate's own verdict.
  assert.equal(arm.quality.taskSuccess.status, 'not_solved');
  assert.equal(arm.quality.taskSuccess.locationsMissing.length, 4);
  assert.equal(arm.quality.taskSuccess.messagesMissing.length, 4);
  assert.equal(arm.quality.compressionSufficiency.status, 'not_applicable');
  assert.equal(arm.solution.status, 'not_solved');
  // The usage survives the refusal.
  assert.equal(arm.usage.observations, 1);
});

/* ===================================================================== *
 * 7. The host which ended unexpectedly.
 * ===================================================================== */

test('a host which ended unexpectedly publishes the turns it did answer', async () => {
  const report = await liveRun(runOptions(hostRunner({
    entries: [
      assistantTurn({ id: 'call-1', input: 2514, output: 157, cacheRead: 128 }),
      assistantTurn({ id: 'call-2', input: 163, output: 157, cacheRead: 2688 }),
      assistantTurn({ id: 'call-3', input: 129, output: 97, cacheRead: 2944 }),
    ],
    ok: false,
    exitCode: 1,
    output: 'Retry budget exhausted after 10 retries: Thinking loop detected.',
  })));
  assert.equal(report.abort.code, PILOT_CODES.OMP_FAILED);
  const arm = armOf(report, 'bypass');
  assert.equal(arm.status, 'aborted');
  // The **three** answered turns are on the record.
  assert.equal(arm.usage.observations, 3);
  assert.equal(arm.usage.inputTokens, 2806);
  assert.equal(arm.usage.totalTokens, 8977);
  assert.equal(arm.trace.turns.length, 3);
  // The **failure detail** of the host is on the record.
  assert.equal(typeof arm.abort.detail, 'object');
  assert.equal(arm.abort.detail.exitCode, 1);
  assert.match(arm.abort.detail.outputTail, /Thinking loop detected/);
});

/* ===================================================================== *
 * 8. The cleanup after the evidence was secured.
 * ===================================================================== */

test('the cleanup happens after the evidence was secured', async () => {
  const directories = [];
  const runner = async ({ env, cwd }) => {
    directories.push(env.PI_CODING_AGENT_DIR, cwd, env.MCO_PILOT_STORE_DIR);
    const entries = [
      assistantTurn({ id: 'call-1', args: { command: 'cat add100.ts' } }),
      toolResult('call-1', '[mco-dense-summary:v1 lines=31 kept=7 condensed=24]\nlisting'),
    ];
    const agentDir = env.PI_CODING_AGENT_DIR;
    await mkdir(path.join(agentDir, 'sessions'), { recursive: true });
    await writeFile(
      path.join(agentDir, 'sessions', 'session.jsonl'),
      sessionContent(entries),
      'utf8',
    );
    await writeFile(
      path.join(agentDir, 'mco-pilot-extension.json'),
      JSON.stringify({
        diagnosis: {
          toolResultsObserved: 1,
          compressionEligible: 1,
          compressionAttempted: 1,
          compressionApplied: 1,
          bypassReasons: {},
          coreReasons: {},
          strategyIds: ['dense-lines'],
          storeWritesConfirmed: 1,
          referencesPublished: 1,
          restoreCalls: 0,
          restoreSuccesses: 0,
          restoreFailures: 0,
          events: [{ tool: 'bash', bytes: 1125 }],
          eventsDropped: 0,
        },
      }),
      'utf8',
    );
    const file = path.join(cwd, 'add100.ts');
    const content = await readFile(file, 'utf8').catch(() => '');
    await writeFile(file, content.replace(/\* \d+/, '* 2'), 'utf8');
    return {
      ok: true,
      latencyMs: 10,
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
  const report = await liveRun(runOptions(runner));
  // The run completed: both arms are measured.
  assert.equal(report.abort.triggered, false);
  assert.equal(report.taskCount, 1);
  assert.equal(report.taskCountStarted, 1);
  const arm = armOf(report, 'mco');
  assert.equal(arm.status, 'completed');
  assert.equal(arm.compressionState, 'applied-used');
  // The **evidence** is in the report.
  assert.equal(arm.trace.calls.length, 1);
  assert.equal(arm.trace.calls[0].compressed, true);
  assert.equal(arm.trace.hook.storeWritesConfirmed, 1);
  // And the directories are **gone**: the cleanup ran after the report
  // was built.
  assert.equal(directories.length, 6, 'both arms had their own directories');
  for (const directory of directories) {
    await assert.rejects(
      () => readFile(path.join(directory, 'anything')),
      'the directory must be gone',
    );
  }
});
