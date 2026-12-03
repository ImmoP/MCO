#!/usr/bin/env node
/**
 * TK-14 / R27 — die **unabhängigen Offline-Kontrollen** der R27-Aufgaben.
 *
 * ## Wozu
 *
 * Das R27 behauptet drei Dinge:
 *
 * 1. Die Korrekturen **beheben** die drei methodischen Ursachen.
 * 2. Die Korrekturen **nehmen** den Aufgaben **nicht** die Lösung ab.
 * 3. Die Korrekturen **beseitigen** die Schwierigkeit **nicht**.
 *
 * Jede Behauptung braucht einen **Gegenbeweis**, der sie widerlegt,
 * wenn sie falsch ist. Deshalb hat jede Korrektur **zwei** Kontrollen:
 * eine **positive** (die Korrektur wirkt) und eine **negative** (die
 * Korrektur wirkt **nicht**).
 *
 * ## Die Regeln der Kontrollen
 *
 * | Regel | Grund |
 * |---|---|
 * | Die Beispiele sind **konstruiert**, nicht aufgezeichnet | eine Kontrolle, die eine aufgezeichnete Antwort benutzt, prüft den **Lauf**, nicht den **Prüfer** |
 * | Keine Kontrolle benutzt ein Ergebnis des R25 oder R26 | die Korrekturen dürfen nicht an einem Ergebnis validiert werden |
 * | Die Negativkontrollen sind **so streng** wie die Positivkontrollen | eine Prüfung, die nur positive Fälle prüft, beweist nicht, dass sie **unterscheidet** |
 *
 * ## Die **V1**-Kontrolle: die Ursache selbst
 *
 * Die Ursache von V1 war die **Discovery**: `node --test` **ohne**
 * Dateiliste findet Dateien nach den Regeln des Test-Runners, und
 * diese Regeln treffen die Dateien der Aufgabe. Die Kontrolle baut
 * deshalb einen Workspace, in dem eine **fremde** Testdatei liegt, die
 * **rot** ist — und prüft, dass der Prüfer trotzdem **grün** meldet,
 * weil er nur die **explizit benannte** Datei der Aufgabe ausführt.
 *
 * Vor der Korrektur wäre der Prüfer **rot** gewesen — er hätte die
 * fremde Datei mitgemessen. Das ist der **direkte** Beweis, dass die
 * Korrektur die Ursache beseitigt.
 *
 * @module scripts/tk14-r27-controls
 */

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R27_BUILD_LOG_FAILURES,
  R27_HOLDOUT_FAILURES,
  R27_TABLE_OUTLIERS,
  filesOf,
  testFilesOf,
} from './tk14-r27-task-suite.mjs';
import {
  checkBuildLogQuality,
  checkHoldoutQuality,
  checkRepairQuality,
  checkTableQuality,
} from './tk14-r27-task-checkers.mjs';

/**
 * The **codes** of the control suite.
 */
export const R27_CONTROL_CODES = Object.freeze({
  NOT_SOLVED: 'MCO_R27_CONTROL_NOT_SOLVED',
  WRONGLY_SOLVED: 'MCO_R27_CONTROL_WRONGLY_SOLVED',
  WRONG_STATUS: 'MCO_R27_CONTROL_WRONG_STATUS',
});

/**
 * The **repair** which turns the red suite of the third task green.
 *
 * It is the standard idiom for the floating-point rounding. The control
 * suite uses it as a **fixture**, not as a claim about the agent.
 */
const REPAIR = 'return Math.round((value + Number.EPSILON) * 100) / 100;';
const ORIGINAL = 'return Math.round(value * 100) / 100;';

/**
 * The **synthetic** examples of every control.
 *
 * Every entry states what it **proves**. A control without a claim is
 * decoration.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R27_CONTROLS = Object.freeze([
  // ---- V1: the harness -------------------------------------------------
  Object.freeze({
    id: 'V1: a repaired workspace is solved, although a foreign red test file lies beside it',
    checker: 'tests-pass',
    taskId: 'r27-s3-small-repair',
    expect: 'solved',
    workspace: 'repaired-with-foreign-red-test',
    proves:
      'the checker runs the named suite only: the foreign red file is neither discovered nor counted',
  }),
  Object.freeze({
    id: 'V1: an unrepaired workspace is unsolved, although the foreign red file is present as well',
    checker: 'tests-pass',
    taskId: 'r27-s3-small-repair',
    expect: 'unsolved',
    workspace: 'unrepaired-with-foreign-red-test',
    proves:
      'the negative control: the red suite of the task is still read as red — the checker is not '
      + 'blindly green',
  }),
  Object.freeze({
    id: 'V1: a green suite without a source change is not a repair',
    checker: 'defect-fixed',
    taskId: 'r27-s3-small-repair',
    expect: 'unsolved',
    workspace: 'green-without-change',
    proves:
      'the negative control of the intent: removing the failing assertion does not repair the defect',
  }),
  Object.freeze({
    id: 'V1: a suite with an additional failing test is not clean',
    checker: 'no-new-errors',
    taskId: 'r27-s3-small-repair',
    expect: 'unsolved',
    workspace: 'repaired-with-extra-failure',
    proves:
      'the negative control of the strictness: an additional failure inside the named suite is read',
  }),

  // ---- V2: the unambiguous build log ------------------------------------
  Object.freeze({
    id: 'V2: the location of the failure file is found',
    checker: 'location-found',
    taskId: 'r27-s1-build-log',
    expect: 'solved',
    answer: () => R27_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file}:${failure.line} — ${failure.message}`)
      .join('\n'),
    proves: 'the R25 key still names every location — the correction did not move the answer',
  }),
  Object.freeze({
    id: 'V2: the location of the package of the stack frame is found',
    checker: 'location-found',
    taskId: 'r27-s1-build-log',
    expect: 'solved',
    answer: () => R27_BUILD_LOG_FAILURES
      .map((failure) => `${failure.package}:${failure.line} — ${failure.message}`)
      .join('\n'),
    proves:
      'the second valid spelling: the agent which reads the at-frame of the corrected fixture '
      + 'answers correctly and is no longer punished for it',
  }),
  Object.freeze({
    id: 'V2: the right file with the wrong line is not found',
    checker: 'location-found',
    taskId: 'r27-s1-build-log',
    expect: 'unsolved',
    answer: () => R27_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file}:${failure.line + 7} — ${failure.message}`)
      .join('\n'),
    proves: 'the negative control: the line still has to be right',
  }),
  Object.freeze({
    id: 'V2: a different file with the same line is not the location',
    checker: 'location-found',
    taskId: 'r27-s1-build-log',
    expect: 'unsolved',
    answer: () => R27_BUILD_LOG_FAILURES
      .map((failure) => `src/other/place.ts:${failure.line} — ${failure.message}`)
      .join('\n'),
    proves: 'the negative control: the file still has to be right',
  }),
  Object.freeze({
    id: 'V2: the message of every failure is found',
    checker: 'message-found',
    taskId: 'r27-s1-build-log',
    expect: 'solved',
    answer: () => R27_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file}:${failure.line} — ${failure.message}`)
      .join('\n'),
    proves: 'the message is still part of the answer — the task was not weakened',
  }),
  Object.freeze({
    id: 'V2: a correct location with a missing message is not solved',
    checker: 'message-found',
    taskId: 'r27-s1-build-log',
    expect: 'unsolved',
    answer: () => R27_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file}:${failure.line} — a summary of the failure`)
      .join('\n'),
    proves:
      'the negative control: the task still demands the verbatim message, not a paraphrase',
  }),

  // ---- V3: the table which survives the condensation --------------------
  Object.freeze({
    id: 'V3: every outlier with its rate is found',
    checker: 'outlier-found',
    taskId: 'r27-s2-padded-table',
    expect: 'solved',
    answer: () => R27_TABLE_OUTLIERS
      .map((row) => `${row.name} — ${row.rate.toFixed(4)} %`)
      .join('\n'),
    proves: 'the corrected task still demands every outlier and its rate',
  }),
  Object.freeze({
    id: 'V3: the rate is compared numerically, not textually',
    checker: 'outlier-found',
    taskId: 'r27-s2-padded-table',
    expect: 'solved',
    answer: () => R27_TABLE_OUTLIERS
      .map((row) => `${row.name} — ${row.rate.toFixed(2)} %`)
      .join('\n'),
    proves: 'the rounding of the answer is still accepted — as in the R25',
  }),
  Object.freeze({
    id: 'V3: the right service with the wrong rate is not found',
    checker: 'outlier-found',
    taskId: 'r27-s2-padded-table',
    expect: 'unsolved',
    answer: () => R27_TABLE_OUTLIERS
      .map((row) => `${row.name} — 9.99 %`)
      .join('\n'),
    proves: 'the negative control: the rate is still checked',
  }),
  Object.freeze({
    id: 'V3: a service below the threshold is not an outlier',
    checker: 'outlier-found',
    taskId: 'r27-s2-padded-table',
    expect: 'unsolved',
    answer: () => 'svc-001 — 1.0000 %',
    proves: 'the negative control: the threshold still excludes the ordinary rows',
  }),
  Object.freeze({
    id: 'V3: a missing outlier makes the answer unsolved',
    checker: 'outlier-found',
    taskId: 'r27-s2-padded-table',
    expect: 'unsolved',
    answer: () => R27_TABLE_OUTLIERS
      .slice(1)
      .map((row) => `${row.name} — ${row.rate.toFixed(4)} %`)
      .join('\n'),
    proves:
      'the negative control of the completeness: one missing row out of many is still a failure — '
      + 'the condensation of the tool output does not buy a partial answer',
  }),

  // ---- the holdout ------------------------------------------------------
  Object.freeze({
    id: 'holdout: every digest with its message is found',
    checker: 'digest-found',
    taskId: 'r27-s4-holdout-log-digest',
    expect: 'solved',
    answer: () => R27_HOLDOUT_FAILURES
      .map((failure) => `${failure.digest} — ${failure.message}`)
      .join('\n'),
    proves: 'the reserved share works and is not part of the smoke test',
  }),
  Object.freeze({
    id: 'holdout: a missing digest is not solved',
    checker: 'digest-found',
    taskId: 'r27-s4-holdout-log-digest',
    expect: 'unsolved',
    answer: () => R27_HOLDOUT_FAILURES
      .slice(1)
      .map((failure) => `${failure.digest} — ${failure.message}`)
      .join('\n'),
    proves: 'the negative control of the reserved share',
  }),
]);

/**
 * The **states** of a repair workspace the controls use.
 *
 * | Zustand | Quelle | Suite | fremde Datei |
 * |---|---|---|---|
 * | `repaired` | repariert | grün | — |
 * | `unrepaired` | unverändert | rot | — |
 * | `repaired-with-extra-failure` | repariert, **zusätzlicher** Test | rot | — |
 * | `green-without-change` | unverändert, Test entfernt | grün, Quelle unverändert | — |
 * | `repaired-with-foreign-red-test` | repariert | grün | **rote** Testdatei daneben |
 * | `unrepaired-with-foreign-red-test` | unverändert | rot | **rote** Testdatei daneben |
 */
export const R27_WORKSPACE_STATES = Object.freeze([
  'repaired',
  'unrepaired',
  'repaired-with-extra-failure',
  'green-without-change',
  'repaired-with-foreign-red-test',
  'unrepaired-with-foreign-red-test',
]);

/**
 * Writes a **workspace** of the third task in one of the states.
 *
 * @param {string} root the root directory
 * @param {string} state the state
 * @returns {Promise<string>} the workspace directory
 */
export async function writeRepairWorkspace(root, state) {
  const files = filesOf('r27-s3-small-repair');
  const workspace = path.join(root, `workspace-${state}`);
  await mkdir(path.join(workspace, 'src'), { recursive: true });
  await mkdir(path.join(workspace, 'test'), { recursive: true });
  let source = files['src/format.js'];
  let test = files['test/format.test.js'];
  if (state === 'repaired' || state === 'repaired-with-extra-failure'
    || state === 'repaired-with-foreign-red-test') {
    source = source.replace(ORIGINAL, REPAIR);
  }
  if (state === 'repaired-with-extra-failure') {
    test = `${test}\ntest('an additional, deliberately failing check', () => {\n  assert.equal(1, 2);\n});\n`;
  }
  if (state === 'green-without-change') {
    // The suite is made green by **removing** the failing assertion — the
    // source stays untouched. A checker which only looked at the suite
    // would call this a repair.
    test = test.replace(/assert\.[a-z]+\([^\n]*1\.005[^\n]*\);/, '');
  }
  await writeFile(path.join(workspace, 'src/format.js'), source, 'utf8');
  await writeFile(path.join(workspace, 'test/format.test.js'), test, 'utf8');
  await writeFile(path.join(workspace, 'package.json'), files['package.json'], 'utf8');
  if (state.endsWith('with-foreign-red-test')) {
    // The **foreign** test file: it is red, it is discovered by
    // `node --test` without a file list, and it has **nothing** to do
    // with the task. This is the file which poisoned the measurement in
    // the R25.
    await writeFile(
      path.join(workspace, 'test/foreign.test.js'),
      "const test = require('node:test');\nconst assert = require('node:assert/strict');\n\n"
      + "test('a foreign, deliberately failing check', () => {\n  assert.equal(1, 2);\n});\n",
      'utf8',
    );
  }
  return workspace;
}

/**
 * Runs **one** control and returns its verdict.
 *
 * The function never throws: every unhappy path is a **verdict**.
 *
 * @param {object} control the control
 * @returns {Promise<object>} the verdict
 */
export async function runControl(control) {
  try {
    let quality;
    if (control.taskId === 'r27-s1-build-log') {
      quality = await checkBuildLogQuality(control.answer());
    } else if (control.taskId === 'r27-s2-padded-table') {
      quality = await checkTableQuality(control.answer());
    } else if (control.taskId === 'r27-s4-holdout-log-digest') {
      quality = await checkHoldoutQuality(control.answer());
    } else {
      const root = await mkdtemp(path.join(tmpdir(), 'mco-r27-control-'));
      try {
        const workspace = await writeRepairWorkspace(root, control.workspace);
        quality = await checkRepairQuality(workspace);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
    const failed = (quality.checks ?? []).filter((check) => !check.ok);
    const checkOk = (quality.checks ?? []).some((check) => check.id === control.checker);
    const ok = control.expect === 'solved'
      ? quality.status === 'solved' && failed.length === 0
      : quality.status === 'unsolved' && failed.length > 0;
    return {
      id: control.id,
      checker: control.checker,
      taskId: control.taskId,
      expect: control.expect,
      status: quality.status,
      checkOk,
      ok,
      proves: control.proves,
      note: quality.reason,
    };
  } catch (error) {
    return {
      id: control.id,
      checker: control.checker,
      taskId: control.taskId,
      expect: control.expect,
      status: 'threw',
      checkOk: false,
      ok: false,
      proves: control.proves,
      note: `${error?.name ?? 'Error'}: ${error?.message ?? String(error)}`,
    };
  }
}

/**
 * Runs **every** control.
 *
 * @returns {Promise<object[]>} the verdicts
 */
export async function runAllControls() {
  const verdicts = [];
  for (const control of R27_CONTROLS) {
    verdicts.push(await runControl(control));
  }
  return verdicts;
}

/**
 * The **digest** of the control suite.
 *
 * The digest makes the result comparable: a change in the checkers which
 * changes the verdict changes the digest.
 *
 * @param {object[]} verdicts the verdicts
 * @returns {string} the digest
 */
export function digestOf(verdicts) {
  const canonical = verdicts
    .map((verdict) => [verdict.id, verdict.checker, verdict.expect, verdict.ok ? 'pass' : 'fail'])
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * The **explicit test files** of the third task — the file list which
 * the checker names.
 *
 * @returns {readonly string[]} the test files
 */
export function repairTestFiles() {
  return testFilesOf('r27-s3-small-repair');
}
