#!/usr/bin/env node
/**
 * TK-14 / R31 — der **Preflight** und die **schreibgeschützte
 * Readiness-Akte** des Live-Canary.
 *
 * ## Was der Preflight ist
 *
 * Er entscheidet **eine** Frage: darf der vorregistrierte Canary aus
 * `scripts/tk14-r31-protocol.mjs` überhaupt starten? Er prüft die fünf
 * Vorbedingungen und **jede** ist an eine mechanische Prüfung gebunden — keine
 * ist eine Zusage.
 *
 * | Vorbedingung | Prüfung |
 * |---|---|
 * | P1 S2-1-Disposal | `scripts/tk14-r31-disposal-probe.mjs` — zwei deterministische Sonden |
 * | P2 Timing-Flake | der Befund von P1 plus die Lastläufe des Berichts |
 * | P3 Erweiterungen | Inventar je Arm: Datei, Existenz, Digest, **und ob sie die Messkette trägt** |
 * | P4 Digests | Implementierungs-, Laufzeit-, Klon- und Konfigurationsdigests |
 * | P5 Plan und Akte | Plan-Digest plus **einmalige** Readiness-Akte (`wx`) |
 *
 * ## Was der Preflight **nicht** tut
 *
 * Kein Providerrequest. Kein `omp` gegen die Route. Kein Verzeichnis außer
 * dem übergebenen Ausgabeverzeichnis wird geschrieben. Die Readiness-Akte
 * wird **nicht überschrieben**: ein zweiter Lauf mit anderem Inhalt endet mit
 * Exit 3.
 *
 * Usage:
 *   node scripts/tk14-r31-preflight.mjs [--output <dir>] [--markdown] [--skip-probe]
 *
 * @module scripts/tk14-r31-preflight
 */

import { createHash } from 'node:crypto';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ARM_EXTENSION as R31_ARM_EXTENSION,
  MEASUREMENT_EXTENSION as R31_MEASUREMENT_EXTENSION,
  R31_ACCEPTANCE,
  R31_ARMS,
  R31_ARM_RUNS,
  R31_BLOCK,
  R31_BLOCK_ID,
  R31_BUDGET,
  R31_CONTEXT_MODE,
  R31_CONTEXT_MODE_THRESHOLD_BYTES,
  R31_LIMITS,
  R31_MODEL,
  R31_PROTOCOL_VERSION,
  R31_REFERENCE,
  R31_RELEASE_TRUST_BASIS,
  R31_RULE_DIGESTS,
  R31_RUNTIME,
  R31_TASK,
  armManifest,
  implementationDigest,
  canonicalPlan,
  checkBudgetConsistency,
  checkReference,
  largestFixtureBytes,
  planDigest,
} from './tk14-r31-protocol.mjs';
import { R30_ARM_IDS, paletteOf } from './tk14-r30-protocol.mjs';
import { runDisposalProbes } from './tk14-r31-disposal-probe.mjs';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Die **Schema** der Readiness-Akte. */
export const R31_PREFLIGHT_SCHEMA = 'mco-r31-readiness/v1';

/**
 * Die **Implementierungsdateien**, deren Digest die Akte nennt.
 *
 * Der Satz ist **größer** als der des R30: er enthält den Canary-Plan, die
 * Sonde, diesen Preflight und die Messkette, die der Canary benutzt. Die
 * R30-Liste bleibt daneben bestehen und wird **nicht** umgeschrieben.
 *
 * @type {readonly string[]}
 */
export const R31_IMPLEMENTATIONS = Object.freeze([
  'scripts/tk14-r31-protocol.mjs',
  'scripts/tk14-r31-disposal-probe.mjs',
  'scripts/tk14-r31-preflight.mjs',
  'scripts/tk14-r30-protocol.mjs',
  'scripts/tk14-r27-protocol.mjs',
  'scripts/tk14-r27-budget.mjs',
  'scripts/tk14-r27-task-suite.mjs',
  'scripts/tk14-r27-task-checkers.mjs',
  'scripts/tk14-r27-runner.mjs',
  'scripts/tk14-egress-budget.mjs',
  'scripts/tk14-r25-consumption.mjs',
  'scripts/tk14-r22-isolation.mjs',
  'packages/mco-adapter-omp/src/tk15-benchmark-transport.js',
  'packages/mco-adapter-omp/src/tk12-omp-extension.js',
  'packages/mco-adapter-omp/src/tk12-reference-adapter.js',
  'packages/mco-adapter-omp/src/tk14-mco-v1.js',
  'packages/mco-adapter-omp/src/tk14-runtime-pin.js',
  'packages/mco-core/src/selection/index.js',
  'packages/mco-core/src/selection/selector.js',
  'packages/mco-core/src/selection/chunker.js',
  'packages/mco-core/src/selection/salience.js',
  'fixtures/tk14-r30-arm-extension.ts',
  'fixtures/tk14-r31-measurement-extension.ts',
]);

/**
 * Die **Konfigurationsdateien**, deren Digest die Akte nennt.
 *
 * Sie sind keine Implementierung, sondern der **Zustand**, den ein Lauf
 * vorfindet. Ein anderer Digest ist ein anderer Lauf.
 *
 * @type {readonly string[]}
 */
export const R31_CONFIGURATIONS = Object.freeze([
  'fixtures/tk14-r17-update-suppression.yml',
  'package.json',
  'package-lock.json',
]);

/**
 * Der Digest einer Datei; fehlt sie, ist der Digest `null` — nicht `''`.
 *
 * @param {string} file
 * @returns {Promise<string|null>}
 */
export async function digestOf(file) {
  const content = await readFile(file).catch(() => null);
  return content === null ? null : createHash('sha256').update(content).digest('hex');
}

/**
 * Die Digests einer Dateiliste.
 *
 * @param {readonly string[]} files
 * @returns {Promise<Record<string, string|null>>}
 */
export async function digestsOf(files) {
  const result = {};
  for (const relative of files) {
    result[relative] = await digestOf(path.resolve(REPO, relative));
  }
  return result;
}

/**
 * Das **Erweiterungs-Inventar** der vier Arme.
 *
 * Für jeden Arm: welche Datei geladen wird, ob sie existiert, ihr Digest —
 * und ob sie die **Messkette** trägt (Transport + Ledger). Die letzte Spalte
 * ist der Grund, warum dieser Preflight überhaupt eine Readiness-Akte
 * schreibt: ein Arm ohne Messkette spendet Providerrequests, die **kein**
 * Ledger sieht.
 *
 * @param {object} [options]
 * @param {string} [options.contextModeRoot]
 * @returns {Promise<object[]>}
 */
export async function extensionInventory({
  contextModeRoot = process.env.MCO_TK31_CONTEXT_MODE_ROOT
    ?? process.env.MCO_TK30_CONTEXT_MODE_ROOT
    ?? 'C:/tmp-mco/context-mode',
} = {}) {
  const measurement = path.resolve(REPO, R31_MEASUREMENT_EXTENSION);
  const armExtension = path.resolve(REPO, R31_ARM_EXTENSION);
  const cloneExtension = path.resolve(contextModeRoot, R31_CONTEXT_MODE.extensionFile);
  const sources = {
    measurement: await readFile(measurement, 'utf8').catch(() => ''),
    arm: await readFile(armExtension, 'utf8').catch(() => ''),
    clone: await readFile(cloneExtension, 'utf8').catch(() => ''),
  };
  // The measurement chain is a **source** finding, named as such: the transport
  // and the persistent ledger are what make a request visible.
  const carriesChain = (source) => /createBenchmarkTransport/.test(source)
    && /PersistentEgressBudget/.test(source)
    && /registerProvider/.test(source);
  // The wire model is **not** the registered id. A chain which defaults to the
  // internal id sends a request the route does not serve; the first A5 live run
  // proved that the answer then carries zeros which the ledger records as a
  // confirmed measurement. The chain must refuse to install without a named
  // wire model, and it must never fall back to the internal id.
  const namesWireModel = /MCO_TK15_WIRE_MODEL_ID/.test(sources.measurement)
    && /wireModelId\.length === 0\) return undefined/.test(sources.measurement);
  const fallsBackToInternalId = /MCO_TK15_WIRE_MODEL_ID\s*\?\?\s*modelId/.test(sources.measurement);
  return Promise.all(R30_ARM_IDS.map(async (armId) => {
    const arm = R31_ARMS[armId];
    const treatment = arm.extension === null
      ? null
      : arm.extension === 'mco' ? armExtension : cloneExtension;
    const treatmentSource = treatment === null
      ? ''
      : (treatment === armExtension ? sources.arm : sources.clone);
    return {
      arm: armId,
      treatment: arm.treatment,
      // **Two** extensions per arm: the chain first, the treatment second. They
      // are listed separately because they answer different questions.
      measurementExtension: {
        file: R31_MEASUREMENT_EXTENSION,
        exists: sources.measurement.length > 0,
        sha256: await digestOf(measurement),
        carriesMeasurementChain: carriesChain(sources.measurement),
        // A chain which installs without a wire model, or which falls back to
        // the registered id, is not a measurement chain: it is a request with
        // an unpinned model.
        namesWireModel,
        fallsBackToInternalId,
      },
      treatmentExtension: treatment === null
        ? null
        : {
          file: path.relative(REPO, treatment).replaceAll('\\', '/'),
          exists: treatmentSource.length > 0,
          sha256: await digestOf(treatment),
        },
    };
  }));
}

/**
 * Die **statischen** Prüfungen — Plan, Budget, Blockwahl, Palette, Regeln.
 *
 * @returns {object[]}
 */
function staticChecks() {
  const reference = checkReference();
  const budget = checkBudgetConsistency();
  const fixtureBytes = largestFixtureBytes(R31_TASK.taskId);
  const palettes = R30_ARM_IDS.map((armId) => [armId, paletteOf(R31_TASK.taskId, armId)]);
  const base = new Set(paletteOf(R31_TASK.taskId, 'A').split(','));
  const paletteOnlyRestore = R30_ARM_IDS.every((armId) => {
    const arm = new Set(paletteOf(R31_TASK.taskId, armId).split(','));
    const extra = [...arm].filter((name) => !base.has(name));
    const missing = [...base].filter((name) => !arm.has(name));
    const expected = R31_ARMS[armId].restoreTool === true ? ['mco_restore_original'] : [];
    return missing.length === 0
      && extra.length === expected.length
      && extra.every((name) => expected.includes(name));
  });
  return [
    {
      id: 'the-frozen-r30-reference-is-unchanged',
      ok: reference.ok === true,
      detail: reference,
    },
    {
      id: 'the-canary-plan-digest-is-reproducible',
      ok: planDigest().length === 64 && planDigest() === planDigest(),
      detail: { digest: planDigest(), version: R31_PROTOCOL_VERSION },
    },
    {
      id: 'the-canary-budget-is-64-requests-in-four-arms',
      ok: budget.ok === true && R31_BUDGET.maxRequests === 64 && R31_BUDGET.armRuns === 4,
      detail: { ...R31_BUDGET, problems: budget.problems },
    },
    {
      id: 'the-canary-budget-carries-no-overhead',
      ok: R31_BUDGET.overheadRequests === 0 && R31_LIMITS.repeat === 'never'
        && R31_LIMITS.retry.enabled === false && R31_LIMITS.retry.maxRetries === 0,
      detail: { overheadRequests: R31_BUDGET.overheadRequests, retry: R31_LIMITS.retry },
    },
    {
      id: 'the-block-is-derived-not-chosen',
      ok: R31_BLOCK.stratum === 'log-intensive'
        && fixtureBytes > R31_CONTEXT_MODE_THRESHOLD_BYTES
        && R31_BLOCK_ID === R31_BLOCK.blockId,
      detail: {
        blockId: R31_BLOCK_ID,
        taskId: R31_TASK.taskId,
        stratum: R31_BLOCK.stratum,
        largestFixtureBytes: fixtureBytes,
        thresholdBytes: R31_CONTEXT_MODE_THRESHOLD_BYTES,
        order: [...R31_BLOCK.order],
      },
    },
    {
      id: 'the-order-is-the-frozen-order-not-a-new-randomisation',
      ok: R31_ARM_RUNS.length === 4
        && R31_ARM_RUNS.every((run, position) => run.position === position
          && run.blockId === R31_BLOCK.blockId
          && run.armId === R31_BLOCK.order[position]),
      detail: { order: R31_ARM_RUNS.map((run) => run.armId) },
    },
    {
      id: 'the-palette-differs-only-by-the-restore-tool',
      ok: paletteOnlyRestore,
      detail: { palettes },
    },
    {
      id: 'the-four-arm-manifests-are-distinct',
      ok: new Set(R30_ARM_IDS.map((armId) => armManifest(armId).digest)).size === R30_ARM_IDS.length,
      detail: Object.fromEntries(R30_ARM_IDS.map((armId) => [armId, armManifest(armId).digest])),
    },
    {
      id: 'the-quality-gates-and-stop-rules-are-the-frozen-ones',
      ok: R31_RULE_DIGESTS.qualityGates.length === 64
        && R31_RULE_DIGESTS.stopRules.length === 64
        && canonicalPlan().gates.length === 5
        && canonicalPlan().stops.length === 6,
      detail: {
        gates: canonicalPlan().gates.map((gate) => gate[0]),
        stops: canonicalPlan().stops.map((rule) => rule[0]),
        digests: R31_RULE_DIGESTS,
      },
    },
    {
      id: 'every-acceptance-criterion-names-its-evidence',
      ok: R31_ACCEPTANCE.length === 8
        && R31_ACCEPTANCE.every((criterion) => typeof criterion.rule === 'string'
          && criterion.rule.length > 0 && typeof criterion.evidence === 'string'
          && criterion.evidence.length > 0)
        && R31_ACCEPTANCE.some((criterion) => criterion.id === 'A5-in-flight-observation'
          && criterion.required === true),
      detail: { criteria: R31_ACCEPTANCE.map((criterion) => criterion.id) },
    },
    {
      id: 'the-model-the-route-and-the-runtime-are-the-frozen-ones',
      ok: R31_MODEL.model === 'manifest/minimax/MiniMax-M3-subscription'
        && R31_MODEL.fallback === false
        && R31_MODEL.temperature === null
        && R31_RUNTIME.version === '18.22.0',
      detail: { model: R31_MODEL.model, route: R31_MODEL.route, runtime: R31_RUNTIME.version },
    },
    {
      id: 'the-release-trust-basis-stays-null',
      ok: R31_RELEASE_TRUST_BASIS === null && canonicalPlan().releaseTrustBasis === null,
      detail: { releaseTrustBasis: R31_RELEASE_TRUST_BASIS },
    },
  ];
}

/**
 * Läuft den ganzen Preflight.
 *
 * @param {object} [options]
 * @param {string} [options.ompExe]
 * @param {string} [options.contextModeRoot]
 * @param {boolean} [options.skipProbe] die Sonden überspringen (nicht empfohlen)
 * @returns {Promise<object>}
 */
export async function runPreflight({
  ompExe = path.resolve(REPO, R31_RUNTIME.relativePath),
  contextModeRoot = process.env.MCO_TK31_CONTEXT_MODE_ROOT
    ?? process.env.MCO_TK30_CONTEXT_MODE_ROOT
    ?? 'C:/tmp-mco/context-mode',
  skipProbe = false,
} = {}) {
  const checks = staticChecks();

  const runtime = await verifyOmpRuntime(ompExe).catch((error) => ({
    ok: false, note: error?.message ?? String(error),
  }));
  checks.push({
    id: 'the-pinned-runtime-is-the-one-on-disk',
    ok: runtime.ok === true
      && runtime.version === R31_RUNTIME.version
      && runtime.sha256 === R31_RUNTIME.sha256,
    detail: { path: runtime.path ?? ompExe, version: runtime.version ?? null, sha256: runtime.sha256 ?? null },
  });

  const clone = {
    root: path.resolve(contextModeRoot),
    extensionSha256: await digestOf(path.resolve(contextModeRoot, R31_CONTEXT_MODE.extensionFile)),
    bundleSha256: await digestOf(path.resolve(contextModeRoot, 'plugins/claude-code/pi/index.js')),
  };
  checks.push({
    id: 'the-reference-plugin-is-the-frozen-bundle',
    ok: clone.extensionSha256 === R31_CONTEXT_MODE.extensionSha256
      && clone.bundleSha256 === R31_CONTEXT_MODE.bundleSha256,
    detail: clone,
  });

  const implementations = await digestsOf(R31_IMPLEMENTATIONS);
  const configurations = await digestsOf(R31_CONFIGURATIONS);
  checks.push({
    id: 'every-named-implementation-and-configuration-exists',
    ok: Object.values(implementations).every((digest) => digest !== null)
      && Object.values(configurations).every((digest) => digest !== null),
    detail: {
      missing: [...Object.entries(implementations), ...Object.entries(configurations)]
        .filter(([, digest]) => digest === null).map(([file]) => file),
    },
  });

  const inventory = await extensionInventory({ contextModeRoot });
  checks.push({
    id: 'every-arm-loads-a-measurement-chain-which-carries-the-transport',
    ok: inventory.every((entry) => entry.measurementExtension.exists === true
      && entry.measurementExtension.carriesMeasurementChain === true
      // The request must name its model on the wire and must not fall back to
      // the registered id: that fallback is what produced the zeros.
      && entry.measurementExtension.namesWireModel === true
      && entry.measurementExtension.fallsBackToInternalId !== true),
    detail: inventory.map((entry) => ({
      arm: entry.arm,
      file: entry.measurementExtension.file,
      sha256: entry.measurementExtension.sha256,
      carriesMeasurementChain: entry.measurementExtension.carriesMeasurementChain,
      namesWireModel: entry.measurementExtension.namesWireModel,
      fallsBackToInternalId: entry.measurementExtension.fallsBackToInternalId,
    })),
  });
  checks.push({
    id: 'every-arm-loads-the-treatment-it-names',
    ok: inventory.every((entry) => {
      const arm = R31_ARMS[entry.arm];
      if (arm.extension === null) return entry.treatmentExtension === null;
      return entry.treatmentExtension !== null && entry.treatmentExtension.exists === true;
    }),
    detail: inventory.map((entry) => [entry.arm, entry.treatmentExtension?.file ?? null,
      entry.treatmentExtension?.sha256?.slice(0, 12) ?? null]),
  });
  checks.push({
    id: 'the-measurement-chain-is-one-file-in-all-four-arms',
    ok: new Set(inventory.map((entry) => entry.measurementExtension.sha256)).size === 1,
    detail: { chain: inventory[0].measurementExtension.file, arms: R30_ARM_IDS },
  });

  const probes = skipProbe === true ? null : await runDisposalProbes();
  if (probes !== null) {
    checks.push({
      id: 's2-1-a-settlement-in-flight-does-not-leave-a-reserved-permit',
      ok: probes.probes[0].openPermitAtCloseReturn !== true,
      detail: {
        probe: probes.probes[0].probe,
        closeReturnedAfterMs: probes.probes[0].closeReturnedAfterMs,
        atCloseReturn: probes.probes[0].atCloseReturn,
        afterExit: probes.probes[0].afterExit,
      },
    });
    checks.push({
      id: 's2-1-an-answered-request-is-not-left-abandoned',
      ok: probes.probes[1].outcome === 'ok',
      detail: {
        probe: probes.probes[1].probe,
        outcome: probes.probes[1].outcome,
        status: probes.probes[1].status,
        reportedTotalTokens: probes.probes[1].reportedTotalTokens,
      },
    });
  }

  const failed = checks.filter((check) => check.ok !== true).map((check) => check.id);
  return {
    schema: R31_PREFLIGHT_SCHEMA,
    at: new Date().toISOString(),
    plan: {
      version: R31_PROTOCOL_VERSION,
      digest: planDigest(),
      implementationDigest: implementationDigest(),
      reference: R31_REFERENCE,
      block: R31_BLOCK_ID,
      task: R31_TASK.taskId,
      armRuns: R31_BUDGET.armRuns,
      maxRequests: R31_BUDGET.maxRequests,
      budget: R31_BUDGET,
      ruleDigests: R31_RULE_DIGESTS,
    },
    implementations,
    configurations,
    extensionInventory: inventory,
    probes,
    checks,
    failedChecks: failed,
    verdict: failed.length === 0 ? 'READY_FOR_E3_RUN_REVIEW' : 'BLOCKED',
    providerRequests: 0,
    releaseTrustBasis: null,
  };
}

/**
 * Schreibt die Readiness-Akte **einmalig**.
 *
 * Ein zweiter Lauf mit **identischem** Inhalt meldet
 * `MCO_R31_READINESS_IDENTICAL`; einer mit **anderem** Inhalt meldet
 * `MCO_R31_READINESS_EXISTS` und der Aufrufer endet mit Exit 3. Eine Akte,
 * die sich überschreiben lässt, ist kein Nachweis.
 *
 * @param {object} report
 * @param {string} file
 * @returns {Promise<{ written: boolean, code: string|null, file: string }>}
 */
export async function writeReadiness(report, file) {
  await mkdir(path.dirname(file), { recursive: true });
  const content = `${JSON.stringify(report, null, 2)}\n`;
  const identity = readinessIdentity(report);
  try {
    await writeFile(file, content, { encoding: 'utf8', flag: 'wx' });
    return { written: true, code: null, file };
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const existing = await readFile(file, 'utf8').catch(() => null);
      // The **identity** of the record is what a second run has to reproduce:
      // the verdict, the plan, the named checks and their outcomes. The
      // timestamp, the probe durations and the raw digests of an unchanged tree
      // change on a rerun and say nothing about readiness — a comparison over
      // them would report `EXISTS` for every rerun and thereby claim a change
      // which did not happen.
      const same = existing !== null && (() => {
        try {
          return readinessIdentity(JSON.parse(existing)) === identity;
        } catch {
          return false;
        }
      })();
      return {
        written: false,
        code: same ? 'MCO_R31_READINESS_IDENTICAL' : 'MCO_R31_READINESS_EXISTS',
        file,
      };
    }
    throw error;
  }
}

/**
 * Die **Identität** einer Readiness-Akte: alles, was ein zweiter Lauf
 * reproduzieren muss, und nichts, was sich beim Wiederholen ändert.
 *
 * @param {object} report
 * @returns {string}
 */
export function readinessIdentity(report) {
  return JSON.stringify({
    schema: report?.schema ?? null,
    verdict: report?.verdict ?? null,
    plan: {
      version: report?.plan?.version ?? null,
      digest: report?.plan?.digest ?? null,
      implementationDigest: report?.plan?.implementationDigest ?? null,
      reference: report?.plan?.reference?.digest ?? null,
      block: report?.plan?.block ?? null,
      task: report?.plan?.task ?? null,
      armRuns: report?.plan?.armRuns ?? null,
      maxRequests: report?.plan?.maxRequests ?? null,
      ruleDigests: report?.plan?.ruleDigests ?? null,
    },
    checks: (report?.checks ?? []).map((check) => [check.id, check.ok === true]),
    failedChecks: report?.failedChecks ?? null,
    providerRequests: report?.providerRequests ?? null,
    releaseTrustBasis: report?.releaseTrustBasis ?? null,
  });
}

/**
 * Die Readiness-Akte als Markdown.
 *
 * @param {object} report
 * @returns {string}
 */
export function readinessMarkdown(report) {
  const lines = [
    `# R31 readiness — ${report.verdict}`,
    '',
    `- plan: \`${report.plan.version}\` \`${report.plan.digest}\``,
    `- reference: R30 \`${report.plan.reference.digest}\``,
    `- block: \`${report.plan.block}\` (${report.plan.task})`,
    `- budget: ${report.plan.budget.armRuns} arm runs × ${report.plan.budget.requestsPerArm} = `
      + `${report.plan.budget.maxRequests} requests, overhead ${report.plan.budget.overheadRequests}`,
    `- provider requests: ${report.providerRequests}`,
    `- release trust basis: ${String(report.releaseTrustBasis)}`,
    '',
    '| # | check | result |',
    '|---|---|---|',
    ...report.checks.map((check, index) => `| ${index + 1} | \`${check.id}\` | ${check.ok ? '✅' : '❌'} |`),
    '',
    report.failedChecks.length === 0
      ? 'Every check passed. The canary may go to the E3 run review.'
      : `Blocking: ${report.failedChecks.map((id) => `\`${id}\``).join(', ')}.`,
    '',
  ];
  return lines.join('\n');
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0
    ? path.resolve(process.argv[index + 1])
    : path.resolve(REPO, R31_RUNTIME.relativePath);
  const rootIndex = process.argv.indexOf('--context-mode');
  const outputIndex = process.argv.indexOf('--output');
  const output = outputIndex >= 0
    ? path.resolve(process.argv[outputIndex + 1])
    : path.resolve(REPO, 'artifacts/tk14-r31');
  const report = await runPreflight({
    ompExe,
    ...(rootIndex < 0 ? {} : { contextModeRoot: process.argv[rootIndex + 1] }),
    skipProbe: process.argv.includes('--skip-probe'),
  });
  if (process.argv.includes('--markdown')) {
    process.stdout.write(readinessMarkdown(report));
  } else {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  }
  const written = await writeReadiness(report, path.join(output, 'readiness.json'));
  await writeFile(
    path.join(output, 'plan.json'),
    `${JSON.stringify({ schema: 'mco-r31-plan/v1', digest: planDigest(), plan: canonicalPlan() }, null, 2)}\n`,
    { encoding: 'utf8', flag: 'wx' },
  ).catch((error) => {
    if (error?.code !== 'EEXIST') throw error;
  });
  process.stderr.write(`[r31-preflight] readiness: ${written.code ?? 'written'}\n`);
  if (written.code === 'MCO_R31_READINESS_EXISTS') process.exitCode = 3;
  else process.exitCode = report.verdict === 'READY_FOR_E3_RUN_REVIEW' ? 0 : 2;
}
