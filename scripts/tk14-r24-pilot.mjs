#!/usr/bin/env node
/**
 * TK-14 / R24 — der **autonome Wirksamkeits-Pilot**.
 *
 * ## Was dieses Modul ist
 *
 * Das R21 hat den Pilot **geplant**: drei Aufgaben, fünf Wiederholungen,
 * 15 A/B-Paare, 30 Arme, ein hartes Request-Maximum von 360. Das R24
 * **fährt** diesen Plan gegen die freigegebene Live-Route und wertet ihn
 * aus.
 *
 * Das Modul ist eine **Ausführungsumgebung**, kein Experiment-Design:
 * der Plan, die Metrik, die Effektgröße, die Aggregation, das Intervall,
 * das Qualitätskriterium und die Vertrauensklassen kommen **unverändert**
 * aus dem R20-Protokoll und dem R21-Plan. Das R24 ändert genau eine
 * Sache an der Methodik, und diese eine Sache ist in §3 benannt.
 *
 * ## Die eine methodische Änderung: die symmetrische Werkzeugpalette
 *
 * Das R20 §3.2 verlangt, dass die Werkzeugpalette in **beiden** Armen
 * **identisch** ist — einschließlich `mco_restore_original`. Im
 * Bypass-Arm ist das Restore-Werkzeug funktionslos, damit die
 * Behandlung die einzige Variable bleibt. Ein Werkzeugunterschied ist
 * ein **Konfund**: er verändert die Wahl des Modells, unabhängig von
 * der Kompression.
 *
 * `toolPaletteOf()` des R14 fügt das Restore-Werkzeug **nur** dem
 * MCO-Arm hinzu. Das ist für den R14-Mock egal (dessen Agent ist
 * skriptgesteuert) und für einen Live-Lauf **nicht** korrekt: der Host
 * verweigert einen Bypass-Arm, der das Werkzeug nennt, weil nur die
 * MCO-Hälfte es registriert. Die E3-Nr.--14-Läufe liefen deshalb mit
 * **asymmetrischer** Palette (`bash` gegen `bash,mco_restore_original`) —
 * genau den Konfund, den das R20-Protokoll ausschließt.
 *
 * Das R24 löst das mit einer eigenen Extension
 * (`fixtures/tk14-r24-symmetric-extension.ts`): sie lädt in **beiden**
 * Armen die MCO-eigene Transport- und die Registrierungshälfte und
 * versetzt den Bypass-Arm in den inerten Zustand, indem sie dort **keine
 * Freigabe** mintet. Die Erweiterungsfabrik dokumentiert das Verhalten
 * selbst:
 *
 * > No approval: the extension loads and registers its tool, but every
 * > mutation stays in bypass.
 *
 * `symmetricPaletteOf()` liefert deshalb die Palette des R20-Plans:
 * `{…taskPalette, mco_restore_original}` in **beiden** Armen.
 *
 * ## Die vier Unsymmetrien, die der Pilot kontrolliert
 *
 * | # | Unsymmetrie | Kontrolle |
 * |---|---|---|
 * | U1 | **Reihenfolge** der Arme | je Aufgabe balanciert und randomisiert (`buildPilotPlan`), die Slotreihenfolge über die Aufgaben gemischt |
 * | U2 | **Zustand** des Arbeitsbereichs | je Arm ein frisches, disjunktes Verzeichnis (Agenten-Heim, Workspace, Store, `LOCALAPPDATA`) |
 * | U3 | **Werkzeugpalette** | symmetrisch (siehe oben) |
 * | U4 | **Provider-Cache** | **nicht** kontrollierbar; der Cache ist global und über Läufe persistent. Er wird als Kovariate gemessen, nicht behauptet |
 *
 * ## Was der Pilot **nicht** behauptet
 *
 * Fünf Wiederholungen je Aufgabe tragen **keinen** Wirksamkeitsclaim:
 * das R20 verlangt zwanzig (bei 15 % angenommener gepaarter Streuung).
 * Der Pilot meldet die **Messung** und ihre **Grenze**. Die Entscheidung
 * POSITIVE / NEGATIVE / INCONCLUSIVE ist eine Entscheidung **über den
 * Pilot**, nicht über das Produkt — sie sagt aus, was dieser Lauf
 * trägt, und der Bericht benennt die Bedingungen, unter denen ein
 * belastbarer Claim zusätzlich nötig wäre.
 *
 * ## Die Reihenfolge der Ereignisse
 *
 * 1. **Vor** dem ersten externen Request: die Gates (Host-Qualifikation,
 *    Endpunkt-Allowlist, Tailscale-Route, Schlüssel, Ledger-Policy,
 *    Isolationsnachweis).
 * 2. **Während** des Laufs: jedes Request passiert das persistente
 *    Ledger unmittelbar vor dem Socket. Das Ledger kennt die Arm- und
 *    Experimentgrenzen und verweigert **vor** dem Socket.
 * 3. **Nach** dem Lauf: die Auswertung über genau die R20-Regeln.
 *
 * Usage:
 *   node scripts/tk14-r24-pilot.mjs --omp <absolute path to the qualified omp>
 *                                   [--smoke] [--json]
 *
 * @module scripts/tk14-r24-pilot
 */

import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_LIVE_ENDPOINT,
  R15_LIVE_MODEL,
  R15_PROVIDER,
  R15_MODEL,
  R15_EXTENSION,
  armViewOf,
  liveArmSuccess,
  r15ExtensionReport,
} from './tk14-r15-controlled-run.mjs';
import {
  PILOT_ARMS,
  PILOT_PROVIDER_KEY_VARIABLE,
  checkTailscaleRoute,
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
import { buildArmTrace } from './tk14-arm-trace.mjs';
import {
  behaviourMetricsOf,
  qualityMetricsOf,
  tokenMetricsOf,
  tokenMetricsOfProviderUsage,
  validityOf,
} from './tk14-r14-metrics.mjs';
import {
  sessionFilesOf,
  sessionIdOf,
  routeOf,
} from './tk14-r14-autonomous.mjs';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';

import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';

import { reasoningCapabilityOf } from './tk14-model-capability.mjs';
import { wireModelOf } from './tk14-controlled-context-replay.mjs';
import { buildPilotPlan, R21_SCOPE, R21_MAX_REQUESTS, R21_REQUESTS_PER_ARM } from './tk14-r21-pilot-plan.mjs';
import {
  R20_ARMS,
  R20_STATISTICS,
  aggregateEffects,
  boundsOfCell,
  makeRandom,
  measureArm,
  shuffle,
} from './tk14-r20-protocol.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **symmetric extension** of the R24 pilot.
 *
 * The R15 extension installs the MCO half — and with it the registration
 * of the restore tool — only in the MCO arm. A bypass arm which named
 * `mco_restore_original` was therefore refused by the host with
 * `Unknown tool in --tools`. The R24 extension loads the same two halves
 * in **both** arms and puts the bypass arm into its inert state by not
 * minting an approval: the tool is registered, every mutation stays in
 * bypass.
 */
export const R24_EXTENSION = path.resolve(
  SRC_DIR, '../fixtures/tk14-r24-symmetric-extension.ts',
);

/**
 * The **suite** of a run: the accessors the harness needs from a task
 * set.
 *
 * The R24 harness was written for the R14 fixtures. The R25 suite has
 * its own tasks, its own limits and its own checkers — and **its own**
 * quality rules. Binding them through one object keeps **one**
 * implementation of the arm and makes the difference between two
 * benchmarks a **parameter** instead of a fork.
 *
 * @typedef {object} PilotSuite
 * @property {(taskId: string) => string} paletteOf the tool palette of a task
 * @property {(taskId: string) => object} limitsOf the limits of a task
 * @property {(taskId: string) => string} promptOf the prompt of a task
 * @property {(taskId: string, targetDir: string) => Promise<void>} materializeOf writes the workspace
 * @property {(taskId: string, options: object) => Promise<object>} qualityOf the quality of an arm
 */

/**
 * The **R14 suite**: the fixtures of the R24 run.
 */
export const R24_R14_SUITE = Object.freeze({
  paletteOf: (taskId) => symmetricPaletteOf(taskId),
  limitsOf: (taskId) => taskLimits(taskId),
  promptOf: (taskId) => taskPrompt(taskId),
  materializeOf: (taskId, targetDir) => materializeTask(taskId, targetDir),
  qualityOf: (taskId, options) => checkTaskQuality(taskId, options),
});


/**
 * The **identity** of the R24 pilot.
 *
 * The experiment identifier and the approval token are bound into the
 * policy of the persistent ledger: a process which presents another
 * identity is refused before the first request.
 */
export const R24_EXPERIMENT_ID = 'e3-2026-11-18-autonomous-effectiveness-pilot-r24';

/**
 * The **approval** of the R24 pilot.
 *
 * The token is a secret and is therefore never written into an artefact;
 * the ledger records its digest.
 */
export const R24_APPROVAL = 'e3-2026-11-18-autonomous-effectiveness-pilot-r24';

/**
 * The **arm limits** of the pilot: twelve requests per arm.
 *
 * The figure is the R21 derivation — twice the observed maximum of an arm
 * over the two real live runs (6). It is carried over unchanged.
 */
export const R24_ARM_LIMITS = Object.freeze({ A: R21_REQUESTS_PER_ARM, B: R21_REQUESTS_PER_ARM });

/**
 * The **arm budgets** of the pilot, one pair per **slot**.
 *
 * The limit of an arm is a limit **per arm of a slot**, not per arm of
 * the whole experiment: the R21 budget is `30 arms × 12 = 360`, and
 * every arm of every slot carries its own budget of twelve.
 *
 * The persistent ledger charges an arm budget **cumulatively**: the
 * permit of an arm is refused once that arm has spent its limit, and
 * the count covers every process which ever presented that arm id. A
 * single pair of arm ids (`A` and `B`) would therefore exhaust the
 * budget after the first slot and refuse every arm of every later slot
 * — the run would finish with fifteen identical, empty cells.
 *
 * Each slot therefore carries its **own** arm ids (`A0`, `B0`, `A1`, …)
 * and each of them carries the limit of twelve. The experiment limit
 * stays the sum of all of them: 30 × 12 = 360.
 *
 * @param {number} slots the number of slots of the pilot
 * @returns {Readonly<Record<string, number>>} the arm limits
 */
export function armLimitsOf(slots) {
  const limits = {};
  for (let slot = 0; slot < slots; slot += 1) {
    limits[`A${slot}`] = R21_REQUESTS_PER_ARM;
    limits[`B${slot}`] = R21_REQUESTS_PER_ARM;
  }
  return Object.freeze(limits);
}

/**
 * The **arm id** of one arm of one slot.
 *
 * @param {string} arm the arm (`A` or `B`)
 * @param {number} slot the index of the slot
 * @returns {string} the arm id
 */
export function armIdOf(arm, slot) {
  return `${arm}${slot}`;
}

/**
 * The **hard maximum** of the pilot: 360 requests.
 */
export const R24_EXPERIMENT_LIMIT = R21_MAX_REQUESTS;

/**
 * The **codes** of the R24 pilot.
 */
export const R24_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_R24_OMP_EXE_REQUIRED',
  OMP_NOT_QUALIFIED: 'MCO_R24_OMP_NOT_QUALIFIED',
  ENDPOINT_NOT_ALLOWED: 'MCO_R24_ENDPOINT_NOT_ALLOWED',
  TAILSCALE_UNVERIFIED: 'MCO_R24_TAILSCALE_UNVERIFIED',
  API_KEY_MISSING: 'MCO_R24_API_KEY_MISSING',
  LEDGER_MISMATCH: 'MCO_R24_LEDGER_MISMATCH',
  LEDGER_ALREADY_SPENT: 'MCO_R24_LEDGER_ALREADY_SPENT',
  ISOLATION_NOT_PROVEN: 'MCO_R24_ISOLATION_NOT_PROVEN',
  ARM_FAILED: 'MCO_R24_ARM_FAILED',
  BUDGET_EXCEEDED: 'MCO_R24_BUDGET_EXCEEDED',
  STOP_CONDITION: 'MCO_R24_STOP_CONDITION',
});

/**
 * The **symmetric tool palette** of a task.
 *
 * The R20 §3.2 requires the palette to be identical in both arms, the
 * restore tool included. The restore tool is functional in the MCO arm
 * only; in the bypass arm it has no original to restore, which is what
 * makes the treatment the only difference between the arms.
 *
 * @param {string} taskId the task
 * @returns {string} the comma-separated palette
 */
export function symmetricPaletteOf(taskId) {
  const base = R14_TASKS[taskId]?.toolPalette ?? 'bash';
  return base.includes('mco_restore_original') ? base : `${base},mco_restore_original`;
}

/**
 * The **environment** of one arm.
 *
 * The environment carries the policy of the experiment to the arm. Every
 * request of the arm needs the permit of the experiment **and** the
 * permit of its arm, so the arm limit is a real bound and not a label.
 *
 * @param {object} options
 * @returns {object} the environment
 */
function isolatedEnvironment({
  agentDir, storeDir, localAppData, ledgerDir, route, modelId, maxRequests,
  budgetArm, armLimits, experimentId, approval, allowedRoutes, apiKey,
  wireModelId, treatment, reasoning,
}) {
  return {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    // The host's own update is switched off: the measurement must not be
    // able to replace the binary it runs against.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    LOCALAPPDATA: localAppData,
    APPDATA: localAppData,
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    MCO_PILOT_STORE_DIR: storeDir,
    MCO_TK15_LEDGER_DIR: path.resolve(ledgerDir),
    // The **treatment** of the arm: the laboratory extension is the
    // difference between the two arms and belongs to the MCO arm alone.
    MCO_TK15_TREATMENT: treatment === true ? '1' : '0',
    MCO_TK15_ROUTE: route,
    MCO_TK15_MODEL_ID: modelId,
    MCO_TK15_MAX_REQUESTS: String(maxRequests),
    MCO_TK15_WIRE_MODEL_ID: wireModelId ?? modelId,
    MCO_TK15_ARM: budgetArm ?? '',
    MCO_TK15_REASONING: reasoning === true ? '1' : '0',
    MCO_TK15_ARM_LIMITS: armLimits === null
      ? ''
      : Object.entries(armLimits).map(([arm, limit]) => `${arm}=${limit}`).join(','),
    MCO_TK15_EXPERIMENT_ID: experimentId ?? '',
    MCO_TK15_E3_APPROVAL: approval ?? R24_APPROVAL,
    MCO_TK15_ALLOWED_ROUTES: allowedRoutes.join('\n'),
    MCO_TK15_API_KEY: apiKey ?? '',
    // A stray key from the environment must not leak into the run.
    ANTHROPIC_API_KEY: '',
    OPENAI_API_KEY: '',
    MINIMAX_API_KEY: '',
  };
}

/**
 * Runs **one arm** of the R24 pilot.
 *
 * @param {object} options
 * @returns {Promise<object>} the record of the arm
 */
export async function runArm({
  ompExe, taskId, arm, root, ledgerDir, maxRequests, budgetArm, armLimits,
  experimentId, approval, route, wireModelId, apiKey, allowedRoutes, reasoning,
  suite = R24_R14_SUITE,
}) {
  const limits = suite.limitsOf(taskId);
  const temp = await mkdtemp(path.join(root, `r24-${budgetArm}-`));
  const agentDir = path.join(temp, 'agent');
  const workspaceDir = path.join(temp, 'workspace');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(agentDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await suite.materializeOf(taskId, workspaceDir);

  const requestedModel = `${R15_PROVIDER}/${R15_MODEL}`;
  await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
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

  // The **overlay**: the host's own retry and fallback behaviour is
  // bounded for this process only.
  const overlayPath = path.join(temp, 'overlay.yml');
  await writeFile(overlayPath, `${JSON.stringify({
    retry: { enabled: false, maxRetries: 0, modelFallback: false },
  }, null, 2)}\n`, 'utf8');

  const palette = suite.paletteOf(taskId);
  const args = [
    '--no-extensions',
    '--no-skills',
    '--no-title',
    `--model=${requestedModel}`,
    '--approval-mode=yolo',
    `--tools=${palette}`,
    `--max-time=${Math.ceil(limits.maxWallClockMs / 1000)}`,
    `--config=${overlayPath}`,
    `--extension=${R24_EXTENSION}`,
    '-p',
    suite.promptOf(taskId),
  ];

  const startedAt = Date.now();
  const child = spawn(ompExe, args, {
    cwd: workspaceDir,
    env: isolatedEnvironment({
      agentDir, storeDir, localAppData, ledgerDir, route, modelId: R15_MODEL,
      maxRequests, budgetArm, armLimits, experimentId, approval, allowedRoutes,
      apiKey, wireModelId,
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

  const sessionFiles = await sessionFilesOf(agentDir);
  const sessionId = sessionIdOf(sessionFiles);
  const usedRoute = routeOf(sessionFiles, requestedModel);
  // The **lifecycle report** of the extension. Both arms load the
  // extension — the tool registration and the transport are identical —
  // so both arms report. The report is what proves the **isolation**:
  // the bypass arm must show no admitted mutation, the MCO arm must
  // show at least one compression.
  const report = await r15ExtensionReport(agentDir);
  // The reader of the R15 merges the `mco` block of the extension into
  // the top level, so the lifecycle fields sit **there** and not under
  // `mco`.
  const isolation = {
    treatment: arm === PILOT_ARMS.MCO,
    approvalMinted: report?.approvalMinted ?? null,
    admitted: report?.admitted ?? null,
    opened: report?.opened ?? null,
    released: report?.released ?? null,
    code: report?.code ?? null,
    authority: report?.authority ?? null,
    // The **proof** of the isolation of this arm: the MCO arm must have
    // admitted the mutation, the bypass arm must not have.
    isolated: arm === PILOT_ARMS.MCO
      ? report?.admitted === true
      : report?.admitted !== true && report?.opened !== true,
  };
  const trace = buildArmTrace({ arm, sessionFiles, extensionReport: report, task: { name: taskId } });
  const answer = modelAnswerOf(sessionFiles);
  const quality = await suite.qualityOf(taskId, { answer, workspaceDir });
  const tokens = tokenMetricsOf(trace.turns);
  const behaviour = behaviourMetricsOf({ trace, sessionFiles, latencyMs, observed: null });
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
    isolation,
    // The **diagnosis** of the compression path of this arm.
    diagnosis: report?.diagnosis ?? null,
    tokens,
    tokensObserved: { totalTokensIncludingCache: null },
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
    latencyMs,
    answer,
    toolCallIds: toolResultsOf(sessionFiles).map((call) => call.id).filter(Boolean),
  };
  record.validity = validityOf(record);
  return record;
}

/**
 * Reads the **ledger** of the pilot and returns the view of every arm.
 *
 * The ledger is the authority on what left the machine: it holds one
 * permit per request, and the permit carries the outcome and the usage of
 * the request.
 *
 * @param {object} options
 * @returns {Promise<object>} the report of the ledger
 */
export async function readLedger({ ledgerDir, maxRequests, armLimits, experimentId, approval }) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDir,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-r24-pilot',
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return { ok: false, code: opened.code, detail: opened.detail, attempts: [], arms: {}, requests: 0 };
  }
  const report = await ledger.report();
  return {
    ok: true,
    code: null,
    requests: report.requests,
    dispatched: report.dispatched ?? null,
    outstanding: report.outstanding ?? null,
    blocked: report.blocked,
    limitReached: report.limitReached,
    arms: report.arms,
    limit: report.limit,
    remaining: report.remaining,
    approvalSha256: report.approvalSha256,
    attempts: report.attempts,
  };
}

/**
 * The **view of one arm** of the ledger.
 *
 * @param {object} report the report of the ledger
 * @param {string} budgetArm the arm
 * @returns {object} the view
 */
export function armLedgerView(report, budgetArm) {
  return armViewOf(report, budgetArm);
}

/**
 * The **per-arm measurement** of the pilot.
 *
 * The measurement is derived from the ledger — the permits which carry
 * the usage of every request — and from the session of the arm. A permit
 * which was granted but never settled carries **no** usage: the sum of
 * the arm is then a lower bound, and it says so.
 *
 * @param {object} options
 * @returns {object} the measurement
 */
export function measureArmOf({ record, ledgerView }) {
  const attempts = ledgerView?.attempts ?? [];
  const spent = attempts.filter((attempt) => attempt.spent === true);
  const measurement = measureArm(attempts.map((attempt) => ({
    spent: attempt.spent,
    dispatched: attempt.dispatched,
    outcome: attempt.outcome,
    usage: attempt.usage ?? null,
    status: attempt.status ?? null,
  })));
  const usages = spent
    .map((attempt) => attempt.usage)
    .filter((usage) => usage !== null && usage !== undefined);
  const observed = tokenMetricsOfProviderUsage(usages.map((usage) => ({
    prompt_tokens: usage.inputTokens ?? undefined,
    completion_tokens: usage.outputTokens ?? undefined,
    total_tokens: usage.reportedTotalTokens ?? undefined,
    cache_read_input_tokens: usage.cacheReadTokens ?? undefined,
    cache_creation_input_tokens: usage.cacheCreationTokens ?? undefined,
  })));
  return {
    ...measurement,
    observed,
    requestsSpent: spent.length,
    /** The **extra calls** of the agent: the turns, the tool calls and the restores. */
    agentSteps: {
      turns: record?.trace?.turns?.length ?? 0,
      toolCalls: record?.trace?.calls ?? 0,
      restoreCalls: record?.trace?.restore?.calls ?? 0,
      restoreSuccesses: record?.trace?.restore?.successes ?? 0,
      restoreFailures: record?.trace?.restore?.failures ?? 0,
      compressions: record?.behaviour?.compressionApplied ?? 0,
      originalBytes: record?.behaviour?.originalBytes ?? 0,
      compressedBytes: record?.behaviour?.compressedBytes ?? 0,
      // The **diagnosis** of the compression path: how many tool results
      // the host handed over, how many of them were **eligible**, and how
      // many were really compressed. The three figures separate "the
      // workload contained nothing compressible" from "the mechanism did
      // not work".
      toolResultsObserved: record?.diagnosis?.toolResultsObserved ?? 0,
      compressionEligible: record?.diagnosis?.compressionEligible ?? 0,
      compressionAttempted: record?.diagnosis?.compressionAttempted ?? 0,
    },
    latencyMs: record?.latencyMs ?? null,
    quality: record?.quality ?? null,
    validity: record?.validity ?? null,
    isolation: record?.isolation ?? null,
    answered: spent.filter((attempt) => attempt.outcome === 'ok').length,
    withoutUsage: spent.filter((attempt) => attempt.usage === null
      || attempt.usage === undefined).length,
    aborted: spent.filter((attempt) => ['aborted', 'abandoned', 'reserved'].includes(attempt.outcome)).length,
  };
}

/**
 * The **stop conditions** of the pilot, evaluated after every slot.
 *
 * Every condition is **technical**: it watches the state of the run, not
 * its result. A stop condition never looks at the effectiveness — that
 * would be efficacy peeking, and the R20 forbids it.
 *
 * @param {object} options
 * @returns {object|null} the fired condition, or `null`
 */
export function stopConditionOf({ cells, maxRequests, spent }) {
  if (spent > maxRequests) {
    return { id: 'S5-arm-limit-reached', fired: true, detail: `the experiment spent ${spent} of ${maxRequests} permits` };
  }
  // **S1** — three consecutive arms of a slot without any usage.
  const recent = cells.slice(-2);
  const withoutUsage = recent.flatMap((cell) => [cell?.arms?.A, cell?.arms?.B])
    .filter((arm) => arm !== undefined && arm !== null);
  if (withoutUsage.length >= 3 && withoutUsage.every((arm) => arm.withoutUsage > 0
    && arm.requestsSpent > 0 && arm.answered === 0)) {
    return { id: 'S1-missing-usage-streak', fired: true, detail: 'three consecutive arms reported no usage' };
  }
  // **S2** — the share of requests without a usage exceeds 20 %.
  const total = cells.flatMap((cell) => [cell?.arms?.A, cell?.arms?.B])
    .filter(Boolean);
  const requests = total.reduce((sum, arm) => sum + arm.requestsSpent, 0);
  const missing = total.reduce((sum, arm) => sum + arm.withoutUsage, 0);
  if (requests > 0 && missing / requests > 0.2) {
    return { id: 'S2-missing-usage-share', fired: true, detail: `${missing} of ${requests} requests carried no usage` };
  }
  // **S4** — two consecutive slots with an aborted arm.
  const lastTwo = cells.slice(-2);
  if (lastTwo.length === 2 && lastTwo.every((cell) => [cell?.arms?.A, cell?.arms?.B]
    .some((arm) => arm !== undefined && arm !== null && arm.aborted > 0 && arm.answered === 0))) {
    return { id: 'S4-host-abort-streak', fired: true, detail: 'two consecutive slots ended in an aborted arm' };
  }
  // **S6** — the treatment was not in effect. The condition distinguishes
  // three very different facts:
  //
  // 1. the workload contained **nothing compressible** (the arm saw tool
  //    results, none of them eligible) — that is a fact about the task,
  //    not a failed treatment;
  // 2. the strategy **declined** an eligible result because the
  //    compressed output would not have been strictly smaller
  //    (`MCO_COMPRESS_RESULT_ERROR`) — that is the conservative
  //    profitability guard working as designed;
  // 3. the compression path **failed** — any other core reason.
  //
  // Only the third case ends the pilot.
  const last = cells[cells.length - 1];
  const mco = last?.arms?.B;
  const coreReasons = last?.arms?.B?.record?.diagnosis?.coreReasons ?? {};
  const failedReasons = Object.keys(coreReasons)
    .filter((reason) => reason !== 'MCO_COMPRESS_RESULT_ERROR');
  if (failedReasons.length > 0) {
    return {
      id: 'S6-compression-path-failed',
      fired: true,
      detail: `the compression path of the MCO arm reported ${failedReasons.join(', ')}`,
    };
  }
  if (mco !== undefined && mco !== null && mco.agentSteps?.compressions === 0
      && (mco.agentSteps?.compressionEligible ?? 0) > 0
      && Object.keys(coreReasons).length === 0) {
    return {
      id: 'S6-treatment-not-applied',
      fired: true,
      detail: `the MCO arm had ${mco.agentSteps.compressionEligible} eligible tool result(s) and compressed none`,
    };
  }
  // **S8** — the treatment was not isolated: the bypass arm admitted a
  // mutation, or the MCO arm did not. A pair whose treatment was not
  // isolated measures the variance of the model and not the effect of
  // the compression.
  const isolationBroke = [last?.arms?.A, last?.arms?.B].some((arm) => arm !== undefined
    && arm !== null && arm.isolation !== undefined && arm.isolation.isolated !== true);
  if (isolationBroke) {
    return {
      id: 'S8-treatment-not-isolated',
      fired: true,
      detail: 'an arm did not report an isolated treatment',
    };
  }
  return null;
}

/**
 * Runs the **pilot**.
 *
 * @param {object} options
 * @returns {Promise<object>} the report of the pilot
 */
export async function runPilot({
  ompExe, limit = null, root = null, endpoint = R15_LIVE_ENDPOINT,
  model = R15_LIVE_MODEL, ledgerDir = null, approval = R24_APPROVAL,
  experimentId = R24_EXPERIMENT_ID, apiKey = null,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return { ok: false, code: R24_CODES.OMP_EXE_REQUIRED, note: 'the pilot needs the absolute path of the qualified host' };
  }

  // **Gate 1** — the host is a qualified runtime, by version **and**
  // digest. A version number alone does not identify a build.
  const qualified = await verifyOmpRuntime(ompExe);
  if (qualified.ok !== true) {
    return {
      ok: false,
      code: R24_CODES.OMP_NOT_QUALIFIED,
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      note: 'the host is not a qualified runtime: version and digest do not match one entry of the registry',
    };
  }

  // **Gate 2** — the endpoint is the one address of the allowlist.
  const exception = httpExceptionFor(endpoint);
  if (exception === null) {
    return {
      ok: false,
      code: R24_CODES.ENDPOINT_NOT_ALLOWED,
      endpoint,
      note: 'the endpoint is not on the HTTP allowlist; the run is refused before the first request',
    };
  }

  // **Gate 3** — the tailnet route is proven.
  const tailscale = await checkTailscaleRoute({ endpoint, probe: tailscaleProbe() });
  if (tailscale.ok !== true) {
    return {
      ok: false,
      code: R24_CODES.TAILSCALE_UNVERIFIED,
      endpoint,
      tailscale,
      note: 'the tailnet route could not be proven; the run is refused before the first request',
    };
  }

  // **Gate 4** — the key of the route is in hand. It is named by its
  // variable and never written into a file.
  const key = apiKey ?? process.env[PILOT_PROVIDER_KEY_VARIABLE] ?? null;
  if (typeof key !== 'string' || key.length === 0) {
    return {
      ok: false,
      code: R24_CODES.API_KEY_MISSING,
      variable: PILOT_PROVIDER_KEY_VARIABLE,
      note: 'the key of the route is missing; the run is refused before the first request',
    };
  }

  const route = `${endpoint.replace(/\/+$/, '')}/chat/completions`;
  const wireModelId = wireModelOf(model);
  const reasoning = reasoningCapabilityOf(model);

  // **The plan**: the R21 pilot plan, unchanged. The seed makes it a
  // function; the digest is its identity.
  const plan = buildPilotPlan();
  const cells = plan.cells.slice(0, limit ?? plan.cells.length);

  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r24-pilot-'));
  const ledgerPath = path.resolve(ledgerDir ?? path.join(parent, 'ledger'));
  await mkdir(ledgerPath, { recursive: true });

  // **Gate 5** — the ledger of this experiment is **new**. A ledger which
  // already spent its budget is refused: a restart may not buy a second
  // budget.
  // The **arm budgets**: one pair of arms per slot, each with the limit
  // of twelve. The experiment limit stays the sum of all of them.
  const armLimits = armLimitsOf(cells.length);
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests: R24_EXPERIMENT_LIMIT,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-r24-pilot',
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return {
      ok: false,
      code: R24_CODES.LEDGER_MISMATCH,
      ledger: ledgerPath,
      detail: opened.detail,
      note: `the ledger refused to open: ${opened.code}`,
    };
  }
  const before = await ledger.report();
  if (before.requests > 0) {
    return {
      ok: false,
      code: R24_CODES.LEDGER_ALREADY_SPENT,
      ledger: ledgerPath,
      requests: before.requests,
      note: 'the ledger of this experiment already spent its budget: a restart may not buy a second budget',
    };
  }

  const results = [];
  let stopped = null;
  for (const [slot, cell] of cells.entries()) {
    // The **order** of the plan is the pre-registered order: it is
    // balanced per task and randomised, and the slot order is mixed
    // across the tasks.
    const first = cell.order[0] === R20_ARMS.BYPASS ? PILOT_ARMS.BYPASS : PILOT_ARMS.MCO;
    const second = first === PILOT_ARMS.BYPASS ? PILOT_ARMS.MCO : PILOT_ARMS.BYPASS;
    // The **budget arm** of an arm of a slot: `A<slot>` and `B<slot>`.
    // The id carries the slot, because the ledger charges an arm budget
    // cumulatively over every process which ever presented it.
    const budgetOf = (arm) => armIdOf(arm === PILOT_ARMS.BYPASS ? 'A' : 'B', slot);
    const arms = {};
    for (const arm of [first, second]) {
      const record = await runArm({
        ompExe,
        taskId: cell.taskId,
        arm,
        root: parent,
        ledgerDir: ledgerPath,
        maxRequests: R24_EXPERIMENT_LIMIT,
        budgetArm: budgetOf(arm),
        armLimits,
        experimentId,
        approval,
        route,
        wireModelId,
        apiKey: key,
        allowedRoutes: [route],
        reasoning,
      });
      const view = armLedgerView(await readLedger({
        ledgerDir: ledgerPath,
        maxRequests: R24_EXPERIMENT_LIMIT,
        armLimits,
        experimentId,
        approval,
      }), budgetOf(arm));
      record.ledger = view;
      const measurement = measureArmOf({ record, ledgerView: view });
      // The arm of the pair is the **budget arm without the slot**: the
      // analysis groups by the arm of the plan, not by the budget id.
      arms[arm === PILOT_ARMS.BYPASS ? 'A' : 'B'] = { ...measurement, record };
      const success = liveArmSuccess(record);
      if (success.ok !== true) {
        // A failed arm ends the **measurement of the pair**; the pilot
        // continues with the next slot, because the R20 forbids to
        // replace a slot and the balance counts every arm.
        arms[arm === PILOT_ARMS.BYPASS ? 'A' : 'B'].failure = success;
      }
    }
    const pair = {
      taskId: cell.taskId,
      repetition: cell.repetition,
      order: cell.order,
      index: cell.index,
      arms,
    };
    results.push(pair);
    const spent = (await ledger.report()).requests;
    const fired = stopConditionOf({ cells: results, maxRequests: R24_EXPERIMENT_LIMIT, spent });
    if (fired !== null && results.length < cells.length) {
      stopped = fired;
      break;
    }
  }

  const finalReport = await ledger.report();
  const ledgerSummary = {
    path: ledgerPath,
    requests: finalReport.requests,
    dispatched: finalReport.dispatched ?? null,
    blocked: finalReport.blocked,
    limitReached: finalReport.limitReached,
    arms: finalReport.arms,
    limit: finalReport.limit,
    remaining: finalReport.remaining,
    approvalSha256: finalReport.approvalSha256,
  };

  return {
    ok: stopped === null,
    code: stopped?.id ?? null,
    schema: 'mco-r24-autonomous-pilot/v1',
    at: new Date().toISOString(),
    plan: {
      digest: plan.digest,
      seed: plan.seed,
      tasks: plan.tasks,
      repetitions: plan.repetitions,
      plannedCells: plan.cells.length,
      executedCells: results.length,
      balance: plan.balance ?? null,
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
      experimentLimit: R24_EXPERIMENT_LIMIT,
      // The arm budgets are **per slot**: one pair of arms per slot,
      // each with the limit of twelve.
      armLimits,
      requestsPerArm: R21_REQUESTS_PER_ARM,
      spent: finalReport.requests,
      remaining: finalReport.remaining,
    },
    ledger: ledgerSummary,
    stopped,
    pairs: results,
    releaseTrustBasis: null,
  };
}

/**
 * The **CLI** of the pilot.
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
      code: R24_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-r24-pilot.mjs --omp <absolute path to the qualified omp>',
    };
  }
  const ledgerIndex = argv.indexOf('--ledger');
  const ledgerDir = ledgerIndex === -1 ? null : path.resolve(argv[ledgerIndex + 1]);
  const rootIndex = argv.indexOf('--root');
  const root = rootIndex === -1 ? null : path.resolve(argv[rootIndex + 1]);
  const smokeIndex = argv.indexOf('--smoke');
  const limit = smokeIndex === -1 ? null : Number.parseInt(argv[smokeIndex + 1] ?? '2', 10);
  const report = await runPilot({
    ompExe,
    ledgerDir,
    root,
    limit: Number.isSafeInteger(limit) && limit > 0 ? limit : null,
  });
  const outputIndex = argv.indexOf('--output');
  if (outputIndex !== -1) {
    const target = path.resolve(argv[outputIndex + 1]);
    await mkdir(path.dirname(target), { recursive: true });
    await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  }
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  process.stdout.write(`${JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    stopped: report.stopped ?? null,
    budget: report.budget ?? null,
    pairs: report.pairs?.length ?? 0,
    note: report.note ?? null,
  }, null, 2)}\n`);
  if (report.ok !== true) process.exitCode = 1;
}
