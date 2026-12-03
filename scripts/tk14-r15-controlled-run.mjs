#!/usr/bin/env node
/**
 * TK-14 / R15 — the **controlled A/B run** of the autonomous benchmark.
 *
 * ## What this harness is for
 *
 * R14 proved the wiring of the autonomous A/B benchmark against a
 * loopback mock, but the **model** of that run was the host's own
 * built-in provider path: the mock was reached over the host's HTTP
 * client, and every request went through the host's transport layers
 * — the retry layers, the redirect handling and the fallback walk.
 *
 * R15 changes **only the route**. The host now talks to a transport
 * which **MCO owns**, and every request of that transport passes the
 * **persistent egress ledger** before the socket is created.
 *
 * ## What this harness does not change
 *
 * - The **tasks** are R14's tasks, unchanged: task A (log diagnosis),
 *   task B (multi-file bugfix), task C (small bugfix).
 * - The **quality checkers** are R14's checkers, unchanged and imported
 *   from the same module.
 * - The **tool palette** is R14's palette. The agent still decides
 *   freely which tools it calls.
 * - The **isolation** between the arms is R14's isolation: a separate
 *   agent home, a separate store, a separate workspace, a separate
 *   session.
 * - The **MCO extension** is the laboratory extension of R14, unchanged.
 *
 * ## The one difference
 *
 * The MCO arm loads the laboratory extension; the bypass arm does not.
 * That difference — the compression plus the restore tool — is the
 * **treatment** of the benchmark, and it is unchanged.
 *
 * The **controlled transport** is installed in **both** arms. The
 * egress budget has to hold for the whole run: if only the MCO arm had
 * the controlled transport, the bypass arm would spend the provider's
 * budget without being accounted for, and the measurement would be
 * worthless.
 *
 * ## The verdict
 *
 * The verdict of the run is **GO** only if
 *
 * - every arm of every pair ran, and
 * - every pair stayed isolated, and
 * - **every** request of the run is on the ledger, and
 * - the ledger's count equals the mock's count.
 *
 * The last two are the point of R15: if the host had a path which
 * bypassed the controlled transport, the ledger would count fewer
 * requests than the mock served — and the live gate would be
 * **BLOCKED**.
 *
 * @module scripts/tk14-r15-controlled-run
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { buildArmTrace } from './tk14-arm-trace.mjs';
import {
  PILOT_ARMS,
  PILOT_PROVIDER_KEY_VARIABLE,
  checkTailscaleRoute,
  extensionReport,
  httpExceptionFor,
  modelAnswerOf,
  tailscaleProbe,
  toolResultsOf,
} from './real-model-pilot.mjs';
import {
  R14_TASK_IDS,
  R14_TASKS,
  checkTaskQuality,
  materializeTask,
  taskLimits,
  taskPrompt,
} from './tk14-r14-task-fixtures.mjs';
import { wireModelOf } from './tk14-controlled-context-replay.mjs';
import {
  balanceOf,
  behaviourMetricsOf,
  classSummaryOf,
  classifyPair,
  tokenDeltaOf,
  qualityMetricsOf,
  tokenMetricsOf,
  tokenMetricsOfProviderUsage,
  validityOf,
} from './tk14-r14-metrics.mjs';
import {
  startR14Mock,
  toolPaletteOf,
  sessionFilesOf,
  sessionIdOf,
  routeOf,
  isolationOf,
} from './tk14-r14-autonomous.mjs';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import {
  QUALIFIED_OMP_RUNTIMES,
  qualifiedRuntimeForDigest,
} from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';
import { reasoningCapabilityOf } from './tk14-model-capability.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/** The **benchmark extension** of the R15 run. */
export const R15_EXTENSION = path.resolve(
  SRC_DIR, '../fixtures/tk14-r15-benchmark-extension.ts',
);

/** The **provider** the controlled transport answers for. */
export const R15_PROVIDER = 'mco-r15';

/** The **model** the controlled transport answers for. */
export const R15_MODEL = 'mco-r15-model';

/**
 * The **codes** of the run.
 */
export const R15_RUN_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R15_OMP_EXE_REQUIRED',
  HOST_DID_NOT_RUN: 'MCO_R15_HOST_DID_NOT_RUN',
  LEDGER_MISMATCH: 'MCO_R15_LEDGER_MISMATCH',
  ISOLATION_BROKEN: 'MCO_R15_ISOLATION_BROKEN',
  UNCONTROLLED_REQUEST: 'MCO_R15_UNCONTROLLED_REQUEST',
  LIMIT_EXCEEDED: 'MCO_R15_LIMIT_EXCEEDED',
  // The refusals of the **live** run.
  OMP_NOT_QUALIFIED: 'MCO_R15_OMP_NOT_QUALIFIED',
  ENDPOINT_NOT_ALLOWED: 'MCO_R15_ENDPOINT_NOT_ALLOWED',
  TAILSCALE_UNVERIFIED: 'MCO_R15_TAILSCALE_UNVERIFIED',
  API_KEY_MISSING: 'MCO_R15_API_KEY_MISSING',
  ARM_FAILED: 'MCO_R15_ARM_FAILED',
  LEDGER_ALREADY_SPENT: 'MCO_R15_LEDGER_ALREADY_SPENT',
  TASK_NOT_APPROVED: 'MCO_R15_TASK_NOT_APPROVED',
  /**
   * The **treatment** of the pair was not isolated.
   *
   * The bypass arm carried MCO. A comparison of such a pair measures
   * the variance of the model and not the effect of the compression.
   */
  TREATMENT_CONTAMINATED: 'MCO_R15_TREATMENT_CONTAMINATED',
  /**
   * The isolation of the treatment was **not proven**.
   *
   * The live run needs a proof: the isolation preflight has to have
   * run, against the qualified host and with the local mock, and it
   * has to be green. Without that proof the run is refused before the
   * first external request.
   */
  ISOLATION_NOT_PROVEN: 'MCO_R15_ISOLATION_NOT_PROVEN',
});

/**
 * The **budget** of one run.
 *
 * The limit is generous enough for the scripted agent of the mock and
 * small enough to be a real bound: a run which needs more than this
 * has left the measurement. The measured run of the three R14 tasks
 * spent 54 requests in the arm which fixes the multi-file bug, so the
 * limit has to leave room for three tasks and two arms.
 */
export const R15_MAX_REQUESTS = 512;

/**
 * The **identity** of the offline acceptance of R15: the experiment
 * and the release which its ledger belongs to.
 */
export const R15_OFFLINE_EXPERIMENT_ID = 'e3-2026-11-17-offline-autonomous-ab';
export const R15_OFFLINE_APPROVAL = 'tk14-r18-offline-acceptance';

/**
 * The **arm budgets** of the offline acceptance: twelve requests per
 * arm, twenty-four for the whole experiment.
 *
 * The measured run spends **four** requests per arm (the mock is
 * scripted and the run uses `--no-skills`), so the bound is three
 * times the measured consumption: it binds only when the run leaves
 * its script, and it is a real bound in every case.
 */
export const R15_OFFLINE_ARM_LIMITS = Object.freeze({ A: 12, B: 12 });
export const R15_OFFLINE_EXPERIMENT_LIMIT = 24;

/* ------------------------------------------------------------------ */
/* The live run — the budgets of E3 Nr. 11.                            */
/* ------------------------------------------------------------------ */

/**
 * The **experiment budget** of the live run.
 *
 * The number the account holder confirmed on the 16.11.2026: **24**
 * external requests for the whole experiment — one A/B pair, two arms.
 */
export const R15_EXPERIMENT_LIMIT = 24;

/**
 * The **arm budget** of the live run.
 *
 * **12** external requests per arm. The limit is **enforced per arm**:
 * an arm which has spent its twelve requests is refused, even when the
 * experiment budget still has room.
 */
export const R15_ARM_LIMIT = 12;

/**
 * The **arm limits** of the live run.
 *
 * Arm A is the bypass arm, arm B is the MCO arm. Both carry the same
 * limit, and both belong to the same experiment and to the same
 * release.
 */
export const R15_ARM_LIMITS = Object.freeze({ A: R15_ARM_LIMIT, B: R15_ARM_LIMIT });

/**
 * The **identity of the experiment** and the **release** which
 * granted it.
 *
 * Both budgets of the experiment — the experiment budget and the two
 * arm budgets — are bound to this one identity and to this one
 * release. The ledger writes it into its policy before the first
 * request, and a process which presents another one is refused.
 */
export const R15_EXPERIMENT_ID = 'e3-2026-11-16-autonomous-live-preflight';

/**
 * The **endpoint** of the live run: the tailnet gateway of the pilot,
 * and the only address of the HTTP allowlist.
 */
export const R15_LIVE_ENDPOINT = 'http://100.64.0.10:2100/v1';

/**
 * The **model** of the live run: the pinned MiniMax M3 subscription.
 */
export const R15_LIVE_MODEL = 'manifest/minimax/MiniMax-M3-subscription';

/**
 * The **task** of the live run: R14's task A, the log diagnosis.
 */
export const R15_LIVE_TASK = 'tk14-r14-a-log-diagnosis';

/**
 * The **runtimes the live run accepts**: every explicitly qualified build
 * of the runtime registry.
 *
 * The live run is measured against a **binary**, not against a version
 * number: the version and the SHA-256 digest of the binary have to match
 * the same entry of the registry. A build which was observed but never
 * qualified — `omp/18.21.0` — is refused, and so is a binary whose
 * digest does not belong to its version.
 */
export const R15_QUALIFIED_OMP_RUNTIMES = QUALIFIED_OMP_RUNTIMES;

/**
 * The **digests** of the qualified hosts. They are the accepted values
 * of the host check of the live run.
 */
export const R15_QUALIFIED_OMP_SHA256S = Object.freeze(
  R15_QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.sha256),
);

/**
 * The **arms** of the live pair, with the budget arm of each.
 *
 * The bypass arm is arm A, the MCO arm is arm B. The budget arm is the
 * identity which the ledger charges the request to.
 */
export const R15_LIVE_ARMS = Object.freeze([
  Object.freeze({ budgetArm: 'A', arm: PILOT_ARMS.BYPASS }),
  Object.freeze({ budgetArm: 'B', arm: PILOT_ARMS.MCO }),
]);

/**
 * The **environment** of one arm.
 *
 * The environment carries the **policy** of the experiment to the arm:
 * the limit of the experiment, the limits of the arms, the identity of
 * the experiment and the release. The arm's extension presents the
 * **same** policy; a process which presents another one is refused by
 * the ledger, and the transport then refuses every request before the
 * socket.
 *
 * @param {object} options
 * @returns {object} the environment
 */
function isolatedEnvironment({
  agentDir, storeDir, localAppData, ledgerDir, route, modelId, maxRequests,
  budgetArm = null, armLimits = null, experimentId = null, approval = null,
  allowedRoutes = [], apiKey = null, wireModelId = null, treatment = false,
  reasoning = false,
}) {
  return {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    LOCALAPPDATA: localAppData,
    APPDATA: localAppData,
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    MCO_PILOT_STORE_DIR: storeDir,
    // The **ledger** is addressed by an **absolute** path: the host
    // runs in the workspace of its arm, and a relative path would
    // put the ledger of the extension into the workspace instead of
    // into the ledger of the experiment.
    MCO_TK15_LEDGER_DIR: path.resolve(ledgerDir),
    // The **treatment** of the arm: the laboratory extension is the
    // difference between the two arms, and it belongs to the MCO arm
    // alone.
    MCO_TK15_TREATMENT: treatment === true ? '1' : '0',
    MCO_TK15_ROUTE: route,
    MCO_TK15_MODEL_ID: modelId,
    MCO_TK15_MAX_REQUESTS: String(maxRequests),
    // The **arm** of this process and the **budgets** of the
    // experiment.
    MCO_TK15_WIRE_MODEL_ID: wireModelId ?? modelId,
    MCO_TK15_ARM: budgetArm ?? '',
    // The **capability** of the wire model. A declared model is not
    // probed by the host; an undeclared one costs seven tool-less
    // requests per cold agent home.
    MCO_TK15_REASONING: reasoning === true ? '1' : '0',
    MCO_TK15_ARM_LIMITS: armLimits === null
      ? ''
      : Object.entries(armLimits).map(([arm, limit]) => `${arm}=${limit}`).join(','),
    MCO_TK15_EXPERIMENT_ID: experimentId ?? '',
    MCO_TK15_E3_APPROVAL: approval ?? 'tk14-r15-offline-acceptance',
    // The **approved routes** of the run and the **key** of the route.
    MCO_TK15_ALLOWED_ROUTES: allowedRoutes.join('\n'),
    MCO_TK15_API_KEY: apiKey ?? '',
    // The **key** of the route is empty: the loopback mock does not
    // want one, and a stray key from the environment must not leak into
    // the run.
    ANTHROPIC_API_KEY: '',
    OPENAI_API_KEY: '',
    MINIMAX_API_KEY: '',
  };
}

/**
 * Reads the **lifecycle report** of the R15 extension.
 *
 * The R15 extension writes its report under its own name — the R14
 * reader looks for the file of the R14 pilot and finds nothing, so the
 * counters of the hook would be **unknown** for every R15 arm. The
 * report of R15 nests the lifecycle of MCO under `mco`; the trace
 * reads the counters from the top level, so the two are merged.
 *
 * @param {string} agentDir the agent home of the arm
 * @returns {Promise<object|null>} the report, or `null`
 */
export async function r15ExtensionReport(agentDir) {
  const text = await readFile(
    path.join(agentDir, 'tk15-transport-report.json'),
    'utf8',
  ).catch(() => null);
  if (text === null) return null;
  /** @type {object|null} */
  let parsed = null;
  try {
    parsed = JSON.parse(text);
  } catch {
    return null;
  }
  if (parsed === null || typeof parsed !== 'object') return null;
  const { mco, ...rest } = /** @type {Record<string, unknown>} */ (parsed);
  return { ...rest, ...(mco !== null && typeof mco === 'object' ? mco : {}) };
}


/**
 * Runs **one arm** of the R15 run.
 *
 * @param {object} options
 * @returns {Promise<object>} the record of the arm
 */
export async function runArm({
  ompExe, taskId, arm, mock, root, ledgerDir, maxRequests = R15_MAX_REQUESTS,
  route = null, budgetArm = null, armLimits = null, experimentId = null,
  approval = null, allowedRoutes = [], apiKey = null, wireModelId = null,
  reasoning = false,
} = {}) {
  const limits = taskLimits(taskId);
  const temp = await mkdtemp(path.join(root, `r15-${arm}-`));
  const agentDir = path.join(temp, 'agent');
  const workspaceDir = path.join(temp, 'workspace');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(agentDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await materializeTask(taskId, workspaceDir);

  // The **route** of the arm. The offline acceptance runs against the
  // loopback mock; the live run runs against the one approved route,
  // which the transport matches as a whole string.
  const live = route !== null;
  const resolvedRoute = live === true
    ? route
    : `http://127.0.0.1:${mock.port}/v1/chat/completions`;
  if (live !== true) assertLoopbackUrl(resolvedRoute);

  // The **model** of the arm is the controlled one: the host resolves
  // it to the registered provider, and the registered provider is the
  // MCO-owned transport.
  //
  // The provider is **not** declared in `models.yml`: the schema of
  // that file accepts the built-in api names only, and the controlled
  // transport carries an api name of its own. The extension registers
  // the provider with the host, and the host resolves the model from
  // that registration.
  const requestedModel = `${R15_PROVIDER}/${R15_MODEL}`;
  await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
  // The **roles** of the host. The skill-description compression uses
  // the `smol` role, and the title generation uses the title role —
  // both are **separate models** whose `api` would otherwise be a
  // built-in one, and their requests would then bypass the registered
  // transport. Pointing the roles at the controlled provider closes
  // the last open path (see the report, section 10.1).
  await writeFile(path.join(agentDir, 'config.yml'), [
    'tools:',
    '  format: native',
    '  xdev: false',
    '  approvalMode: yolo',
    'modelRoles:',
    `  smol: ${requestedModel}`,
    `  tiny: ${requestedModel}`,
    '',
  ].join('\n'), 'utf8');

  // The **overlay**: the same overlay R14 used. The host's own retry
  // and fallback behaviour is bounded for this process only.
  const overlayPath = path.join(temp, 'overlay.yml');
  await writeFile(overlayPath, `${JSON.stringify({
    retry: { enabled: false, maxRetries: 0, modelFallback: false },
  }, null, 2)}\n`, 'utf8');

  const args = [
    '--no-extensions',
    '--no-skills',
    '--no-title',
    `--model=${requestedModel}`,
    '--approval-mode=yolo',
    '--tools=', // the palette is added below
    `--max-time=${Math.ceil(limits.maxWallClockMs / 1000)}`,
    `--config=${overlayPath}`,
    `--extension=${R15_EXTENSION}`,
    '-p',
    taskPrompt(taskId),
  ];
  // The **tool palette** of R14, unchanged.
  const palette = toolPaletteOf(taskId, arm);
  args[args.indexOf('--tools=')] = `--tools=${palette}`;

  const capturesBefore = Array.isArray(mock?.captures) ? mock.captures.length : 0;
  const startedAt = Date.now();
  const child = spawn(ompExe, args, {
    cwd: workspaceDir,
    env: isolatedEnvironment({
      agentDir, storeDir, localAppData, ledgerDir, route: resolvedRoute,
      modelId: R15_MODEL, maxRequests, budgetArm, armLimits, experimentId,
      approval, allowedRoutes, apiKey, wireModelId,
      // The **treatment** belongs to the MCO arm alone. The bypass arm
      // carries the controlled transport and nothing else.
      treatment: arm === PILOT_ARMS.MCO,
      reasoning,
    }),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdioBytes = 0;
  let hostOutput = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      stdioBytes += chunk.length;
      if (hostOutput.length < 8192) hostOutput += chunk.toString('utf8').slice(0, 8192);
      if (stdioBytes > limits.maxOutputBytes) child.kill();
    });
  }
  const timer = setTimeout(() => child.kill(), limits.maxWallClockMs + 30_000);
  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearTimeout(timer);
  const latencyMs = Date.now() - startedAt;

  // The **session** of the arm: R14's own readers, so the R15 run
  // reads the session exactly as R14 read it.
  const sessionFiles = await sessionFilesOf(agentDir);
  const sessionId = sessionIdOf(sessionFiles);
  const usedRoute = routeOf(sessionFiles, requestedModel);
  // The **lifecycle report** of the extension. The R15 extension writes
  // its report under its own name; the R14 reader would find nothing
  // and the counters of the hook would be unknown for every R15 arm.
  const report = arm === PILOT_ARMS.MCO
    ? ((await r15ExtensionReport(agentDir)) ?? (await extensionReport(agentDir)))
    : null;
  const trace = buildArmTrace({ arm, sessionFiles, extensionReport: report, task: { name: taskId } });
  const answer = modelAnswerOf(sessionFiles);
  const quality = await checkTaskQuality(taskId, { answer, workspaceDir });
  const tokens = tokenMetricsOf(trace.turns);
  const ownCaptures = Array.isArray(mock?.captures) ? mock.captures.slice(capturesBefore) : [];
  const requestBytes = ownCaptures.map((capture) => capture.bytes ?? null);
  // The **ledger** of the arm. It is read from the disk after the arm,
  // so it holds every request the arm sent — and every request it
  // failed to send. The ledger is the authority; the mock only counts
  // what went over the wire in the offline acceptance.
  const ledgerView = await readArmLedger({
    ledgerDir, maxRequests, armLimits, experimentId, approval, budgetArm,
  });
  const observed = live === true
    ? {
      providerRequests: ledgerView.requests,
      requestBytes: [],
      hostCompactions: ledgerView.compactions,
    }
    : {
      providerRequests: ownCaptures.length,
      requestBytes,
    };
  const behaviour = behaviourMetricsOf({ trace, sessionFiles, latencyMs, observed });
  const tokensObserved = tokenMetricsOfProviderUsage(
    live === true
      ? ledgerView.usages
      : ownCaptures.map((capture) => capture.usage).filter((usage) => usage !== null && usage !== undefined),
  );
  const qualityMetrics = qualityMetricsOf({ quality, behaviour, limits });

  const record = {
    arm,
    budgetArm,
    taskId,
    started: true,
    hostRan: exitCode === 0,
    exitCode,
    sessionReadable: sessionFiles.length > 0,
    sessionId,
    agentDir,
    workspaceDir,
    storeDir,
    route: usedRoute,
    routeValid: usedRoute.valid,
    tokens,
    tokensObserved,
    behaviour,
    quality: qualityMetrics,
    trace: {
      calls: trace.calls.length,
      turns: trace.turns.length,
      hook: trace.hook,
      restore: trace.restore,
      compaction: trace.compaction,
      coverage: trace.coverage,
    },
    toolPalette: palette,
    hostOutputBytes: stdioBytes,
    hostOutput: hostOutput.slice(0, 4096),
    sessionFiles,
    answer,
    requestBytes,
    observed,
    // The **ledger** of the arm: the permits it took, with the outcome
    // and the usage of every request.
    ledger: ledgerView,
    // The **call ids** of the arm: the isolation check reads them
    // from the record, because the session files are gone by the time
    // the check runs.
    toolCallIds: toolResultsOf(sessionFiles).map((call) => call.id).filter(Boolean),
  };
  record.validity = validityOf(record);
  return record;
}

/**
 * Reads the **ledger** of one arm from the disk.
 *
 * The ledger is the authority on what left the machine: it holds one
 * permit per request, and the permit carries the outcome and the usage
 * of the request. The report is read **after** the arm, so it covers
 * the whole arm and not only the requests of this process.
 *
 * @param {object} options
 * @param {string} options.ledgerDir the directory of the ledger
 * @param {number} options.maxRequests the limit of the experiment
 * @param {object|null} options.armLimits the limits of the arms
 * @param {string|null} options.experimentId the identity of the experiment
 * @param {string|null} options.approval the release of the experiment
 * @param {string|null} options.budgetArm the arm to read
 * @returns {Promise<object>} the view of the arm
 */
export async function readArmLedger({
  ledgerDir, maxRequests, armLimits = null, experimentId = null,
  approval = null, budgetArm = null,
} = {}) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDir,
    maxRequests,
    e3Approval: approval ?? 'tk14-r15-offline-acceptance',
    humanE3Approved: true,
    label: 'mco-r15-benchmark',
    arm: budgetArm,
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: opened.code,
      requests: 0,
      attempts: [],
      usages: [],
      compactions: 0,
    };
  }
  const report = await ledger.report();
  const attempts = budgetArm === null
    ? report.attempts
    : report.attempts.filter((entry) => entry.arm === budgetArm);
  // Only the permits which **count**: a permit which was given back —
  // because another process took the last slot in the same instant —
  // occupies its file but not its budget.
  const spent = attempts.filter((entry) => entry.spent === true);
  return {
    ok: true,
    code: null,
    requests: spent.length,
    attempts,
    // The **usages** of the arm. A request whose route reported no
    // usage carries no usage — the figure stays UNKNOWN and is never
    // counted as zero.
    usages: spent
      .map((entry) => entry.usage)
      .filter((usage) => usage !== null && usage !== undefined),
    compactions: spent.filter((entry) => entry.purpose === 'compaction').length,
    arms: report.arms,
    limit: report.limit,
    remaining: report.remaining,
    blocked: report.blocked,
  };
}


/**
 * Runs **one A/B pair** of the R15 run.
 *
 * @param {object} options
 * @returns {Promise<object>} the pair
 */
export async function runPair({
  ompExe, taskId, mock, root, ledgerDir, maxRequests = R15_MAX_REQUESTS,
  armLimits = null, experimentId = null, approval = null, reasoning = false,
} = {}) {
  const order = [PILOT_ARMS.BYPASS, PILOT_ARMS.MCO];
  // The **budget arm** of each arm: the bypass arm is `A`, the MCO arm
  // is `B`. A request of an arm needs the permit of the experiment
  // **and** the permit of its arm — the arm budget is therefore a real
  // bound and not a label.
  const armA = await runArm({
    ompExe, taskId, arm: order[0], mock, root, ledgerDir, maxRequests,
    budgetArm: 'A', armLimits, experimentId, approval, reasoning,
  });
  const armB = await runArm({
    ompExe, taskId, arm: order[1], mock, root, ledgerDir, maxRequests,
    budgetArm: 'B', armLimits, experimentId, approval, reasoning,
  });
  // The **classification** and the **delta** are R14's own: the R15
  // measurement measures the same quality on the same tasks, and a
  // classification of its own would be a second truth.
  const classification = classifyPair({ armA, armB });
  const delta = tokenDeltaOf({ armA, armB, classification });
  const isolation = isolationOf(armA, armB);
  return {
    taskId,
    task: {
      title: R14_TASKS[taskId]?.title ?? null,
      difficulty: R14_TASKS[taskId]?.difficulty ?? null,
      toolPalette: R14_TASKS[taskId]?.toolPalette ?? null,
      limits: taskLimits(taskId),
    },
    order,
    armA,
    armB,
    classification,
    delta,
    isolation,
    ok: armA.started === true && armB.started === true && isolation.isolated === true,
  };
}

/* ------------------------------------------------------------------ */
/* The live run — E3 Nr. 11.                                          */
/* ------------------------------------------------------------------ */

/**
 * The **technical success** of one arm of the live run.
 *
 * The criteria are the ones of the release: the host ran, the answer
 * is there, the provider's usage is **complete**, the route is the
 * pinned one and the ledger is consistent. An arm which misses **one**
 * of them is not a measurement, and the run stops.
 *
 * @param {object} record the record of the arm
 * @returns {{ ok: boolean, code: string|null, detail: object }} the verdict
 */
export function liveArmSuccess(record) {
  const attempts = record?.ledger?.attempts ?? [];
  const requests = record?.ledger?.requests ?? 0;
  const answer = typeof record?.answer === 'string' ? record.answer.trim() : '';
  // The **answered** requests of the arm. A request which the route
  // answered carries a usage; a request which failed or was aborted
  // carries none — the provider billed nothing for it. The criterion
  // is therefore: every **answered** request carries its usage.
  const answered = attempts.filter((attempt) => attempt.outcome === 'ok');
  const answeredWithUsage = answered.filter((attempt) => attempt.usage !== null
    && attempt.usage !== undefined);
  const detail = {
    arm: record?.budgetArm ?? null,
    hostRan: record?.hostRan === true,
    answerPresent: answer.length > 0,
    requests,
    answered: answered.length,
    answeredWithUsage: answeredWithUsage.length,
    usageComplete: answered.length > 0 && answered.length === answeredWithUsage.length,
    // The **spent requests without a usage**. They do not fail the arm
    // — the host ran, the answer is there and the route is valid — but
    // their consumption is **UNKNOWN**, and the evaluation has to know
    // about them: the sums of the arm are lower bounds.
    spentWithoutUsage: attempts.filter((attempt) => attempt.spent === true
      && (attempt.usage === null || attempt.usage === undefined)).length,
    routeValid: record?.routeValid === true,
    refused: record?.ledger?.blocked ?? 0,
  };
  if (detail.hostRan !== true) {
    return { ok: false, code: R15_RUN_CODES.HOST_DID_NOT_RUN, detail };
  }
  if (detail.answerPresent !== true) {
    return { ok: false, code: R15_RUN_CODES.HOST_DID_NOT_RUN, detail };
  }
  if (detail.usageComplete !== true) {
    return { ok: false, code: R15_RUN_CODES.ARM_FAILED, detail };
  }
  if (detail.routeValid !== true) {
    return { ok: false, code: R15_RUN_CODES.ARM_FAILED, detail };
  }
  return { ok: true, code: null, detail };
}

/**
 * Runs **the live A/B pair**: arm A, then arm B.
 *
 * Arm B starts **only** when arm A met the technical success
 * criteria. A failed arm A ends the measurement: the finding is
 * secured and the second arm is **not** started.
 *
 * @param {object} options
 * @returns {Promise<object>} the pair
 */
export async function runLivePair({
  ompExe, taskId, root, ledgerDir, route, wireModelId, apiKey,
  maxRequests = R15_EXPERIMENT_LIMIT, armLimits = R15_ARM_LIMITS,
  experimentId = R15_EXPERIMENT_ID, approval = R15_EXPERIMENT_ID,
  allowedRoutes = [], onlyArm = null, previous = null, reasoning = false,
} = {}) {
  const arms = [];
  for (const entry of R15_LIVE_ARMS) {
    if (onlyArm !== null && entry.budgetArm !== onlyArm) {
      // The **other** arm of the pair was measured in an earlier run of
      // this experiment; its record is taken from there and is **not**
      // measured a second time.
      arms.push(previous?.[entry.budgetArm] ?? null);
      continue;
    }
    const record = await runArm({
      ompExe,
      taskId,
      arm: entry.arm,
      mock: null,
      root,
      ledgerDir,
      maxRequests,
      route,
      wireModelId,
      apiKey,
      budgetArm: entry.budgetArm,
      armLimits,
      experimentId,
      approval,
      allowedRoutes,
      reasoning,
    });
    arms.push(record);
    const success = liveArmSuccess(record);
    if (success.ok !== true) {
      return {
        taskId,
        order: R15_LIVE_ARMS.map((item) => item.arm),
        arms,
        armA: arms[0],
        armB: arms.length > 1 ? arms[1] : null,
        stopped: entry.budgetArm === 'A' ? 'arm-a-failed' : 'arm-b-failed',
        success,
        ok: false,
        note: 'a failed arm ends the measurement: the next arm is not started',
      };
    }
  }
  const [armA, armB] = arms;
  const classification = classifyPair({ armA, armB });
  const delta = tokenDeltaOf({ armA, armB, classification });
  const isolation = isolationOf(armA, armB);
  return {
    taskId,
    order: R15_LIVE_ARMS.map((item) => item.arm),
    arms,
    armA,
    armB,
    classification,
    delta,
    isolation,
    stopped: null,
    ok: isolation.isolated === true,
  };
}

/**
 * The **task** of the live run is fixed.
 *
 * The release covers **one** task: R14's task A, the log diagnosis. A
 * caller which names another task is refused **before** the first
 * request — the scope of the release is not a default, it is a limit.
 *
 * @param {string} taskId the task the caller named
 * @returns {{ ok: boolean, code: string|null }} the verdict
 */
export function liveTaskApproved(taskId) {
  if (taskId === R15_LIVE_TASK) return { ok: true, code: null };
  return { ok: false, code: R15_RUN_CODES.TASK_NOT_APPROVED };
}

/**
 * The **isolation gate** of the live run.
 *
 * The live run measures the effect of MCO. It may only do so when the
 * treatment is **isolated**: the bypass arm carries the controlled
 * transport and no MCO, and the MCO arm carries the laboratory
 * extension and compresses at least one tool result.
 *
 * The gate reads the **report of the isolation preflight** — a run of
 * the qualified host against the local mock, which observed the
 * extensions the host really loaded and the runtime effects they had.
 * It is **fail-closed**: a missing report, a report of another host
 * and a report with a contaminated bypass arm are all a refusal.
 *
 * @param {object|null} report the report of the isolation preflight
 * @returns {{ ok: boolean, code: string|null, detail: object }} the verdict
 */
export function isolationGate(report) {
  if (report === null || typeof report !== 'object') {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { reason: 'no isolation preflight was presented: the run is refused before the first request' },
    };
  }
  const detail = {
    report: report.ok === true,
    host: report.ompSha256 ?? null,
    expectedHosts: R15_QUALIFIED_OMP_SHA256S,
    bypass: report.arms?.bypass ?? null,
    mco: report.arms?.mco ?? null,
    negative: report.negative ?? null,
  };
  if (report.ok !== true) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the isolation preflight was not green' },
    };
  }
  const hostRuntime = qualifiedRuntimeForDigest(report.ompSha256 ?? null);
  if (hostRuntime === null) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the isolation preflight ran against another host' },
    };
  }
  if (typeof report.ompVersion === 'string' && report.ompVersion.length > 0
      && report.ompVersion !== hostRuntime.version) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the isolation preflight ran against another host' },
    };
  }
  const bypass = detail.bypass;
  const mco = detail.mco;
  if (bypass === null || mco === null) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the isolation preflight did not measure both arms' },
    };
  }
  // The **transport** has to be loaded in **both** arms: it is what
  // puts every request of the arm on the ledger.
  if (bypass.transportLoaded !== true || mco.transportLoaded !== true) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the controlled transport was not loaded in both arms' },
    };
  }
  // The **bypass arm** must be free of MCO: no extension, no hook, no
  // compression, no marker, no store write.
  if (bypass.mcoInstalled === true
    || (bypass.compressionApplied ?? 0) > 0
    || (bypass.storeWrites ?? 0) > 0
    || (bypass.markers ?? 0) > 0) {
    return {
      ok: false,
      code: R15_RUN_CODES.TREATMENT_CONTAMINATED,
      detail: { ...detail, reason: 'the bypass arm carried MCO: the treatment was not isolated' },
    };
  }
  // The **MCO arm** has to carry the treatment: the extension, the
  // hook, at least one compressed tool result, a store write and a
  // published reference.
  if (mco.mcoInstalled !== true
    || (mco.compressionApplied ?? 0) < 1
    || (mco.storeWrites ?? 0) < 1
    || (mco.referencesPublished ?? 0) < 1) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the MCO arm did not carry the treatment' },
    };
  }
  // The **negative test**: a contaminated bypass arm has to be
  // detected, and the start has to be refused before every external
  // request.
  const negative = detail.negative;
  if (negative === null
    || negative.detected !== true
    || negative.refused !== true
    || negative.externalRequests !== 0
    || negative.refusalCode !== R15_RUN_CODES.TREATMENT_CONTAMINATED) {
    return {
      ok: false,
      code: R15_RUN_CODES.ISOLATION_NOT_PROVEN,
      detail: { ...detail, reason: 'the negative test did not prove that a contaminated arm is refused' },
    };
  }
  return { ok: true, code: null, detail };
}

/**
 * The **view** of one arm, taken from a ledger report.
 *
 * @param {object} report the report of the ledger
 * @param {string|null} budgetArm the arm
 * @returns {object} the view of the arm
 */
export function armViewOf(report, budgetArm) {
  const attempts = budgetArm === null
    ? report.attempts
    : report.attempts.filter((entry) => entry.arm === budgetArm);
  // Only the permits which **count**: a permit which was given back —
  // because another process took the last slot in the same instant —
  // occupies its file but not its budget.
  const spent = attempts.filter((entry) => entry.spent === true);
  return {
    ok: true,
    code: null,
    requests: spent.length,
    attempts,
    // The **usages** of the arm. A request whose route reported no
    // usage carries no usage — the figure stays UNKNOWN and is never
    // counted as zero.
    usages: spent
      .map((entry) => entry.usage)
      .filter((usage) => usage !== null && usage !== undefined),
    compactions: spent.filter((entry) => entry.purpose === 'compaction').length,
    arms: report.arms,
    limit: report.limit,
    remaining: report.remaining,
    blocked: report.blocked,
  };
}

/**
 * Reads the **previous** run of the experiment and decides whether the
 * pair may be **completed**.
 *
 * The pair may only be completed when the arm which already ran met
 * the technical success criteria of the release. A **failed** arm ends
 * the measurement: the second arm is then not started.
 *
 * @param {object} options
 * @param {string|null} options.artifactPath the artifact of the previous run
 * @param {object} options.ledger the ledger of the experiment
 * @returns {Promise<object>} the decision
 */
export async function resumePair({ artifactPath = null, ledger }) {
  const target = artifactPath
    ?? path.resolve(SRC_DIR, '../artifacts/tk14-r15/controlled-run.json');
  /** @type {object|null} */
  let artifact = null;
  try {
    artifact = JSON.parse(await readFile(target, 'utf8'));
  } catch {
    artifact = null;
  }
  if (artifact === null) {
    return {
      ok: false,
      report: {
        ok: false,
        code: R15_RUN_CODES.LEDGER_ALREADY_SPENT,
        note: 'there is no previous run of the experiment to complete',
      },
    };
  }
  const report = await ledger.report();
  /** @type {Record<string, object|null>} */
  const previous = {};
  for (const entry of R15_LIVE_ARMS) {
    const record = artifact?.pair?.[entry.budgetArm === 'A' ? 'armA' : 'armB'] ?? null;
    previous[entry.budgetArm] = record === null ? null : {
      ...record,
      // The **ledger view** of the arm is taken from the disk, not from
      // the artifact: the permits are the record of what left the
      // machine.
      ledger: armViewOf(report, entry.budgetArm),
    };
  }
  const measured = R15_LIVE_ARMS.filter((entry) => previous[entry.budgetArm] !== null);
  if (measured.length !== 1) {
    return {
      ok: false,
      report: {
        ok: false,
        code: R15_RUN_CODES.LEDGER_ALREADY_SPENT,
        measured: measured.map((entry) => entry.budgetArm),
        note: 'the pair of the experiment was not measured by exactly one arm',
      },
    };
  }
  const measuredArm = measured[0].budgetArm;
  const success = liveArmSuccess(previous[measuredArm]);
  if (success.ok !== true) {
    return {
      ok: false,
      report: {
        ok: false,
        code: R15_RUN_CODES.ARM_FAILED,
        arm: measuredArm,
        success,
        note: 'the arm which already ran did not meet the technical success criteria: the measurement ends',
      },
    };
  }
  const onlyArm = R15_LIVE_ARMS
    .find((entry) => entry.budgetArm !== measuredArm)
    .budgetArm;
  // The arm which is about to run must not have spent anything yet: an
  // arm which already spent its budget may not spend more.
  if ((report.arms[onlyArm]?.spent ?? 0) > 0) {
    return {
      ok: false,
      report: {
        ok: false,
        code: R15_RUN_CODES.LEDGER_ALREADY_SPENT,
        arm: onlyArm,
        requests: report.requests,
        note: 'the arm which is about to run already spent its budget: a restart may not buy a second budget',
      },
    };
  }
  return { ok: true, previous, onlyArm, measuredArm, success };
}


/**
 * Runs **the live run**: the preconditions, the pair and the ledger.
 *
 * The preconditions run **before** the first external request: the
 * host has to be the qualified binary, the endpoint has to be the one
 * of the HTTP allowlist, the tailnet route has to be proven and the key
 * of the route has to be there. A precondition which fails ends the
 * run **without** a request.
 *
 * @param {object} options
 * @returns {Promise<object>} the report of the run
 */
export async function runLiveRun({
  ompExe, taskId = R15_LIVE_TASK, endpoint = R15_LIVE_ENDPOINT,
  model = R15_LIVE_MODEL, root = null, ledgerDir = null,
  maxRequests = R15_EXPERIMENT_LIMIT, armLimits = R15_ARM_LIMITS,
  experimentId = R15_EXPERIMENT_ID, approval = R15_EXPERIMENT_ID,
  resume = false, artifactPath = null, isolation = null,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: R15_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'the live run needs the absolute path of the qualified host',
    };
  }

  // The **isolation of the treatment** is the first gate of the live
  // run: it is checked **before** the host, the endpoint, the tailnet
  // route and the key, and therefore before every external request. A
  // pair whose treatment was not isolated measures the variance of the
  // model and not the effect of MCO.
  const isolationVerdict = isolationGate(isolation);
  if (isolationVerdict.ok !== true) {
    return {
      ok: false,
      code: isolationVerdict.code,
      taskId,
      isolation: isolationVerdict.detail,
      note: 'the treatment was not proven isolated: the run is refused before the first external request',
    };
  }

  // The **task** of the live run is fixed: the release covers exactly
  // one task. Another task is refused **before** the first request.
  const task = liveTaskApproved(taskId);
  if (task.ok !== true) {
    return {
      ok: false,
      code: task.code,
      taskId,
      approved: R15_LIVE_TASK,
      note: 'the release covers exactly one task; another task is refused before the first request',
    };
  }
  // The **qualification** of the host: the binary has to be a qualified
  // runtime. The **version** and the **SHA-256 digest** of the binary
  // have to match the same entry of the runtime registry — a version
  // number alone does not identify a build, because OMP replaces its own
  // executable in the background.
  const qualified = await verifyOmpRuntime(ompExe);
  if (qualified.ok !== true) {
    return {
      ok: false,
      code: R15_RUN_CODES.OMP_NOT_QUALIFIED,
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      expected: R15_QUALIFIED_OMP_SHA256S,
      note: 'the host is not a qualified runtime: version and digest do not match one entry of the registry',
    };
  }
  const digest = qualified.sha256;
  const ompVersion = qualified.version;

  // The **endpoint**: the one address of the HTTP allowlist, matched as
  // a whole string.
  const exception = httpExceptionFor(endpoint);
  if (exception === null) {
    return {
      ok: false,
      code: R15_RUN_CODES.ENDPOINT_NOT_ALLOWED,
      endpoint,
      note: 'the endpoint is not on the HTTP allowlist; the run is refused before the first request',
    };
  }

  // The **tailnet route**: the peer has to answer over Tailscale.
  const tailscale = await checkTailscaleRoute({ endpoint, probe: tailscaleProbe() });
  if (tailscale.ok !== true) {
    return {
      ok: false,
      code: R15_RUN_CODES.TAILSCALE_UNVERIFIED,
      endpoint,
      tailscale,
      note: 'the tailnet route could not be proven; the run is refused before the first request',
    };
  }

  // The **key** of the route. It is named by its variable and never
  // written into a file.
  const apiKey = process.env[PILOT_PROVIDER_KEY_VARIABLE] ?? null;
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    return {
      ok: false,
      code: R15_RUN_CODES.API_KEY_MISSING,
      variable: PILOT_PROVIDER_KEY_VARIABLE,
      note: 'the key of the route is missing; the run is refused before the first request',
    };
  }

  // The **route** of the transport and the **model on the wire**.
  const route = `${endpoint.replace(/\/+$/, '')}/chat/completions`;
  const wireModelId = wireModelOf(model);

  // The **ledger** of the experiment. It lives on the disk, so the
  // budget survives the end of the process which spent it.
  //
  // The path is **absolute**. The host runs in the workspace of its
  // arm, and a relative path would put the ledger of the extension into
  // the workspace instead of into the ledger of the experiment — two
  // ledgers with one policy, and a runner which reads the wrong one.
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r15-live-'));
  const ledgerPath = path.resolve(ledgerDir ?? path.join(parent, 'ledger'));
  await mkdir(ledgerPath, { recursive: true });
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-r15-live-run',
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: R15_RUN_CODES.LEDGER_MISMATCH,
      ledger: ledgerPath,
      detail: opened.detail,
      note: `the ledger refused to open: ${opened.code}`,
    };
  }

  // The **budget** of the experiment. The arm which is about to run
  // must not have spent anything yet: an arm which already spent its
  // budget may not spend more. The **other** arm may well have spent
  // its own — that is the pair, not a second budget.
  const before = await ledger.report();
  /** @type {object|null} */
  let previous = null;
  let onlyArm = null;
  if (resume === true) {
    const resumed = await resumePair({
      artifactPath, ledger, armLimits, maxRequests, experimentId, approval,
    });
    if (resumed.ok !== true) return resumed.report;
    previous = resumed.previous;
    onlyArm = resumed.onlyArm;
  } else {
    const spentArm = R15_LIVE_ARMS
      .map((entry) => entry.budgetArm)
      .find((arm) => (before.arms[arm]?.spent ?? 0) > 0);
    if (spentArm !== undefined) {
      return {
        ok: false,
        code: R15_RUN_CODES.LEDGER_ALREADY_SPENT,
        ledger: ledgerPath,
        arm: spentArm,
        requests: before.requests,
        note: 'the arm already spent its budget: a restart may not buy a second budget',
      };
    }
  }

  const pair = await runLivePair({
    ompExe,
    taskId,
    root: parent,
    ledgerDir: ledgerPath,
    route,
    wireModelId,
    apiKey,
    maxRequests,
    armLimits,
    experimentId,
    approval,
    allowedRoutes: [route],
    onlyArm,
    previous,
    // The **capability** of the wire model. The live route is
    // MiniMax-M3, which reasons; declaring it keeps the host from
    // probing it (7 tool-less requests per cold agent home).
    reasoning: reasoningCapabilityOf(model),
  });

  // The **ledger**, read from the disk after the run. The report of
  // the run is taken while the ledger still exists.
  const report = await ledger.report();
  // The **ledger view** of every arm is taken from the disk — also the
  // arm which was measured in an earlier run of the experiment. The
  // permits are the record of what left the machine, not the artifact
  // of a run.
  for (const [key, budgetArm] of [['armA', 'A'], ['armB', 'B']]) {
    const record = pair?.[key];
    if (record === null || record === undefined) continue;
    const view = armViewOf(report, budgetArm);
    record.ledger = view;
    record.tokensObserved = tokenMetricsOfProviderUsage(
      view.usages.map((usage) => ({
        prompt_tokens: usage.inputTokens ?? undefined,
        completion_tokens: usage.outputTokens ?? undefined,
        total_tokens: usage.reportedTotalTokens ?? undefined,
        cache_read_input_tokens: usage.cacheReadTokens ?? undefined,
        cache_creation_input_tokens: usage.cacheCreationTokens ?? undefined,
      })),
    );
    record.observed = {
      ...record.observed,
      providerRequests: view.requests,
      hostCompactions: view.compactions,
    };
  }
  const spent = report.requests;
  const armSpent = Object.fromEntries(
    Object.entries(report.arms).map(([arm, entry]) => [arm, entry.spent]),
  );
  const withinArmLimits = Object.entries(report.arms)
    .every(([arm, entry]) => entry.spent <= entry.limit);
  const withinExperiment = spent <= maxRequests;

  const failures = [];
  if (pair.ok !== true) failures.push(R15_RUN_CODES.ARM_FAILED);
  if (!withinArmLimits) failures.push(R15_RUN_CODES.LIMIT_EXCEEDED);
  if (!withinExperiment) failures.push(R15_RUN_CODES.LIMIT_EXCEEDED);

  return {
    ok: failures.length === 0,
    code: failures[0] ?? null,
    failures,
    mode: 'live',
    taskId,
    endpoint,
    route,
    model,
    wireModelId,
    ompExe,
    ompSha256: digest,
    ompVersion,
    tailscale: tailscale.detail ?? null,
    // The **proof of the isolation** which the run was allowed to
    // start with. The report is part of the artefact: a run without it
    // could not have started.
    isolation: isolationVerdict.detail,
    budget: {
      experiment: { limit: maxRequests, spent },
      arms: report.arms,
      armLimits,
      experimentId,
      approvalSha256: report.approvalSha256,
    },
    pair,
    ledger: {
      path: ledgerPath,
      requests: report.requests,
      blocked: report.blocked,
      limitReached: report.limitReached,
      attempts: report.attempts,
      arms: report.arms,
    },
    accounting: {
      armSpent,
      withinArmLimits,
      withinExperiment,
      note: 'the ledger counts the attempts, never the successes: a failed request is as spent as a successful one',
    },
    note: 'the run used the MCO-owned transport and the persistent ledger; every request passed the ledger immediately before the socket',
  };
}

/**
 * Runs the **controlled A/B run**.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string[]} [options.tasks] the tasks to run
 * @param {string} [options.root] the parent directory
 * @returns {Promise<object>} the report
 */
export async function runControlledRun({
  ompExe, tasks = R14_TASK_IDS, root = null, maxRequests = R15_OFFLINE_EXPERIMENT_LIMIT,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: R15_RUN_CODES.OMP_EXE_REQUIRED,
      pairs: [],
      note: 'the run needs the absolute path of the qualified host',
    };
  }
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r15-'));
  const ledgerDir = path.join(parent, 'ledger');
  await mkdir(ledgerDir, { recursive: true });

  // The **ledger** of the whole run. It is opened by the runner, so
  // that the policy of the run is the runner's, and it survives the
  // end of every arm.
  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDir,
    maxRequests,
    // The **arm budgets** of the offline run. A request of an arm
    // needs the permit of the experiment **and** the permit of its
    // arm, so the bound of an arm is a real bound and not a label.
    armLimits: R15_OFFLINE_ARM_LIMITS,
    experimentId: R15_OFFLINE_EXPERIMENT_ID,
    e3Approval: R15_OFFLINE_APPROVAL,
    humanE3Approved: true,
    label: 'mco-r15-controlled-run',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: R15_RUN_CODES.LEDGER_MISMATCH,
      pairs: [],
      note: `the ledger refused to open: ${opened.code}`,
    };
  }

  const pairs = [];
  let mockRequests = 0;
  /** @type {object} */
  let ledgerReport = { requests: 0, remaining: 0, limit: maxRequests, limitReached: false, blocked: 0, attempts: [] };
  try {
    for (const taskId of tasks) {
      const mock = await startR14Mock({ taskId });
      try {
        const pair = await runPair({
          ompExe, taskId, mock, root: parent, ledgerDir, maxRequests,
          armLimits: R15_OFFLINE_ARM_LIMITS,
          experimentId: R15_OFFLINE_EXPERIMENT_ID,
          approval: R15_OFFLINE_APPROVAL,
        });
        pairs.push(pair);
      } finally {
        await mock.close();
      }
    }
  } finally {
    // The **ledger** is read **before** the cleanup: the ledger lives
    // on the disk, and a ledger whose directory was removed reports
    // nothing. The report of the run is therefore taken while the
    // ledger still exists.
    ledgerReport = await ledger.report();
    mockRequests = pairs.reduce((sum, pair) => sum
      + (pair.armA?.observed?.providerRequests ?? 0)
      + (pair.armB?.observed?.providerRequests ?? 0), 0);
    if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  }

  // The **accounting**. Three counts have to agree, and they say
  // different things:
  //
  // - the **mock** counts the requests it **served**;
  // - the **transport** counts the requests it **dispatched** — the
  //   ones which left the machine;
  // - the **ledger** counts the permits it **granted**, including the
  //   ones whose request never went out, because the host abandoned it.
  //
  // A request the mock served and the transport did not dispatch is a
  // request which left the machine **uncontrolled** — that is the only
  // number which may not be zero. A permit which was granted for a
  // request which never left is not an egress leak; it is a spent slot
  // without a request, and it is reported under its own name.
  const dispatched = ledgerReport.dispatched ?? 0;
  const spentWithoutRequest = ledgerReport.requests - dispatched;
  const uncontrolled = mockRequests - dispatched;
  // A **negative** difference is not a leak: it is a request which left
  // the machine and which the peer did not answer — a failed request,
  // named under its own head. Only a **served** request which was not
  // dispatched is a request nobody controlled.
  const failedAfterDispatch = Math.max(0, -uncontrolled);
  const everyPairIsolated = pairs.every((pair) => pair.isolation?.isolated === true);
  const everyArmRan = pairs.every((pair) => pair.armA?.started === true && pair.armB?.started === true);
  const withinLimits = ledgerReport.requests <= maxRequests;
  const failures = [];
  if (!everyArmRan) failures.push(R15_RUN_CODES.HOST_DID_NOT_RUN);
  if (!everyPairIsolated) failures.push(R15_RUN_CODES.ISOLATION_BROKEN);
  if (uncontrolled > 0) failures.push(R15_RUN_CODES.UNCONTROLLED_REQUEST);
  if (!withinLimits) failures.push(R15_RUN_CODES.LIMIT_EXCEEDED);

  return {
    ok: failures.length === 0,
    code: failures[0] ?? null,
    failures,
    tasks: [...tasks],
    pairs,
    summary: classSummaryOf(pairs),
    balance: balanceOf(pairs),
    isolation: { everyPairIsolated, pairs: pairs.map((pair) => pair.isolation) },
    accounting: {
      mockRequests,
      ledgerRequests: ledgerReport.requests,
      uncontrolled,
      dispatched,
      spentWithoutRequest,
      failedAfterDispatch,
      outstanding: ledgerReport.outstanding ?? 0,
      limit: ledgerReport.limit,
      limitReached: ledgerReport.limitReached,
      blocked: ledgerReport.blocked,
      attempts: ledgerReport.attempts,
    },
    note: 'the model was the loopback mock and the transport was the MCO-owned one; no request left the loopback interface',
  };
}

/**
 * The **CLI** of the run.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  let ompExe = null;
  let tasks = [...R14_TASK_IDS];
  const index = argv.indexOf('--omp');
  if (index !== -1) ompExe = argv[index + 1] ?? null;
  const taskIndex = argv.indexOf('--tasks');
  if (taskIndex !== -1) {
    const raw = argv[taskIndex + 1] ?? '';
    tasks = raw.split(',').map((value) => value.trim()).filter((value) => value.length > 0);
  }
  if (ompExe === null) {
    return {
      ok: false,
      code: R15_RUN_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-r15-controlled-run.mjs --omp <absolute path to the qualified omp>',
    };
  }

  // The **live** mode: one A/B pair against the approved route, with
  // the confirmed budgets of the release.
  if (argv.includes('--live')) {
    const valueOf = (name, fallback) => {
      const at = argv.indexOf(name);
      return at === -1 ? fallback : (argv[at + 1] ?? fallback);
    };
    // The **isolation report** is mandatory: the live run refuses to
    // start without the proof that the treatment was isolated.
    const isolationPath = valueOf('--isolation', null);
    /** @type {object|null} */
    let isolation = null;
    if (isolationPath !== null) {
      isolation = JSON.parse(await readFile(path.resolve(isolationPath), 'utf8'));
    }
    const report = await runLiveRun({
      ompExe,
      taskId: valueOf('--tasks', R15_LIVE_TASK),
      endpoint: valueOf('--endpoint', R15_LIVE_ENDPOINT),
      model: valueOf('--model', R15_LIVE_MODEL),
      ledgerDir: valueOf('--ledger', null),
      maxRequests: Number.parseInt(valueOf('--request-limit', `${R15_EXPERIMENT_LIMIT}`), 10),
      approval: valueOf('--approval', R15_EXPERIMENT_ID),
      experimentId: valueOf('--experiment', R15_EXPERIMENT_ID),
      // `--resume` **completes** the pair of the experiment: the arm
      // which already ran is not measured a second time.
      resume: argv.includes('--resume'),
      isolation,
    });
    const out = path.resolve(
      SRC_DIR, '../', valueOf('--out', 'artifacts/tk14-r15/controlled-run.json'),
    );
    await mkdir(path.dirname(out), { recursive: true });
    await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    return report;
  }

  const report = await runControlledRun({ ompExe, tasks });
  const out = path.resolve(SRC_DIR, '../artifacts/tk14-r15/controlled-run.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    mode: report.mode ?? 'offline',
    pairs: report.pairs?.length ?? 0,
    accounting: report.accounting
      ? {
        mockRequests: report.accounting.mockRequests,
        ledgerRequests: report.accounting.ledgerRequests,
        uncontrolled: report.accounting.uncontrolled,
      }
      : null,
    budget: report.budget ?? null,
    ledger: report.ledger
      ? { requests: report.ledger.requests, arms: report.ledger.arms }
      : null,
    stopped: report.pair?.stopped ?? null,
    isolated: report.isolation?.everyPairIsolated ?? null,
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
