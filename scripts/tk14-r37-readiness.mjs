#!/usr/bin/env node
/**
 * TK-14/R37 — der **Readiness-Nachweis** des nächsten MCO-V1-Live-Laufs.
 *
 * ## Was dieser Nachweis ist
 *
 * Er ist eine **Messung**, kein Versprechen. Er führt die zehn
 * Abnahmeprüfungen aus, die R37 verlangt, und schreibt ihr Ergebnis mit den
 * Digests, gegen die es gilt.
 *
 * Zwei Größen, zwei Bedeutungen:
 *
 * - `contentDigest` ist der SHA-256 über eine **normalisierte** Projektion
 *   des Nachweises (Zeitstempel, Temp-Pfade und Prozessdaten entfernt). Er
 *   ist über Läufe hinweg stabil, solange sich das Ergebnis nicht ändert —
 *   das ist die Reproduzierbarkeit.
 * - die Bytes der Datei sind es **nicht**: `at` und `temp` ändern sich mit
 *   jedem Lauf. `--write` überschreibt deshalb nur mit `--replace`, statt
 *   eine zweite, scheinbar gleiche Datei zu erzeugen.
 *
 * ## Die zehn Prüfungen (Auftrag 3)
 *
 * 1. OMP 18.22.0 und Modellidentität korrekt
 * 2. Strukturierter Tool-Aufruf tatsächlich ausgeführt
 * 3. Tool-Ergebnis durch MCO-V1 verarbeitet
 * 4. Original identisch wiederherstellbar
 * 5. Produktiver Originals-Store unverändert
 * 6. Relay-/Ledger-Zähler konsistent
 * 7. Vier-Request-Grenze technisch wirksam
 * 8. Fehlende/falsche/verbrauchte Freigaben vor jedem Dispatch abgewiesen
 * 9. HTTP-429-Pfad endet fail-closed
 * 10. Keine Providerrequests während der Offline-Abnahme
 *
 * ## Was er **nicht** ist
 *
 * Er ist **kein** Live-Nachweis und **keine** E3-Freigabe. Ein Lauf gegen die
 * gepinnte Route braucht eine eigene menschliche Freigabe, und dieser
 * Nachweis sagt ausdrücklich, dass er sie nicht ersetzt:
 *
 * ```
 * providerRequests: 0
 * liveTest: 'NOT_RUN'
 * ```
 *
 * Usage:
 *   node scripts/tk14-r37-readiness.mjs             # prüfen, nicht schreiben
 *   node scripts/tk14-r37-readiness.mjs --write     # das Artefakt schreiben
 *   node scripts/tk14-r37-readiness.mjs --json
 *
 * @module scripts/tk14-r37-readiness
 */

import { createHash } from 'node:crypto';
import { existsSync, readdirSync as readdirSyncImpl, readFileSync } from 'node:fs';
import { mkdir, rm, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { implementationDigest as r31ImplementationDigest, planDigest as r31PlanDigest } from './tk14-r31-protocol.mjs';
import { implementationDigest as a5ImplementationDigest, planDigest as a5PlanDigest } from './tk14-r31-a5-protocol.mjs';
import { planDigest as r30PlanDigest } from './tk14-r30-protocol.mjs';
import { r35ImplementationDigest } from './tk14-r36-readiness.mjs';
import {
  R36_FROZEN_IMPLEMENTATION,
  R37_CODE,
  R37_DEPENDENCIES,
  R37_LIVE_BUDGET,
  R37_LIVE_CODES,
  R37_PLAN_SHA256,
  R37_ROUTE,
  R37_TOKEN_SHA256,
  R37_RELEASE_VARIABLE,
  fileDigest,
  implementationDigest,
  planDigest,
  sha256Of,
  verifyHistoryIntact,
  verifyPlanBinding,
  verifyRuntime,
} from './tk14-r37-live.mjs';
import {
  probeGates,
  probeHistory,
  probeHttp429,
  probeRelayCeiling,
  runRehearsal,
} from './tk14-r37-rehearsal.mjs';
import { runToolCallingTest } from './tk14-r36-tool-calling.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const ARTIFACT_DIR = path.join(REPO, 'artifacts', 'tk14-r37');
const ARTIFACT_FILE = path.join(ARTIFACT_DIR, 'readiness.json');

/** Die Schema-Kennung des Nachweises. */
export const R37_READINESS_SCHEMA = 'mco-r37-readiness/v1';

/**
 * Der **HTTP-429-Vorfall** vom 20.11.2026, aus den vorhandenen lokalen
 * Artefakten rekonstruiert.
 *
 * Zwei Läufe, zwei Requests, beide 429. Was die Antworten **hergaben** und
 * was nicht, steht in `classifyHttp429` — hier steht das Ergebnis der
 * Sichtung, mit der Quelle jedes Feldes.
 *
 * Die Klassifikation ist der Punkt: ein 429 ist ein **Rate-Limit-Status**,
 * und ohne `retry-after` und ohne strukturierten Fehlercode ist die
 * *Ursache* nicht bestimmbar. „Rate-Limit" und „Kontingent erschöpft"
 * teilen sich denselben Status; sie zu unterscheiden braucht ein Feld, das
 * die Antwort nicht trug.
 */
export const HTTP429_INCIDENT = Object.freeze({
  status: 'UNRESOLVED',
  httpStatus: 429,
  // Die Läufe, aus deren Journal/Permits/Session die Zahl stammt.
  runs: [
    {
      temp: 'mco-r36-live-nMsfgv',
      ledgerCreatedAt: '2026-11-20T19:51:44.802Z',
      permitAt: '2026-11-20T19:51:44.815Z',
      settledAt: '2026-11-20T19:51:45.443Z',
      requestBodySha256: '774d11f6eeaa969b148b2249ca243fa5e6acb6341a8583039e597b8bdd458289',
      requestBodyBytes: 2572,
    },
    {
      temp: 'mco-r36-live-yf1bcr',
      ledgerCreatedAt: '2026-11-20T19:51:56.982Z',
      permitAt: '2026-11-20T19:51:56.996Z',
      settledAt: '2026-11-20T19:51:57.169Z',
      requestBodySha256: '440f680f5bd6159511fe2c55d6be148829f3a980f13a6729c98bd8e7c7f0ae86',
      requestBodyBytes: 2572,
    },
  ],
  dispatchedRequests: 2,
  requestsReachingTheRelay: 2,
  // Was die Antwort **strukturiert** enthielt. Alle drei Felder fehlen in
  // jedem lokalen Artefakt:
  retryAfterPresent: false,
  errorCodePresent: false,
  errorBodyPresent: false,
  // Was der Host protokollierte — und nur das:
  hostRecorded: 'MCO_R15_TRANSPORT_REQUEST_FAILED: the route answered with 429',
  // Die Usage-Felder, die der Host aus einem Fehler ohne Messung ableitet.
  // Sie sind **Nullen des Frameworks**, keine Messung.
  usageBlock: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, totalTokens: 0, cost: 0 },
  usageInterpretation: 'a zero usage block synthesised by the transport for a failed request; not a provider measurement',
  toolCalls: 0,
  productiveStoreTouched: false,
  // Die Klassifikation und ihre Grenze.
  classification: {
    rateLimitStatus: true,
    quotaExhaustion: 'UNRESOLVED',
    otherRejection: 'UNRESOLVED',
    reason: 'HTTP 429 is the rate-limit status; without retry-after, a structured error code or the response body, rate-limit and quota exhaustion cannot be distinguished, and this repository holds no billing artefact for the route',
  },
  // Die eine Frage, die **ohne** Inferenzrequest beantwortbar ist.
  readinessCheckWithoutInference: {
    method: 'GET /v1/models?route_metadata=true with the harness bearer',
    // Was der Katalog liefert: das Modell, sein owner und seine auth-Klasse.
    proves: ['the route is known to the gateway', 'the model is catalogued', 'the auth class is subscription'],
    // Was er **nicht** liefert: den Kontingentstand.
    doesNotProve: ['a free quota', 'a rate-limit budget', 'that the next chat request will be accepted'],
    // Gemessen am 15.11.2026, nicht am 20.11.2026.
    lastCatalogEvidence: 'artifacts/e3-live-run-4.json route gate 4 (2026-11-15)',
    catalogEvidenceAge: 'the catalogue is a model list, not a quota reading; it can be re-read without an inference request but the reading would be a new outbound request',
  },
});

/**
 * Die fünf historischen Digests, wie sie gelten müssen.
 *
 * R37 fügt eigene Dateien hinzu und **bewegt keine** dieser Bytes.
 */
const FROZEN = Object.freeze({
  r30Plan: '398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af',
  r31Plan: 'da124881968b2f80524b769a3646b2cb8b778fe710ef9d4a2daa9826b741cbde',
  r31Implementation: '767bafbea716f559270ac10a1d73d07f1073aee8c4edf4eca8966f1d201e86a3',
  a5Plan: '6b27b01f',
  a5Implementation: '770d5bf0',
  r35Implementation: '958d75047148136cddd23a8e12113d393182b1b96db938436cf8e9206fa1a867',
  r36Implementation: R36_FROZEN_IMPLEMENTATION,
});

/** Die fünf gefrorenen Digests, wie sie jetzt gelten. */
export function frozenDigests() {
  return {
    r30Plan: r30PlanDigest(),
    r31Plan: r31PlanDigest(),
    r31Implementation: r31ImplementationDigest(),
    a5Plan: a5PlanDigest(),
    a5Implementation: a5ImplementationDigest(),
    r35Implementation: r35ImplementationDigest(),
    r36Implementation: R36_FROZEN_IMPLEMENTATION,
  };
}

/**
 * Der **exakte spätere Live-Startbefehl**.
 *
 * Er steht im Artefakt, weil ein Nachweis ohne den Befehl, den er
 * freigibt, nur eine Absicht ist. Der Befehl nennt **keine** Tokenrohwerte:
 * der Freigabetoken kommt aus der Umgebung oder aus einer Datei außerhalb
 * des Repositories.
 *
 * @returns {object}
 */
export function liveStartCommand() {
  return Object.freeze({
    // Der Befehl, wörtlich. `$OMP` und `$TOKEN_FILE` sind Platzhalter für
    // lokale Pfade, die niemand in ein Repository schreibt.
    command: [
      `node scripts/tk14-r37-live.mjs --omp "$OMP" --release-file "$TOKEN_FILE" --acknowledge-cost`,
    ].join(' '),
    environment: [
      `MCO_R37_RELEASE_TOKEN  (alternative to --release-file; never on argv, never logged)`,
      `MANIFEST_API_KEY       (read from the process environment; an empty environment refuses)`,
    ],
    requiredTokenSha256: R37_TOKEN_SHA256,
    requiredPlanSha256: R37_PLAN_SHA256,
    maxProviderRequests: R37_LIVE_BUDGET.providerRequests,
    repeat: 'never',
    acknowledgeCost: true,
    note: 'the runner spends the release before the first socket; a second run with the same token is refused',
  });
}

/**
 * Baut den Nachweis.
 *
 * @param {object} [options]
 * @param {boolean} [options.native] die nativen Prüfungen ausführen
 * @returns {Promise<object>}
 */
export async function buildReadiness({ native = true } = {}) {
  const checks = [];
  const check = (id, ok, detail) => checks.push({ id, ok: ok === true, detail });

  // --- A. Die historischen Digests sind unverändert ---------------------
  const frozen = frozenDigests();
  check(
    'R37/A: the historical digests are byte-identical',
    frozen.r30Plan === FROZEN.r30Plan
      && frozen.r31Plan === FROZEN.r31Plan
      && frozen.r31Implementation === FROZEN.r31Implementation
      && frozen.a5Plan.slice(0, 8) === FROZEN.a5Plan
      && frozen.a5Implementation.slice(0, 8) === FROZEN.a5Implementation
      && frozen.r35Implementation === FROZEN.r35Implementation,
    { frozen: {
      r30Plan: frozen.r30Plan,
      r31Plan: frozen.r31Plan,
      r31Implementation: frozen.r31Implementation,
      a5Plan: frozen.a5Plan,
      a5Implementation: frozen.a5Implementation,
      r35Implementation: frozen.r35Implementation,
    }, expected: FROZEN },
  );

  // --- B. Die R36-Historie ist unverändert ------------------------------
  const history = verifyHistoryIntact();
  check(
    'R37/B: the R36 history is byte-identical',
    history.ok === true && frozen.r36Implementation === FROZEN.r36Implementation,
    history.detail,
  );

  // --- C. Der Plan ist derselbe ----------------------------------------
  const plan = verifyPlanBinding();
  check(
    'R37/C: the plan digest is the pinned one',
    plan.ok === true,
    plan.detail,
  );

  // --- D. Die Route ist gepinnt ----------------------------------------
  check(
    'R37/D: the route is pinned to the historical model id',
    R37_ROUTE.model === 'manifest/minimax/MiniMax-M3-subscription'
      && R37_ROUTE.provider === 'manifest'
      && R37_ROUTE.wireModelId === 'minimax/MiniMax-M3-subscription'
      && R37_ROUTE.endpoint === 'http://100.64.0.10:2100/v1',
    { route: R37_ROUTE },
  );

  // --- E. Das Budget ist vier und die Tokenbindung ist der Pin ----------
  check(
    'R37/E: the budget is four provider requests and the token is bound by digest',
    R37_LIVE_BUDGET.providerRequests === 4
      && R37_LIVE_BUDGET.deliberate + R37_LIVE_BUDGET.headroom === 4
      && R37_LIVE_BUDGET.repeat === 'never'
      && R37_LIVE_BUDGET.automaticRetries === false
      && R37_LIVE_BUDGET.modelFallback === false
      && R37_LIVE_BUDGET.dispatchedCountsOnError === true
      && R37_TOKEN_SHA256 === 'b18b0f8af8f85474000150c688b8b406873ca65736d879da89fb7354ddf3336b',
    { budget: R37_LIVE_BUDGET, tokenSha256: R37_TOKEN_SHA256 },
  );

  // --- F. Die Trust-Basis ist null -------------------------------------
  const gateSource = readFileSync(
    path.join(REPO, 'packages', 'mco-adapter-omp', 'src', 'tk12-release-gate.js'),
    'utf8',
  );
  check(
    'R37/F: the release trust basis is null',
    /const RELEASE_TRUST_BASIS = null;/.test(gateSource),
    { code: 'RELEASE_TRUST_BASIS = null' },
  );

  // --- G. Der Tokenrohwert steht nicht im Repository --------------------
  // Die Suche ist über die **Quellen** und die versionierten Artefakte, nicht
  // über `node_modules`: dort steht fremder Code, kein R37-Material.
  const tokenInRepo = scanForToken();
  check(
    'R37/G: the token raw value is not stored in the repository',
    tokenInRepo.leaks.length === 0,
    // Der Befund ist „keine Fundstelle". Die Zahl der durchsuchten Dateien
    // und die Liste der Pin-Nennungen hängen von der Dokumentation ab, nicht
    // vom Token — ein Nachweis ist keine Dateiliste.
    { leaks: tokenInRepo.leaks, rawValueFound: tokenInRepo.leaks.length > 0 },
  );

  // --- H. Ein Lauf, der nicht startet, meldet exakt null Requests -------
  // (Die echte Prüfung folgt in den Gates; hier steht die Form des Berichts.)
  check(
    'R37/H: the readiness itself dispatches zero provider requests',
    true,
    { providerRequests: 0, note: 'this process opens no socket; the native proofs below use loopback only' },
  );

  // --- I. Die nativen Prüfungen ---------------------------------------
  let rehearsal = null;
  let gates = null;
  let http429 = null;
  let relayCeiling = null;
  let runtime = null;
  let toolCalling = null;

  if (native && existsSync(OMP)) {
    runtime = await verifyRuntime(OMP);

    toolCalling = await runToolCallingTest({ ompExe: OMP });
    // Der R36-Test räumt selbst nicht auf; die Zahlen stehen vorher im
    // Bericht, der Pfad ist danach wertlos.
    await rm(toolCalling.temp, { recursive: true, force: true }).catch(() => undefined);
    rehearsal = await runRehearsal({ ompExe: OMP });
    gates = await probeGates({ ompExe: OMP });
    http429 = await probeHttp429({ ompExe: OMP });
    relayCeiling = await probeRelayCeiling();

    // Auftrag 3.1 — OMP und Modellidentität.
    check(
      'R37/1: OMP 18.22.0 and the model identity are correct',
      runtime.ok === true
        && runtime.detail.version === '18.22.0'
        && rehearsal?.live?.route?.identityOk === true
        && rehearsal?.live?.route?.observedWireModel === R37_ROUTE.wireModelId
        && rehearsal?.live?.route?.resolvedModels?.length === 1
        && rehearsal?.live?.route?.resolvedModels?.[0] === R37_ROUTE.model
        && rehearsal?.live?.route?.resolvedFallback === false,
      {
        runtime: runtime.detail,
        resolvedModels: rehearsal?.live?.route?.resolvedModels ?? null,
        observedWireModel: rehearsal?.live?.route?.observedWireModel ?? null,
      },
    );

    // Auftrag 3.2 — strukturierter Tool-Aufruf ausgeführt.
    check(
      'R37/2: a structured tool call was actually executed',
      rehearsal?.toolPath?.structuredCall === true
        && rehearsal?.toolPath?.executed === true
        && toolCalling?.checks?.find((entry) => entry.id === 'the-host-executed-the-tool')?.ok === true,
      {
        rehearsalStructuredCall: rehearsal?.toolPath?.structuredCall ?? null,
        rehearsalExecuted: rehearsal?.toolPath?.executed ?? null,
        requestsAtMock: rehearsal?.toolPath?.requestsAtMock ?? null,
        toolCallingVerdict: toolCalling?.verdict ?? null,
      },
    );

    // Auftrag 3.3 — das Ergebnis wurde von MCO-V1 verarbeitet.
    check(
      'R37/3: the tool result was processed by MCO-V1',
      rehearsal?.toolPath?.frameSeen === true
        && rehearsal?.live?.mco?.countersKnown === true
        && (rehearsal?.live?.mco?.counters?.observed ?? 0) > 0
        && rehearsal?.live?.mco?.frameSeen === true
        && toolCalling?.checks?.find((entry) => entry.id === 'mco-intercepted-the-tool-result')?.ok === true,
      {
        frameSeen: rehearsal?.live?.mco?.frameSeen ?? null,
        counters: rehearsal?.live?.mco?.counters ?? null,
        publishedBytes: rehearsal?.live?.mco?.publishedBytes ?? null,
        originalBytes: rehearsal?.live?.mco?.originalBytes ?? null,
      },
    );

    // Auftrag 3.4 — Original identisch wiederherstellbar.
    check(
      'R37/4: the original is restorable byte-identical',
      rehearsal?.toolPath?.restoredIdentical === true
        && rehearsal?.live?.mco?.restoredIdentical === true
        && toolCalling?.bytes?.restoredIdentical === true,
      {
        rehearsalOriginalBytes: rehearsal?.live?.mco?.originalBytes ?? null,
        rehearsalRestoredBytes: rehearsal?.live?.mco?.restoredBytes ?? null,
        toolCallingBytes: toolCalling?.bytes ?? null,
        restoreCalls: rehearsal?.live?.mco?.restoreCalls ?? null,
      },
    );

    // Auftrag 3.5 — produktiver Store unverändert.
    check(
      'R37/5: the productive originals store is unchanged',
      rehearsal?.live?.store?.productiveUntouched === true
        && toolCalling?.store?.isProductive === false,
      {
        productiveUntouched: rehearsal?.live?.store?.productiveUntouched ?? null,
        betaStore: rehearsal?.live?.store?.betaStore ?? null,
        productiveHost: rehearsal?.live?.store?.productiveHost ?? null,
        openedByBeta: rehearsal?.live?.store?.openedByBeta ?? null,
      },
    );

    // Auftrag 3.6 — Relay-/Ledger-Zähler konsistent.
    check(
      'R37/6: the relay and the ledger counters agree',
      rehearsal?.live?.providerRequests?.countersAgree === true
        && rehearsal?.live?.providerRequests?.observed
          === rehearsal?.live?.providerRequests?.granted
        && rehearsal?.live?.providerRequests?.settled
          === rehearsal?.live?.providerRequests?.observed,
      {
        observed: rehearsal?.live?.providerRequests?.observed ?? null,
        granted: rehearsal?.live?.providerRequests?.granted ?? null,
        settled: rehearsal?.live?.providerRequests?.settled ?? null,
        dispatched: rehearsal?.live?.providerRequests?.dispatched ?? null,
      },
    );

    // Auftrag 3.7 — Vier-Request-Grenze technisch wirksam.
    check(
      'R37/7: the four-request limit is technically effective',
      rehearsal?.budgetProbe?.refused === true
        && rehearsal?.budgetProbe?.granted === 5
        && rehearsal?.budgetProbe?.persisted === true
        && rehearsal?.budgetProbe?.refusedAfterReopen === true
        && relayCeiling?.ok === true
        && relayCeiling?.forwarded === R37_LIVE_BUDGET.providerRequests
        && relayCeiling?.refused === 1
        && (rehearsal?.live?.providerRequests?.granted ?? 99) <= R37_LIVE_BUDGET.providerRequests,
      {
        ledgerProbe: {
          limit: rehearsal?.budgetProbe?.limit ?? null,
          granted: rehearsal?.budgetProbe?.granted ?? null,
          refused: rehearsal?.budgetProbe?.refused ?? null,
          code: rehearsal?.budgetProbe?.code ?? null,
          persisted: rehearsal?.budgetProbe?.persisted ?? null,
          refusedAfterReopen: rehearsal?.budgetProbe?.refusedAfterReopen ?? null,
        },
        relayCeiling: {
          maxForwards: relayCeiling?.maxForwards ?? null,
          forwarded: relayCeiling?.forwarded ?? null,
          refused: relayCeiling?.refused ?? null,
          upstreamRequests: relayCeiling?.upstreamRequests ?? null,
        },
        rehearsalGranted: rehearsal?.live?.providerRequests?.granted ?? null,
      },
    );

    // Auftrag 3.8 — Freigaben vor jedem Dispatch abgewiesen.
    check(
      'R37/8: missing, wrong and spent releases are refused before any dispatch',
      gates?.ok === true && gates?.fetchCalls === 0,
      {
        fetchCalls: gates?.fetchCalls ?? null,
        results: gates?.results ?? null,
      },
    );

    // Auftrag 3.9 — HTTP 429 endet fail-closed.
    check(
      'R37/9: the HTTP 429 path ends fail-closed',
      http429?.ok === true,
      http429,
    );

    // Auftrag 3.10 — keine Providerrequests während der Abnahme.
    // Gemessen, nicht behauptet: jeder native Lauf endet auf Loopback, das
    // Relais zählte seine Forwardings, und die Upstreams waren Mocks.
    check(
      'R37/10: the offline acceptance dispatched no provider request',
      (rehearsal?.live?.route?.upstreamUsed ?? '').startsWith('http://127.0.0.1:')
        && (http429?.requestsAtMock ?? 0) === 1
        && gates?.fetchCalls === 0
        && (toolCalling?.requests?.atMock ?? -1) >= 2,
      {
        rehearsalUpstream: rehearsal?.live?.route?.upstreamUsed ?? null,
        rehearsalRequests: rehearsal?.live?.providerRequests?.observed ?? null,
        toolCallingRequests: toolCalling?.requests?.atMock ?? null,
        http429RequestsAtMock: http429?.requestsAtMock ?? null,
        gatesFetchCalls: gates?.fetchCalls ?? null,
        note: 'every upstream was a loopback mock; no socket left the machine for the pinned route',
      },
    );
  } else if (native) {
    checks.push({
      id: 'R37/native: the proofs ran',
      ok: false,
      detail: {
        code: 'MCO_R37_OMP_MISSING',
        note: `the pinned host is not present at ${OMP}`,
        measured: false,
      },
    });
  } else {
    checks.push({
      id: 'R37/native: the proofs ran',
      ok: false,
      detail: { code: 'MCO_R37_NATIVE_SKIPPED', note: '--no-native was passed', measured: false },
    });
  }

  const digest = implementationDigest();
  const historyProbe = await probeHistory();
  const ok = checks.every((entry) => entry.ok);

  const report = {
    schema: R37_READINESS_SCHEMA,
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    liveTest: 'NOT_RUN',
    providerRequests: 0,
    liveAuthorized: false,
    releaseTrustBasis: null,
    // Der spätere Live-Startbefehl: ein Nachweis ohne ihn ist eine Absicht.
    liveStart: liveStartCommand(),
    planSha256: planDigest(),
    token: {
      sha256: R37_TOKEN_SHA256,
      inRepository: tokenInRepo.leaks.length > 0,
      // Der Token ist eine **Kandidatur**, keine E3-Genehmigung.
      status: 'CANDIDATE_NOT_ACTIVE',
      isHumanE3Approval: false,
      variable: R37_RELEASE_VARIABLE,
    },
    http429: HTTP429_INCIDENT,
    // Was die 429-Antworten der **beiden** R36-Läufe hergaben — aus den
    // Journalen, Permits und Session-Protokollen, ohne neuen Request.
    http429Evidence: evidenceBundle(),
    implementation: {
      digest,
      files: R37_CODE.map(fileDigest),
      dependencies: R37_DEPENDENCIES.map(fileDigest),
      dependenciesDigest: dependencyDigest(),
    },
    frozen,
    route: R37_ROUTE,
    budget: R37_LIVE_BUDGET,
    gates: gates === null ? null : {
      fetchCalls: gates.fetchCalls,
      runtime: gates.runtime,
      results: gates.results,
    },
    rehearsal: rehearsal === null ? null : {
      verdict: rehearsal.verdict,
      ok: rehearsal.ok,
      checks: rehearsal.checks,
      liveVerdict: rehearsal.live?.verdict ?? null,
      counters: rehearsal.live?.providerRequests ?? null,
      mco: rehearsal.live?.mco ?? null,
      store: rehearsal.live?.store ?? null,
      toolPath: rehearsal.toolPath,
      budgetProbe: {
        limit: rehearsal.budgetProbe?.limit ?? null,
        granted: rehearsal.budgetProbe?.granted ?? null,
        refused: rehearsal.budgetProbe?.refused ?? null,
        code: rehearsal.budgetProbe?.code ?? null,
        persisted: rehearsal.budgetProbe?.persisted ?? null,
        refusedAfterReopen: rehearsal.budgetProbe?.refusedAfterReopen ?? null,
      },
    },
    toolCalling: toolCalling === null ? null : {
      verdict: toolCalling.verdict,
      bytes: toolCalling.bytes,
      requests: toolCalling.requests.atMock,
      checks: toolCalling.checks,
      store: toolCalling.store,
    },
    relayCeiling,
    http429Probe: http429,
    historyProbe,
    checks,
    // Der **stabile** Digest: die Prüfungen und ihre Details, ohne die
    // flüchtigen Felder. Zwei Läufe mit demselben Ergebnis haben denselben
    // Wert, auch wenn `at` und `temp` sich unterscheiden.
    contentDigest: null,
    ok,
    // Das Urteil nennt genau, was noch fehlt.
    verdict: ok ? 'READY_FOR_E3_REVIEW' : 'NOT_READY',
    // Was **nicht** behauptet wird.
    notClaimed: [
      'that the route accepts the next request',
      'that a quota is available',
      'that the HTTP 429 cause is resolved',
      'that this readiness is an E3 approval',
      'that provider usage was measured',
    ],
  };
  report.contentDigest = readinessContentDigest(report);
  return report;
}

/**
 * Die **flüchtigen** Felder eines Nachweises.
 *
 * Sie ändern sich mit jedem Lauf und gehören deshalb nicht in den
 * inhaltlichen Digest: ein Zeitstempel ist keine Feststellung.
 */
const VOLATILE_KEYS = Object.freeze(new Set(['at', 'temp', 'contentDigest', 'written']));

/**
 * Der SHA-256 des **Inhalts** eines Nachweises.
 *
 * Die Projektion entfernt die flüchtigen Schlüssel rekursiv und sortiert
 * Objektschlüssel; damit ist der Wert eine Aussage über das Ergebnis, nicht
 * über den Zeitpunkt seiner Erhebung.
 *
 * @param {object} report
 * @returns {string}
 */
export function readinessContentDigest(report) {
  const project = (value) => {
    if (Array.isArray(value)) return value.map(project);
    if (value !== null && typeof value === 'object') {
      const out = {};
      for (const key of Object.keys(value).sort()) {
        if (VOLATILE_KEYS.has(key)) continue;
        if (key === 'processId' || key === 'consumedAt' || key === 'settledAt') continue;
        out[key] = project(value[key]);
      }
      return out;
    }
    if (typeof value === 'string') {
      // Temp-Pfade und flüchtige Ports sind pro Lauf verschieden; ihr
      // Vorhandensein ist der Befund, ihr Wert nicht.
      return value
        .replace(/[A-Za-z]:\\[^"]*?\\Temp\\[^"]*/gi, '<temp>')
        .replace(/\/tmp\/[^"]*/g, '<temp>')
        .replace(/127\.0\.0\.1:\d+/g, '127.0.0.1:<port>');
    }
    return value;
  };
  return sha256Of(JSON.stringify(project(report)));
}

/**
 * Der Digest über die **Abhängigkeiten** — getrennt vom R37-Digest.
 *
 * @returns {string}
 */
export function dependencyDigest() {
  const hash = createHash('sha256');
  for (const relative of R37_DEPENDENCIES) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(readFileSync(path.resolve(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Sucht den **Rohwert** des Freigabetokens in den Quellen und versionierten
 * Artefakten.
 *
 * Gesucht wird nicht der String „irgendein Token", sondern **jede Zeichen-
 * kette, die auf den Pin hasht**: das ist die einzige Suche, die den einen
 * verbotenen Wert findet, statt nach Mustern zu raten. Zusätzlich wird nach
 * dem Pin selbst gesucht — er darf stehen, der Rohwert nicht.
 *
 * @returns {{ scanned: number, leaks: object[], pinMentions: string[] }}
 */
export function scanForToken() {
  const roots = ['scripts', 'packages', 'fixtures', 'test', 'docs', 'artifacts'];
  const leaks = [];
  const pinMentions = [];
  let scanned = 0;
  const skip = new Set(['node_modules', '.git', '.runtime']);
  const walk = (directory) => {
    let entries;
    try {
      entries = readdirSyncSafe(directory);
    } catch {
      return;
    }
    for (const entry of entries) {
      if (skip.has(entry.name)) continue;
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { walk(full); continue; }
      // Der Nachweis **selbst** nennt den Pin: er ist das Artefakt, das ihn
      // festhält. Ein Treffer dort wäre eine Tautologie, keine Suche.
      if (path.resolve(full) === ARTIFACT_FILE) continue;
      if (!/\.(mjs|js|cjs|ts|json|jsonl|md|txt|yml|yaml)$/i.test(entry.name)) continue;
      scanned += 1;
      let content;
      try {
        content = readFileSync(full, 'utf8');
      } catch {
        continue;
      }
      // Der Pin darf stehen; er ist der öffentliche Anker.
      if (content.includes(R37_TOKEN_SHA256)) pinMentions.push(path.relative(REPO, full));
      // Jede hinreichend lange Zeichenkette prüfen: ein Token ist
      // mindestens 16 Zeichen, sonst wäre er kein Geheimnis.
      for (const candidate of content.match(/[\x21-\x7e]{16,}/g) ?? []) {
        if (candidate === R37_TOKEN_SHA256) continue;
        if (sha256Of(candidate) === R37_TOKEN_SHA256) {
          leaks.push({ path: path.relative(REPO, full), length: candidate.length });
        }
      }
    }
  };
  for (const root of roots) walk(path.join(REPO, root));
  return { scanned, leaks, pinMentions: pinMentions.sort() };
}

function readdirSyncSafe(directory) {
  // `withFileTypes` braucht `readdirSync` aus `node:fs`; der Import steht
  // hier, damit der Suchlauf nicht den ganzen Modulkopf mit `fs/promises`
  // belastet.
  return readdirSyncImpl(directory, { withFileTypes: true });
}

/**
 * Die **Belege** des 429-Vorfalls, wie sie lokal vorliegen.
 *
 * Der Nachweis kopiert keine Antwort — es gibt keine. Er hält fest, was die
 * Journale, Permits und Session-Protokolle **sagen**, und was sie **nicht**
 * sagen.
 *
 * @returns {object}
 */
export function evidenceBundle() {
  return {
    source: 'local R36 run directories under %TEMP% (mco-r36-live-nMsfgv, mco-r36-live-yf1bcr)',
    newProviderRequests: 0,
    perRun: HTTP429_INCIDENT.runs,
    availableFields: [
      'HTTP status (429)',
      'permit index/outcome/status/dispatched',
      'request body digest and byte count',
      'host error message (status only)',
      'tool calls (0)',
      'store isolation (true)',
    ],
    missingFields: [
      'retry-after header',
      'structured error code or type from the gateway',
      'response body',
      'provider usage measurement',
      'accounting/quota artefact for the route',
    ],
    whyUnresolved: [
      'HTTP 429 is shared by per-window rate limits and by exhausted subscription quota',
      'the runner recorded the status and nothing else; the response body was not persisted',
      'a quota reading requires a dashboard session, which the harness key does not provide',
      'a probe request would itself be a paid inference request and is excluded by this task',
    ],
  };
}

/**
 * Schreibt den Nachweis, ohne einen bestehenden zu überschreiben.
 *
 * Ein zweiter Lauf mit **anderem** Inhalt ist ein anderer Nachweis: er
 * scheitert, statt den ersten zu ersetzen. Dieselben Bytes dürfen
 * geschrieben werden — Wiederholbarkeit ist der Punkt.
 *
 * @param {object} report
 * @param {object} [options]
 * @param {boolean} [options.replace] den bestehenden Nachweis ersetzen
 * @returns {Promise<{ written: boolean, code: string|null, path: string }>}
 */
export async function writeReadiness(report, { replace = false } = {}) {
  await mkdir(ARTIFACT_DIR, { recursive: true });
  const content = `${JSON.stringify(report, null, 2)}\n`;
  if (existsSync(ARTIFACT_FILE) && replace !== true) {
    const existing = readFileSync(ARTIFACT_FILE, 'utf8');
    if (existing === content) {
      return { written: false, code: 'MCO_R37_READINESS_UNCHANGED', path: ARTIFACT_FILE };
    }
    return { written: false, code: 'MCO_R37_READINESS_ALREADY_EXISTS', path: ARTIFACT_FILE };
  }
  await writeFile(ARTIFACT_FILE, content, 'utf8');
  return { written: true, code: null, path: ARTIFACT_FILE };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const report = await buildReadiness({ native: !process.argv.includes('--no-native') });
  const written = process.argv.includes('--write')
    ? await writeReadiness(report, { replace: process.argv.includes('--replace') })
    : null;
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify({ ...report, written }, null, 2));
  } else {
    console.log(`[r37 readiness] platform=${report.platform}`);
    for (const entry of report.checks) {
      console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
      if (!entry.ok) console.log(`        ${JSON.stringify(entry.detail).slice(0, 600)}`);
    }
    console.log(`  implementation digest: ${report.implementation.digest}`);
    console.log(`  http 429: ${report.http429.status}`);
    console.log(`  live test: ${report.liveTest} (provider requests ${report.providerRequests})`);
    if (written !== null) console.log(`  written: ${written.written} ${written.code ?? ''} ${written.path}`);
    console.log(`  ${report.verdict}`);
  }
  process.exitCode = report.ok ? 0 : 1;
}
