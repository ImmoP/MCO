/**
 * TK-14 / R4 — the **task set** of the live benchmark's log task.
 *
 * Sources: `docs/development/tk14-r3-live-run-plan.md` §5.1 (the open gap:
 * the R3 tasks were not selectable in the live pilot),
 * `docs/development/tk14-r3-compression-activation.md` §4.2 (the log task
 * and its four failures) and `scripts/build-tk14-r3-tasks.mjs` (the payload
 * and the compression sufficiency check).
 *
 * **No test in this file calls a provider.** The task set is a pure
 * selection of a task; the acceptance which drives the real host is
 * `scripts/tk14-r4-offline-acceptance.mjs`.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  TASK_SETS,
  TASK_SET_TK14_R3_LOG,
  TK14_R3_FAILURES,
  TK14_R3_LOG_FILE,
  buildTaskSet,
  checkR3CompressionSufficiency,
  checkTaskSuccess,
  tk14R3LogPrompt,
  tk14R3LogTask,
} from '../../../scripts/tk14-r4-task-set.mjs';
import { buildTestLog } from '../../../scripts/build-tk14-r3-tasks.mjs';
import {
  PILOT_ARMS,
  PILOT_CODES,
  checkCompressionGate,
  dryRun,
  modelAnswerOf,
  qualityChecks,
  resolveTaskSet,
  syntheticTask,
  tasksOfPair,
  toolResultsOf,
} from '../../../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The task selector.
 * ===================================================================== */

test('the selector resolves the known task sets and refuses the unknown ones', () => {
  assert.equal(resolveTaskSet(TASK_SET_TK14_R3_LOG), TASK_SET_TK14_R3_LOG);
  assert.equal(resolveTaskSet(TASK_SETS.SYNTHETIC), TASK_SETS.SYNTHETIC);
  assert.throws(() => resolveTaskSet('tk14-r3-logu'), TypeError);
  assert.throws(() => resolveTaskSet('tk14-r4-anything'), TypeError);
});

test('the default is still the synthetic task set', () => {
  // A run which names **no** set must behave **exactly** as it behaved
  // before the task sets existed: the `addNNN.ts` tasks.
  assert.equal(resolveTaskSet(undefined), TASK_SETS.SYNTHETIC);
  assert.equal(resolveTaskSet(null), TASK_SETS.SYNTHETIC);
  assert.equal(resolveTaskSet(''), TASK_SETS.SYNTHETIC);
  const tasks = tasksOfPair({ taskSet: TASK_SETS.SYNTHETIC, count: 3 });
  assert.equal(tasks.length, 3);
  assert.deepEqual(tasks.map((task) => task.file), ['add100.ts', 'add107.ts', 'add114.ts']);
  // The synthetic task's own shape is untouched.
  assert.equal(tasks[0].content, syntheticTask(0).content);
});

test('the selector loads the R3 log task', () => {
  const tasks = tasksOfPair({ taskSet: TASK_SET_TK14_R3_LOG, count: 3 });
  // The log task is **one** task: the pilot measures it pair by pair.
  assert.equal(tasks.length, 1);
  const task = tasks[0];
  assert.equal(task.file, TK14_R3_LOG_FILE);
  assert.equal(task.kind, 'answer');
  // The payload is the **R3** test log — byte for byte.
  assert.equal(task.content, buildTestLog());
  assert.equal(Buffer.byteLength(task.content), 39325);
  assert.equal(task.sha256.length, 64);
});

test('the task carries no compressed content and no hint about the answer', () => {
  const task = tk14R3LogTask();
  // The payload reaches the model only through the host's bash tool. A
  // summary marker in the task would be a compressed content injected
  // into the model request.
  assert.doesNotMatch(task.prompt, /mco-log-summary/);
  assert.doesNotMatch(task.prompt, /mco-dense-summary/);
  assert.doesNotMatch(task.prompt, /mco-ref:/);
  // The prompt must not name the answers: the model has to read the log.
  for (const failure of TK14_R3_FAILURES) {
    assert.doesNotMatch(task.prompt, new RegExp(failure.file.replace(/[/.]/g, '\\$&')));
    assert.doesNotMatch(task.prompt, new RegExp(failure.message.replace(/[".]/g, '\\$&')));
  }
  assert.match(task.prompt, /bash tool/);
});

test('the task set factory refuses an unknown set', () => {
  assert.throws(() => buildTaskSet('nope', 1, syntheticTask), TypeError);
});

/* ===================================================================== *
 * The task success check.
 * ===================================================================== */

test('the task success check accepts an answer which names every failure', () => {
  const answer = [
    'src/parser/tokenizer.ts:148 — cannot read properties of undefined',
    'src/parser/lexer.ts:92 — expected "if" to be "else"',
    'src/runtime/evaluator.ts:311 — Maximum call stack size exceeded',
    'src/runtime/scopes.ts:57 — scopeToken is not defined',
  ].join('\n');
  const result = checkTaskSuccess(answer);
  assert.equal(result.status, 'solved');
  assert.equal(result.locationsMissing.length, 0);
  assert.equal(result.messagesMissing.length, 0);
});

test('the task success check accepts the several forms a location may take', () => {
  const forms = [
    'src/parser/tokenizer.ts:148',
    'src/parser/tokenizer.ts line 148',
    'src/parser/tokenizer.ts (148)',
    'tokenizer.ts:148',
    'at src/parser/tokenizer.ts:148:19',
  ];
  for (const form of forms) {
    const answer = [
      `${form} — cannot read properties of undefined`,
      'src/parser/lexer.ts:92 — expected "if" to be "else"',
      'src/runtime/evaluator.ts:311 — Maximum call stack size exceeded',
      'src/runtime/scopes.ts:57 — scopeToken is not defined',
    ].join('\n');
    assert.equal(checkTaskSuccess(answer).status, 'solved', `the form ${form} must be accepted`);
  }
});

test('the task success check refuses an answer which misses a location', () => {
  const answer = [
    'src/parser/tokenizer.ts:148 — cannot read properties of undefined',
    'src/parser/lexer.ts:92 — expected "if" to be "else"',
    'src/runtime/evaluator.ts:311 — Maximum call stack size exceeded',
    // `scopes.ts` is missing.
  ].join('\n');
  const result = checkTaskSuccess(answer);
  assert.equal(result.status, 'not_solved');
  assert.deepEqual(result.locationsMissing, ['src/runtime/scopes.ts:57']);
});

test('the task success check refuses an answer which misses a message', () => {
  const answer = [
    'src/parser/tokenizer.ts:148 — cannot read properties of undefined',
    'src/parser/lexer.ts:92 — expected "if" to be "else"',
    'src/runtime/evaluator.ts:311 — Maximum call stack size exceeded',
    // The message of `scopes.ts` is missing.
    'src/runtime/scopes.ts:57 — something else went wrong',
  ].join('\n');
  const result = checkTaskSuccess(answer);
  assert.equal(result.status, 'not_solved');
  assert.deepEqual(result.messagesMissing, ['scopeToken is not defined']);
});

test('the task success check refuses an empty answer', () => {
  assert.equal(checkTaskSuccess('').status, 'no_answer');
  assert.equal(checkTaskSuccess('   ').status, 'no_answer');
  assert.equal(checkTaskSuccess(null).status, 'no_answer');
  assert.equal(checkTaskSuccess(undefined).status, 'no_answer');
});

/* ===================================================================== *
 * The two quality checks are independent.
 * ===================================================================== */

/**
 * A session file which carries one assistant message and one bash result.
 *
 * @param {object} options
 * @returns {string}
 */
function sessionOf({ answer = '', toolText = '' } = {}) {
  const lines = [];
  lines.push(JSON.stringify({
    type: 'message',
    message: {
      role: 'assistant',
      content: [{ type: 'toolCall', id: 'call-1', name: 'bash', arguments: { command: 'cat test-run.log' } }],
    },
  }));
  lines.push(JSON.stringify({
    type: 'message',
    message: {
      role: 'toolResult',
      toolCallId: 'call-1',
      content: [{ type: 'text', text: toolText }],
    },
  }));
  lines.push(JSON.stringify({
    type: 'message',
    message: { role: 'assistant', content: [{ type: 'text', text: answer }] },
  }));
  return lines.join('\n');
}

test('the model answer is read from the assistant text, not from the tool output', () => {
  // The tool output carries the failures; the assistant says nothing. The
  // answer check must not be satisfied by the tool output.
  const task = tk14R3LogTask();
  const quality = qualityChecks({
    sessionFiles: [sessionOf({ answer: '', toolText: task.content })],
    task,
    arm: PILOT_ARMS.MCO,
  });
  assert.equal(quality.taskSuccess.status, 'no_answer');
});

test('the two quality checks read two different sources', () => {
  const task = tk14R3LogTask();
  const compressed = '[mco-log-summary:v1 lines=919 kept=271 omitted=648]\n'
    + TK14_R3_FAILURES.map((failure) => `at Object.<anonymous> (${failure.file}:${failure.line}:19)`).join('\n')
    + '\n' + TK14_R3_FAILURES.map((failure) => failure.message).join('\n');
  // A **compressed** tool output which kept the information, and an
  // answer which got it wrong.
  const quality = qualityChecks({
    sessionFiles: [sessionOf({ answer: 'I could not find the failures.', toolText: compressed })],
    task,
    arm: PILOT_ARMS.MCO,
  });
  assert.equal(quality.compressionSufficiency.status, 'sufficient');
  assert.equal(quality.taskSuccess.status, 'not_solved');
});

test('the compression sufficiency check is the R3 check and it reads bytes', () => {
  const task = tk14R3LogTask();
  // The **original** is not compressed: the check says so.
  const notCompressed = checkR3CompressionSufficiency(task.content, task.content);
  assert.equal(notCompressed.status, 'not_compressed');
  // The **compressed** payload of the R3 acceptance keeps everything.
  const compressed = '[mco-log-summary:v1 lines=919 kept=271 omitted=648]\n'
    + TK14_R3_FAILURES.map((failure) => `at Object.<anonymous> (${failure.file}:${failure.line}:19)`).join('\n')
    + '\n' + TK14_R3_FAILURES.map((failure) => failure.message).join('\n');
  const sufficient = checkR3CompressionSufficiency(compressed, task.content);
  assert.equal(sufficient.status, 'sufficient');
});

test('the bypass arm has no compression to judge', () => {
  const task = tk14R3LogTask();
  const quality = qualityChecks({
    sessionFiles: [sessionOf({ answer: 'nothing', toolText: task.content })],
    task,
    arm: PILOT_ARMS.BYPASS,
  });
  assert.equal(quality.compressionSufficiency.status, 'not_applicable');
});

test('the answer extraction reads the assistant text only', () => {
  const answer = modelAnswerOf([sessionOf({ answer: 'the four failures', toolText: 'tool output' })]);
  assert.match(answer, /the four failures/);
  assert.doesNotMatch(answer, /tool output/);
});

test('the tool results are read with their text', () => {
  const results = toolResultsOf([sessionOf({ answer: 'a', toolText: 'the log' })]);
  assert.equal(results.length, 1);
  assert.equal(results[0].tool, 'bash');
  assert.equal(results[0].text, 'the log');
});

/* ===================================================================== *
 * The gate.
 * ===================================================================== */

test('the gate refuses a run which compressed nothing', () => {
  const gate = checkCompressionGate({
    compressionState: 'none',
    compressionApplied: 0,
    compressionUsed: 0,
  }, PILOT_ARMS.MCO);
  assert.equal(gate.ok, false);
  assert.equal(gate.code, PILOT_CODES.COMPRESSION_UNUSED);
});

test('the gate refuses a compression which was applied and never used', () => {
  const gate = checkCompressionGate({
    compressionState: 'applied-unused',
    compressionApplied: 1,
    compressionUsed: 0,
  }, PILOT_ARMS.MCO);
  assert.equal(gate.ok, false);
  assert.equal(gate.code, PILOT_CODES.COMPRESSION_UNUSED);
});

test('the gate accepts a compression which was applied and used', () => {
  const gate = checkCompressionGate({
    compressionState: 'applied-used',
    compressionApplied: 1,
    compressionUsed: 1,
  }, PILOT_ARMS.MCO);
  assert.equal(gate.ok, true);
});

test('the bypass arm is not gated: it is the reference of the comparison', () => {
  assert.equal(checkCompressionGate({ compressionState: 'none' }, PILOT_ARMS.BYPASS).ok, true);
});

/* ===================================================================== *
 * The dry run.
 * ===================================================================== */

test('the dry run reports the log task and makes no provider call', async () => {
  const report = await dryRun({ taskSet: TASK_SET_TK14_R3_LOG, taskCount: 1 });
  assert.equal(report.providerCalls, 0);
  assert.equal(report.taskSet, TASK_SET_TK14_R3_LOG);
  assert.equal(report.tasks.length, 1);
  assert.equal(report.tasks[0].file, TK14_R3_LOG_FILE);
  assert.equal(report.tasks[0].bytes, 39325);
  assert.deepEqual(report.taskSets, ['synthetic', 'tk14-r3-log']);
  assert.equal(report.taskCount, 1);
  // The **actual** count is reported, and the requested one beside it:
  // the log task set contributes **one** task, whatever the caller
  // asked for.
  assert.equal(report.taskCountRequested, 1);
});

test('the dry run without a task set is unchanged', async () => {
  const report = await dryRun({ taskCount: 2 });
  assert.equal(report.taskSet, TASK_SETS.SYNTHETIC);
  assert.equal(report.tasks.length, 2);
  assert.equal(report.tasks[0].file, 'add100.ts');
  assert.equal(report.taskCount, 2);
  assert.equal(report.taskCountRequested, 2);
  assert.equal(report.providerCalls, 0);
});

test('the log task set contributes one task whatever the caller asks for', async () => {
  // The report must say what will **actually** run, not what was
  // requested: a reader who saw `taskCount: 3` next to a single task
  // would believe three pairs had been measured.
  const report = await dryRun({ taskSet: TASK_SET_TK14_R3_LOG, taskCount: 3 });
  assert.equal(report.tasks.length, 1);
  assert.equal(report.taskCount, 1);
  assert.equal(report.taskCountRequested, 3);
});

test('the prompt asks for the file, the line and the message', () => {
  const prompt = tk14R3LogPrompt();
  assert.match(prompt, new RegExp(TK14_R3_LOG_FILE));
  assert.match(prompt, /line number/);
  assert.match(prompt, /error message/);
});
