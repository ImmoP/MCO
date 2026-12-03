#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 14 — der **Live-Einstieg** der vierzehnten Freigabe.
 *
 * ## Warum ein eigener Einstieg
 *
 * Der Live-Lauf des R15-Harness ist ein **Werkzeug**: seine Grenzen
 * kommen aus der Kommandozeile. Die vierzehnte Freigabe ist eine
 * **Freigabe**: sie nennt genau ein Paar, genau eine Identität, genau
 * ein Budget und genau ein Ledger. Diese Bindung darf nicht dem
 * Aufrufer überlassen bleiben — ein Aufruf mit einer fremden Freigabe,
 * einem fremden Ledger oder einem wiederaufgenommenen Arm wäre eine
 * andere Messung, und die Artefakte sähen gleich aus.
 *
 * Der Einstieg verdrahtet deshalb:
 *
 * | Größe | Wert |
 * |---|---|
 * | Freigabe und Experiment | `e3-2026-11-17-autonomous-live-replication-ab-2` |
 * | Ledger | `artifacts/tk14-e3-14/egress-ledger` |
 * | Artefakt | `artifacts/tk14-e3-14/controlled-run.json` |
 * | Aufgabe | R14 Task A (`tk14-r14-a-log-diagnosis`) |
 * | Route und Modell | die gepinnte Subscription-Route |
 * | Budget | **12** je Arm, **24** für das Experiment |
 * | Paare | **genau ein** — kein Wiederholen, kein `--resume` |
 *
 * ## Der Isolationsnachweis
 *
 * Der Lauf startet **nur** mit dem Preflight-Artefakt **dieser**
 * Freigabe: es muss grün sein und die Identität dieser Freigabe
 * tragen. Der Gate des Live-Laufs prüft daraus den Nachweis der
 * isolierten Behandlung. Ein Artefakt einer früheren Freigabe wird
 * abgewiesen.
 *
 * ## Was der Einstieg nie tut
 *
 * - Er fährt **kein** Paar ohne grünen Preflight.
 * - Er fährt **keinen** zweiten Arm allein (`--resume` ist verboten).
 * - Er öffnet **keinen** zweiten Request-Budget: das Ledger der
 *   Freigabe weist jede andere Identität ab.
 *
 * Usage:
 *   node scripts/tk14-e3-14-live.mjs --omp <absolute path to the qualified omp>
 */

import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_LIVE_ENDPOINT,
  R15_LIVE_MODEL,
  R15_LIVE_TASK,
  R15_RUN_CODES,
  runLiveRun,
} from './tk14-r15-controlled-run.mjs';
import {
  E3_14_APPROVAL,
  E3_14_ARM_LIMITS,
  E3_14_EXPERIMENT,
  E3_14_EXPERIMENT_LIMIT,
  E3_14_LEDGER,
} from './tk14-e3-14-preflight.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/** The **preflight artifact** of this release. */
export const E3_14_PREFLIGHT = path.resolve(
  SRC_DIR, '../artifacts/tk14-e3-14/preflight.json',
);

/** The **artifact** of the live pair. */
export const E3_14_ARTIFACT = path.resolve(
  SRC_DIR, '../artifacts/tk14-e3-14/controlled-run.json',
);

/**
 * The **codes** of the live entry.
 */
export const E3_14_LIVE_CODES = Object.freeze({
  PREFLIGHT_MISSING: 'MCO_E3_14_LIVE_PREFLIGHT_MISSING',
  PREFLIGHT_NOT_GREEN: 'MCO_E3_14_LIVE_PREFLIGHT_NOT_GREEN',
  FOREIGN_PREFLIGHT: 'MCO_E3_14_LIVE_FOREIGN_PREFLIGHT',
  RESUME_FORBIDDEN: 'MCO_E3_14_LIVE_RESUME_FORBIDDEN',
});

/**
 * Reads the preflight artifact of this release and checks that it
 * belongs to **this** release.
 *
 * @param {string} [artifactPath] the path of the artifact
 * @returns {Promise<{ ok: boolean, code: string|null, preflight: object|null, detail: object }>}
 *   the verdict
 */
export async function preflightVerdict(artifactPath = E3_14_PREFLIGHT) {
  /** @type {object|null} */
  let preflight = null;
  try {
    preflight = JSON.parse(await readFile(artifactPath, 'utf8'));
  } catch {
    return {
      ok: false,
      code: E3_14_LIVE_CODES.PREFLIGHT_MISSING,
      preflight: null,
      detail: { artifactPath, reason: 'the preflight artifact of this release cannot be read' },
    };
  }
  const release = preflight?.release ?? {};
  const detail = {
    artifactPath,
    ok: preflight?.ok === true,
    experimentId: release.experimentId ?? null,
    approval: release.approval ?? null,
    ledger: release.ledger ?? null,
    expectedExperimentId: E3_14_EXPERIMENT,
    expectedApproval: E3_14_APPROVAL,
    expectedLedger: E3_14_LEDGER,
  };
  if (preflight?.ok !== true) {
    return {
      ok: false,
      code: E3_14_LIVE_CODES.PREFLIGHT_NOT_GREEN,
      preflight,
      detail: { ...detail, reason: 'the preflight of this release is not green' },
    };
  }
  if (release.experimentId !== E3_14_EXPERIMENT
      || release.approval !== E3_14_APPROVAL
      || path.resolve(release.ledger ?? '') !== path.resolve(E3_14_LEDGER)) {
    return {
      ok: false,
      code: E3_14_LIVE_CODES.FOREIGN_PREFLIGHT,
      preflight,
      detail: { ...detail, reason: 'the preflight belongs to another release' },
    };
  }
  return { ok: true, code: null, preflight, detail };
}

/**
 * The **isolation proof** the start gate of the live run consumes.
 *
 * The gate of the live run reads the two arms and the negative test of
 * the preflight. They are taken from the artifact of **this** release,
 * so the proof and the run carry one identity.
 *
 * @param {object} preflight the preflight artifact
 * @returns {object} the proof
 */
export function isolationProofOf(preflight) {
  return {
    ok: preflight?.ok === true,
    ompSha256: preflight?.host?.sha256 ?? null,
    ompVersion: preflight?.host?.version ?? null,
    arms: {
      bypass: preflight?.isolation?.bypass ?? null,
      mco: preflight?.isolation?.mco ?? null,
    },
    negative: preflight?.negative === undefined ? null : {
      detected: preflight.negative.detected ?? null,
      refused: preflight.negative.refused ?? null,
      refusalCode: preflight.negative.refusalCode ?? null,
      externalRequests: preflight.negative.externalRequests ?? null,
    },
  };
}

/**
 * Runs the **live pair** of the fourteenth release.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string} [options.preflightPath] the artifact of the preflight
 * @param {boolean} [options.resume] whether a resumed pair is requested
 * @returns {Promise<object>} the report of the run
 */
export async function runE3_14Live({
  ompExe, preflightPath = E3_14_PREFLIGHT, resume = false,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: R15_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'the live run of this release needs the absolute path of the qualified host',
    };
  }
  // **Exactly one pair.** A resumed run would measure a second arm
  // against the artifact of an earlier run — a different measurement.
  if (resume === true) {
    return {
      ok: false,
      code: E3_14_LIVE_CODES.RESUME_FORBIDDEN,
      note: 'this release covers exactly one pair: a resumed arm is not part of it',
    };
  }
  const verdict = await preflightVerdict(preflightPath);
  if (verdict.ok !== true) {
    return {
      ok: false,
      code: verdict.code,
      detail: verdict.detail,
      note: 'the live run is refused before the first external request: the preflight of this release is not green',
    };
  }
  const report = await runLiveRun({
    ompExe,
    taskId: R15_LIVE_TASK,
    endpoint: R15_LIVE_ENDPOINT,
    model: R15_LIVE_MODEL,
    ledgerDir: E3_14_LEDGER,
    maxRequests: E3_14_EXPERIMENT_LIMIT,
    armLimits: E3_14_ARM_LIMITS,
    experimentId: E3_14_EXPERIMENT,
    approval: E3_14_APPROVAL,
    resume: false,
    isolation: isolationProofOf(verdict.preflight),
  });
  return { ...report, release: E3_14_APPROVAL, experimentId: E3_14_EXPERIMENT };
}

/**
 * The **CLI** of the live entry.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report of the run
 */
export async function runCli(argv = []) {
  const index = argv.indexOf('--omp');
  const ompExe = index === -1 ? null : (argv[index + 1] ?? null);
  if (ompExe === null) {
    return {
      ok: false,
      code: R15_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-e3-14-live.mjs --omp <absolute path to the qualified omp>',
    };
  }
  const report = await runE3_14Live({
    ompExe,
    resume: argv.includes('--resume'),
  });
  await mkdir(path.dirname(E3_14_ARTIFACT), { recursive: true });
  await writeFile(E3_14_ARTIFACT, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    failures: report.failures ?? [],
    stopped: report.pair?.stopped ?? null,
    budget: report.budget ?? null,
    accounting: report.accounting ?? null,
    note: report.note ?? null,
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
