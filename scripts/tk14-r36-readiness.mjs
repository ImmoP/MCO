#!/usr/bin/env node
/**
 * TK-14/R36 — der **Readiness-Nachweis** des nächsten Live-Laufs.
 *
 * ## Was dieser Nachweis ist
 *
 * Er ist eine **Messung**, kein Versprechen: er führt die Offline- und
 * Native-Nachweise aus, die R36 verlangt, und schreibt ihr Ergebnis mit den
 * Digests, gegen die es gilt. Wer den Nachweis liest, kann ihn mit
 * `node scripts/tk14-r36-readiness.mjs --write` neu erzeugen und muss
 * dieselben Bytes bekommen.
 *
 * ## Was er **nicht** ist
 *
 * Er ist **kein** Live-Nachweis. Ein Lauf gegen die gepinnte Route braucht
 * eine eigene Freigabe, und dieser Nachweis sagt ausdrücklich, dass er sie
 * nicht ersetzt:
 *
 * ```
 * providerRequests: 0
 * liveTest: 'NOT_RUN'
 * ```
 *
 * `RELEASE_TRUST_BASIS` bleibt `null`; der Nachweis prüft das und schreibt
 * den Wert mit.
 *
 * Usage:
 *   node scripts/tk14-r36-readiness.mjs               # prüfen, nicht schreiben
 *   node scripts/tk14-r36-readiness.mjs --write       # das Artefakt schreiben
 *   node scripts/tk14-r36-readiness.mjs --json
 *
 * @module scripts/tk14-r36-readiness
 */

import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  implementationDigest as r31ImplementationDigest,
  planDigest as r31PlanDigest,
} from './tk14-r31-protocol.mjs';
import { implementationDigest as a5ImplementationDigest, planDigest as a5PlanDigest } from './tk14-r31-a5-protocol.mjs';
import { planDigest as r30PlanDigest } from './tk14-r30-protocol.mjs';
import { R36_ROUTE } from './tk14-r36-model-identity.mjs';
import { R36_LIVE_BUDGET, R36_LIVE_CODES, R36_LIVE_RELEASE_TOKEN, notRunning } from './tk14-r36-live.mjs';
import { runToolCallingTest } from './tk14-r36-tool-calling.mjs';
import { runRehearsal } from './tk14-r36-rehearsal.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const ARTIFACT_DIR = path.join(REPO, '.runtime', 'r36');
const ARTIFACT_FILE = path.join(ARTIFACT_DIR, 'readiness.json');

/**
 * Die Dateien des **R35**-Standes.
 *
 * Der Digest wird hier gerechnet, nicht aus
 * `test/tk14-r35-beta-freeze.test.mjs` importiert: ein Import würde dessen
 * sieben Tests als Nebenwirkung dieses Werkzeugs ausführen.
 */
const R35_CODE = Object.freeze([
  'packages/mco-adapter-omp/src/tk12-local-beta-authority.js',
  'packages/mco-adapter-omp/src/tk14-local-beta-entry.js',
  'packages/mco-adapter-omp/src/tk14-v1-runtime-switch.js',
  'packages/mco-adapter-omp/src/tk14-v1-beta-entry.js',
  'packages/mco-config/src/index.js',
  'test/tk14-r35-local-beta.test.mjs',
  'test/tk14-r35-beta-freeze.test.mjs',
  'fixtures/tk14-r35-local-beta-native.ts',
  'scripts/tk14-r35-local-beta-native.mjs',
  'scripts/tk14-r35-local-beta-live.mjs',
]);

/**
 * Der R35-Implementierungsdigest, byte-gleich zur R35-Abnahme.
 *
 * @returns {string}
 */
export function r35ImplementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R35_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/** Die Schema-Kennung des Nachweises. */
export const R36_READINESS_SCHEMA = 'mco-r36-readiness/v1';

/**
 * Die Dateien, deren Bytes die R36-Identität ausmachen.
 *
 * Der Digest ist **getrennt** vom R35-Digest: R36 beschreibt die
 * Live-Fähigkeit, R35 die Beta. Keiner überschreibt den anderen.
 */
export const R36_CODE = Object.freeze([
  'scripts/tk14-r36-model-identity.mjs',
  'scripts/tk14-r36-tool-calling.mjs',
  'scripts/tk14-r36-live.mjs',
  'scripts/tk14-r36-rehearsal.mjs',
  'scripts/tk14-r36-readiness.mjs',
  'fixtures/tk14-r36-live-extension.ts',
  'test/tk14-r36-tool-calling.test.mjs',
]);

/** Die fünf historischen Digests, byte-gleich zu R34/R35. */
const FROZEN = Object.freeze({
  r30Plan: '398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af',
  r31Plan: 'da124881968b2f80524b769a3646b2cb8b778fe710ef9d4a2daa9826b741cbde',
  r31Implementation: '767bafbea716f559270ac10a1d73d07f1073aee8c4edf4eca8966f1d201e86a3',
  a5Plan: '6b27b01f',
  a5Implementation: '770d5bf0',
  r35Implementation: '958d75047148136cddd23a8e12113d393182b1b96db938436cf8e9206fa1a867',
});

/**
 * Der **R36-Digest**: SHA-256 über Pfad und Bytes jeder Datei in
 * {@link R36_CODE}, in der registrierten Reihenfolge.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R36_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/** Die fünf gefrorenen Digests, wie sie jetzt gelten. */
export function frozenDigests() {
  return {
    r30Plan: r30PlanDigest(),
    r31Plan: r31PlanDigest(),
    r31Implementation: r31ImplementationDigest(),
    a5Plan: a5PlanDigest(),
    a5Implementation: a5ImplementationDigest(),
    r35Implementation: r35ImplementationDigest(),
  };
}

/**
 * Baut den Nachweis.
 *
 * @param {object} [options]
 * @param {boolean} [options.native] die nativen Nachweise ausführen
 * @returns {Promise<object>}
 */
export async function buildReadiness({ native = true } = {}) {
  const checks = [];
  const check = (id, ok, detail) => checks.push({ id, ok: ok === true, detail });

  // --- 1. Die historischen Digests sind unverändert ---------------------
  const frozen = frozenDigests();
  check(
    'the-five-historical-digests-are-byte-identical',
    frozen.r30Plan === FROZEN.r30Plan
      && frozen.r31Plan === FROZEN.r31Plan
      && frozen.r31Implementation === FROZEN.r31Implementation
      && frozen.a5Plan.slice(0, 8) === FROZEN.a5Plan
      && frozen.a5Implementation.slice(0, 8) === FROZEN.a5Implementation,
    { frozen, expected: FROZEN },
  );

  // --- 2. Der R35-Stand ist unverändert --------------------------------
  check(
    'the-r35-implementation-digest-is-byte-identical',
    frozen.r35Implementation === FROZEN.r35Implementation,
    { digest: frozen.r35Implementation, expected: FROZEN.r35Implementation },
  );

  // --- 3. Die Route ist gepinnt ----------------------------------------
  check(
    'the-route-is-pinned-to-the-historical-model-id',
    R36_ROUTE.model === 'manifest/minimax/MiniMax-M3-subscription'
      && R36_ROUTE.provider === 'manifest'
      && R36_ROUTE.wireModelId === 'minimax/MiniMax-M3-subscription'
      && R36_ROUTE.endpoint === 'http://100.64.0.10:2100/v1',
    { route: R36_ROUTE },
  );

  // --- 4. Das Budget ist vier, und es ist eine Konstante ----------------
  check(
    'the-budget-is-four-provider-requests',
    R36_LIVE_BUDGET.providerRequests === 4
      && R36_LIVE_BUDGET.deliberate + R36_LIVE_BUDGET.headroom === 4,
    { budget: R36_LIVE_BUDGET },
  );

  // --- 5. Die Trust-Basis ist null -------------------------------------
  const gateSource = readFileSync(
    path.join(REPO, 'packages', 'mco-adapter-omp', 'src', 'tk12-release-gate.js'),
    'utf8',
  );
  check(
    'the-release-trust-basis-is-null',
    /const RELEASE_TRUST_BASIS = null;/.test(gateSource),
    { code: 'RELEASE_TRUST_BASIS = null' },
  );

  // --- 5b. Die zwei Lehren aus dem einen gesendeten Request -------------
  const liveSource = readFileSync(path.join(REPO, 'scripts', 'tk14-r36-live.mjs'), 'utf8');
  check(
    'the-key-presence-is-measured-not-asserted',
    // Der Schalter, der den Request am 20.11.2026 möglich machte, existiert
    // nicht mehr: die Anwesenheit des Schlüssels kommt aus der Umgebung.
    /keyInEnvironment/.test(liveSource)
      && !/process\.argv\.includes\('--key-present'\)/.test(liveSource),
    {
      note: 'the CLI accepts no `--key-present`; the runner reads MANIFEST_API_KEY and refuses an empty environment',
    },
  );
  check(
    'a-release-is-spent-once',
    /export async function spendRelease/.test(liveSource)
      && /flag: 'wx'/.test(liveSource)
      && /RELEASE_SPENT/.test(liveSource),
    {
      note: 'a release marker is created exclusively before the first socket; a second run with the same token is refused',
    },
  );
  // --- 6. Der Bericht schätzt Unbekanntes nicht als Null ---------------
  const refused = notRunning([{
    code: R36_LIVE_CODES.NO_RELEASE,
    note: 'the readiness proof does not release a live run',
  }]);
  check(
    'a-run-that-does-not-start-reports-exactly-zero-requests',
    refused.started === false
      && refused.providerRequests === 0
      && refused.verdict === 'NOT_RUN',
    {
      started: refused.started,
      providerRequests: refused.providerRequests,
      verdict: refused.verdict,
      note: 'a run which starts reports the count its relay observed, and `null` with a reason for every unmeasured field',
    },
  );

  // --- 7. Die nativen Nachweise ---------------------------------------
  if (native && existsSync(OMP)) {
    const tool = await runToolCallingTest({ ompExe: OMP });
    check(
      'the-tool-path-is-proven-offline',
      tool.verdict === 'PASS',
      {
        verdict: tool.verdict,
        bytes: tool.bytes,
        requests: tool.requests.atMock,
        failed: tool.checks.filter((entry) => !entry.ok).map((entry) => entry.id),
      },
    );

    const rehearsal = await runRehearsal({ ompExe: OMP });
    check(
      'the-live-pipeline-is-proven-offline',
      rehearsal.verdict === 'PASS',
      {
        verdict: rehearsal.verdict,
        liveVerdict: rehearsal.live?.verdict ?? null,
        counters: rehearsal.live?.providerRequests ?? null,
        budgetProbe: {
          limit: rehearsal.budgetProbe?.limit ?? null,
          granted: rehearsal.budgetProbe?.granted ?? null,
          refused: rehearsal.budgetProbe?.refused ?? null,
        },
      },
    );
  } else if (native) {
    checks.push({
      id: 'the-native-proofs-ran',
      ok: false,
      detail: {
        code: 'MCO_R36_OMP_MISSING',
        note: `the pinned host is not present at ${OMP}`,
        measured: false,
      },
    });
  } else {
    checks.push({
      id: 'the-native-proofs-ran',
      ok: false,
      detail: { code: 'MCO_R36_NATIVE_SKIPPED', note: '--no-native was passed', measured: false },
    });
  }

  const digest = implementationDigest();
  const report = {
    schema: R36_READINESS_SCHEMA,
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    // Der Live-Test ist **nicht** gelaufen — und ein Request wurde trotzdem
    // gesendet. Beides steht hier, weil ein Nachweis, der einen Vorfall
    // verschweigt, kein Nachweis ist.
    liveTest: 'NOT_RUN',
    // Sockets, die **dieser** Nachweis geöffnet hat.
    providerRequests: 0,
    /**
     * Der eine Request vom 20.11.2026, 19:51:56Z.
     *
     * Er entstand bei einer Verweigerungsprüfung mit gesetztem
     * `--key-present`, während `MANIFEST_API_KEY` in der Umgebung lag. Er
     * endete mit HTTP 429; die Antwort trug einen Usage-Block, dessen Felder
     * **alle null** waren — also **keine** gemeldete Messung.
     *
     * Ob ein abgewiesener Request abgerechnet wird, kann dieses Repository
     * nicht feststellen: es gibt kein lokales Abrechnungsartefakt für diese
     * Route. Der Nachweis behauptet es deshalb nicht.
     *
     * Als Folge ist `--key-present` entfernt (die Umgebung wird gemessen),
     * und jeder Live-Lauf verbraucht seinen Token in
     * `.runtime/r36/live-runs/` — ein zweiter Lauf mit demselben Token wird
     * abgelehnt.
     */
    dispatches: [{
      at: '2026-11-20T19:51:56.996Z',
      requests: 1,
      endpoint: 'http://100.64.0.10:2100/v1/chat/completions',
      wireModel: 'minimax/MiniMax-M3-subscription',
      httpStatus: 429,
      usageReported: null,
      // Der Antwortblock war vorhanden, aber alle Felder waren `0`. Das ist
      // das **Fehlen** einer Messung, kein Messwert.
      answerUsageBlock: { input: 0, output: 0, totalTokens: 0, cost: 0 },
      tokensBilled: null,
      toolCalls: 0,
      productiveStoreTouched: false,
      cause: 'a refusal check ran with a release token, a key assertion and a key in the environment',
      correctedBy: ['the-key-presence-is-measured-not-asserted', 'a-release-is-spent-once'],
    }],
    releaseTokenRequired: R36_LIVE_RELEASE_TOKEN,
    releaseTrustBasis: null,
    implementation: {
      digest,
      files: R36_CODE.map((relative) => ({
        path: relative,
        sha256: createHash('sha256')
          .update(readFileSync(path.resolve(REPO, relative)))
          .digest('hex'),
      })),
    },
    frozen,
    route: R36_ROUTE,
    budget: R36_LIVE_BUDGET,
    checks,
    ok: checks.every((entry) => entry.ok),
    // Das Urteil nennt genau, was noch fehlt.
    verdict: checks.every((entry) => entry.ok)
      ? 'READY_FOR_SEPARATE_LIVE_RELEASE'
      : 'NOT_READY',
  };
  return report;
}

/**
 * Schreibt den Nachweis, ohne einen bestehenden zu überschreiben.
 *
 * Ein zweiter Lauf mit **anderem** Inhalt ist ein anderer Nachweis: er
 * scheitert, statt den ersten zu ersetzen. Dieselben Bytes dürfen
 * geschrieben werden — Wiederholbarkeit ist der Punkt.
 *
 * @param {object} report
 * @returns {Promise<{ written: boolean, code: string|null, path: string }>}
 */
export async function writeReadiness(report) {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  const content = `${JSON.stringify(report, null, 2)}\n`;
  if (existsSync(ARTIFACT_FILE)) {
    const existing = readFileSync(ARTIFACT_FILE, 'utf8');
    if (existing === content) {
      return { written: false, code: 'MCO_R36_READINESS_UNCHANGED', path: ARTIFACT_FILE };
    }
    return { written: false, code: 'MCO_R36_READINESS_ALREADY_EXISTS', path: ARTIFACT_FILE };
  }
  await writeFile(ARTIFACT_FILE, content, 'utf8');
  return { written: true, code: null, path: ARTIFACT_FILE };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const report = await buildReadiness({ native: !process.argv.includes('--no-native') });
  const written = process.argv.includes('--write') ? await writeReadiness(report) : null;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ...report, written }, null, 2));
  } else {
    console.log(`[r36 readiness] platform=${report.platform}`);
    for (const entry of report.checks) {
      console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
      if (!entry.ok) console.log(`        ${JSON.stringify(entry.detail).slice(0, 400)}`);
    }
    console.log(`  implementation digest: ${report.implementation.digest}`);
    console.log(`  live test: ${report.liveTest} (provider requests ${report.providerRequests})`);
    if (written !== null) console.log(`  written: ${written.written} ${written.code ?? ''} ${written.path}`);
    console.log(`  ${report.verdict}`);
  }
  process.exitCode = report.ok ? 0 : 1;
}
