#!/usr/bin/env node
/**
 * TK-14 / R27-QF1 — offline readiness proof for the corrected table checker.
 *
 * No provider, network, restart, release or repository mutation is involved.
 * The historical run is read-only; the new verdict is written to a separate
 * artifact and never replaces the original quality or stop decision.
 *
 * @module scripts/tk14-r27-qf1-readiness
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { compareWithArchive } from './tk14-r26-archive.mjs';
import { R27_CHECKER_VERSION, checkTableQuality } from './tk14-r27-task-checkers.mjs';
import { R27_TABLE_OUTLIERS, filesOf, taskOf } from './tk14-r27-task-suite.mjs';

export const R27_QF1_READINESS_SCHEMA = 'mco-r27-qf1-readiness/v1';
export const R27_QF1_ORIGINAL_ANSWER_SHA256 = '4620f4e0ee39cb4b66528671208cbd6badf26b095c9b45746b1d5337808c2e5b';

const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DEFAULT_ORIGINAL_RUN = '/work/mco-R27-results/smoke.json';
export const R27_QF1_CHECKER_SHA256 = '94ee3da419da8a8f5784f9e2e5c216e71769f0a8685a6cb2d2dcaf5c3866c489';
const FIXTURE_PATH = path.join(REPOSITORY_ROOT, 'fixtures', 'tk14-r27-qf1-original-answer.txt');

function sha256(value) {
  return createHash('sha256').update(value).digest('hex');
}
const CHECKER_PATH = path.join(REPOSITORY_ROOT, 'scripts', 'tk14-r27-task-checkers.mjs');

function tableOutliersFromFixture() {
  return filesOf('r27-s2-padded-table')['metrics.txt']
    .trim()
    .split(/\r?\n/)
    .slice(1)
    .map((line) => {
      const [name, requests, errors, rate] = line.trim().split(/\s+/);
      return { name, requests: Number(requests), errors: Number(errors), rate: Number(rate) };
    })
    .filter((row) => row.rate > 2);
}

function sameOutliers(derived, key) {
  return derived.length === key.length && derived.every((row, index) => (
    row.name === key[index].name && Math.abs(row.rate - key[index].rate) <= 0.00005
  ));
}

export async function buildQf1ReadinessReport(options = {}) {
  const root = options.root ?? REPOSITORY_ROOT;
  const originalRunPath = options.originalRunPath ?? DEFAULT_ORIGINAL_RUN;
  const fixture = await readFile(FIXTURE_PATH, 'utf8');
  const originalRun = JSON.parse(await readFile(originalRunPath, 'utf8'));
  const originalArm = originalRun.pairs.find((pair) => pair.taskId === 'r27-s2-padded-table')?.arms?.A;
  const originalAnswer = originalArm?.record?.answer ?? null;
  const corrected = await checkTableQuality(originalAnswer);
  const task = taskOf('r27-s2-padded-table');
  const derivedOutliers = tableOutliersFromFixture();
  const checkerSha256 = sha256(await readFile(CHECKER_PATH));
  const archive = await compareWithArchive(root, path.join(root, 'artifacts', 'tk14-r26', 'archive-r24-r25'));

  const checks = [
    {
      id: 'frozen-task-allows-rate-without-percent-sign',
      ok: task.prompt.includes('`name — rate`') && !task.prompt.includes('`name — rate%`'),
    },
    {
      id: 'original-answer-is-unchanged',
      ok: typeof originalAnswer === 'string'
        && originalAnswer === fixture
        && sha256(originalAnswer) === R27_QF1_ORIGINAL_ANSWER_SHA256,
    },
    {
      id: 'historical-verdict-is-preserved',
      ok: originalArm?.quality?.taskStatus === 'unsolved'
        && originalRun.stopped?.code === 'MCO_R27_PILOT_QUALITY_FAILED',
    },
    {
      id: 'corrected-checker-source-is-frozen',
      ok: checkerSha256 === R27_QF1_CHECKER_SHA256,
    },
    {
      id: 'corrected-checker-solves-original-answer',
      ok: corrected.status === 'solved' && corrected.checks.every((check) => check.ok),
    },
    {
      id: 'ground-truth-matches-table',
      ok: sameOutliers(derivedOutliers, R27_TABLE_OUTLIERS),
    },
    {
      id: 'historical-archive-is-unchanged',
      ok: archive.total === 19 && archive.changed === 0,
    },
  ];

  return {
    schema: R27_QF1_READINESS_SCHEMA,
    at: new Date().toISOString(),
    ok: checks.every((check) => check.ok),
    checkerVersion: R27_CHECKER_VERSION,
    checkerSha256,
    original: {
      path: originalRunPath,
      answerSha256: typeof originalAnswer === 'string' ? sha256(originalAnswer) : null,
      quality: originalArm?.quality?.taskStatus ?? null,
      reason: originalArm?.quality?.reason ?? null,
      stopCode: originalRun.stopped?.code ?? null,
    },
    corrected: {
      quality: corrected.status,
      reason: corrected.reason,
      checks: corrected.checks,
    },
    groundTruth: {
      derived: derivedOutliers,
      key: R27_TABLE_OUTLIERS.map(({ name, rate }) => ({ name, rate })),
    },
    history: {
      archiveTotal: archive.total,
      archiveUnchanged: archive.unchanged,
      archiveChanged: archive.changed,
      changedEntries: archive.changedEntries,
    },
    checks,
    releaseTrustBasis: null,
  };
}

export async function runCli(argv = []) {
  const originalIndex = argv.indexOf('--original');
  const outputIndex = argv.indexOf('--output');
  const report = await buildQf1ReadinessReport({
    originalRunPath: originalIndex === -1 ? DEFAULT_ORIGINAL_RUN : path.resolve(argv[originalIndex + 1]),
  });
  if (outputIndex !== -1) {
    const target = path.resolve(argv[outputIndex + 1]);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write([
      `R27-QF1 readiness: ${report.ok ? 'READY' : 'NOT READY'}`,
      `  checker: ${report.checkerVersion}`,
      `  old:     ${report.original.quality} (${report.original.stopCode})`,
      `  new:     ${report.corrected.quality}`,
      `  history: ${report.history.archiveUnchanged}/${report.history.archiveTotal} unchanged`,
      '',
    ].join('\n'));
  }
  if (!report.ok) process.exitCode = 1;
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await runCli(process.argv.slice(2));
