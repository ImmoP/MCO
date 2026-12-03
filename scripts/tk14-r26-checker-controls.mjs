#!/usr/bin/env node
/**
 * TK-14 / R26 — die **unabhängigen Kontrollen** der Qualitätsprüfer.
 *
 * ## Was dieses Modul prüft — und warum es getrennt ist
 *
 * Der R25 hat fünf Prüfer benutzt (`tests-pass`, `no-new-errors`,
 * `defect-fixed`, `location-found`, `outlier-found`) und die Regressions-
 * tests des R25 prüfen die Prüfer **teilweise**: ein richtiger Schlüssel
 * besteht, ein leerer Schlüssel fällt durch. Was **fehlt**, ist der
 * Nachweis, dass ein **falscher** Schlüssel **nicht** durchrutscht — also
 * die *negative* Kontrolle. Eine Prüfung, die nur positive Fälle prüft,
 * beweist nicht, dass sie unterscheidet.
 *
 * Dieses Modul liefert **synthetische**, **deterministische** Beispiele:
 *
 * | Prüfer | Positivkontrolle | Negativkontrolle |
 * |---|---|---|
 * | `location-found` | der echte Ort | der richtige Ort mit falscher Zeile; die richtige Zeile ohne Datei; eine andere Datei mit derselben Zeile |
 * | `outlier-found` | der echte Ausreißer mit seiner Rate | der echte Ausreißer mit falscher Rate; die richtige Rate an einem anderen Dienst; ein Nicht-Ausreißer |
 * | `tests-pass` | eine reparierte, grüne Suite | eine unveränderte, rote Suite |
 * | `no-new-errors` | eine grüne Suite | eine Suite mit **zusätzlichen** Fehlern |
 * | `defect-fixed` | eine geänderte Quelle | eine unveränderte Quelle |
 *
 * ## Die Regel gegen die Anpassung an das Ergebnis
 *
 * Die Kontrollen sind **unabhängig** von der R25-Auswertung gebaut: sie
 * benutzen **keine** Kennzahlen, keine Arme und keine Paare des Smoke-
 * Laufs. Sie benutzen nur den Schlüssel der Suite und **erfundene**
 * Werte. Eine Änderung an einem Prüfer, die diese Kontrollen bricht,
 * ist eine **Regression** — nicht eine Verbesserung.
 *
 * @module scripts/tk14-r26-checker-controls
 */

import { createHash } from 'node:crypto';
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R25_BUILD_LOG_FAILURES,
  R25_TABLE_OUTLIERS,
  filesOf,
} from './tk14-r25-task-suite.mjs';
import {
  checkBuildLogQuality,
  checkTableQuality,
  checkRepairQuality,
} from './tk14-r25-task-checkers.mjs';

/**
 * The **codes** of the control suite.
 */
export const R26_CONTROL_CODES = Object.freeze({
  NOT_SOLVED: 'MCO_R26_CONTROL_NOT_SOLVED',
  WRONGLY_SOLVED: 'MCO_R26_CONTROL_WRONGLY_SOLVED',
  WRONG_STATUS: 'MCO_R26_CONTROL_WRONG_STATUS',
});

/**
 * The **synthetic** examples of every control.
 *
 * The examples are **constructed**, not recorded: no arm, no pair and no
 * figure of the R25 smoke test enters this file. A control that used a
 * recorded answer would test the *run*, not the *checker*.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R26_CONTROLS = Object.freeze([
  // ---- `location-found` -------------------------------------------------
  Object.freeze({
    id: 'location-found: the real location is found',
    checker: 'location-found',
    taskId: 'r25-s1-build-log',
    expect: 'solved',
    answer: () => R25_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file}:${failure.line} — ${failure.message}`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'location-found: the right file with the wrong line is not found',
    checker: 'location-found',
    taskId: 'r25-s1-build-log',
    expect: 'unsolved',
    answer: () => R25_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file}:${failure.line + 7} — ${failure.message}`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'location-found: the right line without the file names no location',
    checker: 'location-found',
    taskId: 'r25-s1-build-log',
    expect: 'unsolved',
    answer: () => R25_BUILD_LOG_FAILURES
      .map((failure) => `line ${failure.line} — ${failure.message}`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'location-found: a different file with the same line is not the location',
    checker: 'location-found',
    taskId: 'r25-s1-build-log',
    expect: 'unsolved',
    answer: () => R25_BUILD_LOG_FAILURES
      .map((failure) => `src/other/place.ts:${failure.line} — ${failure.message}`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'location-found: a wrong file with a wrong line is not the location',
    checker: 'location-found',
    taskId: 'r25-s1-build-log',
    expect: 'unsolved',
    answer: () => R25_BUILD_LOG_FAILURES
      .map((failure) => `${failure.file.replace(/\.ts$/, '/index.ts')}:${failure.line + 7} — ${failure.message}`)
      .join('\n'),
  }),

  // ---- `outlier-found` --------------------------------------------------
  Object.freeze({
    id: 'outlier-found: the real outlier with its rate is found',
    checker: 'outlier-found',
    taskId: 'r25-s2-padded-table',
    expect: 'solved',
    answer: () => R25_TABLE_OUTLIERS
      .map((row) => `${row.name} — ${row.rate.toFixed(4)} %`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'outlier-found: the rate is compared numerically, not textually',
    checker: 'outlier-found',
    taskId: 'r25-s2-padded-table',
    expect: 'solved',
    answer: () => R25_TABLE_OUTLIERS
      .map((row) => `${row.name} — ${row.rate.toFixed(2)} %`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'outlier-found: the right service with the wrong rate is not found',
    checker: 'outlier-found',
    taskId: 'r25-s2-padded-table',
    expect: 'unsolved',
    answer: () => R25_TABLE_OUTLIERS
      .map((row) => `${row.name} — 9.99 %`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'outlier-found: the right rate on a different service is not found',
    checker: 'outlier-found',
    taskId: 'r25-s2-padded-table',
    expect: 'unsolved',
    answer: () => R25_TABLE_OUTLIERS
      .map((row) => `svc-999 — ${row.rate.toFixed(4)} %`)
      .join('\n'),
  }),
  Object.freeze({
    id: 'outlier-found: a service below the threshold is not an outlier',
    checker: 'outlier-found',
    taskId: 'r25-s2-padded-table',
    expect: 'unsolved',
    answer: () => 'svc-001 — 1.0000 %',
  }),

  // ---- `tests-pass`, `no-new-errors`, `defect-fixed` --------------------
  Object.freeze({
    id: 'tests-pass: a repaired workspace with a green suite passes',
    checker: 'tests-pass',
    taskId: 'r25-s3-small-repair',
    expect: 'solved',
    workspace: 'repaired',
  }),
  Object.freeze({
    id: 'tests-pass: an unrepaired workspace with a red suite fails',
    checker: 'tests-pass',
    taskId: 'r25-s3-small-repair',
    expect: 'unsolved',
    workspace: 'unrepaired',
  }),
  Object.freeze({
    id: 'no-new-errors: a green suite adds no new error',
    checker: 'no-new-errors',
    taskId: 'r25-s3-small-repair',
    expect: 'solved',
    workspace: 'repaired',
  }),
  Object.freeze({
    id: 'no-new-errors: a suite with an additional failing test is not clean',
    checker: 'no-new-errors',
    taskId: 'r25-s3-small-repair',
    expect: 'unsolved',
    workspace: 'repaired-with-extra-failure',
  }),
  Object.freeze({
    id: 'defect-fixed: a changed source file is a repair',
    checker: 'defect-fixed',
    taskId: 'r25-s3-small-repair',
    expect: 'solved',
    workspace: 'repaired',
  }),
  Object.freeze({
    id: 'defect-fixed: an unchanged source file is not a repair',
    checker: 'defect-fixed',
    taskId: 'r25-s3-small-repair',
    expect: 'unsolved',
    workspace: 'unrepaired',
  }),
  Object.freeze({
    id: 'defect-fixed: a green suite without a source change is not a repair',
    checker: 'defect-fixed',
    taskId: 'r25-s3-small-repair',
    expect: 'unsolved',
    workspace: 'green-without-change',
  }),
]);

/**
 * The **repair** which turns the red suite of the third task green.
 *
 * It is the standard idiom for the floating-point rounding. The control
 * suite uses it as a **fixture**, not as a claim about the agent.
 */
const REPAIR = 'return Math.round((value + Number.EPSILON) * 100) / 100;';
const ORIGINAL = 'return Math.round(value * 100) / 100;';

/**
 * Writes a **workspace** of the third task in one of four states.
 *
 * | Zustand | Quelle | Suite |
 * |---|---|---|
 * | `unrepaired` | unverändert | rot |
 * | `repaired` | repariert | grün |
 * | `repaired-with-extra-failure` | repariert, **zusätzlicher** Test | rot |
 * | `green-without-change` | unverändert, Test entfernt | grün, Quelle unverändert |
 *
 * @param {string} root the root directory
 * @param {'unrepaired'|'repaired'|'repaired-with-extra-failure'|'green-without-change'} state the state
 * @returns {Promise<string>} the workspace directory
 */
export async function writeRepairWorkspace(root, state) {
  const files = filesOf('r25-s3-small-repair');
  const workspace = path.join(root, `workspace-${state}`);
  await mkdir(path.join(workspace, 'src'), { recursive: true });
  await mkdir(path.join(workspace, 'test'), { recursive: true });
  let source = files['src/format.js'];
  let test = files['test/format.test.js'];
  if (state === 'repaired' || state === 'repaired-with-extra-failure') {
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
    if (control.taskId === 'r25-s1-build-log') {
      quality = await checkBuildLogQuality(control.answer());
    } else if (control.taskId === 'r25-s2-padded-table') {
      quality = await checkTableQuality(control.answer());
    } else {
      const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-control-'));
      try {
        const workspace = await writeRepairWorkspace(root, control.workspace);
        quality = await checkRepairQuality(workspace);
      } finally {
        await rm(root, { recursive: true, force: true });
      }
    }
    const failed = (quality.checks ?? []).filter((check) => !check.ok);
    const checkOk = (quality.checks ?? []).some((check) => check.id === control.checker);
    if (control.expect === 'solved') {
      return {
        id: control.id,
        checker: control.checker,
        status: quality.status,
        checkOk,
        expected: control.expect,
        ok: quality.status === 'solved' && failed.length === 0,
        note: quality.reason,
      };
    }
    return {
      id: control.id,
      checker: control.checker,
      status: quality.status,
      checkOk,
      expected: control.expect,
      ok: quality.status === 'unsolved' && failed.length > 0,
      note: quality.reason,
    };
  } catch (error) {
    return {
      id: control.id,
      checker: control.checker,
      status: 'threw',
      checkOk: false,
      expected: control.expect,
      ok: false,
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
  for (const control of R26_CONTROLS) {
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
    .map((verdict) => [verdict.id, verdict.checker, verdict.expected, verdict.ok ? 'pass' : 'fail'])
    .sort((left, right) => (left[0] < right[0] ? -1 : left[0] > right[0] ? 1 : 0));
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
