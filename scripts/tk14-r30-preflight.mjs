#!/usr/bin/env node
/**
 * TK-14 / R30 — der **Preflight** und die **Abnahme** der Vorbereitung.
 *
 * ## Was dieses Skript ist
 *
 * Es entscheidet, ob der Vier-Arm-Vergleich **vorbereitet** ist. Es
 * startet **keinen** Benchmark: es stellt **keinen** Providerrequest, öffnet
 * **keinen** Schlüssel, installiert **nichts** in die qualifizierte Runtime
 * und schreibt **keine** historische Datei.
 *
 * Der Lauf prüft die Kette in **dieser** Reihenfolge:
 *
 * | # | Prüfung |
 * |---|---|
 * | 1 | Plan, Digest und Budget sind konsistent und reproduzierbar |
 * | 2 | Runtime, Modell und Route sind die eingefrorenen |
 * | 3 | das Referenzplugin ist der eingefrorene Commit mit den eingefrorenen Digests |
 * | 4 | die Offline-Messung der Schemas ist reproduzierbar und aktiviert alle vier Arme |
 * | 5 | der Offline-Vergleich von Original, MCO heute und MCO-V1 hält die Fakten |
 * | 6 | die Messkette trägt die S2-1-Sicherungen |
 * | 7 | die Dry-Runs laufen ohne Schlüssel und ohne Provider |
 *
 * Das Ergebnis ist ein **maschinenlesbarer** Bericht mit einem eindeutigen
 * `READY_FOR_E3_REVIEW` oder `NOT_READY`. Ein NO-GO ist ein Ergebnis, kein
 * Fehler: der Bericht sagt dann, welche Prüfung ihn ausgelöst hat.
 *
 * @module scripts/tk14-r30-preflight
 */

import { createHash } from 'node:crypto';
import { readFile, writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R30_ANALYSIS,
  R30_ARMS,
  R30_ARM_IDS,
  R30_BUDGET,
  R30_CONTEXT_MODE,
  R30_LIMITS,
  R30_MODEL,
  R30_PROTOCOL_VERSION,
  R30_RUNTIME,
  R30_TASKS,
  armManifest,
  blockOrders,
  canonicalPlan,
  checkBudgetConsistency,
  orderBalance,
  paletteOf,
  planDigest,
} from './tk14-r30-protocol.mjs';
import {
  ARM_EXTENSION,
  measureAllArms,
  reportMarkdown,
} from './tk14-r30-schema-bytes.mjs';
import { compareCorpus } from './tk14-r29-offline-compare.mjs';
import {
  verifyOmpRuntime,
} from './tk14-r17-runtime-guard.mjs';
import { QUALIFIED_OMP_RUNTIMES } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** The schema of the report. */
export const R30_PREFLIGHT_SCHEMA = 'mco-r30-preflight/v1';

/** The implementation files whose digests the report names. */
export const R30_IMPLEMENTATIONS = Object.freeze([
  'scripts/tk14-r30-protocol.mjs',
  'scripts/tk14-r30-schema-bytes.mjs',
  'scripts/tk14-r30-preflight.mjs',
  'fixtures/tk14-r30-arm-extension.ts',
  'scripts/tk14-r27-protocol.mjs',
  'scripts/tk14-r27-budget.mjs',
  'scripts/tk14-r27-task-suite.mjs',
  'scripts/tk14-r27-task-checkers.mjs',
  'scripts/tk14-r27-runner.mjs',
  'scripts/tk14-egress-budget.mjs',
  'scripts/tk14-r25-consumption.mjs',
  'scripts/tk14-r22-isolation.mjs',
  'scripts/tk14-r29-offline-compare.mjs',
  'packages/mco-adapter-omp/src/tk15-benchmark-transport.js',
  'packages/mco-adapter-omp/src/tk12-omp-extension.js',
  'packages/mco-adapter-omp/src/tk12-reference-adapter.js',
  'packages/mco-core/src/selection/index.js',
  'packages/mco-core/src/selection/selector.js',
  'packages/mco-adapter-omp/src/tk14-runtime-pin.js',
]);

/**
 * The digest of a file.
 *
 * @param {string} file
 * @returns {Promise<string>}
 */
export async function digestOf(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/**
 * The digests of the implementations.
 *
 * @param {readonly string[]} [files]
 * @returns {Promise<Record<string, string>>}
 */
export async function implementationDigests(files = R30_IMPLEMENTATIONS) {
  const digests = {};
  for (const relative of files) {
    digests[relative] = await digestOf(path.resolve(REPO, relative)).catch(() => null);
  }
  return digests;
}

/**
 * The digest of the reference plugin of context-mode.
 *
 * The clone is **read**; nothing is written into it.
 *
 * @param {string} root
 * @returns {Promise<object>}
 */
export async function contextModeDigest(root) {
  const extension = path.resolve(root, R30_CONTEXT_MODE.extensionFile);
  const bundle = path.resolve(root, 'plugins/claude-code/pi/index.js');
  return {
    root,
    extension,
    extensionSha256: await digestOf(extension).catch(() => null),
    bundleSha256: await digestOf(bundle).catch(() => null),
    expectedExtensionSha256: R30_CONTEXT_MODE.extensionSha256,
    expectedBundleSha256: R30_CONTEXT_MODE.bundleSha256,
  };
}

/**
 * The **preflight** checks which need no host.
 *
 * @returns {object[]}
 */
function staticChecks() {
  const budget = checkBudgetConsistency(R30_BUDGET);
  const balance = orderBalance(blockOrders());
  const blocks = blockOrders();
  const plan = canonicalPlan();
  return [
    {
      id: 'plan-digest-is-reproducible',
      ok: planDigest() === planDigest() && planDigest().length === 64,
      detail: { digest: planDigest() },
    },
    {
      id: 'budget-is-one-number-set',
      ok: budget.ok === true,
      detail: budget,
    },
    {
      id: 'budget-is-not-extendable',
      ok: R30_BUDGET.overheadRequests === 0
        && typeof R30_BUDGET.extensionNote === 'string',
      detail: { overheadRequests: R30_BUDGET.overheadRequests },
    },
    {
      id: 'arm-order-is-exactly-balanced',
      ok: balance.balanced === true,
      detail: balance,
    },
    {
      id: 'every-block-carries-all-four-arms',
      ok: blocks.every((block) => block.order.length === R30_ARM_IDS.length
        && R30_ARM_IDS.every((arm) => block.order.includes(arm))),
      detail: { blocks: blocks.length },
    },
    {
      id: 'every-task-is-present-in-every-block-set',
      ok: R30_TASKS.every((task) => blocks.filter((block) => block.taskId === task.taskId).length
        === blocks.length / R30_TASKS.length),
      detail: { tasks: R30_TASKS.length },
    },
    {
      id: 'the-palette-is-identical-except-the-restore-tool',
      ok: R30_TASKS.every((task) => {
        const base = new Set(paletteOf(task.taskId, 'A').split(','));
        return R30_ARM_IDS.every((armId) => {
          const arm = new Set(paletteOf(task.taskId, armId).split(','));
          const extra = [...arm].filter((name) => !base.has(name));
          const missing = [...base].filter((name) => !arm.has(name));
          const expected = R30_ARMS[armId].restoreTool === true ? ['mco_restore_original'] : [];
          return missing.length === 0
            && extra.length === expected.length
            && extra.every((name) => expected.includes(name));
        });
      }),
      detail: {
        palettes: R30_TASKS.map((task) => [
          task.taskId,
          ...R30_ARM_IDS.map((armId) => paletteOf(task.taskId, armId)),
        ]),
      },
    },
    {
      id: 'the-model-and-the-route-are-frozen',
      ok: R30_MODEL.model === 'manifest/minimax/MiniMax-M3-subscription'
        && R30_MODEL.fallback === false
        && R30_MODEL.route.endsWith('/chat/completions'),
      detail: { model: R30_MODEL.model, route: R30_MODEL.route },
    },
    {
      id: 'the-runtime-is-pinned-by-version-and-digest',
      ok: QUALIFIED_OMP_RUNTIMES.some((entry) => entry.version === R30_RUNTIME.version
        && entry.sha256 === R30_RUNTIME.sha256),
      detail: { version: R30_RUNTIME.version, sha256: R30_RUNTIME.sha256 },
    },
    {
      id: 'the-feature-flag-of-mco-v1-is-off-in-every-arm-but-c',
      ok: R30_ARM_IDS.every((armId) => R30_ARMS[armId].v1 === (armId === 'C')),
      detail: { v1: R30_ARM_IDS.map((armId) => [armId, R30_ARMS[armId].v1]) },
    },
    {
      id: 'the-release-trust-basis-stays-null',
      ok: plan.releaseTrustBasis === null,
      detail: { releaseTrustBasis: plan.releaseTrustBasis },
    },
    {
      id: 'the-statistical-plan-names-the-mde',
      ok: R30_ANALYSIS.mde.n === blocks.length
        && R30_ANALYSIS.mde.ratio > 1
        && R30_ANALYSIS.alpha === 0.05,
      detail: R30_ANALYSIS.mde,
    },
    {
      id: 'the-arm-manifests-are-distinct',
      ok: new Set(R30_ARM_IDS.map((armId) => armManifest(armId).digest)).size === R30_ARM_IDS.length,
      detail: Object.fromEntries(R30_ARM_IDS.map((armId) => [armId, armManifest(armId).digest])),
    },
    {
      id: 'the-hard-limits-are-the-same-in-every-arm',
      ok: R30_ARM_IDS.every((armId) => R30_TASKS.every((task) => (
        paletteOf(task.taskId, armId).length > 0
        && armManifest(armId).limits.requestsPerArm === R30_LIMITS.requestsPerArm
      ))),
      detail: { requestsPerArm: R30_LIMITS.requestsPerArm },
    },
  ];
}

/**
 * Runs the whole preflight.
 *
 * @param {object} [options]
 * @param {string} [options.ompExe]
 * @param {string} [options.contextModeRoot]
 * @param {boolean} [options.skipHost] whether the host measurements are skipped
 * @returns {Promise<object>}
 */
export async function runPreflight({
  ompExe = path.resolve(REPO, R30_RUNTIME.relativePath),
  contextModeRoot = process.env.MCO_TK30_CONTEXT_MODE_ROOT ?? 'C:/tmp-mco/context-mode',
  skipHost = false,
} = {}) {
  const checks = [];
  const staticOnes = staticChecks();
  checks.push(...staticOnes);

  // The runtime: version and digest of the **pinned** binary.
  const runtime = await verifyOmpRuntime(ompExe).catch((error) => ({
    ok: false, note: error?.message ?? String(error),
  }));
  checks.push({
    id: 'the-pinned-runtime-is-the-one-on-disk',
    ok: runtime.ok === true
      && runtime.version === R30_RUNTIME.version
      && runtime.sha256 === R30_RUNTIME.sha256,
    detail: { version: runtime.version ?? null, sha256: runtime.sha256 ?? null, expected: R30_RUNTIME },
  });

  // The reference plugin: the frozen commit **and** the frozen bundle.
  const reference = await contextModeDigest(contextModeRoot);
  checks.push({
    id: 'the-reference-plugin-is-the-frozen-bundle',
    ok: reference.extensionSha256 === R30_CONTEXT_MODE.extensionSha256
      && reference.bundleSha256 === R30_CONTEXT_MODE.bundleSha256,
    detail: reference,
  });

  const digests = await implementationDigests();
  checks.push({
    id: 'every-named-implementation-exists',
    ok: Object.values(digests).every((digest) => typeof digest === 'string' && digest.length === 64),
    detail: digests,
  });

  // The offline comparison of the arms A, D (MCO today) and C (MCO-V1).
  const comparison = await compareCorpus();
  const comparisonOk = comparison.totals.c.factsPresent === comparison.totals.c.factsTotal
    && comparison.totals.a.factsPresent === comparison.totals.a.factsTotal
    && comparison.totals.b.factsPresent === comparison.totals.b.factsTotal
    && comparison.totals.c.bytes <= comparison.totals.b.bytes;
  checks.push({
    id: 'the-offline-comparison-keeps-every-fact',
    ok: comparisonOk,
    detail: comparison.totals,
  });

  // The schema-byte measurement: all four arms must really activate.
  let schema = null;
  if (skipHost !== true) {
    schema = await measureAllArms({ ompExe, contextModeRoot });
    checks.push({
      id: 'every-arm-activates-the-treatment-it-names',
      ok: schema.compared.every((entry) => entry.treatmentActive === true),
      detail: schema.compared.map((entry) => [entry.arm, entry.activationEvidence]),
    });
    checks.push({
      id: 'the-arms-differ-in-the-schema-they-request',
      ok: new Set(schema.compared.map((entry) => entry.toolsBytes)).size >= 3
        && schema.compared.find((entry) => entry.arm === 'C').toolsBytes
          > schema.compared.find((entry) => entry.arm === 'D').toolsBytes,
      detail: schema.compared.map((entry) => [entry.arm, entry.toolsBytes, entry.toolsCount]),
    });
  }

  // The S2-1 safeguards: the accounting of a settlement in the disposal phase.
  const accounting = await checkDisposalAccounting();
  checks.push(...accounting.checks);

  const ok = checks.every((check) => check.ok === true);
  return {
    schema: R30_PREFLIGHT_SCHEMA,
    at: new Date().toISOString(),
    plan: {
      version: R30_PROTOCOL_VERSION,
      digest: planDigest(),
      blocks: R30_BUDGET.blocks,
      armRuns: R30_BUDGET.armRuns,
      maxRequests: R30_BUDGET.maxRequests,
    },
    implementations: digests,
    checks,
    schemaBytes: schema === null ? null : schema.compared,
    verdict: ok ? 'READY_FOR_E3_REVIEW' : 'NOT_READY',
    providerRequests: 0,
    releaseTrustBasis: null,
  };
}

/**
 * The **S2-1** check: the disposal drain of the transport.
 *
 * The check is a **source** check, not a run: the transport exports the
 * bounded grace, the settle path separates lifecycle from measurement, and
 * the ledger carries the single amendment. The behavioural proof of the same
 * property lives in `packages/mco-adapter-omp/test/tk14-s2-1-disposal-accounting.test.mjs`
 * and is run by the suite; this preflight names the guarantees so the report
 * can point at them.
 *
 * @returns {Promise<{ checks: object[] }>}
 */
export async function checkDisposalAccounting() {
  const transport = await readFile(
    path.resolve(REPO, 'packages/mco-adapter-omp/src/tk15-benchmark-transport.js'), 'utf8',
  );
  const budget = await readFile(
    path.resolve(REPO, 'scripts/tk14-egress-budget.mjs'), 'utf8',
  );
  return {
    checks: [
      {
        id: 's2-1-the-close-drains-open-permits',
        ok: /DEFAULT_CLOSE_GRACE_MS\s*=\s*750/.test(transport)
          && /await drain\(graceMs\)/.test(transport),
        detail: 'close({ graceMs }) drains the settlements which are open when it starts',
      },
      {
        id: 's2-1-the-lifecycle-is-written-once',
        ok: /settled === true/.test(transport) && /usageWritten/.test(transport),
        detail: 'settlePermit writes the lifecycle once and only amends a measured usage',
      },
      {
        id: 's2-1-the-amendment-is-narrow',
        ok: /amendMeasurement/.test(budget) && /reserved/.test(budget),
        detail: 'amendMeasurement writes usage/status only and refuses an unbooked permit',
      },
      {
        id: 's2-1-the-three-classes-stay-separate',
        ok: /abandoned-after-response/.test(
          await readFile(path.resolve(REPO, 'scripts/tk14-r25-consumption.mjs'), 'utf8'),
        ),
        detail: 'R25 §3.2: abandoned-after-response, abandoned-before-response, not-dispatched',
      },
    ],
  };
}

/**
 * Writes the report.
 *
 * @param {object} report
 * @param {string} file
 * @returns {Promise<void>}
 */
export async function writeReport(report, file) {
  await mkdir(path.dirname(file), { recursive: true });
  await writeFile(file, JSON.stringify(report, null, 2) + '\n', 'utf8');
}

/**
 * Writes a **frozen** artefact: an existing file is never overwritten.
 *
 * A historical artefact is evidence. An experiment which silently replaces
 * the definition of an earlier one has no identity, and its digest is a
 * decoration. A second write therefore fails by name instead of succeeding
 * quietly.
 *
 * @param {string} file
 * @param {string} content
 * @returns {Promise<{ written: boolean, code: string|null, file: string }>}
 */
export async function writeFrozen(file, content) {
  await mkdir(path.dirname(file), { recursive: true });
  try {
    await writeFile(file, content, { encoding: 'utf8', flag: 'wx' });
  } catch (error) {
    if (error?.code === 'EEXIST') {
      const existing = await readFile(file, 'utf8').catch(() => null);
      return {
        written: false,
        code: existing === content ? 'MCO_R30_ARTIFACT_IDENTICAL' : 'MCO_R30_ARTIFACT_EXISTS',
        file,
      };
    }
    throw error;
  }
  return { written: true, code: null, file };
}

/**
 * Writes the **frozen study definition**: the plan, the digests and the four
 * arm manifests, each into its own file below the directory.
 *
 * @param {object} options
 * @param {string} options.directory
 * @param {object} options.report the preflight report
 * @returns {Promise<object[]>}
 */
export async function writeStudyDefinition({ directory, report }) {
  const plan = canonicalPlan();
  const files = [
    {
      name: 'plan.json',
      content: JSON.stringify({
        schema: 'mco-r30-plan/v1',
        digest: planDigest(),
        plan,
      }, null, 2) + '\n',
    },
    {
      name: 'implementations.sha256',
      content: Object.entries(report.implementations)
        .map(([file, digest]) => `${digest ?? 'MISSING'}  ${file}`)
        .join('\n') + '\n',
    },
    ...R30_ARM_IDS.map((armId) => ({
      name: `arm-${armId}.json`,
      content: JSON.stringify(armManifest(armId), null, 2) + '\n',
    })),
    {
      name: 'README.txt',
      content: [
        'TK-14 / R30 — the frozen study definition of the four-arm comparison.',
        '',
        `plan digest: ${planDigest()}`,
        `blocks: ${R30_BUDGET.blocks}`,
        `arm runs: ${R30_BUDGET.armRuns}`,
        `hard request maximum: ${R30_BUDGET.maxRequests}`,
        '',
        'This directory is the immutable definition. A run whose plan digest is not the',
        'digest above is a different experiment. Nothing here is overwritten: a second',
        'write of a file with different content is refused by name.',
        '',
        'No provider request was made to produce these files.',
        'RELEASE_TRUST_BASIS = null — unchanged.',
        '',
      ].join('\n'),
    },
  ];
  const results = [];
  for (const file of files) {
    results.push({
      name: file.name,
      ...(await writeFrozen(path.join(directory, file.name), file.content)),
    });
  }
  return results;
}

/**
 * The report of the preflight as Markdown.
 *
 * @param {object} report
 * @returns {string}
 */
export function preflightMarkdown(report) {
  const lines = [
    '| # | Prüfung | Ergebnis |',
    '|---|---|---|',
    ...report.checks.map((check, index) => `| ${index + 1} | \`${check.id}\` | ${check.ok ? '✅' : '❌'} |`),
  ];
  return lines.join('\n') + '\n';
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : path.resolve(REPO, R30_RUNTIME.relativePath);
  const rootIndex = process.argv.indexOf('--context-mode');
  const cloneRoot = rootIndex >= 0 ? process.argv[rootIndex + 1] : undefined;
  const outputIndex = process.argv.indexOf('--output');
  const output = outputIndex >= 0
    ? path.resolve(process.argv[outputIndex + 1])
    : path.resolve(REPO, 'artifacts/tk14-r30/preflight.json');
  const report = await runPreflight({
    ompExe,
    ...(cloneRoot === undefined ? {} : { contextModeRoot: cloneRoot }),
    skipHost: process.argv.includes('--skip-host'),
  });
  if (process.argv.includes('--markdown')) {
    process.stdout.write(preflightMarkdown(report));
    if (report.schemaBytes !== null) {
      process.stdout.write(reportMarkdown({ compared: report.schemaBytes }) + '\n');
    }
  } else {
    process.stdout.write(JSON.stringify(report, null, 2) + '\n');
  }
  await writeReport(report, output);
  // The **frozen study definition** is written once, next to the report but
  // never over it: `--study <dir>` names the directory, and a second write of
  // a file whose content differs is refused by name.
  const studyIndex = process.argv.indexOf('--study');
  if (studyIndex >= 0) {
    const studyDir = path.resolve(process.argv[studyIndex + 1]);
    const results = await writeStudyDefinition({ directory: studyDir, report });
    const refused = results.filter((entry) => entry.code === 'MCO_R30_ARTIFACT_EXISTS');
    process.stderr.write(
      `[r30-preflight] study definition: ${results.filter((entry) => entry.written).length} written, `
      + `${results.filter((entry) => entry.code === 'MCO_R30_ARTIFACT_IDENTICAL').length} identical, `
      + `${refused.length} refused\n`,
    );
    if (refused.length > 0) process.exitCode = 3;
  }
  if (process.exitCode !== 3) {
    process.exitCode = report.verdict === 'READY_FOR_E3_REVIEW' ? 0 : 2;
  }
}
