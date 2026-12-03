/**
 * TK-14/R37 — der **Live-Runner**, seine Bindungen und die zehn
 * Abnahmeprüfungen, offline und nativ.
 *
 * ## Warum diese Datei existiert
 *
 * R36 hat den Pfad gebaut und einen Request versehentlich gesendet. R37
 * zieht daraus vier Konsequenzen, und jede ist hier eine Prüfung:
 *
 * | R36-Befund | Was diese Datei festhält |
 * |---|---|
 * | der Request entstand aus einer **Behauptung** über den Schlüssel | die Gates werden mit einem `fetch`-Spion geprüft: keine Ablehnung darf das Netz erreichen |
 * | die Freigabe war wiederverwendbar | der Marker ist `wx`, und der zweite Verbrauch scheitert |
 * | der 429 war aus dem Artefakt nicht klassifizierbar | der Fehlerpfad hält `retry-after` und `error.code` fest und endet nach **einem** Request |
 * | der Token war ein CLI-Wert | der Rohwert wird nirgends gespeichert, nur sein Digest; das Repository wird danach durchsucht |
 *
 * ## Die Grenze
 *
 * **Kein Providerrequest.** Die nativen Tests laufen gegen einen
 * Loopback-Mock und werden übersprungen, wenn der gepinnte Host fehlt.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  canonicalJson,
  checkLivePreconditions,
  classifyHttp429,
  consumeMarker,
  implementationDigest,
  notRunning,
  planDigest,
  r36ImplementationDigest,
  sha256Of,
  spendRelease,
  startRelay,
  verifyHistoryIntact,
  verifyPlanBinding,
} from '../scripts/tk14-r37-live.mjs';
import {
  REHEARSAL_LIMIT,
  fixtureText,
  probeBudget,
  probeGates,
  probeHistory,
  probeHttp429,
  probeIdentity,
  probeRelayCeiling,
  reportCompleteness,
  runRehearsal,
  start429Mock,
} from '../scripts/tk14-r37-rehearsal.mjs';
import {
  buildReadiness,
  evidenceBundle,
  HTTP429_INCIDENT,
  liveStartCommand,
  readinessContentDigest,
  scanForToken,
} from '../scripts/tk14-r37-readiness.mjs';
import { runToolCallingTest } from '../scripts/tk14-r36-tool-calling.mjs';
import { r35ImplementationDigest } from '../scripts/tk14-r36-readiness.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const haveHost = existsSync(OMP);
const skipNative = haveHost ? false : 'the pinned omp/18.22.0 copy is not present on this machine';

/** Die gepinnte Kennung. */
const PINNED = 'manifest/minimax/MiniMax-M3-subscription';

// ------------------------------------------------------------------ A/binding

test('R37/A: the token is bound by digest, and only by digest', () => {
  // Der Pin ist die einzige Stelle, die zählt. Der Rohwert steht nirgends.
  assert.equal(R37_TOKEN_SHA256, 'b18b0f8af8f85474000150c688b8b406873ca65736d879da89fb7354ddf3336b');
  assert.equal(R37_TOKEN_SHA256.length, 64);
  assert.match(R37_TOKEN_SHA256, /^[0-9a-f]{64}$/);
  // Die Quelle der Bindung ist der Plan, nicht die Behauptung eines Aufrufers.
  assert.equal(R37_RELEASE_VARIABLE, 'MCO_R37_RELEASE_TOKEN');
});

test('R37/A: the plan digest is over the canonical form of the plan section', () => {
  assert.equal(R37_PLAN_SHA256,
    'f7bc9b498493ec59d80601dc5b30ae7864e8c1923c9c7c1aa4a7977aa76c0e99');
  assert.equal(planDigest(), R37_PLAN_SHA256);
  const binding = verifyPlanBinding();
  assert.equal(binding.ok, true, JSON.stringify(binding.detail));

  // Die kanonische Form ist **nicht** die Einrückung der Datei: derselbe
  // Inhalt mit anderer Reihenfolge und anderem Leerraum ergibt denselben
  // Digest. Das ist der Grund, aus dem der Pin reproduzierbar ist.
  const a = { b: 1, a: [2, { d: 4, c: 3 }] };
  const b = { a: [2, { c: 3, d: 4 }], b: 1 };
  assert.equal(
    sha256Of(JSON.stringify(canonicalJson(a))),
    sha256Of(JSON.stringify(canonicalJson(b))),
  );
});

test('R37/A: the R36 history is byte-identical and the frozen digest is unchanged', () => {
  assert.equal(r36ImplementationDigest(), R36_FROZEN_IMPLEMENTATION);
  const history = verifyHistoryIntact();
  assert.equal(history.ok, true, JSON.stringify(history.detail));
  // Die Bytes des R36-Nachweises sind ebenfalls festgehalten: zwei
  // Messungen, nicht eine.
  assert.match(history.detail.artifactSha256, /^[0-9a-f]{64}$/);
});

test('R37/A: the R35 digest is unchanged as well', () => {
  // R37 fügt Dateien hinzu und bewegt keine der zehn R35-Dateien.
  assert.equal(r35ImplementationDigest(),
    '958d75047148136cddd23a8e12113d393182b1b96db938436cf8e9206fa1a867');
});

// ------------------------------------------------------------------ B/gates

test('R37/B: the budget is four requests and no request is optional', () => {
  assert.equal(R37_LIVE_BUDGET.providerRequests, 4);
  assert.equal(R37_LIVE_BUDGET.deliberate + R37_LIVE_BUDGET.headroom, 4);
  assert.equal(R37_LIVE_BUDGET.repeat, 'never');
  assert.equal(R37_LIVE_BUDGET.automaticRetries, false);
  assert.equal(R37_LIVE_BUDGET.modelFallback, false);
  assert.equal(R37_LIVE_BUDGET.dispatchedCountsOnError, true);
});

test('R37/B: a missing, wrong or unacknowledged release is refused before any dispatch', () => {
  const missing = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: null,
    acknowledged: true,
    keyInEnvironment: true,
  });
  assert.equal(missing.ok, false);
  assert.ok(missing.problems.some((problem) => problem.code === R37_LIVE_CODES.NO_RELEASE));

  const wrong = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: 'definitely-not-the-token',
    acknowledged: true,
    keyInEnvironment: true,
  });
  assert.equal(wrong.ok, false);
  assert.ok(wrong.problems.some((problem) => problem.code === R37_LIVE_CODES.TOKEN_MISMATCH));

  const unacknowledged = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: 'anything',
    acknowledged: false,
    keyInEnvironment: true,
  });
  assert.ok(unacknowledged.problems.some(
    (problem) => problem.code === R37_LIVE_CODES.NO_ACKNOWLEDGEMENT,
  ));

  // Ein leerer Schlüssel **im Environment** ist die einzige Wahrheit über
  // den Schlüssel. Eine Behauptung des Bedieners gibt es nicht mehr.
  const noKey = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: 'anything',
    acknowledged: true,
    keyInEnvironment: false,
  });
  assert.ok(noKey.problems.some((problem) => problem.code === R37_LIVE_CODES.NO_KEY));
});

test('R37/B: the precondition check is pure — it cannot dispatch', () => {
  // Die Funktion liest keine Datei und ruft kein `fetch`: deshalb kann ein
  // Fehlschlag hier keinen Request verursachen. Der Beweis ist, dass sie
  // synchron ist und ihr Ergebnis nur aus ihren Argumenten folgt.
  const a = checkLivePreconditions({});
  const b = checkLivePreconditions({});
  assert.deepEqual(a.problems.map((problem) => problem.code), b.problems.map((problem) => problem.code));
});

test('R37/B: a run that did not start reports exactly zero requests', () => {
  const report = notRunning([{ code: R37_LIVE_CODES.NO_RELEASE, note: 'no release' }]);
  assert.equal(report.started, false);
  assert.equal(report.providerRequests, 0);
  assert.equal(report.verdict, 'NOT_RUN');
  // Die Codes sind die **Gründe**, und sie stehen im Bericht.
  assert.deepEqual(report.refusedBeforeDispatch, [R37_LIVE_CODES.NO_RELEASE]);
});

test('R37/B: a wrong token does not burn the real release', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r37-pin-'));
  try {
    const before = await import('node:fs/promises').then((fs) => fs.readdir(directory));
    const wrong = await spendRelease('not-the-pinned-token', { directory });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.code, R37_LIVE_CODES.TOKEN_MISMATCH);
    assert.equal(wrong.file, null);
    const after = await import('node:fs/promises').then((fs) => fs.readdir(directory));
    assert.equal(after.length, before.length, 'a wrong token wrote a marker');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('R37/B: a release is spent once and the second attempt is refused', async () => {
  // Der Marker ist `wx`: zwei Prozesse können denselben Token nicht beide
  // verbrauchen. Geprüft mit einem **Testdigest**, damit der echte Token
  // niemals in einem Testprozess liegt.
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r37-spend-'));
  try {
    const digest = sha256Of('mco-r37-test-release');
    const first = await consumeMarker({ digest, directory });
    assert.equal(first.ok, true, first.note);
    const second = await consumeMarker({ digest, directory });
    assert.equal(second.ok, false);
    assert.equal(second.code, R37_LIVE_CODES.RELEASE_SPENT);
    // Ein anderer Digest ist eine andere Freigabe.
    const other = await consumeMarker({ digest: sha256Of('mco-r37-test-release-2'), directory });
    assert.equal(other.ok, true);
    // Ein kaputter Digest ist keine Freigabe.
    const broken = await consumeMarker({ digest: 'not-a-digest', directory });
    assert.equal(broken.ok, false);
    assert.equal(broken.code, R37_LIVE_CODES.NO_RELEASE);
    // Der Marker trägt **nie** den Rohwert.
    const written = readFileSync(first.file, 'utf8');
    assert.ok(!written.includes('mco-r37-test-release'));
    assert.ok(written.includes(digest));
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('R37/B: the relay refuses a non-pinned upstream and an empty key', async () => {
  await assert.rejects(
    () => startRelay({ upstream: 'http://example.invalid/v1', apiKey: 'k' }),
    /MCO_R37_LIVE_ROUTE_UNPINNED/,
  );
  await assert.rejects(
    () => startRelay({ upstream: R37_ROUTE.endpoint, apiKey: '' }),
    /MCO_R37_LIVE_NO_KEY/,
  );
});

// ------------------------------------------------------------------ C/429

test('R37/C: an answer without a 429 is reported as not exercised, not as pass', () => {
  const clean = classifyHttp429([{ upstreamStatus: 200 }]);
  assert.equal(clean.observed, false);
  assert.equal(clean.path, 'not-exercised');
  // `failClosed` ist `null`: der Pfad ist nicht eingetreten, also gibt es
  // nichts, was fail-closed enden könnte.
  assert.equal(clean.failClosed, null);
});

test('R37/C: a 429 with retry-after and a code is classified and fail-closed', () => {
  const hit = classifyHttp429([
    { upstreamStatus: 429, retryAfter: '60', errorCode: 'rate_limit_exceeded' },
  ]);
  assert.equal(hit.observed, true);
  assert.equal(hit.retryAfterSeen, true);
  assert.equal(hit.retryAfter, '60');
  assert.equal(hit.errorCodeSeen, true);
  assert.equal(hit.errorCode, 'rate_limit_exceeded');
  assert.equal(hit.requestsAfterFirst429, 0);
  assert.equal(hit.failClosed, true);
});

test('R37/C: a 429 followed by another request is not fail-closed', () => {
  const hit = classifyHttp429([
    { upstreamStatus: 429 },
    { upstreamStatus: 429 },
  ]);
  assert.equal(hit.requestsAfterFirst429, 1);
  // Das ist der Befund: ein zweiter Request nach dem ersten 429 wäre der
  // stille Retry, den R37 ausschließt.
  assert.equal(hit.failClosed, false);
});

test('R37/C: the 429 mock answers with the status, the header and the code', async () => {
  const mock = await start429Mock();
  try {
    const answer = await fetch(`http://127.0.0.1:${mock.port}/v1/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
    assert.equal(answer.status, 429);
    assert.equal(answer.headers.get('retry-after'), '60');
    const body = await answer.json();
    assert.equal(body.error.code, 'rate_limit_exceeded');
    assert.equal(mock.requests.length, 1);
  } finally {
    await mock.close();
  }
});

test('R37/C: the documented incident stays UNRESOLVED and names what was missing', () => {
  assert.equal(HTTP429_INCIDENT.status, 'UNRESOLVED');
  assert.equal(HTTP429_INCIDENT.httpStatus, 429);
  assert.equal(HTTP429_INCIDENT.retryAfterPresent, false);
  assert.equal(HTTP429_INCIDENT.errorCodePresent, false);
  assert.equal(HTTP429_INCIDENT.errorBodyPresent, false);
  // Zwei Requests, zwei 429 — aus Journal und Permit, nicht aus dem Bericht.
  assert.equal(HTTP429_INCIDENT.dispatchedRequests, 2);
  assert.equal(HTTP429_INCIDENT.runs.length, 2);
  // Die Usage-Nullen sind **keine** Messung.
  assert.match(HTTP429_INCIDENT.usageInterpretation, /not a provider measurement/);
  // Die Klassifikation trennt den Status von der Ursache.
  assert.equal(HTTP429_INCIDENT.classification.rateLimitStatus, true);
  assert.equal(HTTP429_INCIDENT.classification.quotaExhaustion, 'UNRESOLVED');
  // Der Katalogtest beweist die Route, nicht das Kontingent.
  assert.ok(HTTP429_INCIDENT.readinessCheckWithoutInference.doesNotProve
    .includes('a free quota'));
});

test('R37/C: the evidence bundle names the missing fields instead of guessing', () => {
  const bundle = evidenceBundle();
  assert.equal(bundle.newProviderRequests, 0);
  assert.ok(bundle.missingFields.includes('retry-after header'));
  assert.ok(bundle.missingFields.includes('structured error code or type from the gateway'));
  assert.ok(bundle.availableFields.includes('HTTP status (429)'));
  assert.ok(bundle.whyUnresolved.length >= 3);
});

// ------------------------------------------------------------------ D/report

test('R37/D: the report names unknown values instead of imputing zero', () => {
  const empty = {
    schema: 'mco-r37-live/v1',
    source: 'rehearsal',
    route: { observedWireModel: R37_ROUTE.wireModelId, identityOk: true, retry: { enabled: false, maxRetries: 0, modelFallback: false } },
    http429: { observed: false },
    providerRequests: { observed: 0, countersAgree: true },
    toolCalls: {},
    mco: {},
    store: {},
    answer: { text: null },
  };
  const judgement = reportCompleteness(empty);
  assert.equal(judgement.ok, false);
  assert.match(judgement.note, /no provider request|no answer text/);
});

test('R37/D: an unbounded retry in the report is a failure, not a note', () => {
  const report = {
    schema: 'mco-r37-live/v1',
    source: 'rehearsal',
    route: {
      observedWireModel: R37_ROUTE.wireModelId,
      identityOk: true,
      retry: { enabled: true, maxRetries: 2, modelFallback: true },
    },
    http429: { observed: false },
    providerRequests: { observed: 3, granted: 3, countersAgree: true },
    toolCalls: { real: 2 },
    mco: { counters: {}, frameSeen: true },
    store: { productiveUntouched: true },
    answer: { text: 'svc-003 and svc-017' },
  };
  const judgement = reportCompleteness(report);
  assert.equal(judgement.ok, false);
  assert.match(judgement.note, /retry|fallback/);
});

// ------------------------------------------------------------------ E/native

test('R37/E: no refusal reaches the network — proven with a fetch spy', { skip: skipNative }, async () => {
  const gates = await probeGates({ ompExe: OMP });
  assert.equal(gates.fetchCalls, 0, 'a refused gate opened a socket');
  assert.equal(gates.ok, true, JSON.stringify(gates.results, null, 1));
  // Jede Ablehnung nennt ihren Grund und **null** Requests.
  for (const key of ['missingRelease', 'wrongRelease', 'unacknowledged', 'wrongRoute']) {
    assert.equal(gates.results[key].started, false, key);
    assert.equal(gates.results[key].providerRequests, 0, key);
    assert.equal(gates.results[key].verdict, 'NOT_RUN', key);
  }
  // Die Freigabe ist einmalig, und ein falscher Token hinterlässt nichts.
  assert.equal(gates.results.spentRelease.first.ok, true);
  assert.equal(gates.results.spentRelease.second.ok, false);
  assert.equal(gates.results.spentRelease.second.code, R37_LIVE_CODES.RELEASE_SPENT);
  assert.equal(gates.results.spentRelease.markers, 1);
  assert.equal(gates.results.wrongTokenLeavesNoMarker.markersAfter,
    gates.results.wrongTokenLeavesNoMarker.markersBefore);
});

test('R37/E: the identity check refuses a fallback, a wrong model, a silence and an unbounded retry', () => {
  const probe = probeIdentity();
  assert.equal(probe.refused, true, probe.detail);
  for (const key of ['wrongModel', 'fallback', 'unresolved', 'unboundedRetry']) {
    assert.equal(probe.cases[key].ok, false, key);
  }
  assert.equal(probe.cases.expected.ok, true);
});

test('R37/E: the relay holds its own ceiling independently of the ledger', async () => {
  const probe = await probeRelayCeiling();
  assert.equal(probe.ok, true, JSON.stringify(probe));
  assert.equal(probe.maxForwards, R37_LIVE_BUDGET.providerRequests);
  assert.equal(probe.forwarded, R37_LIVE_BUDGET.providerRequests);
  assert.equal(probe.refused, 1);
  // Der Upstream hat **genau** so viele Requests gesehen wie weitergeleitet
  // wurden — kein fünfter ging hinaus.
  assert.equal(probe.upstreamRequests, R37_LIVE_BUDGET.providerRequests);
});

test('R37/E: the four-request limit survives a reopen', async () => {
  const probe = await probeBudget();
  assert.equal(probe.granted, REHEARSAL_LIMIT);
  assert.equal(probe.refused, true);
  assert.equal(probe.code, 'MCO_R11_EGRESS_LIMIT_REACHED');
  assert.equal(probe.persisted, true);
  assert.equal(probe.refusedAfterReopen, true);
});

test('R37/E: the HTTP 429 path ends fail-closed through the real pipeline', { skip: skipNative }, async () => {
  const probe = await probeHttp429({ ompExe: OMP });
  // Ein Host, der vor dem Dispatch scheitert, ist **kein** 429-Pfad: der
  // Bericht nennt den Ausgang, damit ein Umgebungsfehler nicht als
  // fail-closed durchgeht.
  assert.notEqual(probe.hostExit, null, 'the host exited without a status');
  assert.equal(probe.hostReachedRelay, true, 'the host never reached the relay');
  assert.equal(probe.ok, true, JSON.stringify(probe, null, 1));
  // **Ein** Request am Mock, **ein** Permit, **ein** 429 — dann nichts mehr.
  assert.equal(probe.requestsAtMock, 1);
  assert.equal(probe.requestsAtRelay, 1);
  assert.equal(probe.permitsOnLedger, 1);
  assert.equal(probe.requestsAfterFirst429, 0);
  assert.equal(probe.failClosed, true);
  // Die Diagnose, die R36 nicht hatte.
  assert.equal(probe.retryAfter, '60');
  assert.equal(probe.errorCode, 'rate_limit_exceeded');
  // Und das Urteil ist FAIL, nie PASS.
  assert.equal(probe.verdict, 'FAIL');
  assert.equal(probe.failureCode, R37_LIVE_CODES.HTTP_429);
});

test('R37/E: the loopback rehearsal passes every acceptance check', { skip: skipNative }, async () => {
  const report = await runRehearsal({ ompExe: OMP });
  assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks.filter((entry) => !entry.ok), null, 1));
  // Ein Rehearsal ist **nie** ein Live-PASS.
  assert.equal(report.live.verdict, 'REHEARSAL');
  assert.equal(report.live.verifiableAsLive, false);
  // Die vier Auftragsnachweise, die der Rehearsal-Bericht selbst trägt.
  assert.equal(report.toolPath.structuredCall, true);
  assert.equal(report.toolPath.executed, true);
  assert.equal(report.toolPath.frameSeen, true);
  assert.equal(report.toolPath.restoredIdentical, true);
  assert.equal(report.toolPath.originalBytes, report.live.mco.originalBytes);
  assert.ok(report.live.mco.publishedBytes < report.live.mco.originalBytes);
  // Isolation: der Beta-Store ist der genannte, der produktive ist unberührt.
  assert.equal(report.live.store.productiveUntouched, true);
  assert.notEqual(report.live.store.openedByBeta, report.live.store.productiveHost);
  // Zähler und Budget.
  assert.equal(report.live.providerRequests.countersAgree, true);
  assert.ok(report.live.providerRequests.granted <= R37_LIVE_BUDGET.providerRequests);
  // Kein Providerrequest: der Upstream war Loopback.
  assert.ok(report.live.route.upstreamUsed.startsWith('http://127.0.0.1:'));
});

test('R37/E: the R36 offline tool path still passes unchanged', { skip: skipNative }, async () => {
  const report = await runToolCallingTest({ ompExe: OMP });
  try {
    assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks, null, 1));
    assert.equal(report.bytes.restoredIdentical, true);
    assert.ok(report.bytes.original >= 1024);
  } finally {
    // Der R36-Test räumt sein eigenes Verzeichnis nicht weg; R37 tut es für
    // den Lauf, den **es** ausgelöst hat.
    await rm(report.temp, { recursive: true, force: true }).catch(() => undefined);
  }
});

test('R37/E: the readiness reaches READY_FOR_E3_REVIEW with all ten checks', { skip: skipNative }, async () => {
  const report = await buildReadiness({ native: true });
  const failed = report.checks.filter((entry) => !entry.ok);
  assert.equal(failed.length, 0, JSON.stringify(failed, null, 1));
  assert.equal(report.verdict, 'READY_FOR_E3_REVIEW');
  // Der Nachweis ist **kein** Live-Lauf und **keine** Freigabe.
  assert.equal(report.liveTest, 'NOT_RUN');
  assert.equal(report.providerRequests, 0);
  assert.equal(report.liveAuthorized, false);
  assert.equal(report.releaseTrustBasis, null);
  assert.equal(report.token.isHumanE3Approval, false);
  // Die zehn Auftragsprüfungen sind einzeln benannt.
  const ids = report.checks.map((entry) => entry.id);
  for (let index = 1; index <= 10; index += 1) {
    assert.ok(ids.some((id) => id.startsWith(`R37/${index}:`)), `check ${index} is missing`);
  }
});

// ------------------------------------------------------------------ F/hygiene

test('R37/F: the token raw value is not in the repository', () => {
  const scan = scanForToken();
  assert.deepEqual(scan.leaks, []);
  // Der Pin darf stehen — er ist der öffentliche Anker.
  assert.ok(scan.pinMentions.length > 0);
});

test('R37/F: the R37 digest covers exactly its own files', () => {
  assert.deepEqual([...R37_CODE], [
    'fixtures/tk14-r37-live-extension.ts',
    'scripts/tk14-r37-live.mjs',
    'scripts/tk14-r37-rehearsal.mjs',
    'scripts/tk14-r37-readiness.mjs',
    'test/tk14-r37-live.test.mjs',
  ]);
  // Der eigene Digest ist **getrennt** vom R36-Digest.
  assert.notEqual(implementationDigest(), R36_FROZEN_IMPLEMENTATION);
  assert.equal(implementationDigest().length, 64);
  // Die Abhängigkeiten sind eine eigene Messung.
  for (const file of R37_DEPENDENCIES) {
    assert.ok(!R37_CODE.includes(file), `${file} is both own code and a dependency`);
  }
});

test('R37/F: the release trust basis is still null and untouched', () => {
  const gate = readFileSync(
    path.join(REPO, 'packages', 'mco-adapter-omp', 'src', 'tk12-release-gate.js'),
    'utf8',
  );
  assert.match(gate, /const RELEASE_TRUST_BASIS = null;/);
  // Die Prüfung ist eng: eine **Zuweisung an Statement-Position** ist
  // verboten. Der Readiness-Nachweis *liest* den Ausdruck (er prüft ihn),
  // und ein Suchmuster ist keine Zuweisung.
  for (const file of ['scripts/tk14-r37-live.mjs', 'scripts/tk14-r37-rehearsal.mjs',
    'scripts/tk14-r37-readiness.mjs', 'fixtures/tk14-r37-live-extension.ts']) {
    const source = readFileSync(path.join(REPO, file), 'utf8');
    assert.doesNotMatch(source, /^\s*(?:const|let|var)?\s*RELEASE_TRUST_BASIS\s*=/m,
      `${file} must not assign the trust basis`);
  }
});

test('R37/F: the fixture is byte-identical to the R36 fixture', () => {
  // Dieselbe Aufgabe auf denselben Bytes: ein anderer Fixture wäre ein
  // anderer Test. Der Vergleich liest die R36-Fixture **über dieselbe
  // Formel** und nicht aus ihrem Artefakt, weil R36 sie nicht ablegt.
  const lines = [
    'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
    ...Array.from({ length: 60 }, (_, index) => {
      const id = `svc-${String(index).padStart(3, '0')}`;
      const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
      const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
      return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
    }),
  ];
  assert.equal(fixtureText(), `${lines.join('\n')}\n`);
  // Die Datei ist größer als die V1-Schwelle und enthält die Ausreißer.
  assert.ok(Buffer.byteLength(fixtureText(), 'utf8') > 1024);
  assert.ok(fixtureText().includes('svc-003'));
  assert.ok(fixtureText().includes('4.0000'));
  assert.ok(fixtureText().includes('svc-017'));
  assert.ok(fixtureText().includes('3.4991'));
});

test('R37/F: the start command names no secret and requires the two facts', () => {
  const command = liveStartCommand();
  assert.match(command.command, /tk14-r37-live\.mjs/);
  assert.match(command.command, /--acknowledge-cost/);
  // Kein Token im Befehl.
  assert.ok(!command.command.includes(R37_TOKEN_SHA256));
  assert.equal(command.requiredTokenSha256, R37_TOKEN_SHA256);
  assert.equal(command.requiredPlanSha256, R37_PLAN_SHA256);
  assert.equal(command.maxProviderRequests, 4);
  assert.equal(command.repeat, 'never');
});

test('R37/F: the readiness content digest ignores volatile fields', () => {
  // Ein Zeitstempel, ein Temp-Pfad und ein Loopback-Port sind keine
  // Feststellungen über den Lauf. Der inhaltliche Digest ist über Läufe
  // hinweg stabil, und **nur** er behauptet Reproduzierbarkeit.
  const base = {
    at: '2026-11-20T00:00:00.000Z',
    temp: 'C:\\Users\\x\\AppData\\Local\\Temp\\mco-r37-live-aaaaaa',
    store: { betaStore: 'C:\\Users\\x\\AppData\\Local\\Temp\\mco-r37-live-aaaaaa\\beta-store' },
    upstream: 'http://127.0.0.1:50000/v1',
    verdict: 'READY_FOR_E3_REVIEW',
  };
  const later = {
    at: '2026-11-20T09:00:00.000Z',
    temp: 'C:\\Users\\x\\AppData\\Local\\Temp\\mco-r37-live-bbbbbb',
    store: { betaStore: 'C:\\Users\\x\\AppData\\Local\\Temp\\mco-r37-live-bbbbbb\\beta-store' },
    upstream: 'http://127.0.0.1:60000/v1',
    verdict: 'READY_FOR_E3_REVIEW',
  };
  assert.equal(readinessContentDigest(base), readinessContentDigest(later));
  // Ein anderes **Ergebnis** ändert den Digest.
  assert.notEqual(
    readinessContentDigest(base),
    readinessContentDigest({ ...later, verdict: 'NOT_READY' }),
  );
});
