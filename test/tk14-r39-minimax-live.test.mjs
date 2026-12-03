/**
 * TK-14/R39 — die **Offline-Testsuite** des R39-Live-Runners.
 *
 * ## Was hier bewiesen wird
 *
 * | # | Nachweis | Prüfung |
 * |---|---|---|
 * | 1 | ohne Release-Pin startet der Runner **nicht** | `verdict: 'NOT_RUN'`, kein Arm, **kein** Socket; `--status` meldet die Bindung als JSON |
 * | 2 | nur `test-authority` fährt den Live-Pfad **offline** | `e3-human` + Loopback ⇒ `NOT_RUN`; `test-authority` ⇒ `LIVE_PATH_OFFLINE` |
 * | 3 | das Budget wird **hart** durchgesetzt | zwei Forwards je Arm, vier insgesamt; der dritte Request im Arm und der fünfte insgesamt enden **ohne** Forward (HTTP 400, Marker) |
 * | 4 | **kein** Retry | ein 503 ⇒ genau ein Forward, `upstreamStatus: 503`; ein 429 ⇒ genau ein Forward, `upstreamStatus: 429` — und der Providerfehler **beendet den Lauf** |
 * | 5 | Usage **UNKNOWN** ist keine Null | SSE ohne `usage` ⇒ `usage.known === false`, `tokenDelta.classification === 'UNKNOWN'`; `usage` mit `input_tokens: 0` ⇒ **gemessene** Null |
 * | 6 | strukturiertes Tool-Calling | `tools[]` mit `input_schema`, ein `tool_use`-Block im Assistant-Turn, ein `tool_result` im Folge-Request |
 * | 7 | Kompression | Arm B trägt den V1-Rahmen (`[mco-v1 `, `[mco-ref:`), Arm A die **rohen** 2026 Byte — der **benannte** Vergleich entscheidet (`identical` oder `payload_plus_wall_time_notice`) |
 * | 8 | Restore | der Mock fordert das Restore-Werkzeug an (Referenz aus dem Rahmen) ⇒ das Ergebnis ist die Fixture, **benannt** verglichen (`identical` oder `payload_plus_wall_time_notice`) |
 * | 9 | Isolation | produktiver Store per Fingerprint unverändert, Beta-Store ≠ produktiver Store, **kein** Key im Journal |
 * | 10 | Modellidentität | `model_change` nennt `minimax/MiniMax-M3`, **kein** Fallback |
 * | 11 | Implementierungs-Digest | stabil über zwei Aufrufe, deckungsgleich mit `fileDigest()` je `R39_CODE`-Datei |
 * | 12 | der Report | bei einem Lauf gegen den Mock **nie** `PASS`; `ok`/`checks`/`notMeasured` konsistent; die Confounds benennen den Werkzeugkatalog-Unterschied; die Routing-Vorprüfung (Canary) hat den Nachweis erbracht |
 * | 13 | die Credential-Bindung | live + `e3-human`: der Digest des benutzten Keys muss dem gepinnten `tokenSha256` entsprechen — sonst `MCO_R39_LIVE_RELEASE_KEY_MISMATCH`; offline greift die Bindung **nicht** |
 * | 14 | der **Zeitvermerk** des Hosts | ein Werkzeugergebnis mit der Fixture **plus** `\n\nWall time: 1.23 seconds\n` ⇒ der Vergleich meldet `payload_plus_wall_time_notice`, und der Check `arm-a-served-the-raw-bytes` bleibt **grün** — die Toleranz hängt **nicht** an der Maschinenlast |
 * | 15 | der **Abbruch zwischen den Armen** | ein 429 in Arm A ⇒ **nur** Arm A im Report, Arm B **nicht** gestartet, `abortedAfterUpstreamError: true`, `verdict: FAIL`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED` |
 * | 16 | die **Routing-Vorprüfung im negativen Fall** | eine `models.yml`, die den Guard **nicht** adressiert (unerreichbare Loopback-Adresse) ⇒ `verdict: 'NOT_RUN'`, `started: false`, `failureCode: MCO_R39_LIVE_UPSTREAM_ESCAPED`, **kein** Arm, **kein** Providerrequest, **keine** verbrauchte Freigabe — und das Kind versucht **ausschließlich** `127.0.0.1` |
 *
 * ## Die Grenze
 *
 * **Kein Providerrequest.** Jeder Upstream ist ein **eigener** SSE-Mock auf
 * `127.0.0.1`; der Runner läuft ausschließlich über `--loopback-upstream`.
 * Der echte `MINIMAX_API_KEY` wird aus der Umgebung des Testprozesses
 * entfernt — die Tests setzen einen **Platzhalter**, und prüfen, dass er
 * weder im Journal noch im Bericht steht.
 *
 * Nichts im Repository wird geschrieben: Journal und Verbrauchsmarker
 * liegen in temporären Verzeichnissen unter `os.tmpdir()`.
 *
 * R39/13 ist **hostfrei**: es prüft `checkLivePreconditions()` — eine reine
 * Funktion ohne Socket und ohne Lauf — und läuft deshalb auch ohne den
 * gepinnten `omp/18.22.0`.
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { existsSync } from 'node:fs';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { compareToolResultBytes } from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';
import { fingerprintDirectory } from '../scripts/tk14-r35-local-beta-native.mjs';
import { fixtureText } from '../scripts/tk14-r38-fixture.mjs';
import { adoptReleasePin, readReleasePin, sha256Of } from '../scripts/tk14-r39-release.mjs';
import {
  R39_CODE,
  R39_LIVE_BUDGET,
  R39_LIVE_CODES,
  R39_ROUTE,
  checkLivePreconditions,
  fileDigest,
  implementationDigest,
  runR39Live,
} from '../scripts/tk14-r39-minimax-live.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = path.join(REPO, 'scripts', 'tk14-r39-minimax-live.mjs');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const haveHost = existsSync(OMP);
const skipNative = haveHost ? false : 'the pinned omp/18.22.0 copy is not present on this machine';

/**
 * Der **echte** Key darf in keinem Testpfad verwendet werden. Er wird aus
 * der Umgebung des Testprozesses entfernt; die Tests setzen stattdessen
 * einen Platzhalter, den sie selbst erzeugen.
 */
delete process.env.MINIMAX_API_KEY;

// --------------------------------------------------------------- der Mock

/** Der SSE-Stream mit einem strukturierten `bash`-Aufruf. */
/**
 * Der SSE-Stream mit einem strukturierten `bash`-Aufruf — der **Befehl**
 * ist der Parameter: der Mock darf einen beliebigen echten `bash`-Aufruf
 * fordern.
 *
 * @param {string} [command]
 * @returns {string}
 */
function sseToolBash(command = 'cat metrics.txt') {
  return [
    'event: message_start',
    'data: {"type":"message_start","message":{"id":"msg_r39","type":"message","role":"assistant","model":"MiniMax-M3","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1}}}',
    '',
    'event: content_block_start',
    'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_r39_1","name":"bash","input":{}}}',
    '',
    'event: content_block_delta',
    'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":'
      + `${JSON.stringify(JSON.stringify({ command }))}}}`,
    '',
    'event: content_block_stop',
    'data: {"type":"content_block_stop","index":0}',
    '',
    'event: message_delta',
    'data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":15}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
    '',
  ].join('\n');
}

/** Der SSE-Stream mit dem **gewöhnlichen** `bash`-Aufruf. */
const SSE_TOOL_BASH = sseToolBash();

/**
 * Der **Zeitvermerk** des Hosts — die Form, in der er an ein
 * bash-Ergebnis gehängt wird, wenn der Befehl ≥ 1000 ms gedauert hat:
 * `\n\nWall time: N.NN seconds\n`.
 */
const WALL_TIME_NOTICE = '\n\nWall time: 1.23 seconds\n';

/**
 * Der SSE-Stream mit einem `bash`-Aufruf, dessen Ergebnis die Fixture
 * **plus** den Zeitvermerk des Hosts trägt.
 *
 * Der Mock zwingt den Host damit zu einem Werkzeugergebnis in der **Form**
 * des Zeitvermerks — ohne von der **Maschinenlast** abzuhängen. Der
 * Vergleich muss `payload_plus_wall_time_notice` melden, und der Check
 * muss grün bleiben.
 */
const SSE_TOOL_BASH_NOTICE = sseToolBash(
  `cat metrics.txt; printf '${WALL_TIME_NOTICE}'`,
);

/** Derselbe Stream mit einer **Textantwort** statt eines Werkzeugaufrufs. */
const SSE_TEXT = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg_r39","type":"message","role":"assistant","model":"MiniMax-M3","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1}}}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"svc-003 and svc-017 exceed 2 percent."}}',
  '',
  'event: content_block_stop',
  'data: {"type":"content_block_stop","index":0}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":15}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

/** Derselbe Stream **ohne** `usage` — die Usage ist `UNKNOWN`. */
const SSE_NO_USAGE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg_r39","type":"message","role":"assistant","model":"MiniMax-M3","content":[],"stop_reason":null,"stop_sequence":null}}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":0,"content_block":{"type":"tool_use","id":"toolu_r39_1","name":"bash","input":{}}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"input_json_delta","partial_json":"{\\"command\\":\\"cat metrics.txt\\"}"}}',
  '',
  'event: content_block_stop',
  'data: {"type":"content_block_stop","index":0}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

/** Derselbe Stream mit einer **gemessenen** Null in `message_start`. */
const SSE_ZERO_USAGE = SSE_TOOL_BASH.replace(
  '"usage":{"input_tokens":10,"output_tokens":1}',
  '"usage":{"input_tokens":0,"output_tokens":0}',
);

/** Die Textantwort **ohne** `usage`. */
const SSE_TEXT_NO_USAGE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg_r39","type":"message","role":"assistant","model":"MiniMax-M3","content":[],"stop_reason":null,"stop_sequence":null}}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"svc-003 and svc-017 exceed 2 percent."}}',
  '',
  'event: content_block_stop',
  'data: {"type":"content_block_stop","index":0}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

/** Die Textantwort mit einer **gemessenen** Null. */
const SSE_TEXT_ZERO_USAGE = [
  'event: message_start',
  'data: {"type":"message_start","message":{"id":"msg_r39","type":"message","role":"assistant","model":"MiniMax-M3","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":0,"output_tokens":0}}}',
  '',
  'event: content_block_start',
  'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
  '',
  'event: content_block_delta',
  'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"svc-003 and svc-017 exceed 2 percent."}}',
  '',
  'event: content_block_stop',
  'data: {"type":"content_block_stop","index":0}',
  '',
  'event: message_delta',
  'data: {"type":"message_delta","delta":{"stop_reason":"end_turn","stop_sequence":null},"usage":{"output_tokens":15}}',
  '',
  'event: message_stop',
  'data: {"type":"message_stop"}',
  '',
  '',
].join('\n');

/**
 * Der Restore-Turn: ein `mco_restore_original`-Aufruf mit der Referenz aus
 * dem Rahmen — und (optional) die Antwort im selben Turn.
 *
 * @param {string} reference
 * @param {boolean} [withText]
 * @returns {string}
 */
function sseRestore(reference, withText = false) {
  const lines = [
    'event: message_start',
    'data: {"type":"message_start","message":{"id":"msg_r39","type":"message","role":"assistant","model":"MiniMax-M3","content":[],"stop_reason":null,"stop_sequence":null,"usage":{"input_tokens":10,"output_tokens":1}}}',
    '',
  ];
  if (withText === true) {
    lines.push(
      'event: content_block_start',
      'data: {"type":"content_block_start","index":0,"content_block":{"type":"text","text":""}}',
      '',
      'event: content_block_delta',
      'data: {"type":"content_block_delta","index":0,"delta":{"type":"text_delta","text":"svc-003 and svc-017 exceed 2 percent."}}',
      '',
      'event: content_block_stop',
      'data: {"type":"content_block_stop","index":0}',
      '',
    );
  }
  const index = withText === true ? 1 : 0;
  lines.push(
    'event: content_block_start',
    `data: {"type":"content_block_start","index":${index},"content_block":{"type":"tool_use","id":"toolu_r39_2","name":"mco_restore_original","input":{}}}`,
    '',
    'event: content_block_delta',
    `data: {"type":"content_block_delta","index":${index},"delta":{"type":"input_json_delta","partial_json":${JSON.stringify(JSON.stringify({ reference }))}}}`,
    '',
    'event: content_block_stop',
    `data: {"type":"content_block_stop","index":${index}}`,
    '',
    'event: message_delta',
    'data: {"type":"message_delta","delta":{"stop_reason":"tool_use","stop_sequence":null},"usage":{"output_tokens":15}}',
    '',
    'event: message_stop',
    'data: {"type":"message_stop"}',
    '',
    '',
  );
  return lines.join('\n');
}

/**
 * Der Text eines Blockes — Anthropic-Form: `content` als String oder als
 * Liste von Textblöcken.
 *
 * @param {unknown} block
 * @returns {string}
 */
function textOfBlock(block) {
  if (block === null || typeof block !== 'object') return '';
  const content = block.content;
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    const parts = content
      .filter((part) => part !== null && typeof part === 'object' && part.type === 'text')
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('\n');
    if (parts.length > 0) return parts;
  }
  return typeof block.text === 'string' ? block.text : '';
}

/**
 * Die Werkzeugergebnisse eines Request-Bodies, in der Reihenfolge des Drahts.
 *
 * @param {unknown} body
 * @returns {Array<{ id: string|null, text: string }>}
 */
function toolResultsOf(body) {
  const messages = Array.isArray(body?.messages) ? body.messages : [];
  /** @type {Array<{ id: string|null, text: string }>} */
  const results = [];
  for (const message of messages) {
    const blocks = Array.isArray(message?.content) ? message.content : [];
    for (const block of blocks) {
      if (block === null || typeof block !== 'object' || block.type !== 'tool_result') continue;
      results.push({
        id: typeof block.tool_use_id === 'string' ? block.tool_use_id : null,
        text: textOfBlock(block),
      });
    }
  }
  return results;
}

/**
 * Der **eigene** SSE-Mock: Anthropic-Messages auf `127.0.0.1`, zustandsbehaftet,
 * mit **zählenden** Request-Records (Methode, Pfad, Header, **roher** Body).
 *
 * Die Modi:
 *
 * - `normal` — Request 1 ⇒ `tool_use` (`bash`), Request 2 ⇒ Textantwort;
 * - `restore` — Request 2 ⇒ `tool_use` `mco_restore_original` mit der
 *   `reference` aus dem eingehenden Rahmen (per Regex);
 * - `restore-text` — wie `restore`, aber mit der Antwort im selben Turn;
 * - `no-usage` — wie `normal`, aber **ohne** `usage` im SSE;
 * - `zero-usage` — wie `normal`, aber `message_start.usage = {input_tokens: 0, output_tokens: 0}`;
 * - `notice` — wie `normal`, aber der `bash`-Befehl erzeugt ein Ergebnis in
 *   der **Form** des Zeitvermerks des Hosts (Fixture **plus**
 *   `\n\nWall time: 1.23 seconds\n`) — die Toleranz wird **ohne**
 *   Maschinenlast belegt;
 * - `503` / `429` — ein HTTP-Fehlerstatus mit einem Anthropic-Fehlerkörper.
 *
 * @param {object} [options]
 * @param {string} [options.mode]
 * @returns {Promise<object>}
 */
async function startMock({ mode = 'normal' } = {}) {
  /** @type {object[]} */
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const raw = Buffer.concat(chunks).toString('utf8');
      /** @type {any} */
      let body = {};
      try { body = JSON.parse(raw); } catch { body = {}; }
      const toolNames = Array.isArray(body?.tools)
        ? body.tools
          .map((tool) => tool?.name ?? tool?.function?.name)
          .filter((name) => typeof name === 'string')
        : [];
      const results = toolResultsOf(body);
      requests.push({
        n: requests.length + 1,
        method: request.method,
        url: request.url,
        headers: request.headers,
        raw,
        body,
        toolNames,
        results,
        hasRestoreTool: toolNames.includes('mco_restore_original'),
      });

      if (mode === '503' || mode === '429') {
        const status = Number(mode);
        const payload = JSON.stringify({
          type: 'error',
          error: {
            type: status === 503 ? 'service_unavailable' : 'rate_limit_error',
            message: `the mock answers ${status}`,
          },
        });
        response.writeHead(status, {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        });
        response.end(payload);
        return;
      }

      /** @type {string} */
      let sse = SSE_TEXT;
      if (mode === 'no-usage') {
        sse = results.length === 0 ? SSE_NO_USAGE : SSE_TEXT_NO_USAGE;
      } else if (mode === 'zero-usage') {
        sse = results.length === 0 ? SSE_ZERO_USAGE : SSE_TEXT_ZERO_USAGE;
      } else if (mode === 'notice') {
        sse = results.length === 0 ? SSE_TOOL_BASH_NOTICE : SSE_TEXT;
      } else if (mode === 'restore' || mode === 'restore-text') {
        const joined = results.map((entry) => entry.text).join('\n');
        const reference = joined.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;
        if (results.length === 0) sse = SSE_TOOL_BASH;
        else if (reference !== null && results.length < 2) {
          sse = sseRestore(reference, mode === 'restore-text');
        } else sse = SSE_TEXT;
      } else {
        sse = results.length === 0 ? SSE_TOOL_BASH : SSE_TEXT;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      response.end(sse);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  return {
    mode,
    requests,
    port,
    baseUrl: `http://127.0.0.1:${port}`,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(() => resolve(undefined));
    }),
  };
}

// ------------------------------------------------------------- der Runner

/**
 * Ein **freier** Port auf `127.0.0.1`: der Test öffnet einen Server, nimmt
 * seinen Port und schließt ihn wieder. Danach lauscht dort **niemand** —
 * ein Verbindungsversuch darauf wird **abgewiesen** (`connection refused`).
 *
 * Die Adresse ist **ausschließlich** Loopback: es kann **kein** Traffic
 * den Host verlassen.
 *
 * @returns {Promise<number>} der Port
 */
async function closedLoopbackPort() {
  const server = createServer((request, response) => {
    response.writeHead(400);
    response.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  const port = typeof address === 'object' && address !== null ? address.port : 0;
  await new Promise((resolve) => {
    server.closeAllConnections?.();
    server.close(() => resolve(undefined));
  });
  return port;
}

/**
 * Der Runner als **Kindprozess**: der echte CLI-Einstiegspunkt.
 *
 * @param {object} options
 * @param {string[]} options.args
 * @param {string} options.cwd
 * @param {Record<string, string>} options.env
 * @returns {Promise<{ exitCode: number|null, stdout: string, stderr: string }>}
 */
function runRunnerCli({ args, cwd, env }) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, [RUNNER, ...args], {
      cwd,
      env,
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stdout = '';
    let stderr = '';
    child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.on('error', reject);
    child.on('exit', (code) => resolve({ exitCode: code, stdout, stderr }));
  });
}

/**
 * Startet **einen** Lauf des Runners gegen den Mock.
 *
 * Alles, was der Lauf schreibt (Journal, Verbrauchsmarker), liegt in einem
 * temporären Verzeichnis — das Repository wird nicht berührt.
 *
 * @param {object} [options]
 * @param {string} [options.mode] der Modus des Mocks
 * @param {string} [options.authority] die Autorität des Freigabeartefakts
 * @param {boolean} [options.withArtefact] `false` ⇒ **kein** Freigabeartefakt
 * @param {'cli'|'api'} [options.via] der Einstiegspunkt
 * @param {string} [options.preflightProviderBaseUrl] die **Test-Naht** der
 *   Routing-Vorprüfung — **nur** über die Programm-API erreichbar
 * @param {boolean} [options.preflightInvalidModels] die **zweite Test-Naht**
 *   der Routing-Vorprüfung (der **Verwurf** der `models.yml`) — **nur**
 *   über die Programm-API erreichbar
 * @param {number} [options.preflightMs] die Frist des Kindes in der Vorprüfung
 * @returns {Promise<object>}
 */
async function startRun(options = {}) {
  const mode = options.mode ?? 'normal';
  const via = options.via ?? 'cli';
  const work = await mkdtemp(path.join(tmpdir(), 'mco-r39-offline-'));
  const mock = await startMock({ mode });
  // Der Platzhalter: er wird gesetzt, geprüft und **niemals** ausgegeben.
  const placeholder = `mco-r39-placeholder-${randomBytes(8).toString('hex')}`;
  let releaseFile = null;
  if (options.withArtefact !== false) {
    const artefact = path.join(work, 'release-pin.json');
    const adopted = adoptReleasePin({
      // Ein beliebiger 64-Hex-Digest eines Zufallsstrings: er wird **nie**
      // als echter Schlüssel benutzt.
      tokenSha256: sha256Of(randomBytes(24).toString('base64url')),
      authority: options.authority ?? 'test-authority',
      file: artefact,
      repo: work,
      ledgerDir: path.join(work, 'ledger'),
    });
    assert.equal(adopted.ok, true, `the adoption failed: ${adopted.code} ${adopted.note}`);
    releaseFile = artefact;
  }

  const productive = defaultOriginalStoreDirectory();
  const productiveBefore = fingerprintDirectory(productive);

  /** @type {any} */
  let report = null;
  /** @type {number|null} */
  let exitCode = null;
  let stdout = '';
  let stderr = '';

  try {
    if (via === 'api') {
      report = await runR39Live({
        ompExe: OMP,
        upstreamBaseUrl: mock.baseUrl,
        live: false,
        releaseFile,
        acknowledgedCost: true,
        apiKey: placeholder,
        journalDir: path.join(work, 'journals'),
        releaseDir: path.join(work, 'releases'),
        // Die **Test-Naht** der Vorprüfung: sie ist **nur** hier — über die
        // Programm-API — erreichbar.
        ...(options.preflightProviderBaseUrl === undefined
          ? {}
          : { preflightProviderBaseUrl: options.preflightProviderBaseUrl }),
        ...(options.preflightInvalidModels === undefined
          ? {}
          : { preflightInvalidModels: options.preflightInvalidModels }),
        ...(options.preflightMs === undefined ? {} : { preflightMs: options.preflightMs }),
      });
    } else {
      const args = [
        '--omp', OMP,
        '--acknowledge-cost',
        '--loopback-upstream', mock.baseUrl,
        '--journal-dir', path.join(work, 'journals'),
        '--release-dir', path.join(work, 'releases'),
      ];
      if (releaseFile !== null) args.push('--release-file', releaseFile);
      const result = await runRunnerCli({
        args,
        cwd: work,
        env: { ...process.env, MINIMAX_API_KEY: placeholder },
      });
      exitCode = result.exitCode;
      stdout = result.stdout;
      stderr = result.stderr;
      report = JSON.parse(stdout);
    }
  } catch (error) {
    await mock.close();
    await rm(work, { recursive: true, force: true });
    throw new Error(`${String(error?.message ?? error)}\n--- stderr ---\n${stderr.slice(0, 2000)}`);
  }

  const productiveAfter = fingerprintDirectory(productive);

  // Der **Missbrauchsvergleich**: ein Forward, der nicht an `127.0.0.1`
  // ging, wäre ein Produktionszugriff. Der Lauf schlägt fehl.
  if (report?.started === true) {
    assert.equal(report.route.upstreamUsed, mock.baseUrl,
      'the runner must talk to the loopback mock and to nothing else');
    assert.match(report.route.upstreamUsed, /^http:\/\/127\.0\.0\.1:\d+$/);
  }

  const run = {
    mode,
    via,
    report,
    exitCode,
    stdout,
    stderr,
    mock,
    work,
    placeholder,
    productive,
    productiveBefore,
    productiveAfter,
    close: async () => {
      await mock.close();
      if (typeof report?.cleanup === 'function') {
        await report.cleanup().catch(() => undefined);
      }
      await rm(work, { recursive: true, force: true });
    },
  };
  return run;
}

/**
 * Ein Lauf, der **immer** aufgeräumt wird.
 *
 * @param {object} options
 * @param {(run: object) => Promise<unknown>} fn
 * @returns {Promise<unknown>}
 */
async function withRun(options, fn) {
  const run = await startRun(options);
  try {
    return await fn(run);
  } finally {
    await run.close();
  }
}

/**
 * Die **geteilten** Läufe: zwei Stück, damit die Suite nicht siebenmal
 * denselben Host startet. Jeder wird am Ende der Datei abgeräumt.
 *
 * @type {Map<string, Promise<object>>}
 */
const sharedRuns = new Map();

/**
 * Ein geteilter Lauf — er wird **einmal** gefahren.
 *
 * @param {string} key
 * @param {object} options
 * @returns {Promise<object>}
 */
function sharedRun(key, options) {
  if (!sharedRuns.has(key)) sharedRuns.set(key, startRun(options));
  return sharedRuns.get(key);
}

after(async () => {
  for (const pending of sharedRuns.values()) {
    const run = await pending.catch(() => null);
    if (run !== null) await run.close();
  }
});

/**
 * Die Einträge des **OMP-Session-Journals** eines Arms.
 *
 * @param {object} arm
 * @returns {Promise<object[]>}
 */
async function sessionEntriesOf(arm) {
  const betaStore = arm?.store?.betaStore;
  if (typeof betaStore !== 'string' || betaStore.length === 0) return [];
  const agentDir = path.join(path.dirname(betaStore), 'agent');
  /** @type {object[]} */
  const entries = [];
  const walk = async (directory) => {
    /** @type {import('node:fs').Dirent[]} */
    let listing = [];
    try { listing = await readdir(directory, { withFileTypes: true }); } catch { return; }
    for (const entry of listing) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) { await walk(full); continue; }
      if (!entry.name.endsWith('.jsonl') || entry.name === 'changes.jsonl') continue;
      const content = await readFile(full, 'utf8').catch(() => '');
      for (const line of content.split(/\r?\n/)) {
        const trimmed = line.trim();
        if (!trimmed.startsWith('{')) continue;
        try { entries.push(JSON.parse(trimmed)); } catch { /* eine kaputte Zeile ist ein Befund */ }
      }
    }
  };
  await walk(path.join(agentDir, 'sessions'));
  return entries;
}

/**
 * Der Arm mit der angegebenen Kennung.
 *
 * @param {object} report
 * @param {string} id
 * @returns {object}
 */
function armOf(report, id) {
  const arm = (report?.arms ?? []).find((entry) => entry.id === id);
  assert.ok(arm !== undefined, `arm ${id} is missing from the report`);
  return arm;
}

// ------------------------------------------------------------------ 1/12

test('R39/1: ohne Release-Pin startet der Runner nicht — NOT_RUN, kein Socket, und die Bindung wird als JSON gemeldet', async () => {
  // (a) die Bindung — `--status` meldet sie als JSON, ohne Lauf und Socket.
  const status = await runRunnerCli({
    args: ['--status'],
    cwd: REPO,
    env: { ...process.env, MINIMAX_API_KEY: 'mco-r39-placeholder-status' },
  });
  assert.equal(status.exitCode, 2, 'ohne Freigabe ist der Exitcode 2');
  const binding = JSON.parse(status.stdout);
  assert.equal(binding.artefactPresent, false);
  assert.equal(binding.pinPresent, false);
  assert.equal(binding.authority, 'unset');
  assert.equal(binding.liveAuthorized, false);
  assert.equal(binding.offlineAuthorized, false);
  assert.equal(binding.tokenSha256Abbreviated, null);
  assert.equal(binding.releaseTrustBasis, null);

  // (b) der Lauf ohne Pin: keine Arme, kein Upstream.
  await withRun({ mode: 'normal', withArtefact: false }, async (run) => {
    const report = run.report;
    assert.equal(report.verdict, 'NOT_RUN');
    assert.equal(report.started, false);
    assert.equal(report.ok, false);
    assert.deepEqual(report.arms, []);
    assert.equal(report.comparison, null);
    // Der Ablehnungsgrund: die fehlende Freigabe. Fehlt **auch** der
    // gepinnte Host, nennt der Lauf zuerst den Host — beides ist ein
    // Abbruch **vor** dem ersten Socket.
    assert.ok(
      report.failureCode === 'MCO_R39_LIVE_NO_RELEASE_PIN'
        || (haveHost === false && report.failureCode === 'MCO_R39_LIVE_RUNTIME_MISSING'),
      `the refusal must name the missing release pin: ${report.failureCode}`,
    );
    // **Kein** Socket zu einem Upstream: der Mock hat nichts gesehen.
    assert.equal(run.mock.requests.length, 0);
    // Das Journal existiert und trägt die Ablehnung.
    assert.equal(typeof report.journal.file, 'string');
    const journalText = await readFile(report.journal.file, 'utf8');
    const lines = journalText.split('\n').filter((line) => line.trim().length > 0);
    assert.ok(lines.length > 0, 'the refusal must be journalled');
    const phases = lines.map((line) => JSON.parse(line).phase.phase);
    assert.ok(phases.includes('refused'), `the journal must record the refusal: ${phases.join(', ')}`);
  });
});

// ------------------------------------------------------------------ 2/12

test('R39/2: nur die Testautorität fährt den Live-Pfad offline — e3-human mit Loopback wird verweigert', { skip: skipNative }, async () => {
  await withRun({ mode: 'normal', authority: 'e3-human' }, (run) => {
    const report = run.report;
    assert.equal(report.verdict, 'NOT_RUN');
    assert.equal(report.started, false);
    assert.deepEqual(report.arms, []);
    assert.equal(report.failureCode, 'MCO_R39_LIVE_RELEASE_NOT_LIVE_AUTHORIZED');
    // Die menschliche Autorität darf **nicht** gegen einen Mock laufen.
    assert.equal(run.mock.requests.length, 0);
  });

  // Derselbe Einstiegspunkt mit der Testautorität: er läuft.
  const run = await sharedRun('normal', { mode: 'normal', via: 'api' });
  assert.equal(run.report.verdict, 'LIVE_PATH_OFFLINE');
  assert.equal(run.report.started, true);
  assert.equal(run.report.route.releaseAuthority, 'test-authority');
  assert.equal(run.report.route.releasePin.includes('…'), true);
});

// ------------------------------------------------------------------ 3/12

test('R39/3: das Budget wird hart durchgesetzt — höchstens zwei Forwards je Arm, vier insgesamt, der dritte Request im Arm endet ohne Forward', { skip: skipNative }, async () => {
  const run = await sharedRun('restore', { mode: 'restore-text', via: 'api' });
  const armA = armOf(run.report, 'A');
  const armB = armOf(run.report, 'B');

  // Das genehmigte Budget: zwei echte Forwards je Arm, vier insgesamt.
  assert.equal(R39_LIVE_BUDGET.perArmRequests, 2);
  assert.equal(R39_LIVE_BUDGET.providerRequests, 4);

  // Je Arm **zwei** Forwards, insgesamt **vier**.
  assert.equal(armA.requests.forwarded, 2);
  assert.equal(armB.requests.forwarded, 2);
  assert.equal(armA.requests.forwarded + armB.requests.forwarded, 4);

  // Der **dritte** Request in Arm B und der **fünfte** insgesamt wurden
  // **ohne** Forward beantwortet.
  assert.equal(armA.requests.incoming, 2);
  assert.equal(armB.requests.incoming, 3);
  assert.equal(armA.requests.incoming + armB.requests.incoming, 5);
  assert.deepEqual(armB.requests.refusals, [{ n: 3, code: 'MCO_R39_BUDGET_EXHAUSTED' }]);
  assert.deepEqual(armB.refusals, ['MCO_R39_BUDGET_EXHAUSTED']);
  assert.equal(armB.budgetExhausted, true);
  assert.equal(armB.requests.upstreamStatuses[2], null);
  assert.deepEqual(armA.requests.refusals, []);

  // Der **Mock zählt die eingehenden** Requests: es waren genau vier — der
  // fünfte ist nie hinausgegangen.
  assert.equal(run.mock.requests.length, 4);
  for (const request of run.mock.requests) {
    assert.equal(request.method, 'POST');
    assert.equal(request.url, '/anthropic/v1/messages');
  }

  // Der Report weist `refusals`/`forwarded` **entsprechend** aus.
  const budget = run.report.checks.find((entry) => entry.id === 'the-provider-budget-was-not-exceeded');
  assert.ok(budget !== undefined);
  assert.equal(budget.ok, true);
  assert.match(budget.note, /4 of 4/);
});

// ------------------------------------------------------------------ 4/12

test('R39/4: kein Retry — ein 503 und ein 429 ergeben je genau einen Forward und einen benannten Upstream-Status; der Providerfehler beendet den Lauf', { skip: skipNative }, async () => {
  for (const status of [503, 429]) {
    await withRun({ mode: String(status) }, (run) => {
      const report = run.report;
      const armA = armOf(report, 'A');
      // **Genau ein** Forward: der Fehler erzeugt keinen zweiten.
      assert.equal(armA.requests.forwarded, 1);
      assert.equal(armA.requests.incoming, 1);
      // Der Mock hat **einen** Request gesehen — **einen** Arm.
      assert.equal(run.mock.requests.length, 1);
      // Der Report nennt den Upstream-Status.
      assert.equal(armA.requests.upstreamStatuses[0], status);
      assert.deepEqual(armA.requests.refusals, [{ n: 1, code: 'MCO_R39_UPSTREAM_ERROR' }]);
      // **Arm B startet nicht**: der Providerfehler in Arm A beendet den
      // Lauf — ein zweiter Arm wäre ein zweiter Versuch.
      assert.equal(report.arms.length, 1, 'arm B was not started');
      assert.equal(report.arms.some((arm) => arm.id === 'B'), false);
      // Und der Lauf ist **kein** Erfolg.
      assert.equal(report.verdict, 'FAIL');
      assert.equal(report.ok, false);
      assert.equal(report.failureCode, 'MCO_R39_LIVE_UPSTREAM_ESCAPED');
      assert.equal(report.abortedAfterUpstreamError, true);
    });
  }
});

// ------------------------------------------------------------------ 5/12

test('R39/5: eine Usage ohne usage-Objekt ist UNKNOWN und keine Null — eine gemessene Null bleibt eine Messung', { skip: skipNative }, async () => {
  // (a) der Stream **ohne** `usage`: die Usage ist unbekannt, nicht null.
  await withRun({ mode: 'no-usage' }, (run) => {
    const arm = armOf(run.report, 'A');
    assert.equal(arm.usage.known, false);
    assert.equal(arm.usage.classification, 'UNKNOWN');
    assert.ok(arm.usage.requests.length > 0);
    for (const request of arm.usage.requests) {
      assert.equal(request.classification, 'UNKNOWN');
      // **Keine** 0 als Messwert: der Guard hat nichts gemessen.
      assert.equal(request.guard, null);
      // Der Host füllt die fehlende Usage mit Nullen — das ist **keine**
      // Messung, und die Klassifikation bleibt deshalb UNKNOWN.
      assert.equal(request.session.input, 0);
    }
    // Der Kernvergleich ist ohne Messung **UNKNOWN**, nicht 0.
    assert.equal(run.report.comparison.tokenDelta.classification, 'UNKNOWN');
    assert.equal(run.report.comparison.tokenDelta.inputTokensA, null);
    assert.equal(run.report.comparison.tokenDelta.inputTokensB, null);
    assert.equal(run.report.comparison.tokenDelta.delta, null);
  });

  // (b) `input_tokens: 0` **mit** `usage` — 0 **ist** ein Messwert.
  await withRun({ mode: 'zero-usage' }, (run) => {
    const arm = armOf(run.report, 'A');
    assert.equal(arm.usage.known, true);
    assert.equal(arm.usage.classification, 'COMPLETE');
    assert.equal(arm.usage.requests[0].classification, 'COMPLETE');
    assert.equal(arm.usage.requests[0].guard.inputTokens, 0);
    assert.equal(run.report.comparison.tokenDelta.classification, 'COMPLETE');
    assert.equal(run.report.comparison.tokenDelta.inputTokensA, 0);
  });
});

// ------------------------------------------------------------------ 6/12

test('R39/6: strukturiertes Tool-Calling — tools[] mit input_schema, ein tool_use-Block, ein tool_result im Folge-Request', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal', via: 'api' });
  const [first, second] = run.mock.requests;

  // Der Draht trägt die **Werkzeugkataloge** mit ihrem Schema.
  assert.ok(Array.isArray(first.body.tools));
  const bash = first.body.tools.find((tool) => tool.name === 'bash');
  assert.ok(bash !== undefined, 'the request must offer the bash tool');
  assert.ok(bash.input_schema !== undefined, 'the tool must carry an input_schema');
  assert.equal(bash.input_schema.type, 'object');
  assert.ok(bash.input_schema.properties !== undefined);

  // Der **Assistant-Turn** des Folge-Requests trägt den `tool_use`-Block.
  const assistant = (second.body.messages ?? []).find((message) => message.role === 'assistant');
  assert.ok(assistant !== undefined, 'the follow-up request must carry the assistant turn');
  const toolUse = (assistant.content ?? []).find((block) => block.type === 'tool_use');
  assert.ok(toolUse !== undefined, 'the assistant turn must carry a tool_use block');
  assert.equal(toolUse.name, 'bash');
  assert.equal(toolUse.input.command, 'cat metrics.txt');

  // Der `tool_result`-Block des Folge-Requests trägt das **Ergebnis**.
  const results = toolResultsOf(second.body);
  assert.equal(results.length, 1);
  assert.equal(results[0].id, toolUse.id);
  assert.ok(results[0].text.length > 0);

  // Und der Guard zählt den strukturierten Aufruf in **beiden** Armen.
  assert.ok(armOf(run.report, 'A').toolCalls.assistantToolUseCount >= 1);
  assert.ok(armOf(run.report, 'B').toolCalls.assistantToolUseCount >= 1);
  assert.ok(armOf(run.report, 'A').toolCalls.toolResultCount >= 1);
  assert.ok(armOf(run.report, 'B').toolCalls.toolResultCount >= 1);
});

// ------------------------------------------------------------------ 7/12

test('R39/7: Kompression — Arm B trägt den V1-Rahmen, Arm A die rohen 2026 Byte (benannt: `identical` oder `payload_plus_wall_time_notice`)', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal', via: 'api' });
  const armARequests = run.mock.requests.filter((request) => !request.hasRestoreTool);
  const armBRequests = run.mock.requests.filter((request) => request.hasRestoreTool);
  assert.equal(armARequests.length, 2);
  assert.equal(armBRequests.length, 2);

  // Arm A: **roh**. Der Host hängt an ein bash-Ergebnis seinen eigenen
  // Zeitvermerk, wenn der Befehl ≥ 1000 ms gedauert hat — das ist die
  // **Maschinenlast**, nicht die Nutzlast. Der **benannte** Vergleich
  // entscheidet: `identical` oder `payload_plus_wall_time_notice` sind
  // beide die rohe Nutzlast; `different_*` ist rot.
  const rawText = toolResultsOf(armARequests[1].body)[0].text;
  const comparison = compareToolResultBytes(rawText, fixtureText());
  assert.ok(
    comparison.status === 'identical' || comparison.status === 'payload_plus_wall_time_notice',
    `arm A must serve the raw payload: ${comparison.status} (${comparison.reason})`,
  );
  assert.equal(comparison.payloadBytes, 2026);
  assert.equal(rawText.startsWith('[mco-v1 '), false);
  assert.equal(rawText.includes('[mco-ref:'), false);

  // Arm B: der **V1-Rahmen** mit der Referenz.
  const frameText = toolResultsOf(armBRequests[1].body)[0].text;
  assert.equal(frameText.startsWith('[mco-v1 '), true);
  assert.ok(frameText.includes('[mco-ref:'));
  assert.ok(Buffer.byteLength(frameText, 'utf8') < 2026);

  // Der Report sagt dasselbe — mit dem **benannten** Vergleich.
  const armA = armOf(run.report, 'A');
  const armB = armOf(run.report, 'B');
  assert.equal(armA.toolCalls.frameSeen, false);
  assert.equal(armA.toolCalls.referenceSeen, false);
  assert.equal(armA.toolCalls.toolResultBytes, comparison.bytes);
  assert.equal(armA.payloadComparison.status, comparison.status);
  assert.equal(armA.payloadComparison.bytes, comparison.bytes);
  assert.equal(armA.payloadComparison.payloadBytes, 2026);
  assert.equal(armB.toolCalls.frameSeen, true);
  assert.equal(armB.toolCalls.referenceSeen, true);
  assert.ok(armB.toolCalls.publishedBytes > 0);
  assert.ok(armB.toolCalls.publishedBytes < 2026);
});

// ------------------------------------------------------------------ 8/12

test('R39/8: Restore — der Mock fordert das Restore-Werkzeug an, und das Ergebnis ist byteidentisch zur Fixture', { skip: skipNative }, async () => {
  const run = await sharedRun('restore', { mode: 'restore-text', via: 'api' });
  const armB = armOf(run.report, 'B');
  const entries = await sessionEntriesOf(armB);

  // Der Mock hat das Restore-Werkzeug **angefordert** — mit der Referenz aus
  // dem Rahmen, der im Draht war.
  const call = entries.find((entry) => entry?.type === 'message'
    && entry?.message?.role === 'assistant'
    && (entry.message.content ?? []).some((block) => block?.name === 'mco_restore_original'));
  assert.ok(call !== undefined, 'the model must have asked for the restore tool');
  const block = call.message.content.find((entry2) => entry2.name === 'mco_restore_original');
  const reference = block.arguments.reference;
  assert.match(reference, /^\[mco-ref:[0-9a-f]{64}:[^\]]+\]$/);

  const frameText = toolResultsOf(
    run.mock.requests.filter((request) => request.hasRestoreTool)[1].body,
  )[0].text;
  assert.ok(frameText.includes(reference),
    'the reference must come from the frame that was on the wire');

  // Das **Ergebnis** des Restore: die Fixture — bei **Last** zusätzlich der
  // Zeitvermerk des Hosts. Der **benannte** Vergleich entscheidet:
  // `identical` oder `payload_plus_wall_time_notice` sind beide der
  // vollständige Restore; `different_*` ist rot.
  const result = entries.find((entry) => entry?.type === 'message'
    && entry?.message?.role === 'toolResult'
    && entry?.message?.toolName === 'mco_restore_original');
  assert.ok(result !== undefined, 'the restore tool must have delivered a result');
  const restored = (result.message.content ?? [])
    .map((part) => (typeof part.text === 'string' ? part.text : ''))
    .join('\n');
  const comparison = compareToolResultBytes(restored, fixtureText());
  assert.ok(
    comparison.status === 'identical' || comparison.status === 'payload_plus_wall_time_notice',
    `the restore is not byte-identical: ${comparison.status} (${comparison.reason})`,
  );
  assert.equal(comparison.payloadBytes, 2026);

  // Und der **nächste Request** trug das Ergebnis: er wurde vom Budget
  // verweigert, aber die Bytes waren auf dem Draht. Auch hier gilt der
  // **benannte** Vergleich — die Bytes auf dem Draht tragen unter Last den
  // Zeitvermerk des Hosts.
  const refused = /raw-http-request=(.+)/.exec(armB.stderr ?? '')?.[1]?.trim();
  assert.ok(refused !== undefined, 'the host must have logged the refused request');
  const raw = JSON.parse(await readFile(refused, 'utf8'));
  const wireResults = toolResultsOf(raw.body);
  assert.equal(wireResults.length, 2);
  const wireComparison = compareToolResultBytes(wireResults[1].text, fixtureText());
  assert.ok(
    wireComparison.status === 'identical' || wireComparison.status === 'payload_plus_wall_time_notice',
    `the restored bytes on the wire must be the payload: ${wireComparison.status} (${wireComparison.reason})`,
  );
  assert.equal(wireComparison.payloadBytes, 2026);

  // Der **Report** nennt den benannten Vergleich — auch für den Restore.
  assert.equal(armB.restoreComparison.measured, true);
  assert.ok(
    armB.restoreComparison.payload.status === 'identical'
      || armB.restoreComparison.payload.status === 'payload_plus_wall_time_notice',
    `the report must name the restore comparison: ${armB.restoreComparison.payload.status}`,
  );
  assert.equal(armB.restoreComparison.payload.payloadBytes, 2026);
  // Der **Roundtrip** hat keine Toleranz — und der Store räumt das
  // persistierte Original am Sessionende auf: der Report sagt dann
  // **nicht messbar**, statt eine Gleichheit zu behaupten.
  assert.ok(
    armB.restoreComparison.roundTrip.status === 'identical'
      || armB.restoreComparison.roundTrip.status === 'not_measurable',
    `the round trip must be named: ${armB.restoreComparison.roundTrip.status}`,
  );
  if (armB.restoreComparison.roundTrip.status === 'not_measurable') {
    assert.equal(armB.restoreComparison.roundTrip.persistedBytes, null);
  } else {
    assert.equal(armB.restoreComparison.roundTrip.persistedBytes, 2026);
  }

  // Die **Antwort** nennt beide Ausreißer.
  assert.equal(armB.answer.solved, true);
  assert.ok(armB.answer.text.includes('svc-003'));
  assert.ok(armB.answer.text.includes('svc-017'));
});

// ------------------------------------------------------------------ 9/12

test('R39/9: Isolation — der produktive Store bleibt unberührt, der Beta-Store ist ein eigener, und im Journal steht kein Key', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal', via: 'api' });

  // Der produktive Store: **vorher** und **nachher** derselbe Fingerprint.
  assert.deepEqual(run.productiveAfter, run.productiveBefore,
    'the productive store must not change during the run');
  assert.equal(run.productiveAfter.digest, run.productiveBefore.digest);
  assert.equal(run.productiveAfter.entries, run.productiveBefore.entries);
  assert.equal(run.report.store.productiveUntouched, true);
  assert.equal(run.report.store.productiveHost, run.productive);

  // Der Beta-Store ist **nicht** der produktive Store.
  const armB = armOf(run.report, 'B');
  assert.equal(armB.mco.betaStoreIsProductive, false);
  assert.equal(sameBetaDirectory(run.report.store.betaStore, run.productive), false);
  assert.notEqual(run.report.store.betaStore, run.productive);

  // Und im Journal steht **kein** Key — nur `true`/`false` wird ausgegeben.
  const journalText = await readFile(run.report.journal.file, 'utf8');
  const keyInJournal = journalText.includes(run.placeholder);
  assert.equal(keyInJournal, false);
});

// ----------------------------------------------------------------- 10/12

test('R39/10: Modellidentität — model_change nennt minimax/MiniMax-M3, ohne Fallback', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal', via: 'api' });
  const entries = await sessionEntriesOf(armOf(run.report, 'B'));
  const change = entries.find((entry) => entry?.type === 'model_change');
  assert.ok(change !== undefined, 'the host must record a model_change');
  assert.equal(change.model, 'minimax/MiniMax-M3');
  assert.equal(change.resolvedModelIsFallback, false);

  // Der Report nennt dieselbe Identität — und keinen Fallback.
  assert.equal(R39_ROUTE.model, 'minimax/MiniMax-M3');
  assert.equal(run.report.route.model, 'minimax/MiniMax-M3');
  assert.equal(run.report.route.modelFallback, false);
  assert.equal(run.report.route.identityOk, true);
  for (const id of ['A', 'B']) {
    const arm = armOf(run.report, id);
    assert.equal(arm.identity.ok, true);
    assert.deepEqual(arm.identity.fallbacks, []);
    assert.ok(arm.identity.models.includes('minimax/MiniMax-M3'));
    assert.equal(arm.identity.expected, 'minimax/MiniMax-M3');
  }
});

// ----------------------------------------------------------------- 11/12

test('R39/11: der Implementierungs-Digest ist stabil und deckt genau die R39_CODE-Dateien', async () => {
  // Zwei Aufrufe, **ein** Digest.
  const first = implementationDigest();
  const second = implementationDigest();
  assert.equal(first, second);
  assert.match(first, /^[0-9a-f]{64}$/);

  // Der Satz ist benannt und enthält den Runner und diese Datei.
  assert.ok(R39_CODE.includes('scripts/tk14-r39-minimax-live.mjs'));
  assert.ok(R39_CODE.includes('test/tk14-r39-minimax-live.test.mjs'));
  assert.ok(R39_CODE.includes('scripts/tk14-r39-guard-relay.mjs'));
  assert.ok(R39_CODE.includes('scripts/tk14-r39-release.mjs'));
  assert.ok(R39_CODE.includes('fixtures/tk14-r39-live-extension.ts'));

  // Der Digest **einer** Datei aus `R39_CODE` ist `fileDigest()` — und der
  // Implementierungs-Digest ist **nicht** der Digest einer Einzeldatei.
  const single = 'scripts/tk14-r39-minimax-live.mjs';
  const bytes = await readFile(path.join(REPO, single));
  assert.equal(fileDigest(single), createHash('sha256').update(bytes).digest('hex'));
  assert.notEqual(fileDigest(single), first);

  // Der Digest deckt **genau** die Dateien des Satzes, in der
  // registrierten Reihenfolge: Pfad, Nullbyte, Bytes, Nullbyte.
  const hash = createHash('sha256');
  for (const relative of R39_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    hash.update(await readFile(path.join(REPO, relative)));
    hash.update('\0', 'utf8');
  }
  assert.equal(hash.digest('hex'), first);

  // Eine **eigene** Datei des Satzes wird **nicht** verändert — der
  // Schreibtest liegt außerhalb des Repos. Stattdessen: der Digest ist
  // stabil, und er ändert sich mit dem Satz.
  assert.equal(implementationDigest(), first);
});

// ----------------------------------------------------------------- 12/12

test('R39/12: der Report ist vollständig, ehrlich und trägt kein Geheimnis', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal', via: 'api' });
  const report = run.report;

  // Ein Lauf gegen einen Mock ist **nie** ein `PASS`.
  assert.notEqual(report.verdict, 'PASS');
  assert.equal(report.verdict, 'LIVE_PATH_OFFLINE');
  assert.equal(report.verifiableAsLive, false);
  assert.equal(report.source, 'live-path-offline');

  // `ok`, `checks` und `notMeasured` sind **konsistent**.
  assert.equal(report.ok, true);
  assert.ok(Array.isArray(report.checks) && report.checks.length > 0);
  for (const check of report.checks) {
    assert.equal(typeof check.id, 'string');
    assert.equal(typeof check.ok, 'boolean');
    assert.equal(typeof check.note, 'string');
    assert.equal(check.ok, true, `check failed: ${check.id} — ${check.note}`);
  }
  for (const entry of report.notMeasured) {
    assert.equal(typeof entry.id, 'string');
    assert.equal(typeof entry.note, 'string');
  }
  const checkIds = report.checks.map((check) => check.id);
  for (const entry of report.notMeasured) {
    assert.equal(checkIds.includes(entry.id), false,
      `an id must not be both a check and not measured: ${entry.id}`);
  }

  // Die **Confounds** benennen den Unterschied der Werkzeugkataloge.
  const notes = report.comparison.confounds.notes.join('\n');
  assert.ok(notes.includes('mco_restore_original'), 'the confound must name the extra tool');
  assert.ok(notes.includes('bash'), 'the confound must name the common tool');
  const toolsA = armOf(report, 'A').toolCalls.toolNames;
  const toolsB = armOf(report, 'B').toolCalls.toolNames;
  assert.deepEqual(toolsA, ['bash']);
  assert.ok(toolsB.includes('bash'));
  assert.ok(toolsB.includes('mco_restore_original'));
  assert.notDeepEqual(toolsA, toolsB);
  assert.ok(report.comparison.confounds.restoreToolSchemaBytes > 0);

  // Und **kein Geheimnis** im Bericht: der Platzhalter kommt nicht vor.
  assert.equal(JSON.stringify(report).includes(run.placeholder), false);

  // Die **Routing-Vorprüfung** (Canary) hat den Nachweis erbracht: der Host
  // hat die `models.yml` benutzt, der Request ist also im Guard gelandet
  // und **nicht** beim echten MiniMax.
  assert.equal(report.preflight.performed, true);
  assert.equal(report.preflight.routingProved, true);
  assert.ok(report.preflight.canaryRequests >= 1,
    `the canary must have seen the request: ${report.preflight.canaryRequests}`);
  const route = report.checks.find((entry) => entry.id === 'the-route-was-redirected-to-the-guard');
  assert.ok(route !== undefined, 'the report must carry the routing check');
  assert.equal(route.ok, true, route.note);
});

// ----------------------------------------------------------------- 13/13

test('R39/13: die Freigabe bindet genau eine Credential', async () => {
  // Dieser Test ist **hostfrei**: er prüft eine reine Funktion und startet
  // weder den Host noch einen Lauf. `checkLivePreconditions` öffnet keinen
  // Socket und kennt keinen Provider — es beantwortet Fragen.
  const work = await mkdtemp(path.join(tmpdir(), 'mco-r39-binding-'));
  try {
    // Die Laufzeit: ein **vorhandener** Pfad mit dem Namen `omp.exe`. Der
    // gepinnte Host, wenn er auf dieser Maschine liegt; sonst ein
    // Platzhalter im temporären Verzeichnis. Der Host wird **nicht**
    // gestartet — es geht um die Vorprüfung, nicht um den Lauf.
    let ompExe = OMP;
    if (!existsSync(OMP)) {
      ompExe = path.join(work, 'omp.exe');
      await writeFile(ompExe, 'the pinned omp/18.22.0 copy is not present\n', 'utf8');
    }

    // Die **echte** Freigabe: ein adoptiertes Artefakt mit `e3-human` in
    // einem temporären Verzeichnis. Der Digest ist der SHA-256 eines
    // **frisch erzeugten** Zufallsstrings — kein Rohwert, kein Geheimnis.
    const pinnedDigest = sha256Of(randomBytes(24).toString('base64url'));
    const humanFile = path.join(work, 'human-release-pin.json');
    const adopted = adoptReleasePin({
      tokenSha256: pinnedDigest,
      authority: 'e3-human',
      file: humanFile,
      repo: work,
      ledgerDir: path.join(work, 'ledger'),
    });
    assert.equal(adopted.ok, true, `the adoption failed: ${adopted.code} ${adopted.note}`);
    const human = readReleasePin({ repo: work, file: humanFile });
    assert.equal(human.ok, true);
    assert.equal(human.pin.authority, 'e3-human');
    assert.equal(human.pin.tokenSha256, pinnedDigest);

    // Und ein **Testartefakt** für den Offline-Zweig.
    const testFile = path.join(work, 'test-release-pin.json');
    const testDigest = sha256Of(randomBytes(24).toString('base64url'));
    const adoptedTest = adoptReleasePin({
      tokenSha256: testDigest,
      authority: 'test-authority',
      file: testFile,
      repo: work,
      ledgerDir: path.join(work, 'ledger'),
    });
    assert.equal(adoptedTest.ok, true, `the adoption failed: ${adoptedTest.code}`);
    const test = readReleasePin({ repo: work, file: testFile });
    assert.equal(test.ok, true);
    assert.equal(test.pin.authority, 'test-authority');

    /** @type {object} */
    const base = {
      ompExe,
      acknowledged: true,
      keyPresent: true,
      // Die **gepinnte** Route: ein Live-Lauf darf nur dorthin zeigen.
      upstreamBaseUrl: R39_ROUTE.endpoint,
    };

    // (a) derselbe Digest ⇒ die Bindung schlägt **nicht** an.
    const matching = checkLivePreconditions({
      ...base,
      release: human,
      live: true,
      keyDigest: pinnedDigest,
      pinnedDigest,
    });
    assert.deepEqual(matching.problems, [],
      `the binding must not complain: ${JSON.stringify(matching.problems)}`);
    assert.equal(matching.ok, true);

    // (b) ein **anderer** Key ⇒ genau ein Problem.
    const otherDigest = sha256Of(randomBytes(24).toString('base64url'));
    const mismatched = checkLivePreconditions({
      ...base,
      release: human,
      live: true,
      keyDigest: otherDigest,
      pinnedDigest,
    });
    const mismatch = mismatched.problems
      .filter((problem) => problem.code === R39_LIVE_CODES.RELEASE_KEY_MISMATCH);
    assert.equal(mismatch.length, 1, `expected exactly one problem: ${JSON.stringify(mismatched.problems)}`);
    assert.equal(mismatched.problems.length, 1);
    assert.equal(mismatched.ok, false);

    // Die Note nennt beide Digests **abgekürzt** — nie vollständig.
    const note = mismatch[0].note;
    assert.ok(note.includes(`${pinnedDigest.slice(0, 16)}…`), `the note must name the pin: ${note}`);
    assert.ok(note.includes(`${otherDigest.slice(0, 16)}…`), `the note must name the key: ${note}`);
    assert.equal(note.includes(pinnedDigest), false, 'the note must not carry the full digest');
    assert.equal(note.includes(otherDigest), false, 'the note must not carry the full digest');

    // (c) ein **unbrauchbarer** Digest im Artefakt ⇒ derselbe Code.
    const broken = checkLivePreconditions({
      ...base,
      release: human,
      live: true,
      keyDigest: pinnedDigest,
      pinnedDigest: 'not-a-64-hex-digest',
    });
    const unusable = broken.problems
      .filter((problem) => problem.code === R39_LIVE_CODES.RELEASE_KEY_MISMATCH);
    assert.equal(unusable.length, 1, `expected exactly one problem: ${JSON.stringify(broken.problems)}`);
    assert.equal(broken.problems.length, 1);
    assert.equal(broken.ok, false);
    assert.equal(unusable[0].note.includes(pinnedDigest), false);

    // (d) der **Offline**-Zweig: die Bindung greift **nicht** — ein
    // Testartefakt trägt einen beliebigen Digest.
    const offline = checkLivePreconditions({
      ...base,
      release: test,
      live: false,
      keyDigest: otherDigest,
      pinnedDigest: testDigest,
    });
    assert.deepEqual(offline.problems.filter(
      (problem) => problem.code === R39_LIVE_CODES.RELEASE_KEY_MISMATCH,
    ), [], 'the credential binding must not apply to the offline path');
    assert.equal(offline.ok, true, JSON.stringify(offline.problems));
  } finally {
    await rm(work, { recursive: true, force: true });
  }
});

// ----------------------------------------------------------------- 14/14

test('R39/14: der Zeitvermerk — ein Werkzeugergebnis mit der Fixture plus dem Zeitvermerk meldet `payload_plus_wall_time_notice`, und der Check bleibt grün', { skip: skipNative }, async () => {
  // Der Mock zwingt den Host zu einem `bash`-Ergebnis, das die Fixture
  // **plus** den Zeitvermerk des Hosts trägt — die **Form**, in der der
  // Host ihn anhängt, wenn der Befehl ≥ 1000 ms gedauert hat. Damit ist
  // die Toleranz **ohne** Maschinenlast belegt: der Test hängt an der
  // Last des Rechners **nicht**.
  await withRun({ mode: 'notice', via: 'api' }, (run) => {
    const report = run.report;

    // Der Lauf ist **grün**: der Check hängt nicht an der Byte-Gleichheit.
    assert.equal(report.verdict, 'LIVE_PATH_OFFLINE');
    assert.equal(report.ok, true,
      JSON.stringify(report.checks.filter((entry) => entry.ok !== true)));

    // Das Werkzeugergebnis auf dem Draht trägt die Fixture **plus** den
    // Zeitvermerk.
    const armARequests = run.mock.requests.filter((request) => !request.hasRestoreTool);
    const rawText = toolResultsOf(armARequests[1].body)[0].text;
    assert.equal(rawText, `${fixtureText()}${WALL_TIME_NOTICE}`);

    // Die **Produktfunktion** benennt den Unterschied — sie nennt ihn, sie
    // normalisiert ihn nicht weg.
    const comparison = compareToolResultBytes(rawText, fixtureText());
    assert.equal(comparison.status, 'payload_plus_wall_time_notice');
    assert.equal(comparison.payloadBytes, 2026);
    assert.equal(comparison.bytes, 2026 + WALL_TIME_NOTICE.length);

    // Und der **Report** nennt denselben benannten Status.
    const armA = armOf(report, 'A');
    assert.equal(armA.payloadComparison.status, 'payload_plus_wall_time_notice');
    assert.equal(armA.payloadComparison.bytes, 2026 + WALL_TIME_NOTICE.length);
    assert.equal(armA.payloadComparison.payloadBytes, 2026);

    // Der Check bleibt **grün** — und seine Note nennt den Status.
    const check = report.checks.find((entry) => entry.id === 'arm-a-served-the-raw-bytes');
    assert.ok(check !== undefined, 'the report must carry the raw-bytes check');
    assert.equal(check.ok, true, check.note);
    assert.match(check.note, /payload_plus_wall_time_notice/);
  });
});

// ----------------------------------------------------------------- 15/15

test('R39/15: der Abbruch zwischen den Armen — ein Providerfehler in Arm A beendet den Lauf, Arm B startet nicht', { skip: skipNative }, async () => {
  // Derselbe 429-Mock wie in R39/4: der Upstream verweigert **jeden**
  // Request. Der Providerfehler in Arm A beendet den Lauf — **vor** Arm B.
  await withRun({ mode: '429' }, async (run) => {
    const report = run.report;

    // **Nur Arm A** ist gelaufen: Arm B ist **nicht** gestartet.
    assert.equal(report.arms.length, 1, 'the second arm was not started');
    assert.deepEqual(report.arms.map((arm) => arm.id), ['A']);

    // Der Mock hat **genau einen** Request gesehen — der zweite Arm hat
    // **keinen** erzeugt.
    assert.equal(run.mock.requests.length, 1);

    // Der Arm **A** trägt den Providerfehler — und der Lauf endete danach.
    const armA = armOf(report, 'A');
    assert.equal(armA.upstreamError, true, 'arm A carries the upstream error');
    assert.equal(armA.abortedAfterUpstreamError, true, 'the run ended after arm A');
    assert.equal(armA.requests.forwarded, 1, 'exactly one forward in arm A');
    assert.deepEqual(armA.requests.refusals, [{ n: 1, code: 'MCO_R39_UPSTREAM_ERROR' }]);

    // Der Report **benennt** den Abbruch — er nennt beide Arme.
    assert.equal(report.abortedAfterUpstreamError, true);
    assert.equal(typeof report.abortNote, 'string');
    assert.match(report.abortNote, /arm A/);
    assert.match(report.abortNote, /arm B/);

    // Und das **Journal** nennt ihn ebenso: **ein** `arm-start` (Arm A),
    // **kein** `arm-start` für Arm B, dazu der `arm-aborted`-Eintrag.
    const journalLines = (await readFile(report.journal.file, 'utf8'))
      .split('\n')
      .filter((line) => line.trim().length > 0)
      .map((line) => JSON.parse(line).phase);
    const armStarts = journalLines.filter((entry) => entry.phase === 'arm-start');
    assert.equal(armStarts.length, 1, 'only one arm was started');
    assert.equal(armStarts[0].arm, 'A');
    const aborted = journalLines.find((entry) => entry.phase === 'arm-aborted');
    assert.ok(aborted !== undefined, 'the journal must record the abort');
    assert.equal(aborted.arm, 'A');
    assert.equal(aborted.skippedArm, 'B');

    // Das Urteil: ein Providerfehler ist **kein** Erfolg.
    assert.equal(report.verdict, 'FAIL');
    assert.equal(report.ok, false);
    assert.equal(report.failureCode, 'MCO_R39_LIVE_UPSTREAM_ESCAPED');
  });
});

// ----------------------------------------------------------------- 16/16

test('R39/16: die Routing-Vorprüfung trägt — eine models.yml, die den Guard nicht adressiert, bricht fail-closed ab: NOT_RUN, kein Arm, kein Providerrequest, keine verbrauchte Freigabe', { skip: skipNative }, async () => {
  // Die **Variante**: eine **unerreichbare Loopback-Adresse**. Der Test
  // öffnet einen Server auf `127.0.0.1`, nimmt dessen Port und schließt
  // ihn wieder — danach lauscht dort **niemand**. Die `models.yml` des
  // Kindes zeigt über die Test-Naht auf **diese** Adresse: der Host
  // benutzt die Datei (er versucht es), der Request kommt aber **nie** beim
  // Guard an — der Canary zählt **null** POSTs.
  //
  // **Kein** Traffic kann den Host verlassen: die Adresse zeigt auf
  // `127.0.0.1`, und es gibt dort **keinen** Empfänger.
  const deadPort = await closedLoopbackPort();

  const run = await startRun({
    mode: 'normal',
    via: 'api',
    preflightProviderBaseUrl: `http://127.0.0.1:${deadPort}/anthropic`,
    // Die Frist des Kindes muss **weiter** sein als die Frist, in der
    // der Host seine **eigene** Fehlermeldung schreibt (gemessen: ~50 s).
    preflightMs: 150_000,
  });
  try {
    const report = run.report;

    // (1) Der Abbruch ist **fail-closed**: kein Lauf, kein Arm, kein
    // Vergleich, ein **eindeutiger** Fehlercode.
    assert.equal(report.verdict, 'NOT_RUN');
    assert.equal(report.started, false);
    assert.equal(report.ok, false);
    assert.equal(report.failureCode, 'MCO_R39_LIVE_UPSTREAM_ESCAPED');
    assert.equal(report.failureCode, R39_LIVE_CODES.UPSTREAM_ESCAPED);
    assert.deepEqual(report.arms, []);
    assert.equal(report.comparison, null);
    // Der Ablehnungsgrund ist **genannt** — er ist keine stumme Ablehnung.
    assert.equal(report.problems.length, 1);
    assert.equal(report.problems[0].code, 'MCO_R39_LIVE_UPSTREAM_ESCAPED');
    assert.equal(typeof report.problems[0].note, 'string');
    assert.ok(report.problems[0].note.length > 0);

    // (2) **Kein** Providerrequest: der Mock hat **null** Requests gesehen,
    // und es gab **keinen** Forward — es lief kein Arm, es gab keinen
    // Guard.
    assert.equal(run.mock.requests.length, 0);
    const forwarded = report.arms.reduce((sum, arm) => sum + arm.requests.forwarded, 0);
    assert.equal(forwarded, 0);

    // (3) **Kein** unbemerkter externer Socket: das Kind hat ausschließlich
    // `127.0.0.1` versucht — und **nicht** `api.minimax.io`. Das belegt
    // das **eigene** Gespräch des Kindes (stderr/stdout), nicht die
    // Behauptung des Runners.
    const childOutput = `${report.preflight.childStderr}\n${report.preflight.childStdout}`;
    assert.match(childOutput, /127\.0\.0\.1/,
      `the child must name the address it tried: ${childOutput}`);
    assert.match(childOutput, new RegExp(`127\\.0\\.0\\.1:${deadPort}`),
      `the child must name the dead port: ${childOutput}`);
    assert.match(childOutput, /connection refused/i,
      `the child must name the cause: ${childOutput}`);
    assert.equal(childOutput.includes('api.minimax.io'), false,
      `the child must not have reached the real provider: ${childOutput}`);
    // Und die Adresse, die in der `models.yml` des Kindes stand, ist die
    // **unerreichbare Loopback-Adresse** — nicht der echte Endpunkt.
    assert.equal(report.preflight.childBaseUrl, `http://127.0.0.1:${deadPort}/anthropic`);

    // (4) **Kein** Retry, **kein** Fallback, **keine** Budgetüberschreitung:
    // der Mock sah **null** Requests, es gab keinen Forward, und die
    // Vorprüfung zählt **nicht** gegen das Vierer-Budget — sie ist
    // Loopback und der Canary sah **null** POSTs.
    assert.equal(run.mock.requests.length <= R39_LIVE_BUDGET.providerRequests, true);
    assert.equal(report.budget.providerRequests, R39_LIVE_BUDGET.providerRequests);
    assert.equal(report.preflight.canaryRequests, 0);

    // (5) **Kein** falsches `PASS`.
    assert.notEqual(report.verdict, 'PASS');
    assert.equal(report.ok, false);
    assert.equal(report.verifiableAsLive, false);

    // (6) Die **Freigabe** wurde **nicht** verbraucht: im Verzeichnis des
    // Verbrauchsmarkers liegt **keine** Datei.
    const releaseDir = path.join(run.work, 'releases');
    const spent = existsSync(releaseDir) ? await readdir(releaseDir) : [];
    assert.deepEqual(spent, [], 'the release marker must not have been spent');

    // (7) Der Preflight **belegt** den Fehler.
    assert.equal(report.preflight.performed, true);
    assert.equal(report.preflight.routingProved, false);
    assert.equal(report.preflight.canaryRequests, 0);
    assert.match(report.preflight.note, /the host sent no request to the canary/);
    assert.match(report.preflight.note, /127\.0\.0\.1/);

    // (8) Die Test-Naht ist **nicht** über die Kommandozeile erreichbar:
    // der CLI-Teil des Runners kennt **keine** Option dafür.
    const source = await readFile(RUNNER, 'utf8');
    const cli = source.slice(source.indexOf('if (isMain)'));
    assert.equal(cli.includes('preflightProviderBaseUrl'), false,
      'the seam must not be reachable from the CLI');
  } finally {
    await run.close();
  }

  // (9) Der **positive** Gegenbeleg: der Normalpfad trägt weiterhin. Der
  // Offline-Lauf (Testautorität, Loopback) bleibt grün und meldet
  // `routingProved: true` — der Canary hat den Request gesehen.
  const positive = await sharedRun('normal', { mode: 'normal', via: 'api' });
  assert.equal(positive.report.verdict, 'LIVE_PATH_OFFLINE');
  assert.equal(positive.report.started, true);
  assert.equal(positive.report.preflight.performed, true);
  assert.equal(positive.report.preflight.routingProved, true);
  assert.ok(positive.report.preflight.canaryRequests >= 1,
    `the canary must have seen the request: ${positive.report.preflight.canaryRequests}`);
});

// ----------------------------------------------------------------- 17/17

test('R39/17: der Verwurf der models.yml — der Host fällt auf den eingebauten Provider zurück und erzeugt **keinen** Socket: NOT_RUN, kein Arm, kein Request zum echten Provider, keine verbrauchte Freigabe', { skip: skipNative }, async () => {
  // Die **zweite, fail-sichere Test-Naht**: die `models.yml` des Vorprüfungs-
  // Kindes ist **ungültig** (ein ungültiges `modelOverrides` unter einem
  // **verbotenen** Schlüssel) ⇒ OMP verwirft die **ganze** Datei und fällt
  // auf seinen **eingebauten** `minimax`-Provider zurück, dessen `baseUrl`
  // `https://api.minimax.io` ist.
  //
  // Der Schutz: das Kind kennt **nicht** `MINIMAX_API_KEY` — es kennt nur
  // den **Platzhalter-Namen** `MCO_R39_PLACEHOLDER_KEY`, den die `models.yml`
  // nennt. Der eingebaute Provider hört auf `MINIMAX_API_KEY` ⇒ er findet
  // **keinen** Key ⇒ der Host bricht **vor** dem Socket ab
  // („No API key found for minimax") ⇒ **null** Requests.
  const run = await startRun({
    mode: 'normal',
    via: 'api',
    preflightInvalidModels: true,
  });
  try {
    const report = run.report;

    // (1) Der Abbruch ist **fail-closed**: kein Lauf, kein Arm, kein
    // Vergleich, ein **eindeutiger** Fehlercode.
    assert.equal(report.verdict, 'NOT_RUN');
    assert.equal(report.started, false);
    assert.equal(report.ok, false);
    assert.equal(report.failureCode, 'MCO_R39_LIVE_UPSTREAM_ESCAPED');
    assert.equal(report.failureCode, R39_LIVE_CODES.UPSTREAM_ESCAPED);
    assert.deepEqual(report.arms, []);
    assert.equal(report.comparison, null);
    assert.equal(report.problems.length, 1);
    assert.equal(report.problems[0].code, 'MCO_R39_LIVE_UPSTREAM_ESCAPED');

    // (2) **Kein** Request erreicht den echten Provider: der Mock hat
    // **null** Requests gesehen, und das **eigene** Gespräch des Kindes
    // nennt **nicht** `api.minimax.io` — es nennt den Abbruch **vor** dem
    // Socket.
    assert.equal(run.mock.requests.length, 0);
    const childOutput = `${report.preflight.childStderr}\n${report.preflight.childStdout}`;
    assert.equal(childOutput.includes('api.minimax.io'), false,
      `the child must not have reached the real provider: ${childOutput}`);
    assert.match(childOutput, /No API key found for minimax/i,
      `the child must abort before the socket: ${childOutput}`);
    // Es wurde **keine** Adresse **außer** dem Loopback benannt: der Host
    // hat **gar keinen** Socket geöffnet (er nennt deshalb auch keine
    // ferne Adresse).
    assert.equal(/https?:\/\/(?!127\.0\.0\.1)/i.test(childOutput), false,
      `the child must not name a remote address: ${childOutput}`);
    // Die Adresse, die in der `models.yml` des Kindes stand, ist die
    // **Loopback-Adresse** — der Rückfall auf den eingebauten Provider
    // ist **nicht** in der Datei passiert, sondern beim **Verwurf** der
    // Datei.
    assert.match(report.preflight.childBaseUrl, /^http:\/\/127\.0\.0\.1:\d+\/anthropic$/);

    // (3) Kein Forward, kein Retry, kein Fallback, keine
    // Budgetüberschreitung: es lief kein Arm, der Canary sah **null**
    // POSTs, und das Vierer-Budget ist unberührt.
    const forwarded = report.arms.reduce((sum, arm) => sum + arm.requests.forwarded, 0);
    assert.equal(forwarded, 0);
    assert.equal(run.mock.requests.length <= R39_LIVE_BUDGET.providerRequests, true);
    assert.equal(report.budget.providerRequests, R39_LIVE_BUDGET.providerRequests);
    assert.equal(report.preflight.canaryRequests, 0);
    assert.equal(report.preflight.routingProved, false);

    // (4) Kein falsches `PASS`.
    assert.notEqual(report.verdict, 'PASS');
    assert.equal(report.verifiableAsLive, false);

    // (5) Die **Freigabe** wurde **nicht** verbraucht.
    const releaseDir = path.join(run.work, 'releases');
    const spent = existsSync(releaseDir) ? await readdir(releaseDir) : [];
    assert.deepEqual(spent, [], 'the release marker must not have been spent');

    // (6) Die Naht ist **nicht** über die Kommandozeile erreichbar.
    const source = await readFile(RUNNER, 'utf8');
    const cli = source.slice(source.indexOf('if (isMain)'));
    assert.equal(cli.includes('preflightInvalidModels'), false,
      'the seam must not be reachable from the CLI');
  } finally {
    await run.close();
  }

  // (7) Der **positive** Gegenbeleg: der Normalpfad trägt weiterhin — die
  // Umleitung wird bewiesen (`routingProved: true`), und der **Forward**
  // trägt den **echten** Key: der Guard ersetzt **beide** Auth-Header,
  // bevor der Request den Mock erreicht. Das Kind kennt nur den
  // Platzhalter.
  const positive = await sharedRun('normal', { mode: 'normal', via: 'api' });
  assert.equal(positive.report.verdict, 'LIVE_PATH_OFFLINE');
  assert.equal(positive.report.preflight.routingProved, true);
  assert.ok(positive.report.preflight.canaryRequests >= 1,
    `the canary must have seen the request: ${positive.report.preflight.canaryRequests}`);
  assert.ok(positive.mock.requests.length > 0, 'the mock must have seen the request');
  for (const request of positive.mock.requests) {
    // Der **echte** Key (der des Runners) — nicht der Platzhalter des
    // Kindes.
    assert.equal(request.headers.authorization, `Bearer ${positive.placeholder}`,
      'the forwarded request must carry the real key');
    assert.notEqual(request.headers.authorization, 'Bearer mco-r39-placeholder',
      'the forwarded request must not carry the child placeholder');
    assert.equal(request.headers['x-api-key'], positive.placeholder,
      'the forwarded request must carry the real key in x-api-key too');
    assert.notEqual(request.headers['x-api-key'], 'mco-r39-placeholder',
      'the forwarded request must not carry the child placeholder');
  }
});
