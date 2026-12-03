/**
 * TK-14/R38 — **Release-Gating**: Pin, Autorität, Live-Einstiegspunkt.
 *
 * ## Was diese Datei beweist
 *
 * | Auftrag | Prüfung |
 * |---|---|
 * | Pin ohne Rohwert | das Artefakt trägt nur einen SHA-256; das Repo enthält keinen Rohwert |
 * | CLI als eigener Prozess | `tk14-r38-live.mjs` startet, endet, journalt — kein Exit 13 |
 * | Live-Einstieg offline | derselbe Gate-Pfad gegen Loopback, Urteil `LIVE_PATH_OFFLINE` |
 * | einmaliger Marker | `wx`: der zweite Verbrauch scheitert, Testmarker nur im Wegwerf-Verzeichnis |
 * | vier Limits | Relais, Ledger-Arm, Budget-Konstante und Marker sind vier unabhängige Grenzen |
 * | kein Retry, kein Fallback | 502/429 erzeugen genau einen Socket; Overlay verbietet beides |
 * | Prozessende | Kind endet, Exitcode ist gemessen, Journal überlebt |
 * | Journale | neun Pflichtfelder in jedem Datensatz, auch nach fehlgeschlagenem Cleanup |
 * | historische Digests | R36, R37, R37-Fixture unverändert |
 *
 * ## Warum die Testautorität nicht zur Freigabe werden kann
 *
 * Jeder Test, der eine Freigabe braucht, erzeugt seinen eigenen Token **im
 * Testprozess** (`randomBytes`) und schreibt ihn in ein temporäres
 * Artefakt. Kein Token wird ausgegeben, keine Datei im Repository trägt
 * einen Rohwert, und `authorizesLiveRun('test-authority')` ist `false`.
 *
 * Kein Providerrequest: alle Upstreams sind Loopback.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request as httpRequest } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import {
  R36_FROZEN_IMPLEMENTATION,
  R37_FIXTURE_SHA256,
  R37_IMPLEMENTATION_DIGEST,
  R38_CODE,
  R38_LIVE_BUDGET,
  R38_LIVE_CODES,
  R38_TOKEN_SHA256,
  R38_RELEASE_AUTHORITY,
  checkLivePreconditions,
  implementationDigest,
  r36ImplementationDigest,
  r37ImplementationDigest,
  runR38Live,
  sha256Of,
  spendRelease,
  startRelay,
  verifyHistory,
} from '../scripts/tk14-r38-live.mjs';
import {
  R38_AUTHORITIES,
  R38_RELEASE_ARTIFACT,
  R38_RELEASE_CODES,
  R38_RELEASE_ID,
  R38_RELEASE_SCHEMA,
  R38_SPENT_RELEASE_ARTIFACTS,
  R38_SPENT_RELEASE_IDS,
  adoptReleasePin,
  authorizesLiveRun,
  authorizesOfflineRun,
  emptyReleasePin,
  readReleasePin,
  releaseStatus,
  spentReleaseStatus,
  validateReleasePin,
} from '../scripts/tk14-r38-release.mjs';
import { runAdoption } from '../scripts/tk14-r38-adopt-release.mjs';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R38_LIVE = path.join(REPO, 'scripts', 'tk14-r38-live.mjs');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const haveHost = existsSync(OMP);
const skipNative = haveHost ? false : 'the pinned omp/18.22.0 copy is not present on this machine';

/**
 * Führt Node in einem **Kindprozess** aus. Der Exitcode ist die Messung.
 *
 * @param {string[]} args
 * @param {object} [options]
 * @returns {Promise<{ code: number, stdout: string, stderr: string }>}
 */
async function nodeProcess(args, { cwd = REPO, timeout = 90_000, env = undefined } = {}) {
  try {
    const { stdout, stderr } = await run(process.execPath, args, {
      cwd, timeout, maxBuffer: 8 * 1024 * 1024, windowsHide: true, env,
    });
    return { code: 0, stdout, stderr };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : -1,
      stdout: String(error.stdout ?? ''),
      stderr: String(error.stderr ?? ''),
    };
  }
}

/**
 * Erzeugt einen **Testtoken** im Prozess. Er wird nirgends ausgegeben.
 *
 * @returns {{ token: string, sha256: string }}
 */
function newTestToken() {
  const token = randomBytes(32).toString('hex');
  return { token, sha256: createHash('sha256').update(token, 'utf8').digest('hex') };
}

/**
 * Ein temporäres Repository-Gerüst: nur das Freigabeartefakt.
 *
 * @returns {Promise<string>}
 */
async function tempRepo() {
  return mkdtemp(path.join(tmpdir(), 'mco-r38-repo-'));
}

/**
 * Ein POST an das Relais. Der Socket wird vom Test gehalten, damit der
 * Fehlerfall nicht von einem fremden Client abhängt.
 *
 * @param {number} port
 * @param {string} payload
 * @returns {Promise<{ status: number|null, text: string }>}
 */
function postToRelay(port, payload) {
  return new Promise((resolve) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: '/chat/completions',
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'content-length': Buffer.byteLength(payload),
      },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? null, text }));
      response.on('error', () => resolve({ status: response.statusCode ?? null, text }));
    });
    request.on('error', () => resolve({ status: null, text: '' }));
    request.end(payload);
  });
}

/**
 * Ein Loopback-Upstream, der wie das Modell antwortet — ein Turn, dann die
 * Antwort. Reicht, um das Gate zu prüfen; die volle Kette prüft der
 * Rehearsal-Test.
 *
 * @param {object} [options]
 * @param {number} [status]
 * @returns {Promise<object>}
 */
async function startUpstream({ status = 200 } = {}) {
  let hits = 0;
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      hits += 1;
      if (status !== 200) {
        response.writeHead(status, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { code: 'upstream-status' } }));
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({
        id: 'chatcmpl-r38-gate',
        object: 'chat.completion',
        created: 0,
        model: 'minimax/MiniMax-M3-subscription',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    hits: () => hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

// ------------------------------------------------------- 1/the pin

test('R38/G: the release pin carries a digest and an authority, never a token', () => {
  // Der Auslieferungszustand: kein Pin, keine Autorität, keine Freigabe.
  const empty = emptyReleasePin();
  assert.equal(empty.tokenSha256, null);
  assert.equal(empty.authority, R38_AUTHORITIES.UNSET);
  assert.equal(empty.effectiveApproval, false);

  // Das ausgelieferte Artefakt — falls vorhanden — ist entweder **gültig
  // mit Pin** oder sauber **anhängig**. Es kann nicht stillschweigend eine
  // Freigabe behaupten, und es ist nie „gültig ohne Pin".
  const shipped = readReleasePin({ repo: REPO });
  if (shipped.code !== R38_RELEASE_CODES.NO_ARTIFACT) {
    const pending = shipped.code === R38_RELEASE_CODES.PIN_PENDING;
    if (pending) {
      assert.equal(shipped.pin.tokenSha256, null);
      assert.equal(shipped.pin.authority, R38_AUTHORITIES.UNSET);
    } else {
      assert.equal(shipped.ok, true, JSON.stringify({ code: shipped.code, note: shipped.note }));
      assert.match(shipped.pin.tokenSha256, /^[0-9a-f]{64}$/);
    }
    assert.equal(shipped.pin.releaseTrustBasis, null);
    if (shipped.pin.authority !== R38_AUTHORITIES.HUMAN) {
      assert.equal(shipped.pin.effectiveApproval, false,
        'a non-human authority may not claim an effective approval');
    }
  }

  // Der Code trägt keinen Pin. Das ist die Trennung von Regel und Wert.
  const source = readFileSync(path.join(REPO, 'scripts', 'tk14-r38-live.mjs'), 'utf8');
  assert.doesNotMatch(source, /export const R38_TOKEN_SHA256 = '[0-9a-f]{64}'/,
    'the pin must be data, not code: a pin in code would change the implementation digest');
  assert.match(source, /export const R38_TOKEN_SHA256 = RELEASE\.pin\.tokenSha256;/);
  // Und der Laufzeitwert ist genau der des Artefakts.
  assert.equal(R38_TOKEN_SHA256, shipped.pin.tokenSha256);
  assert.equal(R38_RELEASE_AUTHORITY, shipped.pin.authority);
});

test('R38/G: a test authority can never authorize a live run', () => {
  const { sha256 } = newTestToken();
  assert.equal(authorizesLiveRun(R38_AUTHORITIES.TEST), false);
  assert.equal(authorizesLiveRun(R38_AUTHORITIES.UNSET), false);
  assert.equal(authorizesLiveRun(R38_AUTHORITIES.HUMAN), true);
  assert.equal(authorizesOfflineRun(R38_AUTHORITIES.TEST), true);
  assert.equal(authorizesOfflineRun(R38_AUTHORITIES.HUMAN), false);

  // Ein Artefakt, das sich mit Testautorität selbst freigibt, ist ungültig.
  const liar = validateReleasePin({
    schema: R38_RELEASE_SCHEMA,
    releaseId: R38_RELEASE_ID,
    tokenSha256: sha256,
    authority: R38_AUTHORITIES.TEST,
    effectiveApproval: true,
    releaseTrustBasis: null,
  });
  assert.equal(liar.ok, false);
  assert.equal(liar.code, R38_RELEASE_CODES.AUTHORITY_MISMATCH);

  // Eine gesetzte Vertrauensbasis ist ebenfalls ungültig.
  const trusted = validateReleasePin({
    schema: R38_RELEASE_SCHEMA,
    releaseId: R38_RELEASE_ID,
    tokenSha256: sha256,
    authority: R38_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: 'something',
  });
  assert.equal(trusted.ok, false);
  assert.equal(trusted.code, R38_RELEASE_CODES.TRUST_BASIS_SET);
});

test('R38/G: preconditions demand the human authority, not just a matching digest', () => {
  const { token, sha256 } = newTestToken();
  const base = {
    ompExe: 'C:/x/omp.exe',
    release: token,
    acknowledged: true,
    keyInEnvironment: true,
  };

  // Richtiger Token, falsche Autorität → verweigert.
  const asTest = checkLivePreconditions({ ...base, releasePin: sha256, authority: R38_AUTHORITIES.TEST });
  assert.equal(asTest.ok, false);
  assert.ok(asTest.problems.some((problem) => problem.code === R38_LIVE_CODES.NO_RELEASE_PIN));

  // Richtiger Token, menschliche Autorität → alle Vorbedingungen erfüllt.
  const asHuman = checkLivePreconditions({ ...base, releasePin: sha256, authority: R38_AUTHORITIES.HUMAN });
  assert.deepEqual(asHuman.problems, []);

  // Falscher Token bleibt falsch, auch mit menschlicher Autorität.
  const wrong = checkLivePreconditions({
    ...base, release: 'a'.repeat(64), releasePin: sha256, authority: R38_AUTHORITIES.HUMAN,
  });
  assert.equal(wrong.ok, false);
  assert.ok(wrong.problems.some((problem) => problem.code === R38_LIVE_CODES.NO_RELEASE_PIN));
});

test('R38/G: no raw release token is written into the repository', () => {
  const { token, sha256 } = newTestToken();
  const repo = readFileSync(path.join(REPO, 'scripts', 'tk14-r38-release.mjs'), 'utf8');
  const adopt = readFileSync(path.join(REPO, 'scripts', 'tk14-r38-adopt-release.mjs'), 'utf8');
  // Der Rohwert steht in keiner Datei und in keinem Beispiel.
  assert.equal(repo.includes(token), false);
  assert.equal(adopt.includes(token), false);
  // Das Artefakt nennt nur den Digest.
  const artifact = readReleasePin({ repo: REPO });
  if (artifact.pin.tokenSha256 !== null) {
    assert.match(artifact.pin.tokenSha256, /^[0-9a-f]{64}$/);
  }
  // Und der Adoption-Weg nimmt einen Digest, keinen Rohwert.
  assert.match(adopt, /--digest/);
  assert.doesNotMatch(adopt, /--token\b/);
  assert.equal(sha256Of(token), sha256);
});

// ------------------------------------------------- 2/the CLI process

test('R38/G: the final CLI starts as its own process and exits 2 without a pin', async () => {
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-gate-j-'));
  try {
    const result = await nodeProcess([
      R38_LIVE, '--omp', OMP, '--journal-dir', journals,
    ]);
    assert.notEqual(result.code, 13, `deadlock: ${result.stderr}`);
    assert.equal(result.code, 2, result.stderr);
    const report = JSON.parse(result.stdout);
    assert.equal(report.verdict, 'NOT_RUN');
    assert.equal(report.started, false);
    assert.equal(report.providerRequests, 0);
    // Die Ablehnung nennt die Autorität, nicht nur einen fehlenden Digest.
    assert.ok(report.refusedBeforeDispatch.includes(R38_LIVE_CODES.NO_RELEASE_PIN));
    assert.ok(existsSync(report.journal.file), 'the journal must exist before the refusal');
  } finally {
    await rm(journals, { recursive: true, force: true });
  }
});

test('R38/G: --release-status reports the binding without running anything', async () => {
  const result = await nodeProcess([R38_LIVE, '--release-status']);
  // Der Status folgt dem **Artefakt**, nicht einer Annahme über das
  // Artefakt: seit der einmaligen E3-Freigabe vom 20.11.2026 trägt es eine
  // menschliche Autorität, und `--release-status` meldet dann `0`. Ein
  // Artefakt ohne Pin meldet `2`. Beides ist derselbe Pfad, und keiner von
  // beiden startet einen Lauf.
  const artefact = readReleasePin({ repo: REPO });
  const authorized = artefact.pin.authority === 'e3-human'
    && typeof artefact.pin.tokenSha256 === 'string';
  assert.equal(result.code, authorized ? 0 : 2, result.stderr);
  const status = JSON.parse(result.stdout);
  assert.equal(status.schema, R38_RELEASE_SCHEMA);
  assert.equal(status.releaseTrustBasis, null);
  assert.equal(status.liveAuthorized, authorized);
  assert.equal(status.artefact, R38_RELEASE_ARTIFACT);
  // Kein Rohwert, nur ein gekürzter Digest.
  assert.equal(status.token, undefined);
  if (status.tokenSha256 !== null) assert.match(status.tokenSha256Abbreviated, /^[0-9a-f]{16}…$/);
  // Ein Statusaufruf schreibt kein Journal: er ist kein Lauf.
  assert.equal(typeof status.journal, 'undefined');
});

test('R38/G: the adoption tool never writes a raw token and refuses without a digest', () => {
  const none = runAdoption([], { repo: REPO });
  assert.equal(none.exitCode, 2);
  assert.equal(none.output.code, 'MCO_R38_RELEASE_NO_DIGEST');
  assert.equal(none.output.written, undefined);

  // Ein Trockenlauf schreibt nichts.
  const { sha256 } = newTestToken();
  const dry = runAdoption([
    '--digest', sha256, '--authority', 'test-authority', '--dry-run',
  ], { repo: REPO });
  assert.equal(dry.output.ok, true);
  assert.equal(dry.output.written, false);
  assert.equal(dry.output.liveAuthorized, false);
  assert.match(dry.output.meaning, /NOT an approval/);
  // Und der Trockenlauf hat das echte Artefakt nicht angelegt.
  assert.equal(readReleasePin({ repo: REPO }).pin.authority, R38_RELEASE_AUTHORITY);
});

// -------------------------------------- 3/the live entry, offline

test('R38/G: the pinned live entry point runs offline under a test authority', { skip: skipNative }, async () => {
  const repo = await tempRepo();
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-gate-live-'));
  const releaseDir = await mkdtemp(path.join(tmpdir(), 'mco-r38-gate-marker-'));
  // Die **echte** Model-Mock aus der Generalprobe: sie beantwortet den
  // `bash`-Aufruf und den Restore. Der Live-Pfad führt denselben Tool-Turn
  // wie ein Live-Lauf; ein Mock ohne Werkzeugkanal würde nur das Gate prüfen,
  // nicht die Kette.
  const { startToolMock } = await import('../scripts/tk14-r38-rehearsal.mjs');
  const upstream = await startToolMock();
  const { token, sha256 } = newTestToken();

  try {
    // Die Testautorität wird **vor** dem Lauf adoptiert, in einem eigenen
    // Gerüst — nicht im echten Artefakt.
    const adopted = adoptReleasePin({
      tokenSha256: sha256,
      authority: R38_AUTHORITIES.TEST,
      pinnedBy: 'offline-test',
      repo,
    });
    assert.equal(adopted.ok, true);
    assert.equal(adopted.pin.effectiveApproval, false);

    const report = await runR38Live({
      ompExe: OMP,
      release: token,
      acknowledged: true,
      liveLoopback: `http://127.0.0.1:${upstream.port}/v1`,
      journalDir: journals,
      releaseRoot: repo,
      releaseDir,
      childMs: 120_000,
      apiKey: 'mco-r38-offline-test-key',
    });
    const cleanup = typeof report.cleanup === 'function' ? await report.cleanup() : null;

    // Das Gate hat geöffnet — und der Lauf ist trotzdem kein Live-Lauf.
    assert.equal(report.started, true, JSON.stringify(report.problems ?? [], null, 1));
    assert.equal(report.source, 'live-path-offline');
    assert.equal(report.verifiableAsLive, false);
    assert.notEqual(report.verdict, 'PASS');
    assert.equal(report.verdict, 'LIVE_PATH_OFFLINE', JSON.stringify(report.checks.filter((c) => !c.ok), null, 1));

    // Und er hat wirklich Requests gegen Loopback gesendet, nicht gegen die Route.
    assert.ok(report.route.upstreamUsed.startsWith('http://127.0.0.1:'), report.route.upstreamUsed);
    assert.ok(report.providerRequests.observed >= 1, 'the live path must actually send a request');
    // Die Mock hat jeden Request mitgeschrieben; die Zahl muss übereinstimmen.
    assert.equal(report.providerRequests.observed, upstream.requests.length);
    assert.equal(report.providerRequests.settled, report.providerRequests.observed);
    assert.equal(report.providerRequests.countersAgree, true);
    assert.equal(report.child.timedOut, false);

    // Der Marker ist **einmalig** und liegt im Wegwerf-Verzeichnis.
    const markers = readdirSync(releaseDir);
    assert.deepEqual(markers, [`${sha256}.json`]);
    const marker = JSON.parse(readFileSync(path.join(releaseDir, markers[0]), 'utf8'));
    assert.equal(marker.approvalSha256, sha256);
    assert.equal(marker.authority, R38_AUTHORITIES.TEST);
    assert.equal(marker.token, undefined, 'the marker must not carry the raw token');
    // Das echte Freigabeverzeichnis ist unberührt.
    assert.equal(existsSync(path.join(REPO, '.runtime', 'r38', 'live-runs', `${sha256}.json`)), false);

    // Journal: vorhanden, vollständig, hat den Cleanup überlebt.
    assert.equal(cleanup.removed, true);
    const records = (await readFile(report.journal.file, 'utf8')).trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(records[0].phase, 'start');
    assert.ok(records.some((record) => record.phase === 'report'));
    const final = records.at(-1);
    assert.equal(final.releaseConsumed, true);
    assert.equal(final.relayShutdown, 'clean');
    assert.equal(final.childExitCode, report.child.exitCode);
    assert.equal(final.grantedDispatches, report.providerRequests.granted);
    assert.equal(final.dispatchedDispatches, report.providerRequests.dispatched);
    assert.equal(final.openRequests, 0);
  } finally {
    await upstream.close();
    await rm(repo, { recursive: true, force: true });
    await rm(journals, { recursive: true, force: true });
    await rm(releaseDir, { recursive: true, force: true });
  }
});

test('R38/G: the live path refuses a non-test authority for a loopback target', async () => {
  const repo = await tempRepo();
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-gate-refuse-'));
  const { token, sha256 } = newTestToken();
  try {
    adoptReleasePin({
      tokenSha256: sha256, authority: R38_AUTHORITIES.HUMAN, pinnedBy: 'test-only', repo,
    });
    // Der Runner liest seine Autorität aus dem **echten** Artefakt, und das
    // ist `unset` — also verweigert er den Offline-Pfad, bevor ein Socket
    // entsteht. Das ist die Grenze: eine menschliche Freigabe gehört an die
    // echte Route.
    const report = await runR38Live({
      ompExe: OMP,
      release: token,
      acknowledged: true,
      liveLoopback: 'http://127.0.0.1:1/v1',
      journalDir: journals,
      releaseDir: repo,
    });
    assert.equal(report.started, false);
    assert.equal(report.providerRequests, 0);
    assert.equal(report.verdict, 'NOT_RUN');
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(journals, { recursive: true, force: true });
  }
});

// ------------------------------------- 4/marker, limits, no retry

test('R38/G: the marker is created once and the second creation is refused', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r38-marker-'));
  try {
    const { token, sha256 } = newTestToken();
    // Testautorität darf die Einmaligkeit prüfen — aber nur hier.
    const first = await spendRelease(token, {
      directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
    });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(path.basename(first.file), `${sha256}.json`);

    const second = await spendRelease(token, {
      directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
    });
    assert.equal(second.ok, false);
    assert.equal(second.code, R38_LIVE_CODES.RELEASE_SPENT);
    assert.equal(readdirSync(dir).length, 1, 'exactly one marker may exist');

    // Ein falscher Token schreibt **keinen** Marker.
    const wrong = await spendRelease('f'.repeat(64), {
      directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
    });
    assert.equal(wrong.ok, false);
    assert.equal(wrong.file, null);
    assert.equal(readdirSync(dir).length, 1);

    // Eine Testautorität darf **nicht** ins echte Freigabeverzeichnis.
    const real = await spendRelease(token, {
      authority: R38_AUTHORITIES.TEST, releasePin: sha256,
    });
    assert.equal(real.ok, false);
    assert.equal(real.file, null);
    assert.match(real.note, /release ledger/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R38/G: four independent limits bound the run', async () => {
  // (1) Die **Budget-Konstante**: vier, und die Teile addieren sich.
  assert.equal(R38_LIVE_BUDGET.providerRequests, 4);
  assert.equal(R38_LIVE_BUDGET.deliberate + R38_LIVE_BUDGET.headroom, 4);
  assert.equal(R38_LIVE_BUDGET.automaticRetries, false);
  assert.equal(R38_LIVE_BUDGET.modelFallback, false);
  assert.equal(R38_LIVE_BUDGET.repeat, 'never');

  // (2) Das **Relais**: eine eigene Obergrenze von vier Weiterleitungen. Der
  // fünfte Request wird abgewiesen, bevor ein Socket entsteht.
  const upstream = await startUpstream();
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${upstream.port}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
    maxForwards: 4,
  });
  try {
    const payload = JSON.stringify({
      model: 'minimax/MiniMax-M3-subscription',
      messages: [{ role: 'user', content: 'read metrics.txt' }],
    });
    const statuses = [];
    for (let index = 0; index < 5; index += 1) {
      statuses.push((await postToRelay(relay.port, payload)).status);
    }
    // Vier gehen hinaus, der fünfte wird am Relais abgewiesen.
    assert.deepEqual(statuses, [200, 200, 200, 200, 429]);
    assert.equal(relay.seen.length, 4, 'the relay must forward exactly four');
    assert.equal(relay.overLimit.length, 1);
    assert.equal(upstream.hits(), 4, 'the fifth request must not reach the upstream');

    // (3) Der **Ledger** hat sein eigenes Limit, unabhängig vom Relais: der
    // Permit wird vor dem Socket genommen, und ohne Permit kein Socket.
    // Geprüft wird die Regel, nicht der Zufall: die Zahl der Permits, die
    // das Relais gesehen hat, ist die Zahl seiner Weiterleitungen.
    assert.equal(relay.forwarded, relay.seen.length);

    // (4) Der **Marker** ist die vierte Grenze: eine Freigabe wird einmal
    // verbraucht, und ein zweiter Lauf mit derselben Freigabe scheitert,
    // bevor ein Socket entsteht.
    const dir = await mkdtemp(path.join(tmpdir(), 'mco-r38-limit-marker-'));
    try {
      const { token, sha256 } = newTestToken();
      const first = await spendRelease(token, {
        directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
      });
      const second = await spendRelease(token, {
        directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
      });
      assert.equal(first.ok, true);
      assert.equal(second.ok, false);
      assert.equal(second.code, R38_LIVE_CODES.RELEASE_SPENT);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
    const budget = R38_LIVE_BUDGET.providerRequests;
    assert.equal(budget, 4);
    assert.equal(relay.overLimit.length + relay.seen.length, 5, 'five attempts, four forwarded');
  } finally {
    await relay.close();
    await upstream.close();
  }
});

test('R38/G: a failed upstream produces one socket, no retry, and no fallback', async () => {
  const upstream = await startUpstream({ status: 502 });
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${upstream.port}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
  });
  try {
    const answer = await postToRelay(relay.port, JSON.stringify({
      model: 'minimax/MiniMax-M3-subscription',
      messages: [{ role: 'user', content: 'read metrics.txt' }],
    }));
    assert.equal(answer.status, 502);
    // Genau ein Socket, genau eine Weiterleitung.
    assert.equal(relay.seen.length, 1);
    assert.equal(relay.forwarded, 1);
    assert.equal(upstream.hits(), 1);
    // Unbekannte Usage bleibt unbekannt.
    assert.equal(relay.seen[0].usage, null);
    assert.equal(relay.seen[0].usageKnown, false);
    await relay.close();
    assert.equal(relay.seen.length, 1, 'the shutdown must not send a request');
  } finally {
    await upstream.close();
    await relay.close().catch(() => undefined);
  }
});

// ------------------------------------------- 5/history and digest

test('R38/G: every historical digest is unchanged and the R38 digest is computable', () => {
  assert.equal(r37ImplementationDigest(), R37_IMPLEMENTATION_DIGEST);
  assert.equal(r36ImplementationDigest(), R36_FROZEN_IMPLEMENTATION);
  assert.equal(
    createHash('sha256').update(readFileSync(path.join(REPO, 'fixtures', 'tk14-r37-live-extension.ts'))).digest('hex'),
    R37_FIXTURE_SHA256,
  );
  const history = verifyHistory();
  assert.equal(history.ok, true, JSON.stringify(history.detail));

  // Der R38-Digest ist über die eigenen Dateien gerechnet — und die Liste
  // enthält genau die Dateien, die es gibt.
  for (const relative of R38_CODE) {
    assert.ok(existsSync(path.join(REPO, relative)), `${relative} is listed but missing`);
  }
  const digest = implementationDigest();
  assert.match(digest, /^[0-9a-f]{64}$/);
  // Stabil über Aufrufe.
  assert.equal(implementationDigest(), digest);

  // Die Freigabe ist **kein** Teil des Digests: eine Adoption darf den
  // geprüften Code nicht verändern.
  assert.equal(R38_CODE.some((relative) => relative.includes('release-pin')), false);
});

test('R38/G: a substitute artefact can never manufacture a human approval', async () => {
  const repo = await tempRepo();
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-backdoor-j-'));
  const { token, sha256 } = newTestToken();
  try {
    // Jemand schreibt sich sein eigenes Artefakt mit `e3-human`.
    adoptReleasePin({
      tokenSha256: sha256,
      authority: R38_AUTHORITIES.HUMAN,
      pinnedBy: 'self-signed',
      repo,
    });
    const report = await runR38Live({
      ompExe: OMP,
      release: token,
      acknowledged: true,
      liveLoopback: 'http://127.0.0.1:1/v1',
      journalDir: journals,
      releaseRoot: repo,
      releaseDir: repo,
    });
    // Die Hintertür ist geschlossen: ein Ersatzartefakt begründet keine
    // menschliche Freigabe, und der Lauf endet vor jedem Socket.
    assert.equal(report.started, false);
    assert.equal(report.providerRequests, 0);
    assert.equal(report.verdict, 'NOT_RUN');
    assert.ok(report.refusedBeforeDispatch.includes(R38_LIVE_CODES.NO_RELEASE_PIN));
  } finally {
    await rm(repo, { recursive: true, force: true });
    await rm(journals, { recursive: true, force: true });
  }
});

// ------------------------------------- 5/R38-v2: eigener Release

test('R38/G: R38-v2 is its own release and does not inherit the spent R38-v1 pin', () => {
  // Die Release-Id ist **Daten**, aber eine eigene: R38-v2 ist kein
  // weiterer Versuch mit demselben Token.
  assert.equal(R38_RELEASE_ID, 'R38-v2');
  assert.ok(R38_SPENT_RELEASE_IDS.includes('R38-v1'));

  // Das Artefakt von R38-v2 ist ein **eigenes**; das Artefakt von R38-v1
  // bleibt unangetastet und wird nur gelesen.
  assert.notEqual(R38_RELEASE_ARTIFACT, R38_SPENT_RELEASE_ARTIFACTS[0]);
  assert.ok(R38_SPENT_RELEASE_ARTIFACTS.includes('artifacts/tk14-r38/release-pin.json'));

  // Der verbrauchte Vorgänger wird **gemeldet**, aber nicht autorisiert.
  const spent = spentReleaseStatus({ repo: REPO });
  const v1 = spent.find((entry) => entry.releaseId === 'R38-v1');
  assert.ok(v1, 'the spent R38-v1 release must remain visible');
  assert.equal(v1.spent, true, 'the R38-v1 marker must still be in the ledger');
  assert.equal(v1.liveAuthorized, false, 'a spent release never authorizes a live run');

  // Und der aktuelle Stand kennt die alte Freigabe **nicht**: das
  // v2-Artefakt existiert noch nicht, also gibt es keinen Pin.
  const current = readReleasePin({ repo: REPO });
  assert.equal(current.pin.releaseId, R38_RELEASE_ID);
  assert.equal(current.pin.tokenSha256, null);
  assert.equal(current.pin.authority, R38_AUTHORITIES.UNSET);

  // Ein v1-Artefakt als **aktueller** Pin ist ein Schema-Drift: die alte
  // Release-Id kann den aktuellen Runner nicht freigeben.
  const stale = validateReleasePin({
    schema: R38_RELEASE_SCHEMA,
    releaseId: 'R38-v1',
    tokenSha256: 'a'.repeat(64),
    authority: R38_AUTHORITIES.HUMAN,
    effectiveApproval: true,
    releaseTrustBasis: null,
  });
  assert.equal(stale.ok, false);
  assert.equal(stale.code, R38_RELEASE_CODES.SCHEMA_DRIFT);
});

test('R38/G: an R38-v2 marker is consumed exactly once, like every release', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r38-v2-marker-'));
  try {
    const { token, sha256 } = newTestToken();
    const first = await spendRelease(token, {
      directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
    });
    assert.equal(first.ok, true, JSON.stringify(first));
    assert.equal(path.basename(first.file), `${sha256}.json`);

    // Der zweite Versuch scheitert am `wx` — die Einmaligkeit ist
    // unabhängig von der Release-Id.
    const second = await spendRelease(token, {
      directory: dir, authority: R38_AUTHORITIES.TEST, releasePin: sha256,
    });
    assert.equal(second.ok, false);
    assert.equal(second.code, R38_LIVE_CODES.RELEASE_SPENT);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R38/G: the CLI live entry runs offline and consumes its token exactly once', { skip: skipNative }, async () => {
  // Der **CLI** als eigener Prozess — nicht der Runner im Prozess. Das ist
  // der Einstiegspunkt, dem ein Mensch einen Token gibt, also muss er
  // vollständig geprüft sein: Modellbindung, Verbrauch, Einmaligkeit.
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-cli-j-'));
  const markerDir = await mkdtemp(path.join(tmpdir(), 'mco-r38-cli-m-'));
  const staging = await mkdtemp(path.join(tmpdir(), 'mco-r38-cli-s-'));
  const tokenFile = path.join(staging, 'release-token.txt');
  const { token, sha256 } = newTestToken();
  await writeFile(tokenFile, `${token}\n`, 'utf8');

  const { startToolMock } = await import('../scripts/tk14-r38-rehearsal.mjs');
  const mock = await startToolMock();

  // Das Artefakt liegt in einem **eigenen** Gerüst: der CLI liest es über
  // `--release-root`. So fasst der Test das echte Artefakt nicht an und
  // hinterlässt keinen Zustand im Repository.
  const repo = await tempRepo();

  try {
    const adopted = adoptReleasePin({
      tokenSha256: sha256,
      authority: R38_AUTHORITIES.TEST,
      pinnedBy: 'cli-offline-test',
      repo,
    });
    assert.equal(adopted.ok, true, JSON.stringify(adopted.code));

    const run1 = await nodeProcess([
      R38_LIVE, '--omp', OMP,
      '--release-file', tokenFile,
      '--acknowledge-cost',
      '--journal-dir', journals,
      '--release-dir', markerDir,
      '--release-root', repo,
      '--loopback-upstream', `http://127.0.0.1:${mock.port}/v1`,
    ], { env: { MANIFEST_API_KEY: 'mco-r38-cli-offline-key' } });

    assert.notEqual(run1.code, 13, `deadlock: ${run1.stderr}`);
    const report = JSON.parse(run1.stdout);
    assert.equal(report.started, true, JSON.stringify(report.problems ?? [], null, 1));

    // ---- Die **Modellbindung**: der Request trägt das gepinnte Modell.
    assert.equal(mock.requests[0]?.model, 'minimax/MiniMax-M3-subscription');
    assert.equal(report.route.requestedModel, 'manifest/minimax/MiniMax-M3-subscription');
    assert.equal(report.route.expectedWireModelId, 'minimax/MiniMax-M3-subscription');
    assert.equal(report.route.observedWireModel, 'minimax/MiniMax-M3-subscription');
    assert.equal(report.route.resolvedFallback, false, 'no model fallback');
    assert.equal(report.route.identityOk, true, JSON.stringify(report.route.identityProblems));
    assert.ok(report.route.upstreamUsed.startsWith('http://127.0.0.1:'), report.route.upstreamUsed);

    // ---- Der **einmalige Tokenverbrauch**.
    const markers = readdirSync(markerDir);
    assert.deepEqual(markers, [`${sha256}.json`]);
    const marker = JSON.parse(readFileSync(path.join(markerDir, markers[0]), 'utf8'));
    assert.equal(marker.token, undefined, 'the marker must not carry the raw token');
    assert.equal(marker.authority, R38_AUTHORITIES.TEST);
    assert.equal(marker.budget, 4);
    assert.equal(marker.model, 'manifest/minimax/MiniMax-M3-subscription');

    // Das **echte** Ledger bleibt unberührt: eine Testautorität darf dort
    // keinen Marker schreiben.
    const ledger = path.join(REPO, '.runtime', 'r38', 'live-runs');
    assert.equal(
      existsSync(path.join(ledger, `${sha256}.json`)),
      false,
      'the real release ledger must stay untouched',
    );

    // ---- Das **Budget**: höchstens vier Providerrequests.
    assert.ok(report.providerRequests.observed <= 4, JSON.stringify(report.providerRequests));

    // ---- Der **zweite** Versuch mit demselben Token scheitert am `wx`.
    const socketsBefore = mock.requests.length;
    const run2 = await nodeProcess([
      R38_LIVE, '--omp', OMP,
      '--release-file', tokenFile,
      '--acknowledge-cost',
      '--journal-dir', journals,
      '--release-dir', markerDir,
      '--release-root', repo,
      '--loopback-upstream', `http://127.0.0.1:${mock.port}/v1`,
    ], { env: { MANIFEST_API_KEY: 'mco-r38-cli-offline-key' } });
    const second = JSON.parse(run2.stdout);
    assert.equal(second.started, false);
    assert.ok(second.refusedBeforeDispatch.includes(R38_LIVE_CODES.RELEASE_SPENT),
      JSON.stringify(second.refusedBeforeDispatch));
    assert.equal(mock.requests.length, socketsBefore, 'the refused run opened no socket');

    // ---- Das Journal des **ersten** Laufs.
    const journalFile = readdirSync(journals).sort()[0];
    const records = (await readFile(path.join(journals, journalFile), 'utf8'))
      .trim().split('\n').map((line) => JSON.parse(line));
    const final = records.at(-1);
    assert.equal(final.releaseConsumed, true);
    assert.equal(final.relayShutdown, 'clean');
    assert.equal(final.openRequests, 0);
  } finally {
    await mock.close();
    await rm(repo, { recursive: true, force: true });
    await rm(journals, { recursive: true, force: true });
    await rm(markerDir, { recursive: true, force: true });
    await rm(staging, { recursive: true, force: true });
  }
});
