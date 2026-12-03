/**
 * TK-14/R36 — der **Werkzeugpfad**, die **Modellidentität** und das
 * **Requestbudget**, offline und nativ.
 *
 * ## Warum diese Datei existiert
 *
 * R35 endete mit `FAIL, Exitcode 1` und drei Befunden, die zusammen eine
 * einzige Ursache hatten: der Lauf band den Host an nichts.
 *
 * | R35-Befund | Was diese Datei festhält |
 * |---|---|
 * | `ollama/qwen25-coder-baseline:latest` statt der gepinnten Route | die Identitätsprüfung weist ein fremdes Modell, einen Fallback und ein unaufgelöstes Modell ab |
 * | ein JSON-Aufruf als **Text**, kein Werkzeugergebnis | der native Lauf belegt einen strukturierten Aufruf, seine Ausführung und die Rückkehr des Ergebnisses |
 * | `providerRequests: null` | der Ledger zählt jeden Request, und die Gegenprobe (Relais/Mock) stimmt mit ihm überein |
 *
 * ## Die Grenze
 *
 * Kein Providerrequest. Die nativen Tests laufen gegen einen Loopback-Mock
 * und werden übersprungen, wenn der gepinnte Host auf dieser Maschine fehlt.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R36_IDENTITY_CODES,
  R36_ROUTE,
  bindingOverlay,
  checkModelIdentity,
  observeModelIdentity,
  providerOf,
  readRouteConfiguration,
  wireModelOf,
} from '../scripts/tk14-r36-model-identity.mjs';
import {
  R36_LIVE_BUDGET,
  R36_LIVE_CODES,
  R36_LIVE_RELEASE_TOKEN,
  checkLivePreconditions,
  notRunning,
  spendRelease,
  startRelay,
} from '../scripts/tk14-r36-live.mjs';
import {
  REHEARSAL_LIMIT,
  reportCompleteness,
  runRehearsal,
} from '../scripts/tk14-r36-rehearsal.mjs';
import { runToolCallingTest } from '../scripts/tk14-r36-tool-calling.mjs';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';
import { implementationDigest } from './tk14-r35-beta-freeze.test.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const haveHost = existsSync(OMP);

/** Die gepinnte Kennung, aus den historischen Artefakten. */
const PINNED = 'manifest/minimax/MiniMax-M3-subscription';

// ------------------------------------------------------------------ A/identity

test('R36/A: the pinned route is the one the historical artefacts name', () => {
  // Die Kennung kommt aus `artifacts/e3-live-run-4.json` (`route.model`) und
  // die Draht-ID aus `scripts/tk14-r31-a5-protocol.mjs` (`A5_WIRE_MODEL`).
  assert.equal(R36_ROUTE.model, PINNED);
  assert.equal(R36_ROUTE.provider, 'manifest');
  assert.equal(R36_ROUTE.wireModelId, 'minimax/MiniMax-M3-subscription');
  assert.equal(R36_ROUTE.endpoint, 'http://100.64.0.10:2100/v1');
  assert.equal(R36_ROUTE.accessModel, 'flat_rate');

  const historical = JSON.parse(
    readFileSync(path.join(REPO, 'artifacts', 'e3-live-run-4.json'), 'utf8'),
  );
  assert.equal(historical.route.model, R36_ROUTE.model);
  assert.equal(historical.route.endpoint, R36_ROUTE.endpoint);
  assert.equal(historical.route.accessModel, R36_ROUTE.accessModel);
  // `route.provider` im Artefakt ist die **Arm-Bezeichnung des Piloten**
  // (`pilot-provider`), nicht der Präfix der Modellkennung. Die beiden sind
  // nicht dasselbe, und der Test hält den Unterschied fest, statt ihn zu
  // verwischen.
  assert.equal(historical.route.provider, 'pilot-provider');
  assert.equal(providerOf(R36_ROUTE.model), R36_ROUTE.provider);
});

test('R36/A: a model id without a provider is not guessed', () => {
  assert.equal(providerOf('minimax/MiniMax-M3-subscription'), 'minimax');
  assert.equal(providerOf('manifest/minimax/MiniMax-M3-subscription'), 'manifest');
  assert.equal(providerOf('noprovider'), null);
  assert.equal(providerOf('/leading'), null);
  assert.equal(providerOf('trailing/'), null);
  assert.equal(providerOf(null), null);
  assert.equal(wireModelOf(PINNED), R36_ROUTE.wireModelId);
  assert.equal(wireModelOf('noprovider'), null);
});

test('R36/A: the route reader sees exactly one provider and one model', async () => {
  // Der Leser ist die Gegenprobe zum Lauf: er sagt, was der Host auflösen
  // **konnte**. Einen Schreiber gibt es bewusst nicht — eine von MCO
  // deklarierte Route würde den eingebauten Transport des Hosts benutzen und
  // den Ledger umgehen (`[MESS]` 3 Requests, 0 Permits). Die Route kommt aus
  // der Erweiterung; `models.yml` bleibt leer.
  const { mkdtemp, rm, writeFile } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-r36-config-'));
  try {
    await writeFile(path.join(agentDir, 'models.yml'), [
      'providers:',
      '  manifest:',
      '    baseUrl: http://127.0.0.1:1/v1',
      '    models:',
      `      - id: ${R36_ROUTE.wireModelId}`,
      '',
    ].join('\n'), 'utf8');
    const read = await readRouteConfiguration(agentDir);
    assert.deepEqual(read.providers, ['manifest']);
    assert.deepEqual(read.models, [PINNED]);

    // Eine **leere** Datei ist der Zustand, den die Läufe herstellen: der
    // Host darf den lokalen Katalog nicht befragen.
    await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
    const empty = await readRouteConfiguration(agentDir);
    assert.deepEqual(empty.providers, []);
    assert.deepEqual(empty.models, []);
  } finally {
    await rm(agentDir, { recursive: true, force: true });
  }
});

test('R36/A: the identity check refuses a fallback, a wrong model and a silence', () => {
  const expected = PINNED;
  const overlay = bindingOverlay();

  const right = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: false }),
    ]),
    expected,
    toolsDeclared: true,
    overlay,
  });
  assert.equal(right.ok, true, JSON.stringify(right.detail.problems));

  const fallback = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: true }),
    ]),
    expected,
    toolsDeclared: true,
    overlay,
  });
  assert.equal(fallback.ok, false);
  assert.equal(fallback.code, R36_IDENTITY_CODES.MODEL_FALLBACK);

  const wrong = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: 'ollama/qwen25-coder-baseline:latest' }),
    ]),
    expected,
    toolsDeclared: true,
    overlay,
  });
  assert.equal(wrong.ok, false);
  assert.equal(wrong.code, R36_IDENTITY_CODES.MODEL_NOT_EXPECTED);

  // Ein Lauf ohne `model_change` hat **keine** aufgelöste Identität: das ist
  // unbekannt, nicht „vermutlich richtig".
  const silent = checkModelIdentity({
    identity: observeModelIdentity([]),
    expected,
    toolsDeclared: true,
    overlay,
  });
  assert.equal(silent.ok, false);
  assert.equal(silent.code, R36_IDENTITY_CODES.MODEL_UNRESOLVED);
});

test('R36/A: the identity check refuses an undeclared tool channel and unbounded retries', () => {
  const identity = observeModelIdentity([
    JSON.stringify({ type: 'model_change', model: PINNED, resolvedModelIsFallback: false }),
  ]);
  const noTools = checkModelIdentity({
    identity, expected: PINNED, toolsDeclared: false, overlay: bindingOverlay(),
  });
  assert.equal(noTools.ok, false);
  assert.equal(noTools.code, R36_IDENTITY_CODES.TOOLS_NOT_DECLARED);

  const unbounded = checkModelIdentity({
    identity,
    expected: PINNED,
    toolsDeclared: true,
    overlay: { retry: { enabled: true, maxRetries: 2, modelFallback: true } },
  });
  assert.equal(unbounded.ok, false);
  assert.equal(unbounded.code, R36_IDENTITY_CODES.RETRY_NOT_BOUND);
});

test('R36/A: the binding overlay disables retry and model fallback', () => {
  const overlay = bindingOverlay();
  assert.deepEqual(overlay.retry, { enabled: false, maxRetries: 0, modelFallback: false });
  // Ein Aufrufer kann den Retry nicht versehentlich einschalten, ohne es zu
  // sagen; die Vorgabe ist die gebundene.
  assert.equal(bindingOverlay({ retry: true }).retry.enabled, true);
});

// ------------------------------------------------------------------ C/budget

test('R36/C: the budget is four requests and its parts add up', () => {
  assert.equal(R36_LIVE_BUDGET.providerRequests, 4);
  assert.equal(R36_LIVE_BUDGET.deliberate + R36_LIVE_BUDGET.headroom,
    R36_LIVE_BUDGET.providerRequests);
  assert.equal(R36_LIVE_BUDGET.repeat, 'never');
});

test('R36/C: the ledger refuses the request beyond the limit and persists the count', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r36-ledger-'));
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 4,
      e3Approval: 'mco-r36-test',
      humanE3Approved: true,
      label: 'r36-test',
      arm: 'live',
      armLimits: { live: 4 },
      experimentId: 'mco-r36-test',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true, opened.code);
    for (let index = 0; index < 4; index += 1) {
      const permit = await ledger.reserve('agent-turn');
      assert.equal(permit.ok, true, `permit ${index}`);
    }
    const beyond = await ledger.reserve('agent-turn');
    assert.equal(beyond.ok, false);
    assert.equal(beyond.code, 'MCO_R11_EGRESS_LIMIT_REACHED');

    // Die **Persistenz**: ein zweiter Ledger über dasselbe Verzeichnis findet
    // die vier Requests und gibt keinen fünften.
    const second = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 4,
      e3Approval: 'mco-r36-test',
      humanE3Approved: true,
      label: 'r36-test',
      arm: 'live',
      armLimits: { live: 4 },
      experimentId: 'mco-r36-test',
    });
    const reopened = await second.open();
    assert.equal(reopened.ok, true, reopened.code);
    assert.equal(second.spent(), 4);
    const fifth = await second.reserve('agent-turn');
    assert.equal(fifth.ok, false);
    assert.equal(fifth.code, 'MCO_R11_EGRESS_LIMIT_REACHED');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R36/C: an arm without a limit in the policy gets no permit', async () => {
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r36-arm-'));
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 4,
      e3Approval: 'mco-r36-test',
      humanE3Approved: true,
      label: 'r36-test',
      arm: 'unlisted',
      armLimits: { live: 4 },
      experimentId: 'mco-r36-test',
    });
    await ledger.open();
    const permit = await ledger.reserve('agent-turn');
    assert.equal(permit.ok, false);
    assert.equal(permit.code, 'MCO_R11_EGRESS_ARM_NOT_IN_POLICY');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R36/C: the run refuses without release, acknowledgement, key and pinned route', () => {
  const problems = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: null,
    acknowledged: false,
    keyInEnvironment: false,
    model: 'ollama/qwen25-coder-baseline:latest',
  });
  assert.equal(problems.ok, false);
  const codes = problems.problems.map((problem) => problem.code);
  assert.ok(codes.includes(R36_LIVE_CODES.NO_RELEASE));
  assert.ok(codes.includes(R36_LIVE_CODES.NO_ACKNOWLEDGEMENT));
  assert.ok(codes.includes(R36_LIVE_CODES.NO_KEY));
  assert.ok(codes.includes(R36_LIVE_CODES.ROUTE_UNPINNED));

  // Der **Schlüssel ist eine Tatsache der Umgebung**, kein Schalter: ein
  // Aufruf mit gesetztem Schalter und leerem Environment startete sonst einen
  // echten Request. Genau das ist am 20.11.2026 einmal geschehen (429), und
  // deshalb ist `--key-present` aus dem CLI entfernt.
  const asserted = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: R36_LIVE_RELEASE_TOKEN,
    acknowledged: true,
    keyPresent: true,
    keyInEnvironment: false,
  });
  assert.equal(asserted.ok, false, 'a key assertion alone must not start a run');
  assert.ok(asserted.problems.some((problem) => problem.code === R36_LIVE_CODES.NO_KEY));

  const ready = checkLivePreconditions({
    ompExe: path.join(REPO, 'omp.exe'),
    release: R36_LIVE_RELEASE_TOKEN,
    acknowledged: true,
    keyInEnvironment: true,
  });
  assert.equal(ready.ok, true, JSON.stringify(ready.problems));
});

test('R36/C: a run that did not start reports zero requests, not an estimate', () => {
  const report = notRunning([{ code: R36_LIVE_CODES.NO_RELEASE, note: 'no release' }]);
  assert.equal(report.started, false);
  assert.equal(report.providerRequests, 0);
  assert.equal(report.verdict, 'NOT_RUN');
});

test('R36/C: a release is spent once and cannot be reused', async () => {
  // Ein Token, der beliebig oft gilt, ist keine Freigabe für **einen** Lauf.
  // R35 hinterließ eine verbrauchte Freigabe; hier ist der Verbrauch technisch
  // durchgesetzt: der Marker wird ausschließlich angelegt (`wx`).
  const { mkdtemp, rm } = await import('node:fs/promises');
  const { tmpdir } = await import('node:os');
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r36-release-'));
  try {
    const first = await spendRelease('MCO-R36-LIVE-TEST', { directory });
    assert.equal(first.ok, true, first.note);
    const second = await spendRelease('MCO-R36-LIVE-TEST', { directory });
    assert.equal(second.ok, false);
    assert.equal(second.code, R36_LIVE_CODES.RELEASE_SPENT);
    // Ein **anderer** Token ist eine andere Freigabe.
    const other = await spendRelease('MCO-R36-LIVE-OTHER', { directory });
    assert.equal(other.ok, true, other.note);
    // Ein leerer Token ist keine Freigabe.
    const empty = await spendRelease('', { directory });
    assert.equal(empty.ok, false);
    assert.equal(empty.code, R36_LIVE_CODES.NO_RELEASE);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('R36/C: the relay refuses a non-pinned upstream and an empty key', async () => {
  await assert.rejects(
    () => startRelay({ upstream: 'http://example.invalid/v1', apiKey: 'k' }),
    /MCO_R36_LIVE_ROUTE_UNPINNED/,
  );
  await assert.rejects(
    () => startRelay({ upstream: R36_ROUTE.endpoint, apiKey: '' }),
    /MCO_R36_LIVE_NO_KEY/,
  );
});

// ------------------------------------------------------------------ D/report

test('R36/D: the report names unknown values instead of imputing zero', () => {
  const empty = {
    schema: 'mco-r36-live/v1',
    source: 'rehearsal',
    route: { observedWireModel: R36_ROUTE.wireModelId, identityOk: true },
    providerRequests: { observed: 0, countersAgree: true },
    toolCalls: {},
    mco: {},
    store: {},
    answer: { text: null },
  };
  const judgement = reportCompleteness(empty);
  assert.equal(judgement.ok, false);
  // Der Bericht sagt, **was** fehlt; er erfindet keine Zahl.
  assert.match(judgement.note, /no provider request|no answer text/);
});

test('R36/D: a complete report passes the completeness check', () => {
  const complete = {
    schema: 'mco-r36-live/v1',
    source: 'rehearsal',
    route: { observedWireModel: R36_ROUTE.wireModelId, identityOk: true },
    providerRequests: { observed: 3, granted: 3, countersAgree: true },
    toolCalls: { real: 2 },
    mco: { counters: {}, frameSeen: true },
    store: { productiveUntouched: true },
    answer: { text: 'svc-003 and svc-017' },
  };
  const judgement = reportCompleteness(complete);
  assert.equal(judgement.ok, true, judgement.note);
});

// ------------------------------------------------------------------ B/native

test('R36/B: the offline run proves a structured call, execution, the frame and the restore',
  { skip: haveHost ? false : 'the pinned omp/18.22.0 copy is not present on this machine' },
  async () => {
    const report = await runToolCallingTest({ ompExe: OMP });
    try {
      assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks, null, 1));
      assert.equal(report.bytes.restoredIdentical, true);
      // Die Fixture ist **größer** als `MCO_V1_MIN_BYTES`, sonst gäbe es
      // nichts abzufangen. Das ist die Frage aus dem Auftrag (B), beantwortet
      // als Zahl.
      assert.ok(report.bytes.original >= 1024,
        `the fixture is ${report.bytes.original} bytes, below the V1 minimum`);
      assert.ok(report.bytes.published < report.bytes.original);
      // Der Host schreibt die Werkzeugrolle als `toolResult`; der Bericht
      // nennt sie, und der nächste Request trägt sie.
      assert.ok(report.requests.observed.some((request) => request.roles.includes('toolResult')));
      // Jeder Request am Mock steht auf dem Ledger.
      assert.equal(report.requests.ledger.requests, report.requests.atMock);
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(report.temp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

test('R36/B: with the beta off the frame is absent and nothing is restored',
  { skip: haveHost ? false : 'the pinned omp/18.22.0 copy is not present on this machine' },
  async () => {
    const report = await runToolCallingTest({
      ompExe: OMP,
      variant: { enabled: false, restore: true },
    });
    try {
      // Die Gegenprobe: die Prüfungen können fehlschlagen, und das Urteil
      // ist kein PASS.
      assert.equal(report.verdict, 'FAIL');
      assert.equal(report.bytes.published, report.bytes.original);
      assert.ok(report.notMeasured.some(
        (entry) => entry.id === 'the-original-is-restorable-byte-identical',
      ));
    } finally {
      const { rm } = await import('node:fs/promises');
      await rm(report.temp, { recursive: true, force: true }).catch(() => undefined);
    }
  });

test('R36/B+C+D: the rehearsal drives the live pipeline against a loopback upstream',
  { skip: haveHost ? false : 'the pinned omp/18.22.0 copy is not present on this machine' },
  async () => {
    const report = await runRehearsal({ ompExe: OMP });
    assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks, null, 1));
    // Ein Rehearsal ist **nie** ein Live-PASS.
    assert.equal(report.live.verdict, 'REHEARSAL');
    assert.equal(report.live.verifiableAsLive, false);
    // Die zwei Zähler stimmen überein, und das Budget wurde nicht gerissen.
    assert.equal(report.live.providerRequests.observed, report.live.providerRequests.granted);
    assert.ok(report.live.providerRequests.granted <= R36_LIVE_BUDGET.providerRequests);
    // Der fünfte Permit wird abgelehnt.
    assert.equal(report.budgetProbe.refused, true);
    assert.equal(report.budgetProbe.granted, REHEARSAL_LIMIT);
  });

// ------------------------------------------------------------------ freeze

test('R36: the R35 implementation digest is byte-identical', () => {
  // Die historischen R31/R30/A5-Digests werden von R35s eigenem Freeze-Test
  // geprüft; dieser hier hält fest, dass R36 **den R35-Stand** nicht bewegt
  // hat. R36 fügt eigene Dateien hinzu und ändert keine der zehn.
  assert.equal(
    implementationDigest(),
    '958d75047148136cddd23a8e12113d393182b1b96db938436cf8e9206fa1a867',
  );
});

test('R36: the release trust basis is still null and untouched', () => {
  const gate = readFileSync(
    path.join(REPO, 'packages', 'mco-adapter-omp', 'src', 'tk12-release-gate.js'),
    'utf8',
  );
  assert.match(gate, /const RELEASE_TRUST_BASIS = null;/);
  for (const file of [
    'scripts/tk14-r36-live.mjs',
    'scripts/tk14-r36-model-identity.mjs',
    'scripts/tk14-r36-tool-calling.mjs',
    'scripts/tk14-r36-rehearsal.mjs',
    'fixtures/tk14-r36-live-extension.ts',
  ]) {
    const source = readFileSync(path.join(REPO, file), 'utf8');
    assert.doesNotMatch(source, /RELEASE_TRUST_BASIS\s*=/, `${file} must not assign the trust basis`);
  }
});
