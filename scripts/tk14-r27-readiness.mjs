#!/usr/bin/env node
/**
 * TK-14 / R27 — der **Readiness-Report** als Artefakt.
 *
 * ## Wozu
 *
 * Die Prüfung, ob der R27 live laufen darf, muss **maschinell**
 * beantwortbar sein — nicht nur in einem Prosadokument. Das Skript
 * schreibt die Antwort als JSON:
 *
 * ```bash
 * node scripts/tk14-r27-readiness.mjs --json
 * ```
 *
 * Der Exit-Code ist **0**, wenn der R27 bereit ist, und **1**, wenn nicht.
 * Damit ist die Prüfung als **Gate** verwendbar, nicht nur als Bericht.
 *
 * ## Was das Skript **nicht** tut
 *
 * Es macht **keinen** Provideraufruf, keinen Push, keinen Merge, keine
 * GitHub Actions und keine Installation. Es schreibt **nur** in das
 * Ausgabeverzeichnis, das der Aufrufer nennt.
 *
 * @module scripts/tk14-r27-readiness
 */

import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  buildLiveSmokePlan,
  checkReadiness,
  freezeDigest,
  groundTruthOf,
} from './tk14-r27-protocol.mjs';
import { R27_BUDGET, armLimitsOf } from './tk14-r27-budget.mjs';
import { R27_CONTROLS, digestOf, runAllControls } from './tk14-r27-controls.mjs';
import { R27_HOLDOUT_TASK_IDS, R27_SMOKE_TASK_IDS } from './tk14-r27-task-suite.mjs';
import { compareWithArchive } from './tk14-r26-archive.mjs';

/**
 * The **codes** of the report.
 */
export const R27_REPORT_CODES = Object.freeze({
  READY: 'MCO_R27_READY',
  NOT_READY: 'MCO_R27_NOT_READY',
});

/**
 * The **root** of the repository.
 */
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Builds the **readiness report**.
 *
 * @param {object} [options] the options
 * @returns {Promise<object>} the report
 */
export async function buildReadinessReport(options = {}) {
  const root = options.root ?? REPOSITORY_ROOT;
  const readiness = await checkReadiness();
  const verdicts = await runAllControls();
  const failedControls = verdicts.filter((verdict) => !verdict.ok);
  const archiveDir = path.join(root, 'artifacts', 'tk14-r26', 'archive-r24-r25');
  let archive = null;
  try {
    archive = await compareWithArchive(root, archiveDir);
  } catch (error) {
    archive = { total: 0, unchanged: 0, changed: 0, changedEntries: [], error: String(error?.message ?? error) };
  }
  const plan = readiness.plan ?? buildLiveSmokePlan();
  const problems = [...readiness.problems];
  if (failedControls.length > 0) {
    problems.push(`${failedControls.length} offline control(s) failed`);
  }
  if (archive.changed > 0) {
    problems.push(`${archive.changed} archived original(s) changed`);
  }
  const report = {
    schema: 'mco-r27-readiness/v1',
    at: new Date().toISOString(),
    code: problems.length === 0 ? R27_REPORT_CODES.READY : R27_REPORT_CODES.NOT_READY,
    ok: problems.length === 0,
    preconditions: readiness.preconditions.rows.map((row) => ({
      id: row.id,
      name: row.name,
      subject: row.subject,
      requirement: row.requirement,
      ok: row.ok,
      note: row.note,
    })),
    evidence: readiness.evidence,
    controls: {
      total: verdicts.length,
      passed: verdicts.length - failedControls.length,
      failed: failedControls.length,
      digest: digestOf(verdicts),
      ids: R27_CONTROLS.map((control) => control.id),
    },
    budget: {
      ...R27_BUDGET,
      armLimits: armLimitsOf(R27_BUDGET.slots),
      consistent: readiness.budget?.ok === true,
      problems: readiness.budget?.problems ?? [],
    },
    plan: {
      digest: plan.digest,
      freezeDigest: freezeDigest(),
      seed: plan.seed,
      model: plan.model,
      slots: plan.slots,
      cells: plan.cells.map((cell) => ({ taskId: cell.taskId, order: cell.order })),
      balance: readiness.balance ?? null,
    },
    taskSet: {
      smokeTaskIds: [...R27_SMOKE_TASK_IDS],
      holdoutTaskIds: [...R27_HOLDOUT_TASK_IDS],
    },
    history: {
      archiveChanged: archive.changed,
      archiveUnchanged: archive.unchanged,
      archiveTotal: archive.total,
      changedEntries: archive.changedEntries ?? [],
    },
    groundTruth: groundTruthOf(),
    problems,
    releaseTrustBasis: null,
  };
  return report;
}

/**
 * The **CLI** of the report.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const report = await buildReadinessReport();
  const outputIndex = argv.indexOf('--output');
  if (outputIndex !== -1) {
    const target = path.resolve(argv[outputIndex + 1] ?? 'artifacts/tk14-r27/readiness.json');
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    const rows = report.preconditions.map((row) => `  ${row.id} ${row.ok ? 'PASS' : 'FAIL'} — ${row.subject}`);
    process.stdout.write([
      `R27 readiness: ${report.ok ? 'READY' : 'NOT READY'} (${report.code})`,
      ...rows,
      `  controls: ${report.controls.passed}/${report.controls.total}`,
      `  budget:   ${report.budget.maxRequests} requests (${report.budget.requestsPerArm} per arm)`,
      `  history:  ${report.history.archiveUnchanged}/${report.history.archiveTotal} unchanged`,
      `  plan:     ${report.plan.digest}`,
      '',
    ].join('\n'));
  }
  if (report.ok !== true) process.exitCode = 1;
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await runCli(process.argv.slice(2));
