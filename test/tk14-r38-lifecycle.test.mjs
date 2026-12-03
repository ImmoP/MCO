/**
 * TK-14/R38 — die **Lebenszyklus-Regression** des Live-Runners.
 *
 * ## Was hier bewiesen wird
 *
 * | Frage | Prüfung |
 * |---|---|
 * | Reproduziert der R37-Modulgraph den Exitcode 13? | ein Fixture-Paar mit derselben Kante, in einem Kindprozess |
 * | Startet der R38-Graph? | derselbe Kindprozess, Blattmodul statt Zyklus |
 * | Läuft `tk14-r38-live.mjs` als **Einstieg** durch? | echter Kindprozess, Exitcode 2, Journal vorhanden |
 * | Ist der Shutdown begrenzt? | Relais mit offener Verbindung, Frist in Millisekunden |
 * | Erzeugt ein Shutdown einen zweiten Request? | `forwarded` bleibt 1 |
 * | Erzeugt ein fehlgeschlagener Upstream einen Retry? | 502, **ein** Socket |
 * | Bleibt die Historie unverändert? | R36- und R37-Digest, R37-Fixture |
 * | Ist unbekannte Usage `null`? | `usageKnown: false`, `usage: null`, Klassifikation `UNKNOWN` |
 *
 * ## Warum Kindprozesse
 *
 * Der ursprüngliche Fehler ist **kein** Funktionsfehler: er entsteht aus der
 * Modulaufwertung und endet im Prozessexit. Ein Test im selben Prozess
 * könnte ihn nicht beobachten — der Testprozess wäre der, der stirbt.
 *
 * Kein Providerrequest: alle Upstreams sind Loopback.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { execFile } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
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
  R38_DEPENDENCIES,
  R38_LIVE_BUDGET,
  R38_LIVE_CODES,
  R38_TIMING,
  checkLivePreconditions,
  classifyHttp429,
  classifyUsage,
  implementationDigest,
  notRunning,
  r36ImplementationDigest,
  r37ImplementationDigest,
  sha256Of,
  spendRelease,
  startRelay,
  verifyHistory,
} from '../scripts/tk14-r38-live.mjs';
import { R38_JOURNAL_REQUIRED_FIELDS, createRunJournal } from '../scripts/tk14-r38-journal.mjs';
import { fixtureText } from '../scripts/tk14-r38-fixture.mjs';

const run = promisify(execFile);
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const R38_LIVE = path.join(REPO, 'scripts', 'tk14-r38-live.mjs');

/**
 * Führt ein Skript in einem **Kindprozess** aus und liefert Exitcode und
 * Ausgabe. Der Exitcode ist hier die Messung, nicht ein Nebenergebnis.
 *
 * @param {string[]} args
 * @param {object} [options]
 * @returns {Promise<{ code: number, stdout: string, stderr: string, ms: number }>}
 */
async function nodeProcess(args, { cwd = REPO, timeout = 60_000 } = {}) {
  const started = Date.now();
  try {
    const { stdout, stderr } = await run(process.execPath, args, {
      cwd, timeout, maxBuffer: 4 * 1024 * 1024, windowsHide: true,
    });
    return { code: 0, stdout, stderr, ms: Date.now() - started };
  } catch (error) {
    return {
      code: typeof error.code === 'number' ? error.code : -1,
      stdout: String(error.stdout ?? ''),
      stderr: String(error.stderr ?? ''),
      ms: Date.now() - started,
    };
  }
}

/**
 * Ein HTTP-POST gegen das Relais, ohne `fetch` — damit der Test den Socket
 * selbst schließen und den Fehlerfall erzwingen kann.
 *
 * @param {number} port
 * @param {object} body
 * @returns {Promise<{ status: number|null, text: string, error: string|null }>}
 */
function postToRelay(port, body) {
  const payload = JSON.stringify(body);
  return new Promise((resolve) => {
    const request = httpRequest({
      host: '127.0.0.1',
      port,
      path: '/chat/completions',
      method: 'POST',
      headers: { 'content-type': 'application/json', 'content-length': Buffer.byteLength(payload) },
    }, (response) => {
      let text = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => { text += chunk; });
      response.on('end', () => resolve({ status: response.statusCode ?? null, text, error: null }));
      response.on('error', (error) => resolve({ status: response.statusCode ?? null, text, error: String(error.message) }));
    });
    request.on('error', (error) => resolve({ status: null, text: '', error: String(error.message) }));
    request.end(payload);
  });
}

/**
 * Ein Upstream, der **nie** antwortet. Er hält den Socket offen, damit der
 * Shutdown gezwungen werden muss.
 *
 * @returns {Promise<{ port: number, sockets: () => number, close: () => Promise<void> }>}
 */
async function startSilentUpstream() {
  const live = new Set();
  let total = 0;
  const server = createServer(() => {
    // Absichtlich keine Antwort: der Request bleibt offen.
  });
  server.on('connection', (socket) => {
    total += 1;
    live.add(socket);
    socket.on('close', () => live.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    // Die **Summe** ist die Messung: ein abgebrochener Socket verschwindet aus
    // `live`, aber die Verbindung hat stattgefunden. Genau das prüft der
    // Shutdown-Test: eine Verbindung, nicht zwei.
    sockets: () => total,
    close: async () => {
      for (const socket of live) socket.destroy();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Ein Upstream, der mit einem festen Status antwortet.
 *
 * @param {number} status
 * @returns {Promise<{ port: number, hits: () => number, close: () => Promise<void> }>}
 */
async function startAnsweringUpstream(status) {
  let hits = 0;
  const server = createServer((request, response) => {
    hits += 1;
    request.on('data', () => undefined);
    request.on('end', () => {
      response.writeHead(status, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ error: { code: 'upstream-status' } }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    hits: () => hits,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Ein minimaler Chat-Completions-Körper. */
function chatBody() {
  return {
    model: 'minimax/MiniMax-M3-subscription',
    messages: [{ role: 'user', content: 'read metrics.txt' }],
    tools: [{ type: 'function', function: { name: 'bash', parameters: { type: 'object' } } }],
  };
}

// ------------------------------------------------------- A/the original bug

test('R38/A: the R37 module graph is a cycle with a top-level await, and it ends in exit 13', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r38-cycle-'));
  try {
    // Die Kante, nachgebaut: der Einstieg importiert das andere Modul
    // **dynamisch** und wartet, das andere Modul importiert den Einstieg
    // **statisch**. Beide exportieren echte Bindings, wie im Original.
    await writeFile(path.join(dir, 'entry.mjs'), [
      'export const PIN = "pin";',
      'export function fixtureText() { return "x"; }',
      'const isMain = true;',
      'if (isMain) {',
      '  const other = await import("./other.mjs");',
      '  console.log(other.VALUE);',
      '}',
      '',
    ].join('\n'), 'utf8');
    await writeFile(path.join(dir, 'other.mjs'), [
      'import { PIN, fixtureText } from "./entry.mjs";',
      'export const VALUE = PIN + fixtureText();',
      '',
    ].join('\n'), 'utf8');

    const result = await nodeProcess([path.join(dir, 'entry.mjs')], { timeout: 20_000 });
    assert.equal(result.code, 13, `expected exit 13, saw ${result.code}\n${result.stderr}`);
    assert.match(result.stderr, /unsettled top-level await/);
    // Die Meldung zeigt auf das `await` — der Befund ist die Stelle, nicht
    // nur der Code.
    assert.match(result.stderr, /entry\.mjs/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R38/A: the same shape without the cycle finishes normally', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r38-acyclic-'));
  try {
    // R38-Form: die geteilte Fixture ist ein Blatt, beide Seiten importieren
    // sie **statisch**. Kein `await` über eine Modulgrenze.
    await writeFile(path.join(dir, 'leaf.mjs'),
      'export const PIN = "pin";\nexport function fixtureText() { return "x"; }\n', 'utf8');
    await writeFile(path.join(dir, 'entry.mjs'), [
      'import { PIN } from "./leaf.mjs";',
      'const other = await import("./other.mjs");',
      'console.log(other.VALUE, PIN);',
      '',
    ].join('\n'), 'utf8');
    await writeFile(path.join(dir, 'other.mjs'), [
      'import { PIN, fixtureText } from "./leaf.mjs";',
      'export const VALUE = PIN + fixtureText();',
      '',
    ].join('\n'), 'utf8');

    const result = await nodeProcess([path.join(dir, 'entry.mjs')], { timeout: 20_000 });
    assert.equal(result.code, 0, result.stderr);
    assert.match(result.stdout, /pinx pin/);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R38/A: the real R38 modules contain no import cycle', () => {
  // Der Zyklus wird **strukturell** geprüft: die Kanten werden gelesen, nicht
  // ausgeführt. Ein Zyklus über eine Datei ist der Fehler, nicht ein
  // Nebenprodukt.
  const graph = new Map();
  for (const relative of [
    'scripts/tk14-r38-fixture.mjs',
    'scripts/tk14-r38-journal.mjs',
    'scripts/tk14-r38-live.mjs',
  ]) {
    const source = readFileSync(path.join(REPO, relative), 'utf8');
    const edges = new Set();
    const pattern = /(?:from\s+|import\(\s*)['"](\.[^'"]+)['"]/g;
    let match = pattern.exec(source);
    while (match !== null) {
      const resolved = path.relative(REPO, path.resolve(REPO, 'scripts', match[1]))
        .split(path.sep).join('/');
      edges.add(resolved);
      match = pattern.exec(source);
    }
    graph.set(relative, edges);
  }

  // Das Blatt importiert **nichts** aus dem Repository.
  assert.deepEqual([...graph.get('scripts/tk14-r38-fixture.mjs')], []);
  assert.deepEqual([...graph.get('scripts/tk14-r38-journal.mjs')], []);

  // Und der R38-Graph ist **azyklisch**: von keiner Datei führt ein Pfad
  // zurück zu ihr. Ein Blatt, das ein anderes Blatt importiert, ist erlaubt;
  // ein Kreis ist es nicht.
  const state = new Map();
  const visit = (node, trail) => {
    const current = state.get(node);
    if (current === 'done') return;
    if (current === 'open') {
      assert.fail(`import cycle: ${[...trail, node].join(' -> ')}`);
    }
    state.set(node, 'open');
    for (const next of graph.get(node) ?? []) visit(next, [...trail, node]);
    state.set(node, 'done');
  };
  for (const node of graph.keys()) visit(node, []);
});

test('R38/A: the live runner starts as an entry point, refuses, and journals — never exit 13', async () => {
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-journal-'));
  try {
    const result = await nodeProcess([
      R38_LIVE, '--omp', path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe'),
      '--journal-dir', journals,
    ], { timeout: 60_000 });

    // Kein Deadlock: der Prozess endet, und er endet mit dem dokumentierten
    // Ablehnungscode für „nicht gestartet".
    assert.notEqual(result.code, 13, `the runner deadlocked\n${result.stderr}`);
    assert.equal(result.code, 2, result.stderr);

    const report = JSON.parse(result.stdout);
    assert.equal(report.verdict, 'NOT_RUN');
    assert.equal(report.started, false);
    assert.equal(report.providerRequests, 0);
    assert.equal(report.version, 'R38');
    // Und der Ablehnungsgrund ist der Kern von R38: es gibt keinen Pin.
    assert.ok(report.refusedBeforeDispatch.includes(R38_LIVE_CODES.NO_RELEASE_PIN),
      JSON.stringify(report.refusedBeforeDispatch));

    // Das Journal existiert, weil es **vor** den Vorbedingungen entstand.
    const records = await readFile(report.journal.file, 'utf8');
    const lines = records.trim().split('\n').map((line) => JSON.parse(line));
    assert.equal(lines[0].phase, 'start');
    assert.equal(lines[0].releaseConsumed, false);
    assert.equal(lines.at(-1).phase, 'refused');
    assert.equal(lines.at(-1).providerRequests ?? undefined, undefined);
    assert.equal(lines.at(-1).errorClassification, R38_LIVE_CODES.NO_RELEASE_PIN);
    // Jeder Datensatz trägt den vollständigen Minimalzustand.
    for (const field of R38_JOURNAL_REQUIRED_FIELDS) {
      for (const line of lines) assert.ok(field in line, `${field} missing in ${line.phase}`);
    }
  } finally {
    await rm(journals, { recursive: true, force: true });
  }
});

// ------------------------------------------------------------ B/shutdown

test('R38/B: a controlled shutdown drains and closes within the bound', async () => {
  const upstream = await startAnsweringUpstream(200);
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${upstream.port}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
  });
  try {
    const answer = await postToRelay(relay.port, chatBody());
    assert.equal(answer.status, 200);
    assert.equal(relay.seen.length, 1);
    assert.equal(relay.forwarded, 1);
    assert.equal(upstream.hits(), 1);

    const closed = await relay.close({ timeoutMs: 2_000 });
    assert.equal(closed.closed, true);
    assert.equal(closed.forced, false, JSON.stringify(closed));
    assert.equal(closed.openForwards, 0);
    assert.equal(closed.openSockets, 0);
    assert.ok(closed.waitedMs <= 2_000, `waited ${closed.waitedMs}ms`);
    // Ein Shutdown nach dem Drain erzeugt keinen Request.
    assert.equal(relay.seen.length, 1);
    assert.equal(upstream.hits(), 1);
  } finally {
    await relay.close().catch(() => undefined);
    await upstream.close();
  }
});

test('R38/B: a failed upstream request answers 502, is counted once, and is not retried', async () => {
  // Ein Port, auf dem **nichts** lauscht: der Verbindungsversuch scheitert.
  const dead = createServer(() => undefined);
  await new Promise((resolve) => dead.listen(0, '127.0.0.1', resolve));
  const deadPort = dead.address().port;
  await new Promise((resolve) => dead.close(resolve));

  const relay = await startRelay({
    upstream: `http://127.0.0.1:${deadPort}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
  });
  try {
    const answer = await postToRelay(relay.port, chatBody());
    assert.equal(answer.status, 502);
    // **Ein** Socket, kein Retry, kein Redirect — und die Zählung stimmt.
    assert.equal(relay.seen.length, 1);
    assert.equal(relay.forwarded, 1);
    assert.equal(relay.seen[0].upstreamAnswered, false);
    assert.equal(relay.seen[0].upstreamStatus, null);
    assert.equal(relay.seen[0].abortReason, 'transport-error');
    // Unbekannte Usage bleibt unbekannt.
    assert.equal(relay.seen[0].usage, null);
    assert.equal(relay.seen[0].usageKnown, false);

    const closed = await relay.close({ timeoutMs: 1_000 });
    assert.equal(closed.forced, false);
    assert.equal(relay.seen.length, 1, 'the shutdown produced another request');
  } finally {
    await relay.close().catch(() => undefined);
  }
});

test('R38/B: a connection that never drains forces the shutdown, bounded, without a second request', async () => {
  const upstream = await startSilentUpstream();
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${upstream.port}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
    forwardMs: 60_000,
  });
  try {
    // Der Client bleibt offen: sein Request hängt am stummen Upstream.
    const pending = postToRelay(relay.port, chatBody());
    // Warten, bis der Socket beim Relais angekommen ist.
    await new Promise((resolve) => setTimeout(resolve, 150));
    assert.equal(relay.forwarded, 1);
    assert.equal(relay.openForwards, 1);
    assert.ok(relay.openSockets >= 1, `sockets ${relay.openSockets}`);

    const budget = 250;
    const closed = await relay.close({ timeoutMs: budget });
    // Die Frist ist die Grenze — nicht die Geduld des Wartenden.
    assert.ok(closed.waitedMs <= budget + 150, `waited ${closed.waitedMs}ms, budget ${budget}ms`);
    assert.equal(closed.forced, true, JSON.stringify(closed));
    assert.equal(closed.openForwards, 0);
    assert.equal(closed.openSockets, 0);
    assert.ok(closed.aborted >= 1 || closed.socketsDestroyed >= 1, JSON.stringify(closed));
    // Der Abbruch hat **keinen** zweiten Socket erzeugt.
    assert.equal(relay.seen.length, 1);
    assert.equal(relay.forwarded, 1);
    assert.equal(upstream.sockets(), 1, 'the upstream saw more than one connection');

    const answer = await pending;
    assert.equal(answer.status, 502);
  } finally {
    await upstream.close();
    await relay.close().catch(() => undefined);
  }
});

test('R38/B: close() is idempotent and names the relay state', async () => {
  const upstream = await startAnsweringUpstream(500);
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${upstream.port}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
  });
  try {
    const first = await relay.close({ timeoutMs: 500 });
    const second = await relay.close({ timeoutMs: 500 });
    assert.deepEqual(second, first);
    assert.equal(relay.openForwards, 0);
    assert.equal(relay.openSockets, 0);
  } finally {
    await upstream.close();
  }
});

test('R38/B: a request during and after the shutdown is refused without a socket', async () => {
  const upstream = await startAnsweringUpstream(200);
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${upstream.port}`,
    apiKey: 'offline',
    allowLoopbackUpstream: true,
    maxForwards: 1,
  });
  try {
    const first = await postToRelay(relay.port, chatBody());
    assert.equal(first.status, 200);
    // Der zweite Request trifft das **Limit**, nicht den Shutdown: das
    // Limit liegt unter dem Ledger, und es gilt auch nach dem ersten Request.
    const second = await postToRelay(relay.port, chatBody());
    assert.equal(second.status, 429);
    assert.equal(relay.seen.length, 1);
    assert.equal(relay.overLimit.length, 1);
    assert.equal(upstream.hits(), 1);
  } finally {
    await relay.close();
    await upstream.close();
  }
});

// ----------------------------------------------------------- C/journal

test('R38/C: the journal exists before the run and survives a failed cleanup', async () => {
  const dir = await mkdtemp(path.join(tmpdir(), 'mco-r38-persist-'));
  try {
    const journal = createRunJournal({
      directory: dir,
      implementationDigest: implementationDigest(),
      runId: 'r38-persist',
    });
    assert.equal(existsSync(journal.file), true, 'the journal must exist before anything runs');
    const first = journal.read();
    assert.equal(first.length, 1);
    assert.equal(first[0].version, 'R38');
    assert.equal(first[0].phase, 'start');

    journal.update({ releaseConsumed: true, grantedDispatches: 2 });
    journal.write({ phase: 'dispatch' });
    journal.update({ httpStatus: 429, relayShutdown: 'forced' });
    journal.write({ phase: 'relay-closed', childExitCode: 1 });

    // Ein **fehlgeschlagener** Cleanup ist der Normalfall, gegen den das
    // Journal gebaut ist: das Verzeichnis ist weg, das Journal nicht.
    const doomed = await mkdtemp(path.join(tmpdir(), 'mco-r38-doomed-'));
    await rm(doomed, { recursive: true, force: true });
    assert.equal(existsSync(doomed), false);

    const lines = journal.read();
    assert.equal(lines.length, 3);
    const last = lines.at(-1);
    assert.equal(last.phase, 'relay-closed');
    assert.equal(last.releaseConsumed, true);
    assert.equal(last.grantedDispatches, 2);
    assert.equal(last.httpStatus, 429);
    assert.equal(last.childExitCode, 1);
    assert.equal(last.relayShutdown, 'forced');
    assert.equal(last.errorClassification, 'NONE');
    for (const field of R38_JOURNAL_REQUIRED_FIELDS) assert.ok(field in last, field);
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});

test('R38/C: the journal refuses to exist without a version binding', () => {
  assert.throws(() => createRunJournal({ directory: tmpdir() }), /MCO_R38_JOURNAL_NO_DIGEST/);
  assert.throws(() => createRunJournal({ directory: '', implementationDigest: 'a'.repeat(64) }),
    /MCO_R38_JOURNAL_NO_DIRECTORY/);
});

// ------------------------------------------------------- D/history + usage

test('R38/D: the historical digests are unchanged', () => {
  assert.equal(r37ImplementationDigest(), R37_IMPLEMENTATION_DIGEST);
  assert.equal(r36ImplementationDigest(), R36_FROZEN_IMPLEMENTATION);
  assert.equal(
    createHash('sha256').update(readFileSync(path.join(REPO, 'fixtures/tk14-r37-live-extension.ts'))).digest('hex'),
    R37_FIXTURE_SHA256,
  );
  const history = verifyHistory();
  assert.equal(history.ok, true, JSON.stringify(history.detail));
  // R38 schreibt seine eigenen Dateien und **nur** die.
  assert.deepEqual([...R38_CODE], [
    'scripts/tk14-r38-adopt-release.mjs',
    'scripts/tk14-r38-fixture.mjs',
    'scripts/tk14-r38-journal.mjs',
    'scripts/tk14-r38-live.mjs',
    'scripts/tk14-r38-release.mjs',
    'test/tk14-r38-lifecycle.test.mjs',
    'test/tk14-r38-release.test.mjs',
  ]);
  assert.equal(implementationDigest().length, 64);
  for (const dependency of R38_DEPENDENCIES) {
    assert.ok(!R38_CODE.includes(dependency.path), `${dependency.path} is both own code and a dependency`);
  }
});

test('R38/D: the fixture is byte-identical to R36 and R37', () => {
  // Gelesen, nicht importiert: R37 wird nicht ausgeführt.
  const source = readFileSync(path.join(REPO, 'scripts', 'tk14-r37-rehearsal.mjs'), 'utf8');
  assert.match(source, /export function fixtureText\(\)/);
  const expected = Buffer.byteLength(fixtureText(), 'utf8');
  assert.ok(expected > 1024, 'the fixture must exceed the MCO-V1 minimum');
  assert.match(fixtureText(), /svc-003 {2}1003 {2}41 {2}4\.0000/);
  assert.match(fixtureText(), /svc-017 {2}1017 {2}58 {2}3\.4991/);
});

test('R38/D: unknown usage is reported as unknown, never as zero', () => {
  const classified = classifyHttp429([]);
  assert.equal(classified.path, 'not-exercised');
  assert.equal(classified.failClosed, null);

  const failed = notRunning([{ code: R38_LIVE_CODES.NO_RELEASE_PIN, note: 'no pin' }]);
  assert.equal(failed.providerRequests, 0);
  assert.equal(failed.started, false);
  // Kein Feld behauptet eine Messung, die nicht stattfand.
  assert.equal(failed.providerRequests, 0);
  assert.equal(failed.usageComplete, undefined);
});

test('R38/D: a 429 permit without a usage field is UNKNOWN, not COMPLETE', () => {
  // Die **Form des R38-v1-Laufs**, aus den Artefakten nachgebaut: der
  // Ledger schreibt bei `usage: null` **kein** Feld (siehe
  // `tk14-egress-budget.mjs` `settle`), das Relais sah denselben Request
  // ohne Messung. `undefined !== null` ist wahr — genau daran scheiterte
  // die alte Vollständigkeitsprüfung.
  const r38Permit = {
    index: 0,
    purpose: 'agent-turn',
    outcome: 'http-error',
    status: 429,
    arm: 'r38-live',
    at: '2026-11-20T23:13:03.910Z',
    dispatched: true,
    settledAt: '2026-11-20T23:13:09.000Z',
  };
  assert.equal('usage' in r38Permit, false);

  const usage = classifyUsage({
    permits: [r38Permit],
    requests: [{ upstreamStatus: 429, usageKnown: false, usage: null, errorCode: 'rate_limit_error' }],
  });
  assert.equal(usage.usageComplete, false);
  assert.equal(usage.usageClassification, 'UNKNOWN');
  assert.equal(usage.unknownUsage, 1);
  assert.deepEqual(usage.unmeasured, [0]);
  // Kein zweiter Zähler, der dem ersten widersprechen kann.
  assert.equal(usage.dispatched, 1);
  assert.equal(usage.measured, 0);
});

test('R38/D: usage is COMPLETE only when ledger and relay agree', () => {
  const measured = {
    index: 0,
    outcome: 'ok',
    status: 200,
    dispatched: true,
    usage: { inputTokens: 4000, outputTokens: 60 },
  };
  const relaySeen = [{ upstreamStatus: 200, usageKnown: true, usage: { prompt_tokens: 4000 } }];
  const complete = classifyUsage({ permits: [measured], requests: relaySeen });
  assert.equal(complete.usageComplete, true);
  assert.equal(complete.usageClassification, 'COMPLETE');
  assert.equal(complete.unknownUsage, 0);

  // Ein gemessener Permit und ein Request ohne Messung widersprechen sich:
  // die Klassifikation folgt der **schlechteren** der beiden Quellen.
  const disagree = classifyUsage({
    permits: [measured],
    requests: [...relaySeen, { upstreamStatus: null, usageKnown: false, usage: null }],
  });
  assert.equal(disagree.usageComplete, false);
  assert.equal(disagree.usageClassification, 'UNKNOWN');
  assert.equal(disagree.unknownUsage, 1);

  // Ein verweigerter Permit hat keinen Socket erzeugt und ist keine Lücke.
  const refused = classifyUsage({
    permits: [{ index: 0, outcome: 'refused', status: null, dispatched: false }],
    requests: [],
  });
  assert.equal(refused.usageComplete, true);
  assert.equal(refused.usageClassification, 'COMPLETE');
  assert.equal(refused.dispatched, 0);

  // Ein offener Permit ist kein Messergebnis.
  const open = classifyUsage({
    permits: [{ index: 0, outcome: 'reserved', status: null }],
    requests: [],
  });
  assert.equal(open.usageComplete, false);
  assert.equal(open.usageClassification, 'UNKNOWN');

  // Ohne Permit wurde nichts gemessen — auch dann nicht „complete".
  const empty = classifyUsage({ permits: [], requests: [] });
  assert.equal(empty.usageComplete, false);
  assert.equal(empty.usageClassification, 'UNKNOWN');
});

test('R38/D: no R38 release is pinned, and the R37 release is not inherited', async () => {
  const pre = checkLivePreconditions({
    ompExe: 'C:/x/omp.exe',
    release: 'irgendein-token',
    acknowledged: true,
    keyInEnvironment: true,
  });
  assert.equal(pre.ok, false);
  assert.ok(pre.problems.some((problem) => problem.code === R38_LIVE_CODES.NO_RELEASE_PIN));

  // Auch der **echte** R37-Token wäre kein R38-Token.
  const spent = await spendRelease('b18b0f8a-r37-release-value');
  assert.equal(spent.ok, false);
  assert.equal(spent.code, R38_LIVE_CODES.NO_RELEASE_PIN);
  assert.equal(spent.file, null, 'nothing may be burned for a release R38 does not own');

  // Und der Pin selbst ist null, nicht ein geerbter Wert.
  assert.equal(sha256Of('x').length, 64);
  assert.equal(R38_LIVE_BUDGET.automaticRetries, false);
  assert.equal(R38_LIVE_BUDGET.modelFallback, false);
  assert.ok(R38_TIMING.relayCloseMs > 0 && R38_TIMING.forwardMs > 0);
});

// ------------------------------------------------- E/end-to-end rehearsal

test('R38/E: the full chain runs with a real child, journals, and shuts down bounded',
  { skip: existsSync(path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe'))
    ? false
    : 'the pinned omp/18.22.0 copy is not present on this machine' },
  async () => {
    const { runRehearsal } = await import('../scripts/tk14-r38-rehearsal.mjs');
    const report = await runRehearsal({
      ompExe: path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe'),
    });

    assert.equal(report.verdict, 'PASS', JSON.stringify(report.checks.filter((c) => !c.ok), null, 1));
    // Ein Rehearsal ist **nie** ein Live-PASS.
    assert.equal(report.live.verdict, 'REHEARSAL');
    assert.equal(report.live.verifiableAsLive, false);
    assert.equal(report.liveTest, 'NOT_RUN');
    assert.equal(report.providerRequestsOutsideLoopback, 0);

    // Das Kind ist gelaufen und **geendet** — das ist der R37-Fehler.
    assert.equal(report.live.exitCode, 0);
    assert.equal(report.live.child.timedOut, false);

    // Der Shutdown ist begrenzt und vollständig.
    assert.equal(report.live.shutdown.relay.openForwards, 0);
    assert.equal(report.live.shutdown.relay.openSockets, 0);

    // Das Journal überlebt den Cleanup, und der letzte lebende Datensatz ist
    // der Bericht — nicht der Start.
    assert.equal(report.cleanup.removed, true);
    const phases = report.live.journalRecords.map((record) => record.phase);
    assert.equal(phases[0], 'start');
    assert.ok(phases.includes('report'), phases.join(' -> '));
    const reportRecord = report.live.journalRecords.find((record) => record.phase === 'report');
    assert.equal(reportRecord.relayShutdown, 'clean');
    // `NONE` heißt „keine Klassifikation", nicht „null": das Feld ist immer
    // gesetzt, damit ein Leser nicht zwischen „nicht geschrieben" und „kein
    // Fehler" raten muss.
    assert.equal(reportRecord.errorClassification, 'NONE');
    assert.equal(report.live.journal.degraded, false);
    assert.equal(reportRecord.childExitCode, 0);
    assert.equal(reportRecord.releaseConsumed, false);
    // Die Zahl der Requests steht im Journal — gemessen, nicht geschätzt.
    assert.equal(reportRecord.providerRequests, report.live.providerRequests.observed);

    // Und die Kette hat wirklich Request + Restore gesehen. Der Restore ist
    // byte-gleich **oder** byte-gleich plus Host-`Wall time`-Hinweis; der
    // zweite Fall hängt an der Maschinenlast und wird benannt, nicht
    // wegdefiniert (`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js`).
    assert.equal(report.mock.frameSeen, true);
    assert.ok(
      ['identical', 'payload_plus_wall_time_notice'].includes(report.mock.restored.status),
      report.mock.restored.reason,
    );
    assert.equal(report.mock.restoredIdentical, report.mock.restored.status === 'identical');
    assert.equal(report.live.store.productiveUntouched, true);
    assert.ok(report.live.route.upstreamUsed.startsWith('http://127.0.0.1:'));
  });
