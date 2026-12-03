#!/usr/bin/env node
/**
 * TK-14 / R25 — der **Läufer** der Wirksamkeitsstudie.
 *
 * ## Was der Läufer ist
 *
 * Der Läufer fährt den **präregistrierten** Plan des R25 gegen die
 * freigegebene Live-Route. Er benutzt die **Arm-Implementierung** des R24
 * (das Ledger, die Isolation, die symmetrische Erweiterung, die
 * Qualitätsprüfung) und **bindet** die Aufgaben-Suite des R25 ein.
 *
 * ## Die Abweichungen zum R24-Lauf — und nur diese
 *
 * | # | Abweichung | Grund |
 * |---|---|---|
 * | 1 | der Plan ist der **R25-Plan** (60 Slots, 20 je Schicht) | das R20 verlangt zwanzig Wiederholungen |
 * | 2 | die **Suite** ist die des R25 (drei Schichten, gemessene Komprimierbarkeit) | ein Task-Set ohne gemessene Komprimierbarkeit misst Streuung |
 * | 3 | die **Arm-Budgets** gehören je **Slot** | das Ledger rechnet ein Arm-Budget kumulativ |
| 4 | das **Experimentbudget** ist 1 440 statt 360 | 120 Arme × 12 |
 *
 * Alles andere — die Gates, die Stoppbedingungen, die Reihenfolge, die
 * Isolation, die Imputationsregel — ist **unverändert**.
 *
 * @module scripts/tk14-r25-runner
 */

import { mkdir, mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_LIVE_ENDPOINT,
  R15_LIVE_MODEL,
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
import {
  R24_CODES,
  R24_R14_SUITE,
  armIdOf,
  runArm,
} from './tk14-r24-pilot.mjs';
import {
  R25_REQUESTS_PER_ARM,
  buildBenchmarkPlan,
} from './tk14-r25-benchmark-plan.mjs';
import { R25_STRATA, R25_TASKS } from './tk14-r25-task-suite.mjs';
import { checkTaskQuality } from './tk14-r25-task-checkers.mjs';
import { filesOf } from './tk14-r25-task-suite.mjs';
import { atomicWriteJson, openRecoveryStore } from './tk14-r25-recovery.mjs';

/**
 * The **identity** of the R25 study.
 */
export const R25_EXPERIMENT_ID = 'e3-2026-11-18-r25-autonomous-effectiveness-study';

/**
 * The **approval** of the R25 study.
 */
export const R25_APPROVAL = 'e3-2026-11-18-r25-autonomous-effectiveness-study';

/**
 * The **codes** of the runner.
 */
export const R25_RUN_CODES = Object.freeze({
  ...R24_CODES,
  PLAN_EMPTY: 'MCO_R25_RUN_PLAN_EMPTY',
  WORKSPACE_INSIDE_REPOSITORY: 'MCO_R25_RUN_WORKSPACE_INSIDE_REPOSITORY',
  STATE_INSIDE_WORKSPACE: 'MCO_R25_RUN_STATE_INSIDE_WORKSPACE',
  DURABLE_PATH_REQUIRED: 'MCO_R25_RUN_DURABLE_PATH_REQUIRED',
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
 * `test/format.test.js`, `test/pricing.test.js`. `node --test` entdeckt
 * **jede** Datei, die wie ein Test heißt — und die Workspaces liegen
 * deshalb **außerhalb** des Repositorys.
 *
 * Liegt der Workspace **innerhalb** des Repositorys, führt der
 * Discover-Lauf des Gates die **Aufgaben-Fixtures** als Tests des
 * Repositorys aus: die Fixture schlägt fehl (der Defekt ist absichtlich
 * eingebaut), und das Gate wird rot, obwohl das Repository in Ordnung
 * ist. Das ist der Befund **H4** des R24.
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
 * study state. No directory is created here, so callers can fail closed
 * before launching a child process.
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
        code: R25_RUN_CODES.DURABLE_PATH_REQUIRED,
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
      code: R25_RUN_CODES.WORKSPACE_INSIDE_REPOSITORY,
      root: resolved.workspaceRoot,
      note: 'task workspaces must live outside the repository',
    };
  }
  for (const durable of ['stateDir', 'ledgerDir', 'outputPath']) {
    if (isInside(resolved[durable], resolved.workspaceRoot)) {
      return {
        ok: false,
        code: R25_RUN_CODES.STATE_INSIDE_WORKSPACE,
        path: resolved[durable],
        note: `${durable} must survive independently of the task workspaces`,
      };
    }
  }
  return { ok: true, code: null, ...resolved };
}

/**
 * The **R25 suite**: the accessors the harness needs from the R25 tasks.
 */
export const R25_SUITE = Object.freeze({
  paletteOf: (taskId) => {
    const task = R25_TASKS.find((entry) => entry.taskId === taskId);
    const base = task?.toolPalette ?? 'bash';
    return base.includes('mco_restore_original') ? base : `${base},mco_restore_original`;
  },
  limitsOf: (taskId) => {
    const task = R25_TASKS.find((entry) => entry.taskId === taskId);
    if (task === undefined) throw new TypeError(`MCO_R25_TASK_UNKNOWN: ${String(taskId)}`);
    return task.limits;
  },
  promptOf: (taskId) => {
    const task = R25_TASKS.find((entry) => entry.taskId === taskId);
    if (task === undefined) throw new TypeError(`MCO_R25_TASK_UNKNOWN: ${String(taskId)}`);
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
 * The **hard maximum** of the study: 120 arms × 12 requests.
 */
export const R25_EXPERIMENT_LIMIT = 120 * R25_REQUESTS_PER_ARM;

/**
 * The **arm budgets** of the study: one pair per slot, each with the
 * limit of twelve.
 *
 * @param {number} slots the number of slots
 * @returns {Readonly<Record<string, number>>} the arm limits
 */
export function armLimitsOf(slots) {
  const limits = {};
  for (let slot = 0; slot < slots; slot += 1) {
    limits[`A${slot}`] = R25_REQUESTS_PER_ARM;
    limits[`B${slot}`] = R25_REQUESTS_PER_ARM;
  }
  return Object.freeze(limits);
}

/**
 * The **ledger view** of one arm.
 *
 * @param {object} report the report of the ledger
 * @param {string} budgetArm the budget arm
 * @returns {object} the view
 */
function armView(report, budgetArm) {
  return armViewOf(report, budgetArm);
}

/**
 * Runs the **study**.
 *
 * @param {object} options the options
 * @returns {Promise<object>} the report of the study
 */
export async function runStudy({
  ompExe, limit = null, root = null, endpoint = R15_LIVE_ENDPOINT,
  model = R15_LIVE_MODEL, ledgerDir = null, approval = R25_APPROVAL,
  experimentId = R25_EXPERIMENT_ID, apiKey = null, repetitions = null,
  seed = null, stateDir = null, outputPath = null, resume = false,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return { ok: false, code: R25_RUN_CODES.OMP_EXE_REQUIRED, note: 'the study needs the absolute path of the qualified host' };
  }
  // **Gate 1** — the host is a qualified runtime, by version **and**
  // digest.
  const qualified = await verifyOmpRuntime(ompExe);
  if (qualified.ok !== true) {
    return {
      ok: false,
      code: R25_RUN_CODES.OMP_NOT_QUALIFIED,
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      note: 'the host is not a qualified runtime: version and digest do not match one entry of the registry',
    };
  }
  // **Gate 2** — the endpoint is the one address of the allowlist.
  if (httpExceptionFor(endpoint) === null) {
    return {
      ok: false,
      code: R25_RUN_CODES.ENDPOINT_NOT_ALLOWED,
      endpoint,
      note: 'the endpoint is not on the HTTP allowlist; the run is refused before the first request',
    };
  }
  // **Gate 3** — the tailnet route is proven.
  const tailscale = await checkTailscaleRoute({ endpoint, probe: tailscaleProbe() });
  if (tailscale.ok !== true) {
    return {
      ok: false,
      code: R25_RUN_CODES.TAILSCALE_UNVERIFIED,
      endpoint,
      tailscale,
      note: 'the tailnet route could not be proven; the run is refused before the first request',
    };
  }
  // **Gate 4** — the key of the route is in hand.
  const key = apiKey ?? process.env[PILOT_PROVIDER_KEY_VARIABLE] ?? null;
  if (typeof key !== 'string' || key.length === 0) {
    return {
      ok: false,
      code: R25_RUN_CODES.API_KEY_MISSING,
      variable: PILOT_PROVIDER_KEY_VARIABLE,
      note: 'the key of the route is missing; the run is refused before the first request',
    };
  }

  const route = `${endpoint.replace(/\/+$/, '')}/chat/completions`;
  const wireModelId = wireModelOf(model);
  const reasoning = reasoningCapabilityOf(model);

  // The **plan**: the pre-registered one.
  const plan = buildBenchmarkPlan({
    ...(seed === null ? {} : { seed }),
    ...(repetitions === null ? {} : { repetitions }),
  });
  const cells = plan.cells.slice(0, limit ?? plan.cells.length);
  if (cells.length === 0) {
    return { ok: false, code: R25_RUN_CODES.PLAN_EMPTY, note: 'the plan holds no slots' };
  }

  // Task workspaces are ephemeral and external. The ledger, checkpoints,
  // arm results, and final report are durable and must not be children of
  // that workspace tree.
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r25-study-'));
  const durableParent = stateDir === null
    ? path.join(tmpdir(), 'mco-r25-state', experimentId)
    : path.resolve(stateDir);
  const ledgerPath = path.resolve(ledgerDir ?? path.join(durableParent, 'ledger'));
  const finalOutputPath = path.resolve(outputPath ?? path.join(durableParent, 'results', 'study.json'));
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

  // **Gate 5** — the ledger of this experiment is **new**.
  const armLimits = armLimitsOf(cells.length);
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests: R25_EXPERIMENT_LIMIT,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-r25-study',
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: R25_RUN_CODES.LEDGER_MISMATCH,
      ledger: ledgerPath,
      detail: opened.detail,
      note: `the ledger refused to open: ${opened.code}`,
    };
  }
  const before = await ledger.report();
  if (before.requests > 0) {
    return {
      ok: false,
      code: R25_RUN_CODES.LEDGER_ALREADY_SPENT,
      ledger: ledgerPath,
      requests: before.requests,
      note: 'the ledger of this experiment already spent its budget: a restart may not buy a second budget',
    };
  }

  // The **durable state** of the study. Every arm result is committed to
  // its own file before the checkpoint calls it completed, so a restart
  // reuses a finished arm and never repeats one.
  const store = await openRecoveryStore({
    stateDir: paths.stateDir,
    experimentId,
    planDigest: plan.digest,
    plannedCellCount: cells.length,
    finalResultPath: finalOutputPath,
    resume,
  });

  const results = [];
  let interrupted = 0;
  try {
    for (const [slot, cell] of cells.entries()) {
      const first = cell.order[0] === 'A' ? PILOT_ARMS.BYPASS : PILOT_ARMS.MCO;
      const second = first === PILOT_ARMS.BYPASS ? PILOT_ARMS.MCO : PILOT_ARMS.BYPASS;
      const budgetOf = (arm) => armIdOf(arm === PILOT_ARMS.BYPASS ? 'A' : 'B', slot);
      const arms = {};
      for (const arm of [first, second]) {
        const armKey = arm === PILOT_ARMS.BYPASS ? 'A' : 'B';
        const armId = budgetOf(arm);
        const [decision] = await store.decisions([armId]);
        if (decision.decision === 'reuse') {
          arms[armKey] = {
            ...decision.result,
            stratum: cell.stratum,
            repetition: cell.repetition,
            reused: true,
          };
          continue;
        }
        if (decision.decision === 'skip-interrupted') {
          interrupted += 1;
          arms[armKey] = {
            stratum: cell.stratum,
            repetition: cell.repetition,
            interrupted: true,
            usage: null,
            ledger: null,
            record: null,
          };
          continue;
        }
        await store.start(armId, { taskId: cell.taskId, slot, arm: armKey });
        try {
          const record = await runArm({
            ompExe,
            taskId: cell.taskId,
            arm,
            root: parent,
            ledgerDir: ledgerPath,
            maxRequests: R25_EXPERIMENT_LIMIT,
            budgetArm: armId,
            armLimits,
            experimentId,
            approval,
            route,
            wireModelId,
            apiKey: key,
            allowedRoutes: [route],
            reasoning,
            suite: R25_SUITE,
          });
          const report = await ledger.report();
          const view = armView(report, armId);
          record.ledger = view;
          const measurement = measureArmOf(record, view);
          const success = liveArmSuccess(record);
          const entry = {
            ...measurement,
            record,
            stratum: cell.stratum,
            repetition: cell.repetition,
          };
          if (success.ok !== true) {
            entry.failure = success;
          }
          arms[armKey] = entry;
          await store.complete(armId, entry, {
            usage: measurement.usage ?? null,
            armState: success.ok === true ? 'completed' : 'failed',
          });
        } catch (error) {
          // The arm did not finish: its consumption is **unknown** and it
          // is never repeated automatically.
          await store.interrupted(armId, { reason: error?.message ?? String(error) });
          interrupted += 1;
          arms[armKey] = {
            stratum: cell.stratum,
            repetition: cell.repetition,
            interrupted: true,
            usage: null,
            ledger: null,
            record: null,
          };
        }
      }
      results.push({
        taskId: cell.taskId,
        stratum: cell.stratum,
        repetition: cell.repetition,
        order: cell.order,
        index: cell.index,
        arms,
      });
    }
  } finally {
    await store.release();
  }

  const finalReport = await ledger.report();
  const report = {
    ok: true,
    code: null,
    schema: 'mco-r25-autonomous-study/v1',
    at: new Date().toISOString(),
    plan: {
      digest: plan.digest,
      seed: plan.seed,
      repetitions: plan.repetitions,
      plannedCells: plan.cells.length,
      executedCells: results.length,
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
      experimentLimit: R25_EXPERIMENT_LIMIT,
      requestsPerArm: R25_REQUESTS_PER_ARM,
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
    stopped: null,
    interrupted,
    pairs: results,
    releaseTrustBasis: null,
    persisted: true,
  };
  // The **final report** is written through the durable store, so a
  // crash during the write cannot leave a half-written document.
  await openRecoveryStore({
    stateDir: paths.stateDir,
    experimentId,
    planDigest: plan.digest,
    plannedCellCount: cells.length,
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
 * The **measurement** of one arm.
 *
 * The measurement is derived from the ledger — the permits carry the usage
 * of every request — and from the session of the arm.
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
  const unconfirmed = spent.length - confirmed.length;
  const observed = observedOf(confirmed.map((attempt) => attempt.usage));
  return {
    requestsSpent: spent.length,
    answered: spent.filter((attempt) => attempt.outcome === 'ok').length,
    withoutUsage: unconfirmed,
    aborted: spent.filter((attempt) => ['aborted', 'abandoned', 'reserved'].includes(attempt.outcome)).length,
    // The **confirmed** sum and the **unknown** figure — the unknown one
    // is `null`, never a zero.
    tokens: {
      total: unconfirmed === 0 ? confirmedTokens : null,
      knownSum: confirmedTokens,
      lowerBound: unconfirmed === 0 ? null : confirmedTokens,
      unconfirmedTokens: null,
    },
    observed,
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
 * The **observed** figures of the confirmed usages.
 *
 * @param {object[]} usages the confirmed usages
 * @returns {object} the observed figures
 */
function observedOf(usages) {
  const sum = (field) => usages.reduce(
    (total, usage) => total + (typeof usage[field] === 'number' ? usage[field] : 0),
    0,
  );
  const totalTokens = sum('reportedTotalTokens');
  return {
    inputTokens: sum('inputTokens'),
    outputTokens: sum('outputTokens'),
    cacheReadTokens: sum('cacheReadTokens'),
    cacheCreationTokens: sum('cacheCreationTokens'),
    totalTokensIncludingCache: totalTokens,
    uncachedTokens: totalTokens - sum('cacheReadTokens'),
  };
}

/**
 * The **CLI** of the runner.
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
      code: R25_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-r25-runner.mjs --omp <absolute path to the qualified omp>',
    };
  }
  const slotsIndex = argv.indexOf('--slots');
  const limit = slotsIndex === -1 ? null : Number.parseInt(argv[slotsIndex + 1] ?? '6', 10);
  const ledgerIndex = argv.indexOf('--ledger');
  const rootIndex = argv.indexOf('--root');
  const stateIndex = argv.indexOf('--state');
  const outputIndex = argv.indexOf('--output');
  const outputPath = outputIndex === -1 ? null : path.resolve(argv[outputIndex + 1]);
  const report = await runStudy({
    ompExe,
    limit: Number.isSafeInteger(limit) && limit > 0 ? limit : null,
    ledgerDir: ledgerIndex === -1 ? null : path.resolve(argv[ledgerIndex + 1]),
    root: rootIndex === -1 ? null : path.resolve(argv[rootIndex + 1]),
    stateDir: stateIndex === -1 ? null : path.resolve(argv[stateIndex + 1]),
    outputPath,
    resume: argv.includes('--resume'),
  });
  if (outputPath !== null && report.persisted !== true) {
    const { atomicWriteJson } = await import('./tk14-r25-recovery.mjs');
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

