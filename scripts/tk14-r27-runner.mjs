#!/usr/bin/env node
/**
 * TK-14 / R27 — der **Läufer** des Live-Smoke-Tests.
 *
 * ## Was der R27 gegen den R25-Läufer **ändert**
 *
 * | # | Befund | Korrektur |
 * |---|---|---|
 * | **B1** | der R25-Läufer las seine Arm-Limits aus `R25_REQUESTS_PER_ARM` (**24**) und sein Gesamtbudget aus `R25_EXPERIMENT_LIMIT` (**2880**) — **andere Zahlen** als die, die der E3-Antrag für den Pilot freigab (**20** / **120**) | beide Zahlen kommen jetzt aus **einem** Modul (`tk14-r27-budget.mjs`), und die Konsistenz wird **vor** dem ersten Request geprüft |
 * | **B2** | die Aufgaben-Suite war die **R25**-Suite — mit den drei bekannten Defekten | die Suite ist die **R27**-Fassung; die Korrekturen V1–V3 sind **eingebaut** |
 * | **B3** | der Pilot konnte mit den falschen Zahlen **starten** | der Lauf verweigert ohne die **E3-Freigabe** und ohne erfüllte Vorbedingungen |
 *
 * ## Die Recovery — **kein stilles Wiederholen**
 *
 * Der Läufer benutzt die **durable** Zustandsverwaltung des R25
 * (`scripts/tk14-r25-recovery.mjs`): ein Arm, der beim Absturz **unterbrochen**
 * war, wird **nie** automatisch erneut an den Provider geschickt — der
 * Provider weiß, ob er den abgeschnittenen Request in Rechnung gestellt
 * hat, **wir** nicht. Ein stilles Wiederholen wäre eine **doppelte
 * Ausgabe**.
 *
 * @module scripts/tk14-r27-runner
 */

import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_LIVE_ENDPOINT,
  armViewOf,
  liveArmSuccess,
} from './tk14-r15-controlled-run.mjs';
import {
  PILOT_ARMS,
  PILOT_PROVIDER_KEY_VARIABLE,
  checkTailscaleRoute,
  httpExceptionFor,
  tailscaleProbe,
} from './real-model-pilot.mjs';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';
import { reasoningCapabilityOf } from './tk14-model-capability.mjs';
import { wireModelOf } from './tk14-controlled-context-replay.mjs';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import { armIdOf, runArm } from './tk14-r24-pilot.mjs';
import { atomicWriteJson, openRecoveryStore } from './tk14-r25-recovery.mjs';

import {
  R27_BUDGET,
  R27_REQUESTS_PER_ARM,
  armLimitsOf,
  checkBudgetConsistency,
} from './tk14-r27-budget.mjs';
import { R27_TASKS, filesOf } from './tk14-r27-task-suite.mjs';
import { checkTaskQuality } from './tk14-r27-task-checkers.mjs';
import {
  R27_MODEL,
  checkReadiness,
  stopRuleOf,
} from './tk14-r27-protocol.mjs';

/**
 * The **identity** of the R27 live smoke test.
 */
export const R27_EXPERIMENT_ID = 'e3-2026-11-18-r27-live-smoke-test';

/**
 * The **approval** which the R27 expects. The run is refused without it.
 */
export const R27_APPROVAL = 'e3-2026-11-18-r27-live-smoke-test';

/**
 * The **codes** of the runner.
 */
export const R27_RUN_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R27_RUN_OMP_EXE_REQUIRED',
  OMP_NOT_QUALIFIED: 'MCO_R27_RUN_OMP_NOT_QUALIFIED',
  ENDPOINT_NOT_ALLOWED: 'MCO_R27_RUN_ENDPOINT_NOT_ALLOWED',
  TAILSCALE_UNVERIFIED: 'MCO_R27_RUN_TAILSCALE_UNVERIFIED',
  API_KEY_MISSING: 'MCO_R27_RUN_API_KEY_MISSING',
  APPROVAL_MISSING: 'MCO_R27_RUN_APPROVAL_MISSING',
  MODEL_MISMATCH: 'MCO_R27_RUN_MODEL_MISMATCH',
  READINESS_FAILED: 'MCO_R27_RUN_READINESS_FAILED',
  BUDGET_INCONSISTENT: 'MCO_R27_RUN_BUDGET_INCONSISTENT',
  LEDGER_MISMATCH: 'MCO_R27_RUN_LEDGER_MISMATCH',
  LEDGER_ALREADY_SPENT: 'MCO_R27_RUN_LEDGER_ALREADY_SPENT',
  WORKSPACE_INSIDE_REPOSITORY: 'MCO_R27_RUN_WORKSPACE_INSIDE_REPOSITORY',
  STATE_INSIDE_WORKSPACE: 'MCO_R27_RUN_STATE_INSIDE_WORKSPACE',
  DURABLE_PATH_REQUIRED: 'MCO_R27_RUN_DURABLE_PATH_REQUIRED',
});

/**
 * The **root** of the repository.
 */
const REPOSITORY_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * Whether a directory lies **inside** the repository.
 *
 * ## Warum das eine Grenze ist
 *
 * Die **Aufgaben-Workspaces** enthalten Dateien, die wie Tests heißen:
 * `test/format.test.js`. Ein Workspace **innerhalb** des Repositorys
 * lässt die **Discovery** des Test-Runners die Fixture als Test des
 * Repositorys laufen — der Befund **H4** des R24, und dieselbe Ursache
 * wie **V1**.
 *
 * @param {string} directory the directory
 * @returns {boolean} whether it lies inside the repository
 */
export function isInsideRepository(directory) {
  const resolved = path.resolve(directory);
  const relative = path.relative(REPOSITORY_ROOT, resolved);
  return relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
}

/**
 * Whether `candidate` is the same directory as, or is below, `parent`.
 *
 * @param {string} candidate the candidate path
 * @param {string} parent the parent path
 * @returns {boolean} whether the candidate is inside the parent
 */
function isInside(candidate, parent) {
  const relative = path.relative(path.resolve(parent), path.resolve(candidate));
  return relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative));
}

/**
 * Validates the physical separation of ephemeral workspaces and durable
 * study state.
 *
 * @param {object} options the paths of one study
 * @returns {object} the resolved paths or a refusal
 */
export function validateStudyPaths({ workspaceRoot, stateDir, ledgerDir, outputPath }) {
  const entries = { workspaceRoot, stateDir, ledgerDir, outputPath };
  for (const [name, value] of Object.entries(entries)) {
    if (typeof value !== 'string' || value.length === 0) {
      return {
        ok: false,
        code: R27_RUN_CODES.DURABLE_PATH_REQUIRED,
        note: `${name} must be an explicit path`,
      };
    }
  }
  const resolved = Object.fromEntries(
    Object.entries(entries).map(([name, value]) => [name, path.resolve(value)]),
  );
  if (isInsideRepository(resolved.workspaceRoot)) {
    return {
      ok: false,
      code: R27_RUN_CODES.WORKSPACE_INSIDE_REPOSITORY,
      root: resolved.workspaceRoot,
      note: 'task workspaces must live outside the repository',
    };
  }
  for (const durable of ['stateDir', 'ledgerDir', 'outputPath']) {
    if (isInside(resolved[durable], resolved.workspaceRoot)) {
      return {
        ok: false,
        code: R27_RUN_CODES.STATE_INSIDE_WORKSPACE,
        path: resolved[durable],
        note: `${durable} must survive independently of the task workspaces`,
      };
    }
  }
  return { ok: true, code: null, ...resolved };
}

/**
 * The **R27 suite**: the accessors the harness needs from the R27 tasks.
 */
export const R27_SUITE = Object.freeze({
  paletteOf: (taskId) => {
    const task = R27_TASKS.find((entry) => entry.taskId === taskId);
    const base = task?.toolPalette ?? 'bash';
    return base.includes('mco_restore_original') ? base : `${base},mco_restore_original`;
  },
  limitsOf: (taskId) => {
    const task = R27_TASKS.find((entry) => entry.taskId === taskId);
    if (task === undefined) throw new TypeError(`MCO_R27_TASK_UNKNOWN: ${String(taskId)}`);
    return task.limits;
  },
  promptOf: (taskId) => {
    const task = R27_TASKS.find((entry) => entry.taskId === taskId);
    if (task === undefined) throw new TypeError(`MCO_R27_TASK_UNKNOWN: ${String(taskId)}`);
    return task.prompt;
  },
  materializeOf: async (taskId, targetDir) => {
    const files = filesOf(taskId);
    const { mkdir: makeDir, writeFile } = await import('node:fs/promises');
    await makeDir(targetDir, { recursive: true });
    for (const filePath of Object.keys(files).sort()) {
      const absolute = path.join(targetDir, filePath);
      await makeDir(path.dirname(absolute), { recursive: true });
      await writeFile(absolute, Buffer.from(files[filePath], 'utf8'));
    }
  },
  qualityOf: (taskId, options) => checkTaskQuality(taskId, options),
});

/**
 * The **hard maximum** of the R27: the sum of the arm budgets.
 *
 * @type {number}
 */
export const R27_EXPERIMENT_LIMIT = R27_BUDGET.maxRequests;

/**
 * The **arm budgets** of the R27: one pair per slot, each with the limit
 * of {@link R27_REQUESTS_PER_ARM}.
 *
 * @param {number} slots the number of slots
 * @returns {Readonly<Record<string, number>>} the arm limits
 */
export function armLimitsOfStudy(slots) {
  return armLimitsOf(slots);
}

/**
 * The **stop verdict** after one arm.
 *
 * The runner evaluates the pre-registered stop rules **immediately**
 * after the durable result of an arm exists. A triggered rule prevents
 * the second arm and every later slot from starting.
 *
 * @param {object} entry the measured arm
 * @param {'A'|'B'} arm the arm key
 * @param {number} armLimit the request limit of the arm
 * @returns {object|null} the stop verdict
 */
export function armStopOf(entry, arm, armLimit) {
  const interrupted = entry?.interrupted === true;
  const measured = {
    ...entry,
    arm,
    atArmLimit: Number.isSafeInteger(armLimit)
      && armLimit > 0
      && (entry?.requestsSpent ?? 0) >= armLimit,
    ...(interrupted ? { aborted: 1, withoutUsage: 1 } : {}),
  };
  const stop = stopRuleOf(measured);
  return stop === null ? null : { ...stop, arm };
}

/**
 * The **measurement** of one arm.
 *
 * The measurement is derived from the ledger — the permits carry the
 * usage of every request — and from the session of the arm.
 *
 * @param {object} record the record of the arm
 * @param {object} view the ledger view of the arm
 * @returns {object} the measurement
 */
function measureArmOf(record, view) {
  const attempts = view?.attempts ?? [];
  const spent = attempts.filter((attempt) => attempt.spent === true);
  const confirmed = spent.filter((attempt) => attempt.usage !== null && attempt.usage !== undefined);
  const confirmedTokens = confirmed.reduce((sum, attempt) => sum + attempt.usage.reportedTotalTokens, 0);
  // A permit which **provably never left the machine** is spent but is not a
  // hole: R25 §3.2 names that class `not-dispatched` and counts its consumption
  // as zero. The host takes a permit a few instructions before the socket; when
  // it ends in that window the permit stays behind with `dispatched: false`.
  // Counting it as unknown usage would fire **S2** on a request the provider
  // never saw — and the stop rule would be a report of the harness, not of the
  // run.
  const notDispatched = spent.filter((attempt) => attempt.dispatched === false
    && (attempt.usage === null || attempt.usage === undefined));
  const counted = spent.filter((attempt) => !notDispatched.includes(attempt));
  const unconfirmed = counted.length - confirmed.length;
  return {
    requestsSpent: spent.length,
    answered: spent.filter((attempt) => attempt.outcome === 'ok').length,
    withoutUsage: unconfirmed,
    notDispatched: notDispatched.length,
    aborted: counted.filter((attempt) => ['aborted', 'abandoned', 'reserved'].includes(attempt.outcome)).length,
    // The **confirmed** sum and the **unknown** figure — the unknown one
    // is `null`, never a zero.
    tokens: {
      total: unconfirmed === 0 ? confirmedTokens : null,
      knownSum: confirmedTokens,
      lowerBound: unconfirmed === 0 ? null : confirmedTokens,
      unconfirmedTokens: null,
    },
    agentSteps: {
      turns: record?.trace?.turns?.length ?? 0,
      toolCalls: record?.trace?.calls ?? 0,
      restoreCalls: record?.trace?.restore?.calls ?? 0,
      restoreSuccesses: record?.trace?.restore?.successes ?? 0,
      restoreFailures: record?.trace?.restore?.failures ?? 0,
      compressions: record?.behaviour?.compressionApplied ?? 0,
      toolResultsObserved: record?.diagnosis?.toolResultsObserved ?? 0,
      compressionEligible: record?.diagnosis?.compressionEligible ?? 0,
    },
    latencyMs: record?.latencyMs ?? null,
    quality: record?.quality ?? null,
    validity: record?.validity ?? null,
    isolation: record?.isolation ?? null,
  };
}

/**
 * Runs the **live smoke test**.
 *
 * ## Die Reihenfolge der Gates
 *
 * | # | Gate | Regel |
 * |---|---|---|
 * | 1 | **Freigabe** | ohne die E3-Freigabe startet der Lauf nicht |
 * | 2 | **Vorbedingungen** | V1–V3 müssen erfüllt und bewiesen sein |
 * | 3 | **Budget** | die Arm-Limits, die Slotbudgets und das Gesamtbudget müssen **eine** Zahlenmenge sein |
 * | 4 | **Host** | der Host ist ein **qualifizierter** Runtime (Version **und** Digest) |
 * | 5 | **Route** | der Endpunkt steht auf der Allowlist, der Tailnet-Weg ist belegt, der Schlüssel liegt vor |
 * | 6 | **Pfade** | die Workspaces liegen **außerhalb** des Repositorys, der Zustand **daneben** |
 * | 7 | **Ledger** | das Ledger dieses Experiments ist **neu** |
 *
 * @param {object} options the options
 * @returns {Promise<object>} the report of the run
 */
export async function runSmoke({
  ompExe, root = null, endpoint = R15_LIVE_ENDPOINT, model = R27_MODEL,
  ledgerDir = null, approval = R27_APPROVAL, apiKey = null, stateDir = null,
  outputPath = null, resume = false, approved = false, seed = null,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: R27_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'the run needs the absolute path of the qualified host',
    };
  }
  // **Gate 1** — the release. Without the human E3 release the run is
  // refused **before** anything else happens.
  if (approved !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.APPROVAL_MISSING,
      note: 'no E3 release: the run is refused before the first request',
    };
  }
  // **Gate 1b** — the model is the one frozen in the protocol. A caller
  // cannot turn the smoke test into a different experiment by passing a
  // different model string.
  if (model !== R27_MODEL) {
    return {
      ok: false,
      code: R27_RUN_CODES.MODEL_MISMATCH,
      model,
      expected: R27_MODEL,
      note: 'the model differs from the pre-registered protocol: the run is refused before the first request',
    };
  }
  // **Gate 2** — the preconditions V1–V3.
  const readiness = await checkReadiness(seed === null ? {} : { seed });
  if (readiness.ok !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.READINESS_FAILED,
      readiness,
      note: `the run is refused: ${readiness.problems.join('; ')}`,
    };
  }
  const plan = readiness.plan;
  // **Gate 3** — the budget. The arm limits, the slot budgets and the
  // total budget must be **one** number set.
  const armLimits = armLimitsOf(plan.slots);
  const budgetCheck = checkBudgetConsistency(R27_BUDGET, { armLimits, slots: plan.slots });
  if (budgetCheck.ok !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.BUDGET_INCONSISTENT,
      problems: budgetCheck.problems,
      note: 'the budget is inconsistent: the run is refused before the first request',
    };
  }
  // **Gate 4** — the host is a qualified runtime, by version **and**
  // digest.
  const qualified = await verifyOmpRuntime(ompExe);
  if (qualified.ok !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.OMP_NOT_QUALIFIED,
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      note: 'the host is not a qualified runtime: version and digest do not match one entry of the registry',
    };
  }
  // **Gate 5** — the endpoint, the route and the key.
  if (httpExceptionFor(endpoint) === null) {
    return {
      ok: false,
      code: R27_RUN_CODES.ENDPOINT_NOT_ALLOWED,
      endpoint,
      note: 'the endpoint is not on the HTTP allowlist; the run is refused before the first request',
    };
  }
  const tailscale = await checkTailscaleRoute({ endpoint, probe: tailscaleProbe() });
  if (tailscale.ok !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.TAILSCALE_UNVERIFIED,
      endpoint,
      tailscale,
      note: 'the tailnet route could not be proven; the run is refused before the first request',
    };
  }
  const key = apiKey ?? process.env[PILOT_PROVIDER_KEY_VARIABLE] ?? null;
  if (typeof key !== 'string' || key.length === 0) {
    return {
      ok: false,
      code: R27_RUN_CODES.API_KEY_MISSING,
      variable: PILOT_PROVIDER_KEY_VARIABLE,
      note: 'the key of the route is missing; the run is refused before the first request',
    };
  }

  const route = `${endpoint.replace(/\/+$/, '')}/chat/completions`;
  const wireModelId = wireModelOf(model);
  const reasoning = reasoningCapabilityOf(model);

  // The workspaces are ephemeral and external. The ledger, the
  // checkpoints, the arm results and the final report are durable and
  // must not be children of that workspace tree.
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r27-smoke-'));
  const durableParent = stateDir === null
    ? path.join(tmpdir(), 'mco-r27-state', R27_EXPERIMENT_ID)
    : path.resolve(stateDir);
  const ledgerPath = path.resolve(ledgerDir ?? path.join(durableParent, 'ledger'));
  const finalOutputPath = path.resolve(outputPath ?? path.join(durableParent, 'results', 'smoke.json'));
  const paths = validateStudyPaths({
    workspaceRoot: parent,
    stateDir: durableParent,
    ledgerDir: ledgerPath,
    outputPath: finalOutputPath,
  });
  if (paths.ok !== true) return paths;
  await mkdir(paths.workspaceRoot, { recursive: true });
  await mkdir(paths.stateDir, { recursive: true });
  await mkdir(paths.ledgerDir, { recursive: true });

  // **Gate 6** — the ledger of this experiment is **new**.
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests: R27_EXPERIMENT_LIMIT,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-r27-smoke',
    armLimits,
    experimentId: R27_EXPERIMENT_ID,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.LEDGER_MISMATCH,
      ledger: ledgerPath,
      detail: opened.detail,
      note: `the ledger refused to open: ${opened.code}`,
    };
  }
  const before = await ledger.report();
  if (before.requests > 0 && resume !== true) {
    return {
      ok: false,
      code: R27_RUN_CODES.LEDGER_ALREADY_SPENT,
      ledger: ledgerPath,
      requests: before.requests,
      note: 'the ledger of this experiment already spent its budget: use --resume to reuse completed arms and skip interrupted arms without repeating them',
    };
  }

  // The **durable state** of the run. Every arm result is committed to
  // its own file before the checkpoint calls it completed, so a restart
  // reuses a finished arm and never repeats one.
  const store = await openRecoveryStore({
    stateDir: paths.stateDir,
    experimentId: R27_EXPERIMENT_ID,
    planDigest: plan.digest,
    plannedCellCount: plan.cells.length,
    finalResultPath: finalOutputPath,
    resume,
  });

  const results = [];
  let interrupted = 0;
  let stopped = null;
  try {
    slots: for (const cell of plan.cells) {
      const first = cell.order[0] === 'A' ? PILOT_ARMS.BYPASS : PILOT_ARMS.MCO;
      const second = first === PILOT_ARMS.BYPASS ? PILOT_ARMS.MCO : PILOT_ARMS.BYPASS;
      const budgetOf = (arm) => armIdOf(arm === PILOT_ARMS.BYPASS ? 'A' : 'B', cell.index);
      const arms = {};
      for (const arm of [first, second]) {
        const armKey = arm === PILOT_ARMS.BYPASS ? 'A' : 'B';
        const armId = budgetOf(arm);
        const [decision] = await store.decisions([armId]);
        if (decision.decision === 'reuse') {
          arms[armKey] = {
            ...decision.result,
            stratum: cell.stratum,
            repetition: cell.repetition ?? null,
            reused: true,
          };
          stopped = armStopOf(arms[armKey], armKey, armLimits[armId]);
          if (stopped !== null) break;
          continue;
        }
        if (decision.decision === 'skip-interrupted') {
          // The arm was **interrupted**: its consumption is unknown, and
          // it is **never** repeated automatically — the provider may
          // have charged the cut-off request.
          interrupted += 1;
          arms[armKey] = {
            stratum: cell.stratum,
            repetition: cell.repetition ?? null,
            interrupted: true,
            usage: null,
            ledger: null,
            record: null,
          };
          stopped = armStopOf(arms[armKey], armKey, armLimits[armId]);
          break;
        }
        await store.start(armId, { taskId: cell.taskId, slot: cell.index, arm: armKey });
        try {
          const record = await runArm({
            ompExe,
            taskId: cell.taskId,
            arm,
            root: parent,
            ledgerDir: ledgerPath,
            maxRequests: R27_EXPERIMENT_LIMIT,
            budgetArm: armId,
            armLimits,
            experimentId: R27_EXPERIMENT_ID,
            approval,
            route,
            wireModelId,
            apiKey: key,
            allowedRoutes: [route],
            reasoning,
            suite: R27_SUITE,
          });
          const report = await ledger.report();
          const view = armViewOf(report, armId);
          record.ledger = view;
          const measurement = measureArmOf(record, view);
          const success = liveArmSuccess(record);
          const entry = {
            ...measurement,
            record,
            stratum: cell.stratum,
            repetition: cell.repetition ?? null,
          };
          if (success.ok !== true) {
            entry.failure = success;
          }
          arms[armKey] = entry;
          await store.complete(armId, entry, {
            usage: measurement.usage ?? null,
            armState: success.ok === true ? 'completed' : 'failed',
          });
          stopped = armStopOf(entry, armKey, armLimits[armId]);
          if (stopped !== null) break;
        } catch (error) {
          await store.interrupted(armId, { reason: error?.message ?? String(error) });
          interrupted += 1;
          arms[armKey] = {
            stratum: cell.stratum,
            repetition: cell.repetition ?? null,
            interrupted: true,
            usage: null,
            ledger: null,
            record: null,
          };
          stopped = armStopOf(arms[armKey], armKey, armLimits[armId]);
          break;
        }
      }
      results.push({
        taskId: cell.taskId,
        stratum: cell.stratum,
        repetition: cell.repetition ?? null,
        order: cell.order,
        index: cell.index,
        arms,
      });
      if (stopped !== null) break slots;
    }
  } finally {
    await store.release();
  }

  const finalReport = await ledger.report();
  const report = {
    ok: true,
    code: null,
    schema: 'mco-r27-live-smoke/v1',
    at: new Date().toISOString(),
    plan: {
      digest: plan.digest,
      seed: plan.seed,
      slots: plan.slots,
      plannedCells: plan.cells.length,
      executedCells: results.length,
      taskSet: plan.taskSet,
      model: plan.model,
    },
    host: {
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      node: process.version,
    },
    endpoint,
    route,
    model,
    wireModelId,
    tailscale: tailscale.detail ?? null,
    budget: {
      experimentLimit: R27_EXPERIMENT_LIMIT,
      requestsPerArm: R27_REQUESTS_PER_ARM,
      armLimits,
      spent: finalReport.requests,
      remaining: finalReport.remaining,
    },
    ledger: {
      path: ledgerPath,
      requests: finalReport.requests,
      dispatched: finalReport.dispatched ?? null,
      blocked: finalReport.blocked,
      limitReached: finalReport.limitReached,
      arms: finalReport.arms,
    },
    stopped,
    interrupted,
    pairs: results,
    releaseTrustBasis: null,
    persisted: true,
  };
  await openRecoveryStore({
    stateDir: paths.stateDir,
    experimentId: R27_EXPERIMENT_ID,
    planDigest: plan.digest,
    plannedCellCount: plan.cells.length,
    finalResultPath: finalOutputPath,
    resume: true,
  }).then(async (finalStore) => {
    try {
      await finalStore.finalize(report, finalOutputPath);
    } finally {
      await finalStore.release();
    }
  });
  return report;
}

/**
 * The **CLI** of the runner.
 *
 * The CLI **never** grants the release itself: the `--approved` flag
 * stands for the **human** E3 release, and it is the only way past
 * Gate 1.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const index = argv.indexOf('--omp');
  const ompExe = index === -1 ? null : (argv[index + 1] ?? null);
  if (ompExe === null) {
    return {
      ok: false,
      code: R27_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-r27-runner.mjs --omp <absolute path to the qualified omp> --approved',
    };
  }
  const rootIndex = argv.indexOf('--root');
  const stateIndex = argv.indexOf('--state');
  const outputIndex = argv.indexOf('--output');
  const ledgerIndex = argv.indexOf('--ledger');
  const outputPath = outputIndex === -1 ? null : path.resolve(argv[outputIndex + 1]);
  const report = await runSmoke({
    ompExe,
    root: rootIndex === -1 ? null : path.resolve(argv[rootIndex + 1]),
    stateDir: stateIndex === -1 ? null : path.resolve(argv[stateIndex + 1]),
    outputPath,
    ledgerDir: ledgerIndex === -1 ? null : path.resolve(argv[ledgerIndex + 1]),
    approved: argv.includes('--approved'),
    resume: argv.includes('--resume'),
  });
  if (outputPath !== null && report.persisted !== true) {
    await atomicWriteJson(outputPath, report);
  }
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    budget: report.budget ?? null,
    pairs: report.pairs?.length ?? 0,
    note: report.note ?? null,
  }, null, 2)}\n`);
  if (report.ok !== true) process.exitCode = 1;
}
