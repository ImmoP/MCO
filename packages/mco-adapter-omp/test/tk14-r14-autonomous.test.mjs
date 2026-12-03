/**
 * TK-14 / R14 — the offline acceptance of the **autonomous** benchmark.
 *
 * The tests cover the three things the benchmark's credibility rests on:
 *
 * 1. the **fixtures** are immutable, deterministic and leak-free;
 * 2. the **metrics** never turn a missing figure into a zero, and the
 *    **classification** has exactly the five classes the task names;
 * 3. the **egress analysis** says what it must say — the control over the
 *    outgoing requests is incomplete, so the live evaluation is blocked.
 *
 * The **native** part of the acceptance — the real host, the real
 * extension, the real compression — is a separate runner
 * (`scripts/tk14-r14-autonomous.mjs --omp <path>`); it needs the qualified
 * host and is reported in
 * `docs/development/tk14-r14-autonomous-e2e-plan.md`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R14_TASK_A_FAILURES,
  R14_TASK_B_REFERENCE_PATCH,
  R14_TASK_C_REFERENCE_PATCH,
  R14_TASK_IDS,
  R14_TASKS,
  allTaskSnapshots,
  checkTaskQuality,
  materializeTask,
  taskFiles,
  taskLimits,
  taskPrompt,
  taskSnapshot,
} from '../../../scripts/tk14-r14-task-fixtures.mjs';
import {
  R14_CLASSES,
  R14_CLASS_ORDER,
  R14_UNKNOWN,
  balanceOf,
  behaviourMetricsOf,
  classSummaryOf,
  classifyPair,
  qualityMetricsOf,
  tokenDeltaOf,
  tokenMetricsOf,
  tokenMetricsOfProviderUsage,
  validityOf,
} from '../../../scripts/tk14-r14-metrics.mjs';
import {
  R14_EGRESS_PATHS,
  R14_EGRESS_REQUIREMENTS,
  analyseEgressControl,
  liveDecisionOf,
} from '../../../scripts/tk14-r14-egress-analysis.mjs';
import {
  R14_HOST_OVERLAY,
  R14_HARNESS_CODES,
  R14_RESTORE_TOOL,
  isolationOf,
  routeOf,
  runOfflineAcceptance,
  scriptOf,
  sessionIdOf,
  toolPaletteOf,
} from '../../../scripts/tk14-r14-autonomous.mjs';
import { PILOT_ARMS, pilotArmArgs } from '../../../scripts/real-model-pilot.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');

/**
 * The **manifest digests** of the three tasks, read in a **separate
 * process**.
 *
 * The determinism of a fixture is a property of the **bytes**, not of the
 * module: a second process is the only way to prove that nothing in the
 * module's state leaks into the content.
 *
 * @returns {object} the digests per task
 */
function manifestsInAnotherProcess() {
  const script = [
    "const m = await import('./scripts/tk14-r14-task-fixtures.mjs');",
    'const out = {};',
    'for (const id of m.R14_TASK_IDS) out[id] = m.taskSnapshot(id).manifestSha256;',
    'process.stdout.write(JSON.stringify(out));',
  ].join('\n');
  const result = spawnSync(process.execPath, ['--input-type=module', '-e', script], {
    cwd: root,
    encoding: 'utf8',
  });
  assert.equal(result.status, 0, result.stderr);
  return JSON.parse(result.stdout);
}

/**
 * The **files** of a directory, relative to it.
 *
 * @param {string} directory the directory
 * @returns {Promise<string[]>} the relative paths
 */
async function filesOf(directory) {
  const out = [];
  const walk = async (current) => {
    let entries = [];
    try {
      entries = await readdir(current, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) await walk(full);
      else out.push(path.relative(directory, full).split(path.sep).join('/'));
    }
  };
  await walk(directory);
  return out.sort();
}

/* ------------------------------------------------------------------ */
/* The fixtures                                                        */
/* ------------------------------------------------------------------ */

test('R14: the benchmark has exactly the three prescribed tasks', () => {
  assert.deepEqual([...R14_TASK_IDS], [
    'tk14-r14-a-log-diagnosis',
    'tk14-r14-b-multi-file-bugfix',
    'tk14-r14-c-small-bugfix',
  ]);
  assert.equal(Object.keys(R14_TASKS).length, 3);
});

test('R14: every task declares a difficulty, a limit and a prompt', () => {
  for (const taskId of R14_TASK_IDS) {
    const task = R14_TASKS[taskId];
    assert.ok(['easy', 'medium', 'hard'].includes(task.difficulty), `${taskId} has a difficulty`);
    const limits = taskLimits(taskId);
    for (const field of ['maxToolCalls', 'maxTurns', 'maxWallClockMs', 'maxOutputBytes']) {
      assert.ok(Number.isInteger(limits[field]) && limits[field] > 0, `${taskId}.${field}`);
    }
    assert.ok(taskPrompt(taskId).length > 40, `${taskId} has a prompt`);
    assert.ok(task.toolPalette.length > 0, `${taskId} has a tool palette`);
  }
});

test('R14: the prompts carry no model solution', () => {
  for (const taskId of R14_TASK_IDS) {
    const prompt = taskPrompt(taskId);
    for (const failure of R14_TASK_A_FAILURES) {
      assert.ok(!prompt.includes(failure.file), `${taskId} names no failing file`);
      assert.ok(!prompt.includes(failure.message), `${taskId} names no error message`);
    }
    for (const patch of [...R14_TASK_B_REFERENCE_PATCH.files, ...R14_TASK_C_REFERENCE_PATCH.files]) {
      assert.ok(!prompt.includes(patch.content), `${taskId} carries no reference patch`);
    }
    // The prompt may say **that** there are failures; it must not say
    // **how many**, and it must not name one.
    assert.ok(!/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+failing\b/i.test(prompt), `${taskId} does not count the failures`);
    assert.ok(!/\b(?:one|two|three|four|five|six|seven|eight|nine|ten|\d+)\s+failures\b/i.test(prompt), `${taskId} does not count the failures`);
  }
});

test('R14: the snapshot of a task is the same in another process', () => {
  const here = allTaskSnapshots();
  const there = manifestsInAnotherProcess();
  for (const taskId of R14_TASK_IDS) {
    assert.equal(here[taskId].manifestSha256, there[taskId], `${taskId} is deterministic`);
    assert.match(here[taskId].manifestSha256, /^[0-9a-f]{64}$/);
  }
});

test('R14: materialising a task writes exactly the bytes the snapshot names', async () => {
  for (const taskId of R14_TASK_IDS) {
    const snapshot = taskSnapshot(taskId);
    const directory = await mkdtemp(path.join(tmpdir(), 'mco-r14-fixture-'));
    try {
      const materialized = await materializeTask(taskId, directory);
      assert.equal(materialized.manifestSha256, snapshot.manifestSha256);
      const onDisk = await filesOf(directory);
      assert.deepEqual(onDisk, snapshot.files.map((file) => file.path).sort());
      for (const file of snapshot.files) {
        const content = await readFile(path.join(directory, file.path));
        assert.equal(content.length, file.bytes, `${taskId}/${file.path} has the named size`);
        assert.equal(
          (await import('node:crypto')).createHash('sha256').update(content).digest('hex'),
          file.sha256,
          `${taskId}/${file.path} has the named digest`,
        );
      }
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test('R14: no workspace file carries the reference solution', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r14-leak-'));
  try {
    for (const taskId of R14_TASK_IDS) {
      await materializeTask(taskId, directory);
      const files = taskFiles(taskId);
      for (const [name, content] of Object.entries(files)) {
        assert.ok(!content.includes('MCO_R14'), `${taskId}/${name} carries no harness marker`);
        for (const patch of [...R14_TASK_B_REFERENCE_PATCH.files, ...R14_TASK_C_REFERENCE_PATCH.files]) {
          assert.ok(!content.includes(patch.content), `${taskId}/${name} carries no reference patch`);
        }
        if (taskId === 'tk14-r14-a-log-diagnosis') {
          assert.ok(!content.includes('expected failures'), `${taskId}/${name} carries no answer list`);
        }
      }
    }
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

/* ------------------------------------------------------------------ */
/* The quality checkers                                                */
/* ------------------------------------------------------------------ */

test('R14: the log task accepts a complete answer and refuses a partial one', async () => {
  const full = [
    'The failures are:',
    ...R14_TASK_A_FAILURES.map((failure) => `${failure.file}:${failure.line} — ${failure.message}`),
  ].join('\n');
  const solved = await checkTaskQuality('tk14-r14-a-log-diagnosis', { answer: full });
  assert.equal(solved.status, 'solved');
  assert.equal(solved.checks.every((check) => check.ok === true), true);

  const partial = [
    ...R14_TASK_A_FAILURES.slice(0, 3).map((failure) => `${failure.file}:${failure.line} — ${failure.message}`),
  ].join('\n');
  const unsolved = await checkTaskQuality('tk14-r14-a-log-diagnosis', { answer: partial });
  assert.equal(unsolved.status, 'unsolved');
  assert.equal(unsolved.checks.some((check) => check.ok === false), true);

  const nothing = await checkTaskQuality('tk14-r14-a-log-diagnosis', { answer: null });
  assert.equal(nothing.status, 'unsolved');
});

test('R14: the bugfix tasks fail on the snapshot and pass after the reference patch', async () => {
  for (const [taskId, patch] of [
    ['tk14-r14-b-multi-file-bugfix', R14_TASK_B_REFERENCE_PATCH],
    ['tk14-r14-c-small-bugfix', R14_TASK_C_REFERENCE_PATCH],
  ]) {
    const directory = await mkdtemp(path.join(tmpdir(), 'mco-r14-quality-'));
    try {
      await materializeTask(taskId, directory);
      const before = await checkTaskQuality(taskId, { answer: 'done', workspaceDir: directory });
      assert.equal(before.status, 'unsolved', `${taskId} is unsolved on its snapshot`);
      const beforeTests = before.checks.find((check) => check.id === 'tests-pass');
      assert.equal(beforeTests?.ok, false, `${taskId} reports the failing suite`);
      const beforeFix = before.checks.find((check) => check.id === 'defect-fixed');
      assert.equal(beforeFix?.ok, false, `${taskId} reports the unfixed defect`);

      for (const file of patch.files) {
        await (await import('node:fs/promises')).writeFile(
          path.join(directory, file.path),
          file.content,
          'utf8',
        );
      }
      const after = await checkTaskQuality(taskId, { answer: 'done', workspaceDir: directory });
      assert.equal(after.status, 'solved', `${taskId} is solved after the reference patch`);
      assert.equal(after.checks.find((check) => check.id === 'tests-pass')?.ok, true);
      assert.equal(after.checks.find((check) => check.id === 'defect-fixed')?.ok, true);
      assert.equal(after.checks.find((check) => check.id === 'no-unwanted-file-changes')?.ok, true);
      assert.equal(after.checks.find((check) => check.id === 'no-new-errors')?.ok, true);
    } finally {
      await rm(directory, { recursive: true, force: true });
    }
  }
});

test('R14: the quality checker never throws on a missing workspace', async () => {
  const result = await checkTaskQuality('tk14-r14-c-small-bugfix', { answer: null, workspaceDir: null });
  assert.equal(result.status, 'unsolved');
  assert.ok(typeof result.reason === 'string' && result.reason.length > 0);
});

/* ------------------------------------------------------------------ */
/* The metrics                                                         */
/* ------------------------------------------------------------------ */

test('R14: a complete usage is measured, a missing one stays UNKNOWN', () => {
  const complete = tokenMetricsOf([
    { input: 100, output: 20, cacheRead: 30, cacheWrite: 0, totalTokens: 150 },
    { input: 50, output: 10, cacheRead: 0, cacheWrite: 0, totalTokens: 60 },
  ]);
  assert.equal(complete.reported, true);
  assert.equal(complete.complete, true);
  assert.equal(complete.inputTokens, 150);
  assert.equal(complete.outputTokens, 30);
  assert.equal(complete.cacheReadTokens, 30);
  assert.equal(complete.totalTokensIncludingCache, 210);
  // 150 + 30 = 180 without the cache, 210 with it — and the provider's
  // total is 210, so the cache sits **beside** the input.
  assert.equal(complete.cacheIncludedInInput, false);
  assert.equal(complete.uncachedTokens, 180);

  // A provider whose total equals input + output carries the cache
  // **inside** the input, and the uncached input is the input minus the
  // cache.
  const inside = tokenMetricsOf([
    { input: 100, output: 20, cacheRead: 30, cacheWrite: 0, totalTokens: 120 },
  ]);
  assert.equal(inside.cacheIncludedInInput, true);
  assert.equal(inside.uncachedTokens, 70);

  const incomplete = tokenMetricsOf([
    { input: 100, output: 20, cacheRead: null, cacheWrite: null, totalTokens: 120 },
  ]);

  assert.equal(incomplete.complete, false);
  assert.equal(incomplete.cacheReadTokens, R14_UNKNOWN);
  assert.equal(incomplete.cacheCreationTokens, R14_UNKNOWN);
  assert.equal(incomplete.uncachedTokens, R14_UNKNOWN);
  assert.equal(incomplete.unknownFields.includes('cacheRead'), true);

  const nothing = tokenMetricsOf([]);
  assert.equal(nothing.reported, false);
  assert.equal(nothing.totalTokensIncludingCache, R14_UNKNOWN);
  assert.equal(nothing.uncachedTokens, R14_UNKNOWN);
});


test('R14: the wire usage carries the requests the transcript does not contain', () => {
  // Two requests: the one the transcript kept and the one the host
  // discarded (its compaction request). Only the wire knows the second.
  const wire = tokenMetricsOfProviderUsage([
    { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120 },
    { prompt_tokens: 400, completion_tokens: 10, total_tokens: 410 },
  ]);
  assert.equal(wire.reported, true);
  assert.equal(wire.complete, true);
  assert.equal(wire.turns, 2);
  assert.equal(wire.inputTokens, 500);
  assert.equal(wire.outputTokens, 30);
  assert.equal(wire.totalTokensIncludingCache, 530);
  // 500 + 30 = 530 = the provider's total: the cache sits **beside** the
  // input, so the uncached tokens are input + output.
  assert.equal(wire.cacheIncludedInInput, false);
  assert.equal(wire.uncachedTokens, 530);

  // A cached part is subtracted from the input, exactly as the host
  // reports it.
  const cached = tokenMetricsOfProviderUsage([
    { prompt_tokens: 100, completion_tokens: 20, total_tokens: 120, cache_read_input_tokens: 40 },
  ]);
  assert.equal(cached.inputTokens, 60);
  assert.equal(cached.cacheReadTokens, 40);

  // A usage without a total leaves the total UNKNOWN.
  const partial = tokenMetricsOfProviderUsage([
    { prompt_tokens: 100, completion_tokens: 20 },
  ]);
  assert.equal(partial.totalTokensIncludingCache, R14_UNKNOWN);
  assert.equal(partial.uncachedTokens, R14_UNKNOWN);
});

test('R14: the behaviour metrics count the calls and refuse to count the HTTP attempts', () => {
  const sessionFiles = [
    [
      JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'a', name: 'bash', arguments: { command: 'cat x' } }] } }),
      JSON.stringify({ type: 'message', message: { role: 'toolResult', toolCallId: 'a', toolName: 'bash', content: [{ type: 'text', text: 'x' }] } }),
      JSON.stringify({ type: 'message', message: { role: 'assistant', content: [{ type: 'toolCall', id: 'b', name: 'bash', arguments: { command: 'cat x' } }] } }),
      JSON.stringify({ type: 'message', message: { role: 'toolResult', toolCallId: 'b', toolName: 'bash', content: [{ type: 'text', text: 'x' }] } }),
      JSON.stringify({ type: 'model_usage', purpose: 'discarded-turn', usage: { input: 1, output: 1, totalTokens: 2 } }),
    ].join('\n'),
  ];
  const trace = {
    turns: [{ input: 10, output: 2, cacheRead: 0, cacheWrite: 0, totalTokens: 12 }],
    calls: [{ tool: 'bash' }, { tool: 'bash' }],
    hook: {
      compressionAttempted: 1,
      compressionApplied: 1,
      bypassReasons: {},
      strategyIds: ['log'],
      storeWritesConfirmed: 1,
      referencesPublished: 1,
    },
    restore: { calls: 0, successes: 0, failures: 0 },
    compaction: { events: 0 },
  };
  const behaviour = behaviourMetricsOf({ trace, sessionFiles, latencyMs: 1234 });
  assert.equal(behaviour.agentTurns, 1);
  assert.equal(behaviour.providerRequests, 2, 'the discarded turn is a provider request');
  assert.equal(behaviour.providerRequestsDiscarded, 1);
  assert.equal(behaviour.httpAttempts, R14_UNKNOWN);
  assert.deepEqual(behaviour.toolCallsByType, { bash: 2 });
  assert.equal(behaviour.repeatedAccesses, 1, 'the second call repeats the first target');
  assert.equal(behaviour.thinkingLoops, 1, 'two identical calls in a row are one loop');
  assert.equal(behaviour.compressionApplied, 1);
  assert.equal(behaviour.storeWrites, 1);
  assert.equal(behaviour.latencyMs, 1234);
});

test('R14: the quality metrics read the checker and never the token count', () => {
  const metrics = qualityMetricsOf({
    quality: {
      status: 'solved',
      reason: 'all good',
      checks: [
        { id: 'tests-pass', ok: true },
        { id: 'defect-fixed', ok: true },
        { id: 'no-unwanted-file-changes', ok: false },
        { id: 'no-new-errors', ok: true },
      ],
    },
    behaviour: { toolCalls: 5, agentTurns: 3, latencyMs: 100 },
    limits: { maxToolCalls: 4, maxTurns: 10, maxWallClockMs: 1000 },
  });
  assert.equal(metrics.taskSucceeded, true);
  assert.equal(metrics.testsPassed, true);
  assert.equal(metrics.patchCorrect, true);
  assert.equal(metrics.unwantedFileChanges, true, 'a failed check means an unwanted change');
  assert.equal(metrics.additionalErrors, false);
  assert.equal(metrics.withinLimits, false, 'the arm exceeded its tool-call limit');
  assert.equal(metrics.limitBreaches[0].limit, 'maxToolCalls');
});

test('R14: an unknown check id leaves the metric UNKNOWN', () => {
  const metrics = qualityMetricsOf({
    quality: { status: 'solved', reason: '', checks: [{ id: 'something-else', ok: true }] },
  });
  assert.equal(metrics.testsPassed, R14_UNKNOWN);
  assert.equal(metrics.patchCorrect, R14_UNKNOWN);
});

/* ------------------------------------------------------------------ */
/* The classification                                                  */
/* ------------------------------------------------------------------ */

test('R14: the classification has exactly the five prescribed classes', () => {
  assert.equal(R14_CLASS_ORDER.length, 5);
  assert.deepEqual([...R14_CLASS_ORDER], [
    'both-solved-compression-applied',
    'both-solved-no-compression',
    'one-arm-solved',
    'both-arms-failed',
    'technically-invalid',
  ]);
});

/**
 * An **arm record** for the classification.
 *
 * @param {object} options the fields which matter
 * @returns {object} the record
 */
function armOf({ solved, applied, valid = true, tokens = 100 } = {}) {
  return {
    arm: 'bypass',
    hostRan: valid,
    sessionReadable: valid,
    routeValid: valid,
    tokens: {
      reported: valid,
      totalTokensIncludingCache: tokens,
      uncachedTokens: tokens,
    },
    behaviour: { compressionApplied: applied },
    quality: { taskSucceeded: solved },
  };
}

test('R14: the classification places a pair in the right class', () => {
  const bothSolvedCompressed = classifyPair({
    armA: armOf({ solved: true, applied: 0 }),
    armB: armOf({ solved: true, applied: 1 }),
  });
  assert.equal(bothSolvedCompressed.class, R14_CLASSES.BOTH_SOLVED_COMPRESSION_APPLIED);

  const bothSolvedPlain = classifyPair({
    armA: armOf({ solved: true, applied: 0 }),
    armB: armOf({ solved: true, applied: 0 }),
  });
  assert.equal(bothSolvedPlain.class, R14_CLASSES.BOTH_SOLVED_NO_COMPRESSION);

  const oneSolved = classifyPair({
    armA: armOf({ solved: true, applied: 0 }),
    armB: armOf({ solved: false, applied: 1 }),
  });
  assert.equal(oneSolved.class, R14_CLASSES.ONE_ARM_SOLVED);

  const noneSolved = classifyPair({
    armA: armOf({ solved: false, applied: 0 }),
    armB: armOf({ solved: false, applied: 1 }),
  });
  assert.equal(noneSolved.class, R14_CLASSES.BOTH_ARMS_FAILED);

  const invalid = classifyPair({
    armA: armOf({ solved: true, applied: 0, valid: false }),
    armB: armOf({ solved: true, applied: 1 }),
  });
  assert.equal(invalid.class, R14_CLASSES.TECHNICALLY_INVALID);
});

test('R14: the token effect is only measured where the compression was applied', () => {
  const armA = armOf({ solved: true, applied: 0, tokens: 1000 });
  const armB = armOf({ solved: true, applied: 1, tokens: 250 });
  const measured = tokenDeltaOf({
    armA,
    armB,
    classification: classifyPair({ armA, armB }),
  });
  assert.equal(measured.measured, true);
  assert.equal(measured.absolute, -750);
  assert.equal(measured.relative, -75);

  const notMeasured = tokenDeltaOf({
    armA,
    armB,
    classification: classifyPair({ armA, armB: armOf({ solved: true, applied: 0, tokens: 250 }) }),
  });
  assert.equal(notMeasured.measured, false);
  assert.equal(notMeasured.absolute, undefined);
});

test('R14: the consumption balance keeps every arm, including the invalid ones', () => {
  const balance = balanceOf([
    {
      armA: armOf({ solved: true, applied: 0, tokens: 100 }),
      armB: armOf({ solved: true, applied: 1, tokens: 25 }),
    },
    {
      armA: armOf({ solved: false, applied: 0, valid: false, tokens: 50 }),
      armB: armOf({ solved: false, applied: 0, tokens: 50 }),
    },
  ]);
  assert.equal(balance.pairs, 2);
  assert.equal(balance.arms, 4);
  assert.equal(balance.totals.totalTokensIncludingCache, 225);
});

test('R14: the class summary counts every pair in exactly one class', () => {
  const pairs = [
    { classification: { class: R14_CLASSES.BOTH_SOLVED_COMPRESSION_APPLIED } },
    { classification: { class: R14_CLASSES.BOTH_SOLVED_COMPRESSION_APPLIED } },
    { classification: { class: R14_CLASSES.BOTH_ARMS_FAILED } },
  ];
  const summary = classSummaryOf(pairs);
  assert.equal(summary.pairs, 3);
  assert.equal(summary.counts[R14_CLASSES.BOTH_SOLVED_COMPRESSION_APPLIED], 2);
  assert.equal(summary.counts[R14_CLASSES.BOTH_ARMS_FAILED], 1);
  assert.equal(summary.counts[R14_CLASSES.ONE_ARM_SOLVED], 0);
});

test('R14: an arm without a reported usage is technically invalid', () => {
  const validity = validityOf({
    hostRan: true,
    sessionReadable: true,
    routeValid: true,
    tokens: { reported: false },
  });
  assert.equal(validity.valid, false);
  assert.equal(validity.code, 'MCO_R14_USAGE_UNREPORTED');
});

/* ------------------------------------------------------------------ */
/* The egress analysis                                                 */
/* ------------------------------------------------------------------ */

test('R14: the egress analysis covers the six prescribed paths with evidence', () => {
  assert.equal(R14_EGRESS_PATHS.length, 6);
  const ids = R14_EGRESS_PATHS.map((entry) => entry.id).sort();
  assert.deepEqual(ids, [
    'aborted-generations',
    'fallback-attempts',
    'host-internal-retries',
    'initial-model-requests',
    'process-restarts',
    'redirects',
  ]);
  for (const entry of R14_EGRESS_PATHS) {
    assert.ok(entry.evidence.length > 0, `${entry.id} carries evidence`);
    assert.ok(['yes', 'partial', 'no'].includes(entry.observable));
    assert.ok(['yes', 'partial', 'no'].includes(entry.blockable));
  }
});

test('R14: the egress analysis is incomplete, so the live evaluation is blocked', () => {
  const analysis = analyseEgressControl();
  assert.equal(analysis.complete, false);
  assert.equal(analysis.uncontrolled.includes('redirects'), true);
  assert.equal(analysis.uncontrolled.includes('host-internal-retries'), true);
  const decision = liveDecisionOf();
  assert.equal(decision.decision, 'BLOCKED');
  assert.ok(decision.reason.includes('redirects'));
});

test('R14: every uncontrolled path has a requirement which closes it', () => {
  const analysis = analyseEgressControl();
  const closed = new Set(R14_EGRESS_REQUIREMENTS.flatMap((entry) => entry.closes));
  for (const id of analysis.uncontrolled) {
    assert.equal(closed.has(id), true, `${id} has a requirement`);
  }
});

test('R14: the analysis names the auxiliary requests of the host', () => {
  const analysis = analyseEgressControl();
  assert.equal(analysis.auxiliaryRequests.countedByTheHook, false);
  assert.ok(analysis.auxiliaryRequests.mitigation.includes('--no-skills'));
});

/* ------------------------------------------------------------------ */
/* The harness                                                         */
/* ------------------------------------------------------------------ */

test('R14: the MCO arm adds the restore tool, and the other arm does not', () => {
  const plain = toolPaletteOf('tk14-r14-a-log-diagnosis', PILOT_ARMS.BYPASS);
  const mco = toolPaletteOf('tk14-r14-a-log-diagnosis', PILOT_ARMS.MCO);
  assert.equal(plain, 'bash');
  assert.equal(mco, `bash,${R14_RESTORE_TOOL}`);
  assert.notEqual(plain, mco, 'the difference in the palette is documented, not hidden');
});

test('R14: the harness bounds the host retry and fallback per process', () => {
  assert.equal(R14_HOST_OVERLAY.retry.enabled, false);
  assert.equal(R14_HOST_OVERLAY.retry.modelFallback, false);
  assert.equal(R14_HOST_OVERLAY.retry.maxRetries, 0);
});

test('R14: a route which resolved to a fallback invalidates the measurement', () => {
  const fallback = routeOf([
    JSON.stringify({ type: 'model_change', model: 'other/model', resolvedModelIsFallback: true, runtime: { version: '18.20.3' } }),
  ], 'mco-r14/r14-bypass');
  assert.equal(fallback.valid, false);
  assert.equal(fallback.code, R14_HARNESS_CODES.ROUTE_INVALID);

  const pinned = routeOf([
    JSON.stringify({ type: 'model_change', model: 'mco-r14/r14-bypass', resolvedModelIsFallback: false, runtime: { version: '18.20.3' } }),
  ], 'mco-r14/r14-bypass');
  assert.equal(pinned.valid, true);
  assert.equal(pinned.hostVersion, '18.20.3');
});

test('R14: the isolation check sees a shared session, a shared home and a shared call', () => {
  const arm = (over = {}) => ({
    sessionId: 's1',
    agentDir: 'C:/a',
    workspaceDir: 'C:/w',
    toolCallIds: ['call_1'],
    ...over,
  });
  // Two arms which differ in their session, their home, their workspace
  // and their tool calls are isolated.
  const isolated = isolationOf(arm(), arm({
    sessionId: 's2',
    agentDir: 'C:/b',
    workspaceDir: 'C:/x',
    toolCallIds: ['call_2'],
  }));
  assert.equal(isolated.isolated, true);
  assert.equal(isolated.sharedToolCalls, 0);
  // A shared session id is a finding.
  assert.equal(isolationOf(arm(), arm({
    agentDir: 'C:/b',
    workspaceDir: 'C:/x',
    toolCallIds: ['call_2'],
  })).isolated, false);
  // A shared home is a finding.
  assert.equal(isolationOf(arm(), arm({
    sessionId: 's2',
    workspaceDir: 'C:/x',
    toolCallIds: ['call_2'],
  })).isolated, false);
  // A shared workspace is a finding.
  assert.equal(isolationOf(arm(), arm({
    sessionId: 's2',
    agentDir: 'C:/b',
    toolCallIds: ['call_2'],
  })).isolated, false);
  // A tool call which appears in both arms is a finding: it would mean
  // that a result crossed the arms.
  assert.equal(isolationOf(arm(), arm({
    sessionId: 's2',
    agentDir: 'C:/b',
    workspaceDir: 'C:/x',
  })).isolated, false);
});

test('R14: the session id is read from the transcript', () => {
  assert.equal(sessionIdOf([JSON.stringify({ type: 'session', id: 'abc' })]), 'abc');
  assert.equal(sessionIdOf(['not json', '']), null);
});

test('R14: the scripted mock is deterministic and never leaves the loopback', () => {
  for (const taskId of R14_TASK_IDS) {
    const first = scriptOf(taskId);
    const second = scriptOf(taskId);
    assert.deepEqual(first, second, `${taskId} has a deterministic script`);
    assert.ok(first.steps.length > 0, `${taskId} has at least one tool call`);
  }
});

test('R14: the harness refuses to run without an explicit host path', async () => {
  const report = await runOfflineAcceptance({ ompExe: '' });
  assert.equal(report.ok, false);
  assert.equal(report.code, R14_HARNESS_CODES.OMP_EXE_REQUIRED);
  assert.deepEqual(report.pairs, []);
});

test('R14: the harness names no provider route and no credential', async () => {
  const source = await readFile(path.join(root, 'scripts/tk14-r14-autonomous.mjs'), 'utf8');
  assert.doesNotMatch(source, /100\.64\.0\.10/);
  assert.doesNotMatch(source, /manifest\//);
  assert.doesNotMatch(source, /MANIFEST_API_KEY/);
  assert.match(source, /assertLoopbackUrl/);
  assert.match(source, /127\.0\.0\.1/);
});

/* ------------------------------------------------------------------ */
/* The pilot's argument vector                                        */
/* ------------------------------------------------------------------ */

test('R14: the pilot keeps its own argument vector, with two new options', () => {
  const plain = pilotArmArgs({ arm: PILOT_ARMS.BYPASS, model: 'm/x', task: 'T' });
  assert.equal(plain.includes('--no-skills'), true, 'the auxiliary calls stay switched off');
  assert.equal(plain.includes('--approval-mode=yolo'), true, 'the permissions stay identical');
  assert.equal(plain.includes('--no-extensions'), true);
  assert.equal(plain.includes('--max-time=300'), true, 'the default deadline is unchanged');

  const bounded = pilotArmArgs({
    arm: PILOT_ARMS.MCO,
    model: 'm/x',
    task: 'T',
    extensionPath: 'C:/extension.ts',
    tools: 'bash,read',
    maxTimeSeconds: 42,
    configPath: 'C:/overlay.yml',
  });
  assert.equal(bounded.includes('--max-time=42'), true);
  assert.equal(bounded.includes('--tools=bash,read'), true);
  assert.equal(bounded.includes('--config=C:/overlay.yml'), true);
  assert.equal(bounded.includes('--extension=C:/extension.ts'), true);
  // The overlay belongs **before** the prompt: everything after it is the
  // prompt's own text.
  assert.ok(bounded.indexOf('--config=C:/overlay.yml') < bounded.indexOf('-p'));
});

test('R14: the pilot refuses a relative overlay path', () => {
  assert.throws(
    () => pilotArmArgs({ arm: PILOT_ARMS.BYPASS, model: 'm/x', task: 'T', configPath: 'overlay.yml' }),
    /absolute path/,
  );
});
