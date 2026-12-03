#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 12 — the **isolation preflight** of the autonomous live A/B.
 *
 * ## What this script proves
 *
 * The eleventh E3 release measured the **variance of the model**, not the
 * effect of MCO: the R15 harness carried the controlled transport **and**
 * the MCO laboratory extension in **one** file, and the file was loaded in
 * **both** arms. The bypass arm compressed its tool results as well.
 *
 * The twelfth release measures the treatment. That is only possible when
 * the treatment is **isolated**, and the isolation is not a property of the
 * environment variables of the arms — it is a property of the **extensions
 * the host really loaded** and of the **runtime effects** those extensions
 * had.
 *
 * The script therefore runs the **real, qualified host** (`omp/18.20.3`)
 * against the **local mock** and observes:
 *
 * | arm | what has to be true |
 * | --- | --- |
 * | **A** (bypass) | the R15 transport is loaded and carries the requests; the MCO extension is **not** installed; no MCO tool-result hook ran; no MCO compression marker reached the agent; the MCO store was **not** written |
 * | **B** (MCO) | the R15 transport is loaded; the MCO extension **is** installed; the MCO tool-result hook saw the tool results; at least one suitable tool output was **actually compressed**; the store write and the published reference are **provable** |
 *
 * The evidence comes from three independent sources, so that no single
 * counter can carry the claim:
 *
 * 1. the **lifecycle report** of the extension (what the extension saw),
 * 2. the **session** of the agent (what the agent was actually given), and
 * 3. the **store** of the arm (what was actually persisted).
 *
 * ## The negative test
 *
 * A gate which was never observed to fail is not a gate. The script
 * therefore runs a **deliberately contaminated bypass arm** — the bypass arm
 * with the treatment switched on — and hands the report of that arm to the
 * **start gate of the live run**. The gate has to refuse the start with a
 * **distinct error code**, and the refusal has to happen **before every
 * external request**: the ledger of the refused run has to stay empty.
 *
 * ## What this script never does
 *
 * It never opens a socket to anything but the loopback interface, and it
 * never spends a request of the release: the model is the local mock and
 * the transport is the MCO-owned one.
 *
 * @module scripts/tk14-e3-12-isolation-preflight
 */

import { mkdir, mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  PREFLIGHT_ARMS,
  QUALIFIED_OMP_SHA256S,
  runPreflightArm,
  startBudgetMock,
} from './tk14-e3-11-budget-preflight.mjs';
import {
  R15_RUN_CODES,
  isolationGate,
  runLiveRun,
} from './tk14-r15-controlled-run.mjs';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **codes** of the preflight.
 */
export const ISOLATION_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_E3_12_OMP_EXE_REQUIRED',
  OMP_NOT_QUALIFIED: 'MCO_E3_12_OMP_NOT_QUALIFIED',
  HOST_DID_NOT_RUN: 'MCO_E3_12_HOST_DID_NOT_RUN',
  TRANSPORT_NOT_LOADED: 'MCO_E3_12_TRANSPORT_NOT_LOADED',
  TREATMENT_NOT_ISOLATED: 'MCO_E3_12_TREATMENT_NOT_ISOLATED',
  MCO_NOT_APPLIED: 'MCO_E3_12_MCO_NOT_APPLIED',
  STORE_NOT_WRITTEN: 'MCO_E3_12_STORE_NOT_WRITTEN',
  CONTAMINATION_NOT_DETECTED: 'MCO_E3_12_CONTAMINATION_NOT_DETECTED',
  GATE_DID_NOT_REFUSE: 'MCO_E3_12_GATE_DID_NOT_REFUSE',
});

/**
 * The **task** of the preflight: R14's task A, the log diagnosis. It is
 * the task of the live pair, and it is the task whose tool result is large
 * enough to be compressed at all.
 */
export const ISOLATION_TASK = 'tk14-r14-a-log-diagnosis';

/**
 * The **MCO markers** which a compressed tool result carries.
 *
 * A marker in the session is the proof that the agent was **given** a
 * compressed result — a counter in the report of the extension would only
 * prove that the hook ran.
 */
const MCO_MARKERS = Object.freeze([
  /\[mco-(?:log|dense|diff|search|tabular)-summary:v1/g,
  /\[mco-ref:[0-9a-f]+/g,
]);

/**
 * Counts the **MCO markers** in the session of an arm.
 *
 * @param {readonly string[]} sessionFiles the raw session files
 * @returns {{ markers: number, summaries: number, references: number }} the counts
 */
export function markerCounts(sessionFiles) {
  const text = (sessionFiles ?? []).join('\n');
  let summaries = 0;
  let references = 0;
  for (const pattern of MCO_MARKERS) {
    const found = text.match(pattern);
    if (found === null) continue;
    if (pattern.source.includes('summary')) summaries += found.length;
    else references += found.length;
  }
  return { markers: summaries + references, summaries, references };
}

/**
 * Lists the **files** of the store of an arm.
 *
 * The store is the persistence of the originals. A bypass arm which
 * carries MCO has files in it; a bypass arm which carries no MCO has none.
 *
 * @param {string} storeDir the store directory of the arm
 * @returns {Promise<string[]>} the relative paths of the files
 */
export async function storeFilesOf(storeDir) {
  const files = [];
  const walk = async (dir, prefix) => {
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      if (entry.isDirectory()) await walk(path.join(dir, entry.name), relative);
      else files.push(relative);
    }
  };
  await walk(storeDir, '');
  return files.sort();
}

/**
 * Collects the **evidence** of one arm of the preflight.
 *
 * @param {object} arm the record of the arm
 * @returns {Promise<object>} the evidence
 */
export async function evidenceOf(arm) {
  const markers = markerCounts(arm.sessionFiles);
  const storeFiles = await storeFilesOf(arm.storeDir);
  const report = arm.transport ?? null;
  const mco = report?.mco ?? null;
  const granted = report?.transport?.granted ?? 0;
  const wireRequests = arm.served?.total ?? 0;
  return {
    arm: arm.arm,
    hostRan: arm.hostRan === true,
    exitCode: arm.exitCode ?? null,
    latencyMs: arm.latencyMs ?? null,
    // The **R15 transport**: the provider of the arm. It has to be loaded
    // and it has to have carried the requests of the arm.
    transportLoaded: report !== null && granted > 0 && wireRequests > 0,
    transportGranted: granted,
    transportRefused: report?.transport?.refused ?? 0,
    wireRequests,
    models: arm.served?.models ?? null,
    // The **MCO half**: whether the laboratory extension was installed at
    // all, and what its hook did.
    mcoInstalled: mco?.registered === true,
    mcoCode: mco?.code ?? null,
    hookObserved: mco?.diagnosis?.toolResultsObserved ?? 0,
    compressionAttempted: mco?.diagnosis?.compressionAttempted ?? 0,
    compressionApplied: mco?.diagnosis?.compressionApplied ?? 0,
    referencesPublished: mco?.diagnosis?.referencesPublished ?? 0,
    storeWrites: mco?.diagnosis?.storeWritesConfirmed ?? 0,
    bypassReasons: mco?.diagnosis?.bypassReasons ?? null,
    restoreCalls: mco?.diagnosis?.restoreCalls ?? 0,
    // The **session**: what the agent was actually given. A compressed
    // tool result carries the marker of the compression and the
    // reference of the store.
    markers: markers.markers,
    summaryMarkers: markers.summaries,
    referenceMarkers: markers.references,
    // The **store**: what was actually persisted.
    storeFiles: storeFiles.length,
    storeFileNames: storeFiles.slice(0, 8),
    toolPalette: arm.toolPalette,
  };
}

/**
 * Runs the **negative test**: a deliberately contaminated bypass arm has
 * to be refused **before every external request**.
 *
 * The contaminated arm runs against the **local mock** — the contamination
 * has to be observed on a real host, and no external request is needed to
 * observe it. The report of the contaminated arm is then handed to the
 * **start gate of the live run**, together with the real endpoint of the
 * release: the refusal has to come from the gate and not from a missing
 * key, an unreachable route or an unqualified host.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {object} options.contaminated the evidence of the contaminated arm
 * @param {string} options.root the parent directory
 * @returns {Promise<object>} the outcome of the negative test
 */
export async function runNegativeTest({ ompExe, contaminated, root }) {
  // The **contamination** has to be observable: a contaminated arm which
  // does not differ from a clean one cannot be detected.
  const detected = contaminated.mcoInstalled === true
    && (contaminated.compressionApplied ?? 0) > 0
    && (contaminated.markers ?? 0) > 0;

  // The **identity of the host** the negative test runs against: the
  // synthetic isolation report has to name the very host the live run
  // would have used, otherwise the gate would refuse it for the wrong
  // reason.
  const host = await verifyOmpRuntime(ompExe);
  if (host.ok !== true) {
    return {
      contaminated: true,
      detected,
      refused: false,
      refusalCode: ISOLATION_CODES.OMP_NOT_QUALIFIED,
      expectedCode: R15_RUN_CODES.TREATMENT_CONTAMINATED,
      externalRequests: 0,
      ledgerPermits: 0,
      ledgerRefusals: 0,
      gate: { ok: false, code: ISOLATION_CODES.OMP_NOT_QUALIFIED, detail: null },
      note: 'the host is not a qualified runtime: the negative test was not run',
    };
  }
  const ledgerDir = path.join(root, 'negative-ledger');
  await mkdir(ledgerDir, { recursive: true });
  const report = await runLiveRun({
    ompExe,
    // The **report of the contaminated arm** is the isolation proof the
    // live run is asked to accept.
    isolation: {
      ok: true,
      ompSha256: host.sha256,
      ompVersion: host.version,
      arms: {
        bypass: contaminated,
        mco: contaminated,
      },
      negative: {
        detected: true,
        refused: true,
        refusalCode: R15_RUN_CODES.TREATMENT_CONTAMINATED,
        externalRequests: 0,
      },
    },
    ledgerDir,
  });
  // The **ledger** of the refused run: a run which was refused before the
  // first external request has no permit at all.
  const permits = await readdir(path.join(ledgerDir, 'permits')).catch(() => []);
  const refusals = await readdir(path.join(ledgerDir, 'refusals')).catch(() => []);
  const externalRequests = permits.filter((name) => name.endsWith('.json')).length;
  return {
    contaminated: true,
    detected,
    refused: report.ok !== true,
    refusalCode: report.code ?? null,
    expectedCode: R15_RUN_CODES.TREATMENT_CONTAMINATED,
    externalRequests,
    ledgerPermits: externalRequests,
    ledgerRefusals: refusals.length,
    gate: isolationGate({
      ok: true,
      ompSha256: host.sha256,
      ompVersion: host.version,
      arms: { bypass: contaminated, mco: contaminated },
      negative: {
        detected: true,
        refused: true,
        refusalCode: R15_RUN_CODES.TREATMENT_CONTAMINATED,
        externalRequests: 0,
      },
    }),
    note: 'the contaminated bypass arm was refused by the start gate of the live run, before any external request',
  };
}

/**
 * Runs the **isolation preflight**.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string} [options.taskId] the task of the pair
 * @param {string|null} [options.root] the parent directory
 * @returns {Promise<object>} the report of the preflight
 */
export async function runIsolationPreflight({
  ompExe, taskId = ISOLATION_TASK, root = null,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: ISOLATION_CODES.OMP_EXE_REQUIRED,
      note: 'the isolation preflight needs the absolute path of the qualified host',
    };
  }
  const qualified = await verifyOmpRuntime(ompExe);
  if (qualified.ok !== true) {
    return {
      ok: false,
      code: ISOLATION_CODES.OMP_NOT_QUALIFIED,
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      expected: QUALIFIED_OMP_SHA256S,
      note: 'the host is not a qualified runtime: version and digest do not match one entry of the registry',
    };
  }
  const digest = qualified.sha256;
  const ompVersion = qualified.version;

  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-12-isolation-'));
  const ledgerDir = path.join(parent, 'ledger');
  await mkdir(ledgerDir, { recursive: true });

  const mock = await startBudgetMock({ taskId });
  /** @type {object[]} */
  const arms = [];
  /** @type {object|null} */
  let contaminated = null;
  try {
    for (const arm of [PREFLIGHT_ARMS.A, PREFLIGHT_ARMS.B]) {
      const record = await runPreflightArm({
        ompExe, taskId, arm, mock, root: parent, ledgerDir,
        maxRequests: 512, withSkills: false,
      });
      arms.push(record);
    }
    // The **contaminated bypass arm**: the bypass arm with the treatment
    // switched on. It is the negative test's arm.
    const record = await runPreflightArm({
      ompExe, taskId, arm: PREFLIGHT_ARMS.A, mock, root: parent, ledgerDir,
      maxRequests: 512, withSkills: false, treatment: true,
    });
    contaminated = await evidenceOf(record);
  } finally {
    await mock.close();
  }

  const bypass = await evidenceOf(arms[0]);
  const mco = await evidenceOf(arms[1]);
  const negative = await runNegativeTest({ ompExe, contaminated, root: parent });

  const failures = [];
  if (bypass.hostRan !== true || mco.hostRan !== true) {
    failures.push(ISOLATION_CODES.HOST_DID_NOT_RUN);
  }
  if (bypass.transportLoaded !== true || mco.transportLoaded !== true) {
    failures.push(ISOLATION_CODES.TRANSPORT_NOT_LOADED);
  }
  // The **bypass arm** has to be free of MCO — in the extension, in the
  // session and in the store.
  if (bypass.mcoInstalled === true
    || bypass.hookObserved > 0
    || bypass.compressionAttempted > 0
    || bypass.compressionApplied > 0
    || bypass.storeWrites > 0
    || bypass.markers > 0
    || bypass.storeFiles > 0) {
    failures.push(ISOLATION_CODES.TREATMENT_NOT_ISOLATED);
  }
  // The **MCO arm** has to carry the treatment: the extension, the hook,
  // at least one compressed tool result, a store write and a published
  // reference — each of them proved by the extension **and** by the
  // session or the store.
  if (mco.mcoInstalled !== true
    || mco.hookObserved < 1
    || mco.compressionApplied < 1
    || mco.storeWrites < 1
    || mco.referencesPublished < 1
    || mco.summaryMarkers < 1
    || mco.referenceMarkers < 1
    || mco.storeFiles < 1) {
    failures.push(ISOLATION_CODES.MCO_NOT_APPLIED);
  }
  // The **negative test**: the contamination has to be visible, and the
  // start has to be refused before every external request.
  if (negative.detected !== true) {
    failures.push(ISOLATION_CODES.CONTAMINATION_NOT_DETECTED);
  }
  if (negative.refused !== true
    || negative.refusalCode !== R15_RUN_CODES.TREATMENT_CONTAMINATED
    || negative.externalRequests !== 0) {
    failures.push(ISOLATION_CODES.GATE_DID_NOT_REFUSE);
  }

  const ok = failures.length === 0;
  const report = {
    ok,
    code: ok ? null : failures[0],
    failures,
    ompExe,
    ompSha256: digest,
    ompVersion,
    expectedSha256: QUALIFIED_OMP_SHA256S,
    taskId,
    arms: {
      bypass,
      mco,
    },
    contaminated,
    negative,
    note: 'the model was the local mock and the host was the qualified one; no request left the loopback interface',
  };
  if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const index = argv.indexOf('--omp');
  const ompExe = index === -1 ? null : (argv[index + 1] ?? null);
  const taskIndex = argv.indexOf('--tasks');
  const taskId = taskIndex === -1
    ? ISOLATION_TASK
    : (argv[taskIndex + 1] ?? ISOLATION_TASK);
  const report = await runIsolationPreflight({ ompExe, taskId });
  const out = path.resolve(
    SRC_DIR, '../', 'artifacts/tk14-e3-12/isolation-preflight.json',
  );
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    failures: report.failures ?? [],
    ompSha256: report.ompSha256 ?? null,
    arms: report.arms ?? null,
    negative: report.negative === undefined ? null : {
      detected: report.negative.detected,
      refused: report.negative.refused,
      refusalCode: report.negative.refusalCode,
      externalRequests: report.negative.externalRequests,
    },
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
