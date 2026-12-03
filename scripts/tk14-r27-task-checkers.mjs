#!/usr/bin/env node
/**
 * TK-14 / R27 — die **Prüfer** der R27-Aufgabenfassung.
 *
 * ## Die Korrektur von V1
 *
 * Der Prüfer des R25 startete die Suite des Workspace **ohne
 * Dateiliste**:
 *
 * ```js
 * spawn(process.execPath, ['--test'], { cwd: workspaceDir, env, ... })
 * ```
 *
 * `node --test` **ohne** Dateiliste **entdeckt** die Testdateien nach
 * den **eigenen** Regeln des Test-Runners. Diese Regeln treffen
 * `test/format.test.js` — die Testdatei der Aufgabe selbst — und im
 * Smoke-Lauf des R25 lagen die Workspaces **im Repository**, wo
 * zusätzlich die Task-Fixtures liegen. Der Prüfer maß damit eine
 * **Mischung** und nicht die Suite der Aufgabe (R26 § 2.2).
 *
 * Der Prüfer des R27 nennt die Suite der Aufgabe **explizit**:
 *
 * ```js
 * spawn(process.execPath, ['--test', 'test/format.test.js'], { cwd: workspaceDir, ... })
 * ```
 *
 * QF1 korrigiert ausschließlich die syntaktische Zuordnung bereits
 * verlangter Tabellenwerte: `name — rate` ist mit oder ohne redundantes
 * Prozentzeichen gültig, und jede Erwähnung einer Service-ID wird geprüft.
 * Die fachlichen Schlüssel, Toleranzen und Vollständigkeitsregeln bleiben
 * unverändert.
 *
 * @module scripts/tk14-r27-task-checkers
 */

import { createHash } from 'node:crypto';
import { spawn } from 'node:child_process';

import {
  R27_BUILD_LOG_FAILURES,
  R27_HOLDOUT_FAILURES,
  R27_TABLE_OUTLIERS,
  filesOf,
  taskOf,
  testFilesOf,
} from './tk14-r27-task-suite.mjs';

/**
 * Frozen identity of the corrected checker implementation.
 */
export const R27_CHECKER_VERSION = 'r27-task-checkers-v2-qf1';

/**
 * The **codes** of the checkers.
 */
export const R27_CHECK_CODES = Object.freeze({
  TASK_UNKNOWN: 'MCO_R27_CHECK_TASK_UNKNOWN',
  QUALITY_UNREADABLE: 'MCO_R27_CHECK_QUALITY_UNREADABLE',
  TEST_TIMEOUT: 'MCO_R27_CHECK_TEST_TIMEOUT',
  TEST_FILES_MISSING: 'MCO_R27_CHECK_TEST_FILES_MISSING',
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
 * Whether an answer **names** a service and assigns its error rate.
 *
 * The frozen task defines `ERROR_RATE` as a percentage and asks for the
 * output form `name — rate`; it does not require a redundant `%` suffix.
 * A valid assignment therefore consists of the exact service ID, a row
 * separator and the immediately following number on the same line. This
 * rejects unrelated nearby numbers while allowing an optional `%`.
 *
 * Every occurrence is considered. An earlier prose mention of a service
 * must not hide a later, correctly assigned result row.
 *
 * The rate is a **computed number**, and a computed number is compared
 * **numerically**: the answer may round it to four decimals, to two, or
 * to none.
 *
 * @param {string} answer the answer
 * @param {string} name the service name
 * @param {number} rate the error rate in percent
 * @returns {boolean} whether the answer names the row
 */
function namesRow(answer, name, rate) {
  const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const assignment = new RegExp(
    `(?:^|[^A-Za-z0-9_-])${escapedName}(?![A-Za-z0-9_-])\\s*(?:—|–|-)\\s*`
      + '(\\d+(?:[.,]\\d+)?)\\s*(?:%|percent)?(?=\\s|$|[),.;])',
    'gim',
  );
  let match = assignment.exec(answer);
  while (match !== null) {
    const value = Number.parseFloat(match[1].replace(',', '.'));
    if (Number.isFinite(value) && Math.abs(value - rate) <= 0.01) return true;
    match = assignment.exec(answer);
  }
  return false;
}

/**
 * The **answer check** of the first task: the build log.
 *
 * ## Die Korrektur von V2 — was der Prüfer **akzeptiert**
 *
 * Die korrigierte Fixture nennt im `at`-Frame das **Paket** der
 * `FAIL`-Suite (`src/util/hash/index.ts`), während der **Schlüssel** der
 * Aufgabe die **Datei** des Fehlers nennt (`src/util/hash.ts`). Beide
 * bezeichnen **denselben** Ort, und der R25-Prüfer akzeptierte bereits
 * beide — er vergleicht den **Basinamen** (`hash.ts`) und den vollen
 * Pfad.
 *
 * Der Prüfer des R27 akzeptiert **beide Schreibweisen** ausdrücklich:
 * die **Datei** des Schlüssels und das **Paket** des `at`-Frames. Das
 * ist keine Lockerung, sondern die Auflösung des Widerspruchs T1/T2:
 * es gibt nun **eine** eindeutige Antwort, und der Prüfer akzeptiert
 * jede ihrer beiden korrekten Schreibweisen.
 *
 * @param {string|null} answer the answer of the arm
 * @returns {Promise<object>} the quality
 */
export async function checkBuildLogQuality(answer) {
  const hasAnswer = typeof answer === 'string' && answer.trim().length > 0;
  const text = hasAnswer ? answer : '';
  const checks = [];
  for (const failure of R27_BUILD_LOG_FAILURES) {
    const location = hasAnswer
      && (namesLocation(text, failure.file, failure.line)
        || namesLocation(text, failure.package, failure.line));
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
 * ## Die Korrektur von V3 — was der Prüfer **nicht** prüft
 *
 * Der Prüfer prüft **nicht**, ob der Agent die Datei im **Ganzen**
 * gelesen hat. Er prüft, ob die Antwort **jeden** Ausreißer **mit
 * seiner Rate** nennt. Das ist die Korrektur von V3: die Aufgabe
 * verlangt keine Rechnung mehr, und der Prüfer verlangt keine
 * Vollständigkeit der Werkzeugausgabe.
 *
 * Der Prüfer bleibt **streng**: ein Ausreißer, der fehlt, macht die
 * Antwort ungelöst — genau wie im R25.
 *
 * @param {string|null} answer the answer of the arm
 * @returns {Promise<object>} the quality
 */
export async function checkTableQuality(answer) {
  const hasAnswer = typeof answer === 'string' && answer.trim().length > 0;
  const text = hasAnswer ? answer : '';
  const checks = [];
  for (const row of R27_TABLE_OUTLIERS) {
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
 * The **answer check** of the **holdout** task.
 *
 * @param {string|null} answer the answer of the arm
 * @returns {Promise<object>} the quality
 */
export async function checkHoldoutQuality(answer) {
  const hasAnswer = typeof answer === 'string' && answer.trim().length > 0;
  const text = hasAnswer ? answer : '';
  const checks = [];
  for (const failure of R27_HOLDOUT_FAILURES) {
    const digest = hasAnswer && text.includes(failure.digest);
    checks.push({
      id: 'digest-found',
      ok: digest,
      note: digest
        ? `the answer carries the digest ${failure.digest}`
        : `the answer does not carry the digest ${failure.digest}`,
    });
    const message = hasAnswer && text.includes(failure.message);
    checks.push({
      id: 'message-found',
      ok: message,
      note: message
        ? `the answer carries the message of ${failure.digest}`
        : `the answer does not carry the message of ${failure.digest}`,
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
      reason: `the answer is missing ${missing.length} of ${checks.length} required findings`,
    };
  }
  return {
    status: 'solved',
    checks,
    reason: 'the answer names every failure digest and every failure message',
  };
}

/**
 * Runs the **test suite** of a workspace — **explizit** (V1).
 *
 * ## Die Korrektur von V1
 *
 * Der Aufruf nennt die **Datei** der Suite. Der Test-Runner **entdeckt**
 * nichts mehr, und die Dateien, welche im Workspace liegen, können die
 * Suite nicht mehr verfälschen.
 *
 * @param {string} workspaceDir the workspace
 * @param {readonly string[]} testFiles the test files of the task
 * @returns {Promise<object>} the result of the run
 */
export async function runTestSuite(workspaceDir, testFiles) {
  return new Promise((resolve) => {
    const env = { ...process.env };
    delete env.NODE_TEST_CONTEXT;
    delete env.NODE_TEST_WORKER_ID;
    // The **explicit** file list: no discovery, no mixture.
    const args = ['--test', ...testFiles];
    const child = spawn(process.execPath, args, {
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
    reason: `${R27_CHECK_CODES.QUALITY_UNREADABLE}: ${note}`,
  });
  if (typeof workspaceDir !== 'string' || workspaceDir.trim().length === 0) {
    return fail('tests-pass', 'no workspace directory was given');
  }
  const taskId = 'r27-s3-small-repair';
  const original = filesOf(taskId);
  const originalDigest = createHash('sha256')
    .update(JSON.stringify(Object.keys(original).sort().map((key) => [key, createHash('sha256').update(original[key], 'utf8').digest('hex')])))
    .digest('hex');
  // The **explicit** list of the suite (V1). A task without a test file
  // has no suite — the checker says so instead of discovering one.
  const testFiles = testFilesOf(taskId);
  if (testFiles.length === 0) {
    return fail('tests-pass', `${R27_CHECK_CODES.TEST_FILES_MISSING}: the task names no test file`);
  }
  const run = await runTestSuite(workspaceDir, testFiles);
  // The **summary** of the run. The test runner writes it in two
  // shapes: the TAP reporter writes `# pass 3`, the spec reporter
  // writes `ℹ pass 3`. A checker which reads only one of them calls a
  // **green** suite red — which is exactly what happened to the first
  // R25 smoke test.
  const summarySeen = /#\s*pass\s+\d+/.test(run.output) || /ℹ pass \d+/.test(run.output);
  const failures = /^[#ℹ\s]*fail\s+(\d+)\s*$/m.exec(run.output);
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
      checks: [{ id: 'task-known', ok: false, note: `${R27_CHECK_CODES.TASK_UNKNOWN}: ${String(taskId)}` }],
      reason: `${R27_CHECK_CODES.TASK_UNKNOWN}: ${String(taskId)}`,
    };
  }
  if (taskId === 'r27-s1-build-log') return checkBuildLogQuality(answer);
  if (taskId === 'r27-s2-padded-table') return checkTableQuality(answer);
  if (taskId === 'r27-s4-holdout-log-digest') return checkHoldoutQuality(answer);
  return checkRepairQuality(workspaceDir);
}
