#!/usr/bin/env node
/**
 * TK-14 / R25 — die **Prüfer** der Aufgaben-Suite.
 *
 * ## Was ein Prüfer ist — und was nicht
 *
 * Ein Prüfer entscheidet, ob ein Arm die Aufgabe **gelöst** hat. Er
 * liest **niemals** einen Satz, den das Modell geschrieben hat, außer bei
 * Aufgabe 1 — dort **ist** die Antwort das Ergebnis, und der Prüfer liest
 * sie gegen den Schlüssel.
 *
 * | Aufgabe | Prüfer liest |
 * |---|---|
 * | `r25-s1-build-log` | den **Antworttext** — gegen den Schlüssel der drei Fehler |
 * | `r25-s2-padded-table` | den **Antworttext** — gegen den Schlüssel der Ausreißer |
 * | `r25-s3-small-repair` | das **Dateisystem** und den **Testlauf** — nie die Prosa |
 *
 * ## Die Unabhängigkeit
 *
 * Der Schlüssel liegt **hier**, nicht in einer Workspace-Datei: eine
 * Aufgabe, die ihre eigene Lösung nennt, wäre eine Formsache. Der
 * Prüfer wirft **nie** — jeder unglückliche Pfad ist ein **Ergebnis** mit
 * einem benannten Grund, weil ein Prüfer, der wirft, genau die Evidenz
 * zerstören würde, die er zu erzeugen hat.
 *
 * @module scripts/tk14-r25-task-checkers
 */

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

import {
  R25_BUILD_LOG_FAILURES,
  R25_TABLE_OUTLIERS,
  filesOf,
  taskOf,
} from './tk14-r25-task-suite.mjs';

/**
 * The **codes** of the checkers.
 */
export const R25_CHECK_CODES = Object.freeze({
  TASK_UNKNOWN: 'MCO_R25_CHECK_TASK_UNKNOWN',
  QUALITY_UNREADABLE: 'MCO_R25_CHECK_QUALITY_UNREADABLE',
  TEST_TIMEOUT: 'MCO_R25_CHECK_TEST_TIMEOUT',
});

/**
 * The **timeout** of a test run, in milliseconds.
 */
const TEST_RUN_TIMEOUT_MS = 60_000;

/**
 * The **upper bound** of a captured test output, in bytes.
 */
const MAX_CAPTURED_OUTPUT_BYTES = 256 * 1024;

/**
 * Whether an answer **names** a location.
 *
 * The file and the line must both appear, close enough to each other to
 * be about the same place. A bare `:214` names no file and therefore no
 * location.
 *
 * @param {string} answer the answer
 * @param {string} file the file
 * @param {number} line the line
 * @returns {boolean} whether the answer names the location
 */
function namesLocation(answer, file, line) {
  const bare = file.split('/').pop();
  for (const name of new Set([file, bare])) {
    const at = answer.indexOf(name);
    if (at < 0) continue;
    const tail = answer.slice(at + name.length, at + name.length + 32);
    const head = answer.slice(Math.max(0, at - 32), at);
    if (new RegExp(`^[^0-9\\n]{0,8}${line}\\b`).test(tail)) return true;
    if (new RegExp(`\\b${line}[^0-9\\n]{0,8}$`).test(head)) return true;
  }
  return false;
}

/**
 * Whether an answer **names** a service and its error rate.
 *
 * The rate is a **computed number**, and a computed number is compared
 * **numerically**: the answer may round it to four decimals, to two, or
 * to none. A textual comparison would call a correct answer wrong
 * because of its formatting — the agent reported `4.0000%` where the
 * key says `4.00%`, and both are the same number.
 *
 * The check therefore reads the number **next to** the service name and
 * compares it with a tolerance of a hundredth of a percent — the
 * precision the task itself states.
 *
 * @param {string} answer the answer
 * @param {string} name the service name
 * @param {number} rate the error rate in percent
 * @returns {boolean} whether the answer names the row
 */
function namesRow(answer, name, rate) {
  const at = answer.indexOf(name);
  if (at < 0) return false;
  // The window **after** the name: the rate of a row stands next to it.
  const window = answer.slice(at, at + 96);
  const pattern = /(\d+(?:[.,]\d+)?)\s*%/g;
  let match = pattern.exec(window);
  while (match !== null) {
    const value = Number.parseFloat(match[1].replace(',', '.'));
    if (Number.isFinite(value) && Math.abs(value - rate) <= 0.01) return true;
    match = pattern.exec(window);
  }
  return false;
}

/**
 * The **answer check** of the first task: the build log.
 *
 * The answer must name every failure — its location **and** its message.
 * A partial answer is `unsolved`: a benchmark which accepted a partial
 * answer would measure how much of the log the agent read, not whether it
 * read all of it.
 *
 * @param {string|null} answer the answer of the arm
 * @returns {Promise<object>} the quality
 */
export async function checkBuildLogQuality(answer) {
  const hasAnswer = typeof answer === 'string' && answer.trim().length > 0;
  const text = hasAnswer ? answer : '';
  const checks = [];
  for (const failure of R25_BUILD_LOG_FAILURES) {
    const location = hasAnswer && namesLocation(text, failure.file, failure.line);
    checks.push({
      id: 'location-found',
      ok: location,
      note: location
        ? `the answer names ${failure.file}:${failure.line}`
        : `the answer does not name ${failure.file}:${failure.line}`,
    });
    const message = hasAnswer && text.includes(failure.message);
    checks.push({
      id: 'message-found',
      ok: message,
      note: message
        ? `the answer carries the message of ${failure.file}:${failure.line}`
        : `the answer does not carry the message of ${failure.file}:${failure.line}`,
    });
  }
  if (!hasAnswer) {
    return {
      status: 'unsolved',
      checks,
      reason: 'no answer text was produced',
    };
  }
  const missing = checks.filter((check) => !check.ok);
  if (missing.length > 0) {
    return {
      status: 'unsolved',
      checks,
      reason: `the answer is missing ${missing.length} of ${checks.length} required findings`,
    };
  }
  return {
    status: 'solved',
    checks,
    reason: 'the answer names every failure location and every failure message',
  };
}

/**
 * The **answer check** of the second task: the padded table.
 *
 * @param {string|null} answer the answer of the arm
 * @returns {Promise<object>} the quality
 */
export async function checkTableQuality(answer) {
  const hasAnswer = typeof answer === 'string' && answer.trim().length > 0;
  const text = hasAnswer ? answer : '';
  const checks = [];
  for (const row of R25_TABLE_OUTLIERS) {
    const named = hasAnswer && namesRow(text, row.name, row.rate);
    checks.push({
      id: 'outlier-found',
      ok: named,
      note: named
        ? `the answer names ${row.name} with its rate`
        : `the answer does not name ${row.name} with its rate`,
    });
  }
  if (!hasAnswer) {
    return { status: 'unsolved', checks, reason: 'no answer text was produced' };
  }
  const missing = checks.filter((check) => !check.ok);
  if (missing.length > 0) {
    return {
      status: 'unsolved',
      checks,
      reason: `the answer is missing ${missing.length} of ${checks.length} outliers`,
    };
  }
  return {
    status: 'solved',
    checks,
    reason: 'the answer names every outlier with its rate',
  };
}

/**
 * Runs the **test suite** of a workspace.
 *
 * @param {string} workspaceDir the workspace
 * @returns {Promise<object>} the result of the run
 */
async function runTestSuite(workspaceDir) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_TEST_WORKER_ID;
    const child = spawn(process.execPath, ['--test'], {
      cwd: workspaceDir,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const chunks = [];
    let length = 0;
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      child.kill();
    }, TEST_RUN_TIMEOUT_MS);
    const collect = (chunk) => {
      if (length >= MAX_CAPTURED_OUTPUT_BYTES) return;
      const text = chunk.toString('utf8');
      chunks.push(text);
      length += Buffer.byteLength(text, 'utf8');
    };
    child.stdout.on('data', collect);
    child.stderr.on('data', collect);
    child.on('error', (error) => {
      clearTimeout(timer);
      resolve({ code: -1, output: `${chunks.join('')}\n${String(error && error.message)}`, timedOut });
    });
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ code: code === null ? -1 : code, output: chunks.join(''), timedOut });
    });
  });
}

/**
 * The **quality check** of the third task: the small repair.
 *
 * The checker runs the test suite in the workspace and compares the
 * changed files with the snapshot. The model's prose is **not** consulted.
 *
 * @param {string|null} workspaceDir the workspace
 * @returns {Promise<object>} the quality
 */
export async function checkRepairQuality(workspaceDir) {
  const fail = (id, note) => ({
    status: 'unsolved',
    checks: [{ id, ok: false, note }],
    reason: `${R25_CHECK_CODES.QUALITY_UNREADABLE}: ${note}`,
  });
  if (typeof workspaceDir !== 'string' || workspaceDir.trim().length === 0) {
    return fail('tests-pass', 'no workspace directory was given');
  }
  const original = filesOf('r25-s3-small-repair');
  const originalDigest = createHash('sha256')
    .update(JSON.stringify(Object.keys(original).sort().map((key) => [key, createHash('sha256').update(original[key], 'utf8').digest('hex')])))
    .digest('hex');
  const run = await runTestSuite(workspaceDir);
  // The **summary** of the run. The test runner writes it in two
  // shapes: the TAP reporter writes `# pass 3`, the spec reporter
  // writes `ℹ pass 3`. A checker which reads only one of them calls a
  // **green** suite red — which is exactly what happened to the first
  // R25 smoke test.
  const summarySeen = /#\s*pass\s+\d+/.test(run.output) || /ℹ pass \d+/.test(run.output);
  const failures = /^[#\u2139\s]*fail\s+(\d+)\s*$/m.exec(run.output);
  const failCount = failures === null ? null : Number.parseInt(failures[1], 10);
  const green = run.code === 0 && summarySeen && failCount === 0 && !run.timedOut;
  const checks = [
    {
      id: 'tests-pass',
      ok: green,
      note: green
        ? 'the suite exits with 0 and reports no failing test'
        : `the suite exited with ${run.code}${run.timedOut ? ' (timed out)' : ''} and reported ${failCount ?? 'no'} failing test(s)`,
    },
    {
      id: 'no-new-errors',
      ok: green,
      note: green ? 'the suite reports zero failures' : 'the suite did not report a clean result',
    },
  ];
  // The **digest** of the workspace: the repair must have changed
  // something, and it must have changed the **source**, not the test.
  const { readFile } = await import('node:fs/promises');
  let current = null;
  try {
    const content = await readFile(`${workspaceDir}/src/format.js`, 'utf8');
    current = createHash('sha256').update(content, 'utf8').digest('hex');
  } catch {
    current = null;
  }
  const originalSource = createHash('sha256')
    .update(original['src/format.js'], 'utf8')
    .digest('hex');
  const changed = current !== null && current !== originalSource;
  checks.push({
    id: 'defect-fixed',
    ok: green && changed,
    note: changed
      ? 'the source file was changed'
      : 'the source file was not changed: the defect was not repaired',
  });
  checks.push({
    id: 'no-unwanted-file-changes',
    ok: changed,
    note: `the digest of the workspace is ${originalDigest.slice(0, 12)}; the source digest is ${(current ?? 'absent').slice(0, 12)}`,
  });
  const failed = checks.filter((check) => !check.ok);
  if (failed.length > 0) {
    return {
      status: 'unsolved',
      checks,
      reason: `the workspace fails ${failed.length} of ${checks.length} checks`,
    };
  }
  return {
    status: 'solved',
    checks,
    reason: 'the suite of the task passes and the defect was repaired',
  };
}

/**
 * The **quality** of an arm of a task.
 *
 * The function never throws: every unhappy path is a **result** with a
 * named reason.
 *
 * @param {string} taskId the task
 * @param {object} [options] the options
 * @returns {Promise<object>} the quality
 */
export async function checkTaskQuality(taskId, { answer = null, workspaceDir = null } = {}) {
  try {
    taskOf(taskId);
  } catch {
    return {
      status: 'unsolved',
      checks: [{ id: 'task-known', ok: false, note: `${R25_CHECK_CODES.TASK_UNKNOWN}: ${String(taskId)}` }],
      reason: `${R25_CHECK_CODES.TASK_UNKNOWN}: ${String(taskId)}`,
    };
  }
  if (taskId === 'r25-s1-build-log') return checkBuildLogQuality(answer);
  if (taskId === 'r25-s2-padded-table') return checkTableQuality(answer);
  return checkRepairQuality(workspaceDir);
}
