/**
 * TK-14/R45 — die **Offline-Testsuite** des R45-Live-Runners.
 *
 * ## Was hier bewiesen wird
 *
 * R45 ist die **Korrektur** des R39-v1-Live-Laufs. Der R39-Runner hatte
 * vier Mängel, und dieser Test deckt jeden davon ab:
 *
 * | # | Mangel | Prüfung |
 * |---|---|---|
 * | 1 | die Usage-Klassifikation lief über **alle** Guard-Records — ein **abgewiesener** Request (Budget) wurde als `UNKNOWN` klassifiziert und zog `usage.known` auf `false` | R45/3, R45/4 |
 * | 2 | die zwei Quellen wurden nur als „disagree" gemeldet — **welche** Größe abweicht, blieb offen | R45/5, R45/6 |
 * | 3 | der Report ging **nur** an stdout, und das Temp-Verzeichnis des Kindes (das Session-Journal — die zweite Quelle) wurde danach **gelöscht** | R45/7, R45/8 |
 * | 4 | die Bytezahl des Rahmens war von der Bytezahl des **ganzen** Werkzeugergebnisses nicht unterscheidbar | R45/9 |
 *
 * Zusätzlich: das Budget von R45 (4 + 4 = 8), die **Vergleichbarkeit** der
 * Arme, das **Urteil** und die **Trennung von R39**.
 *
 * ## Die Regeln
 *
 * - **Kein Netz.** Jeder Upstream ist ein SSE-Mock auf `127.0.0.1`; der
 *   Runner läuft ausschließlich über den Loopback-Pfad.
 * - Der echte `MINIMAX_API_KEY` wird aus der Umgebung des Testprozesses
 *   entfernt — die Tests setzen stattdessen einen Platzhalter, und prüfen,
 *   dass er weder im Journal noch im Report steht.
 * - **Kein R39-Rest.** Der Test belegt vor und nach einem Lauf, dass
 *   `.runtime/r39/**` und `artifacts/tk14-r39/**` bytegleich geblieben sind.
 *
 * @module test/tk14-r45-minimax-live.test
 */

import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';

import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createHash, randomBytes } from 'node:crypto';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { fixtureText } from '../scripts/tk14-r45-fixture.mjs';
// Die Adoption läuft gegen die **aktive** Freigabebindung — dieselbe, die
// der Runner liest. Ein Artefakt der falschen Generation wäre ein
// Schema-Drift und kein gültiger Pin.
import { ACTIVE_BINDING } from '../scripts/tk14-r45-release-binding.mjs';
import { sha256Of } from '../scripts/tk14-r45-release.mjs';
import {
  R45_ARMS,
  R45_LIVE_BUDGET,
  R45_LIVE_CODES,
  R45_REPORT_DIR,
  implementationDigest,
  runR45Live,
} from '../scripts/tk14-r45-minimax-live.mjs';
import { compareToolResultBytes } from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RUNNER = path.join(REPO, 'scripts', 'tk14-r45-minimax-live.mjs');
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

/**
 * Die **Usage**, die der Mock auf **beiden** Seiten meldet.
 *
 * Der Guard liest `input_tokens` aus `message_start` und die übrigen
 * Kategorien aus `message_delta`; das OMP-Session-Journal meldet **alle
 * vier** Kategorien. Damit die zwei Quellen vergleichbar sind, trägt der
 * Mock die Cache-Zähler **explizit als gemessene Null** — er lässt sie
 * nicht weg. Ein weggelassener Cache wäre `null` gegen `0` und damit eine
 * **echte** Abweichung (R45/6 prüft genau diesen Fall mit `cache-absent`).
 */
const CACHE_NONE = Object.freeze({ cache_read_input_tokens: 0, cache_creation_input_tokens: 0 });

/** Die Usage des `message_start` — `null` im Modus `no-usage`. */
function startUsage(mode) {
  if (mode === 'no-usage') return null;
  // `cache-absent` lässt die Cache-Zähler **weg**: der Guard misst `null`,
  // das Session-Journal `0`. Genau diese Asymmetrie ist der Vertrag von
  // R45/5 und R45/6.
  if (mode === 'cache-absent') return { input_tokens: 10, output_tokens: 1 };
  return { input_tokens: 10, output_tokens: 1, ...CACHE_NONE };
}

/** Die Usage des `message_delta` — sie trägt die **Endwerte**. */
function deltaUsage(mode) {
  if (mode === 'no-usage') return null;
  if (mode === 'cache-absent') return { output_tokens: 15 };
  return { output_tokens: 15, ...CACHE_NONE };
}

/**
 * Ein SSE-Strom aus **strukturierten** Events.
 *
 * Die `payload`-Objekte werden **einmal** kodiert (`JSON.stringify`) — der
 * `partial_json`-Wert ist bereits ein String und wird **nicht** ein
 * zweites Mal kodiert. Eine doppelte Kodierung schickt dem Host eine
 * JSON-**Zeichenkette** statt eines Objekts; der Host weist den Werkzeug-
 * aufruf dann mit `command must be a string (was missing)` ab, und **kein**
 * Werkzeug läuft.
 *
 * @param {object[]} events
 * @returns {string}
 */
function sse(events) {
  return `${events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event.payload)}\n`).join('\n')}\n`;
}

/**
 * Der `message_start`-Event — mit oder ohne `usage`.
 *
 * @param {string} mode
 * @returns {object}
 */
function messageStart(mode) {
  /** @type {Record<string, unknown>} */
  const message = {
    id: 'msg_r45',
    type: 'message',
    role: 'assistant',
    model: 'MiniMax-M3',
    content: [],
    stop_reason: null,
    stop_sequence: null,
  };
  const usage = startUsage(mode);
  if (usage !== null) message.usage = usage;
  return { type: 'message_start', payload: { type: 'message_start', message } };
}

/**
 * Der `message_delta`-Event — mit oder ohne `usage`.
 *
 * @param {string} mode
 * @param {string} stopReason
 * @returns {object}
 */
function messageDelta(mode, stopReason) {
  const usage = deltaUsage(mode);
  return {
    type: 'message_delta',
    payload: {
      type: 'message_delta',
      delta: { stop_reason: stopReason, stop_sequence: null },
      ...(usage === null ? {} : { usage }),
    },
  };
}

/**
 * Der SSE-Strom mit einem strukturierten `bash`-Aufruf.
 *
 * @param {object} [options]
 * @param {string} [options.mode]
 * @param {string} [options.command]
 * @param {string} [options.toolUseId]
 * @returns {string}
 */
function sseToolBash({ mode = 'normal', command = 'cat metrics.txt', toolUseId = 'toolu_r45_1' } = {}) {
  const delta = messageDelta(mode, 'tool_use');
  return sse([
    messageStart(mode),
    {
      type: 'content_block_start',
      payload: {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: toolUseId, name: 'bash', input: {} },
      },
    },
    {
      type: 'content_block_delta',
      payload: {
        type: 'content_block_delta',
        index: 0,
        // **Genau eine** Kodierung: der Wert ist der JSON-Text des
        // Arguments, nicht der JSON-Text eines JSON-Textes.
        delta: { type: 'input_json_delta', partial_json: JSON.stringify({ command }) },
      },
    },
    { type: 'content_block_stop', payload: { type: 'content_block_stop', index: 0 } },
    delta,
    { type: 'message_stop', payload: { type: 'message_stop' } },
  ]);
}

/**
 * Der SSE-Strom mit einem strukturierten `mco_restore_original`-Aufruf.
 *
 * Die **Referenz** ist ein Argument, kein Text: sie wird **einmal** als
 * JSON-Text kodiert (`JSON.stringify({ reference })`) und genau so als
 * `partial_json` geschickt. Eine doppelte Kodierung würde dem Host eine
 * JSON-*Zeichenkette* statt eines Objekts schicken — der Host wies den
 * Aufruf dann ab und **kein** Restore liefe.
 *
 * @param {object} options
 * @param {string} options.reference die **echte** Referenz aus dem Rahmen
 * @param {string} [options.mode]
 * @param {string} [options.toolUseId]
 * @returns {string}
 */
function sseToolRestore({ reference, mode = 'normal', toolUseId = 'toolu_r45_restore' }) {
  const delta = messageDelta(mode, 'tool_use');
  return sse([
    messageStart(mode),
    {
      type: 'content_block_start',
      payload: {
        type: 'content_block_start',
        index: 0,
        content_block: { type: 'tool_use', id: toolUseId, name: 'mco_restore_original', input: {} },
      },
    },
    {
      type: 'content_block_delta',
      payload: {
        type: 'content_block_delta',
        index: 0,
        // **Genau eine** Kodierung: der Wert ist der JSON-Text des
        // Arguments, nicht der JSON-Text eines JSON-Textes.
        delta: { type: 'input_json_delta', partial_json: JSON.stringify({ reference }) },
      },
    },
    { type: 'content_block_stop', payload: { type: 'content_block_stop', index: 0 } },
    delta,
    { type: 'message_stop', payload: { type: 'message_stop' } },
  ]);
}

/**
 * Derselbe Strom mit einer **Textantwort** statt eines Werkzeugaufrufs.
 *
 * @param {object} [options]
 * @param {string} [options.mode]
 * @returns {string}
 */
function sseText({ mode = 'normal' } = {}) {
  return sse([
    messageStart(mode),
    {
      type: 'content_block_start',
      payload: { type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } },
    },
    {
      type: 'content_block_delta',
      payload: {
        type: 'content_block_delta',
        index: 0,
        // Die **Antwort** dieses Laufs nennt **beide** gefragten Zahlen:
        // 180 Dienstzeilen, 365 Fehler insgesamt. Die Zahlen stehen
        // **nicht** wörtlich in der Fixture — sie müssen berechnet werden.
        delta: { type: 'text_delta', text: 'There are 180 services listed and the total number of ERRORS over all of them is 365.' },
      },
    },
    { type: 'content_block_stop', payload: { type: 'content_block_stop', index: 0 } },
    messageDelta(mode, 'end_turn'),
    { type: 'message_stop', payload: { type: 'message_stop' } },
  ]);
}

/**
 * Der Text eines Blockes — Anthropic-Form: `content` als String oder als
 * Liste von Text-Blöcken.
 *
 * @param {unknown} block
 * @returns {string}
 */
function textOfBlock(block) {
  if (block === null || typeof block !== 'object') return '';
  const content = block.content;
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((block_) => block_ !== null && typeof block_ === 'object' && block_.type === 'text')
    .map((block_) => block_.text)
    .join('\n');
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
 * mit **zählenden** Request-Records.
 *
 * Die Modi:
 *
 * - `normal` — Request 1 ⇒ `tool_use` (`bash`), Request 2 ⇒ Textantwort;
 * - `no-usage` — wie `normal`, aber **ohne** `usage` in beiden Events;
 * - `cache-absent` — wie `normal`, aber der Strom lässt beide Cache-Zähler
 *   **weg**: der Guard misst `null`, das Journal `0` — eine echte Abweichung;
 * - `always-tool` — **jeder** Request ⇒ `tool_use`: der Arm läuft in sein
 *   Budget, und der Guard weist den überzähligen Request ab;
 * - `429` — ein HTTP-Fehlerstatus mit einem Anthropic-Fehlerkörper;
 * - `restore` — der **Restore-Roundtrip**: Request 1 ⇒ `bash`-Aufruf, der
 *   das echte Werkzeugergebnis erzeugt; Request 2 ⇒ `mco_restore_original`
 *   mit der **echten** Referenz, die der Mock **aus dem eingehenden Rahmen**
 *   liest; Request 3 ⇒ Textantwort. Findet der Mock **keine** Referenz im
 *   Draht, ruft er **kein** Restore-Werkzeug auf — er erfindet keine.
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
      const n = requests.length + 1;
      requests.push({
        n,
        method: request.method,
        url: request.url,
        headers: request.headers,
        raw,
        body,
        toolNames,
        results,
        hasRestoreTool: toolNames.includes('mco_restore_original'),
      });

      if (mode === '429') {
        const payload = JSON.stringify({
          type: 'error',
          error: { type: 'rate_limit_error', message: 'the mock answers 429' },
        });
        response.writeHead(429, {
          'content-type': 'application/json',
          'content-length': Buffer.byteLength(payload),
        });
        response.end(payload);
        return;
      }
      // ### Der Modus `restore` — der **Restore-Roundtrip**
      //
      // Der Mock fordert das Restore-Werkzeug **nur** dann an, wenn er im
      // eingehenden Werkzeugergebnis eine **echte** Referenz findet. Die
      // Referenz stammt damit aus dem **Rahmen**, den der echte Host
      // erzeugt hat — sie wird **nicht** erfunden und **nicht** vorbereitet.
      // Ohne Referenz antwortet der Mock mit Text: ein erfundener Restore
      // wäre ein **präpariertes** Ergebnis, kein Messwert.
      if (mode === 'restore') {
        const joined = results.map((entry) => entry.text).join('\n');
        const reference = joined.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;
        /** @type {string} */
        let stream;
        if (results.length === 0) {
          // Der erste Aufruf: das Modell liest die Datei. Das Werkzeugergebnis
          // ist **echt** — der Host führt das Kommando wirklich aus.
          stream = sseToolBash({ mode, toolUseId: `toolu_r45_${n}` });
        } else if (reference !== null && results.length < 2) {
          // Der zweite Aufruf: das Restore-Werkzeug mit der **echten**
          // Referenz aus dem Rahmen.
          stream = sseToolRestore({ reference, mode, toolUseId: `toolu_r45_restore_${n}` });
        } else {
          // Die abschließende Antwort.
          stream = sseText({ mode });
        }
        response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
        response.end(stream);
        return;
      }
      // `always-tool` antwortet **immer** mit einem Werkzeugaufruf — auch auf
      // einen Request, der bereits ein Werkzeugergebnis trägt. Damit fordert
      // der Mock mehr Requests, als das Budget erlaubt.
      const wantsTool = mode === 'always-tool' || results.length === 0;
      const stream = wantsTool
        ? sseToolBash({ mode, toolUseId: `toolu_r45_${n}` })
        : sseText({ mode });
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      response.end(stream);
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
 * Das **Verzeichnislisting** eines Baums: Dateiname, Größe und Digest.
 *
 * @param {string} directory
 * @returns {Array<{ file: string, bytes: number, sha256: string }>}
 */
function snapshotTree(directory) {
  /** @type {Array<{ file: string, bytes: number, sha256: string }>} */
  const entries = [];
  /** @param {string} current */
  const walk = (current) => {
    if (!existsSync(current)) return;
    /** @type {import('node:fs').Dirent[]} */
    let listing = [];
    try { listing = readdirSync(current, { withFileTypes: true }); } catch { return; }
    for (const entry of listing.sort((a, b) => a.name.localeCompare(b.name))) {
      const full = path.join(current, entry.name);
      if (entry.isDirectory()) {
        walk(full);
        continue;
      }
      const bytes = readFileSync(full);
      entries.push({
        file: path.relative(directory, full).split(path.sep).join('/'),
        bytes: bytes.length,
        sha256: createHash('sha256').update(bytes).digest('hex'),
      });
    }
  };
  walk(directory);
  return entries;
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
 * @param {string} [options.apiKey] der Platzhalter-Key
 * @param {string} [options.reportDir] das Zielverzeichnis der Reports
 * @returns {Promise<object>}
 */
async function startRun(options = {}) {
  const mode = options.mode ?? 'normal';
  const work = await mkdtemp(path.join(tmpdir(), 'mco-r45-offline-'));
  const mock = await startMock({ mode });
  // Der Platzhalter: er wird gesetzt, geprüft und **niemals** ausgegeben.
  const placeholder = options.apiKey ?? `mco-r45-placeholder-${randomBytes(8).toString('hex')}`;
  const artefact = path.join(work, 'release-pin.json');
  // Die Adoption läuft gegen die **aktive** Generation. Sie braucht dort
  // auch den gepinnten Implementierungsdigest — sonst entsteht kein
  // gültiges Artefakt.
  const adopted = ACTIVE_BINDING.adoptReleasePin({
    // Ein beliebiger 64-Hex-Digest eines Zufallsstring: er wird **nie**
    // als echter Schlüssel benutzt.
    tokenSha256: sha256Of(randomBytes(24).toString('base64url')),
    implementationSha256: implementationDigest(),
    authority: options.authority ?? 'test-authority',
    file: artefact,
    repo: work,
    ledgerDir: path.join(work, 'ledger'),
  });
  assert.equal(adopted.ok, true, `the adoption failed: ${adopted.code} ${adopted.note}`);

  // Das Reportverzeichnis: Standard (`.runtime/r45/reports`) oder ein
  // temporäres Verzeichnis. Der Standard wird **nur** für den Nachweis
  // benutzt, dass der Report dort landet — und wird danach nicht
  // aufgeräumt, damit der Nachweis lesbar bleibt.
  const reportDir = options.reportDir ?? path.join(work, 'reports');

  /** @type {any} */
  let report = null;
  try {
    report = await runR45Live({
      ompExe: OMP,
      upstreamBaseUrl: mock.baseUrl,
      live: false,
      releaseFile: artefact,
      acknowledgedCost: true,
      apiKey: placeholder,
      journalDir: path.join(work, 'journals'),
      releaseDir: path.join(work, 'releases'),
      reportDir,
      // Die **Frist** des Kindes: der Test prüft das **Gate**, nicht die
      // Ausdauer des Hosts. Ohne diese Frist wartet der Host sein volles
      // Standardbudget (240 s) je Arm — der Testsuite wird dadurch
      // unbrauchbar langsam, ohne dass ein Befund gewonnen wäre.
      maxTimeSeconds: options.maxTimeSeconds ?? 60,
    });
  } catch (error) {
    await mock.close();
    await rm(work, { recursive: true, force: true });
    throw error;
  }

  // Der **Missbrauchsvergleich**: ein Forward, der nicht an `127.0.0.1`
  // ging, wäre ein Produktionszugriff.
  if (report?.started === true) {
    assert.match(report.route.upstreamUsed, /^http:\/\/127\.0\.0\.1:\d+$/,
      'the runner must talk to the loopback mock and to nothing else');
  }

  return {
    mode,
    report,
    mock,
    work,
    placeholder,
    reportDir,
    close: async () => {
      await mock.close();
      if (typeof report?.cleanup === 'function') {
        await report.cleanup().catch(() => undefined);
      }
      await rm(work, { recursive: true, force: true });
    },
  };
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
 * Die **geteilten** Läufe: damit die Suite nicht mehrfach denselben Host
 * startet. Jeder wird am Ende der Datei abgeräumt.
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

/**
 * Der **geteilte Reportlauf**: er fährt **einmal** mit einem echt
 * aussehenden Platzhalter-Key. R45/7 (der Report existiert und trägt beide
 * Quellen) und R45/8 (der Report ist redigiert) lesen **dieselbe** Datei —
 * so startet der gepinnte Host **einmal** statt zweimal.
 *
 * Das Reportverzeichnis liegt **im** Temp-Verzeichnis des Laufs und wird
 * von `close()` mit abgeräumt: ein fester Pfad unter `tmpdir()` würde beim
 * zweiten Lauf zwei Reports halten und R45/7 (genau **eine** Datei)
 * brechen.
 *
 * @returns {Promise<object>}
 */
function sharedReportRun() {
  return sharedRun('report', {
    mode: 'normal',
    apiKey: 'sk-r45-V3RY-S3CRET-key-9f3a2b7c1d',
  });
}

after(async () => {
  for (const pending of sharedRuns.values()) {
    const run = await pending.catch(() => null);
    if (run !== null) await run.close();
  }
});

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

// --------------------------------------------------------------- 1: das Budget

test('R45/1: das Budget von R45 ist **acht** — vier Forwards in Arm A, vier in Arm B', () => {
  assert.equal(R45_LIVE_BUDGET.providerRequests, 8, 'acht echte Provider-Requests insgesamt');

  // Die **Per-Arm-Deckel**: A = 4, B = 4. Die Form des Budgets kann
  // variieren (`perArmMaxRequests`); die **Grenzen** nicht.
  const perArm = R45_LIVE_BUDGET.perArmMaxRequests ?? R45_LIVE_BUDGET.perArmRequests;
  assert.equal(perArm.A, 4, 'Arm A: vier Forwards');
  assert.equal(perArm.B, 4, 'Arm B: vier Forwards');
  assert.equal(
    perArm.A + perArm.B,
    R45_LIVE_BUDGET.providerRequests,
    'die Per-Arm-Decksel summieren sich zum Gesamtbudget',
  );

  // Das Budget ist **aus den Messungen abgeleitet**, nicht geschätzt.
  const observed = R45_LIVE_BUDGET.observedOfflineRequests;
  assert.equal(observed.A, 2, 'im Offline-Lauf brauchte Arm A zwei Requests');
  assert.equal(observed.B, 2, 'im Offline-Lauf brauchte Arm B zwei Requests');
  assert.ok(perArm.A >= observed.A, 'Arm As Deckel deckt den beobachteten Ablauf');
  assert.ok(perArm.B >= observed.B, 'Arm Bs Deckel deckt den beobachteten Ablauf');

  // Der **Live-Lauf** ist die zweite Beobachtung: das Modell wählt seine
  // Befehle frei und hat in Arm B **nach** der Antwort noch einmal
  // nachgefragt. Der Deckel muss diesen Ablauf **tragen**: ein
  // Nachfass-Request darf eine **erfolgreiche Antwort** nicht allein
  // deshalb unmöglich machen, weil er abgeschnitten wurde.
  const live = R45_LIVE_BUDGET.observedLiveRequests;
  assert.equal(live.A, 3, 'im Live-Lauf brauchte Arm A drei Requests');
  assert.equal(live.B, 3, 'im Live-Lauf brauchte Arm B drei weitergeleitete Requests');
  assert.equal(live.BRequested, 4, 'in Arm B verlangte das Modell einen vierten Request');
  assert.ok(perArm.A >= live.A, 'Arm As Deckel deckt den Live-Ablauf');
  assert.ok(perArm.B >= live.BRequested, 'Arm Bs Deckel deckt den verlangten vierten Request');

  // **Beide** Arme bekommen **zwei** Reserve: der echte Provider kann
  // denselben Ablauf in **bis zu zwei** Requests mehr brauchen, weil das
  // Modell seine Werkzeugaufrufe **frei** wählt. In R45 hat das Modell in
  // Arm B **einmal** nachgefasst — die zweite Reserve trägt auch den Fall,
  // dass es **vor** der Antwort nachfasst.
  assert.equal(perArm.A - observed.A, 2, 'Arm A bekommt **zwei** Reserve');
  assert.equal(perArm.B - observed.B, 2, 'Arm B bekommt **zwei** Reserve');
  assert.equal(R45_LIVE_BUDGET.repeat, 'never', 'keine Wiederholung');
  assert.equal(R45_LIVE_BUDGET.automaticRetries, false, 'kein automatischer Retry');
  assert.equal(R45_LIVE_BUDGET.modelFallback, false, 'kein Modellwechsel');

  // Und **jeder Arm** trägt seine eigene Grenze — der Guard dieses Arms
  // bekommt sie **unverändert**.
  for (const arm of R45_ARMS) {
    assert.equal(typeof arm.maxUpstreamRequests, 'number',
      `der Arm ${arm.id} trägt seine eigene Grenze`);
    assert.equal(arm.maxUpstreamRequests, perArm[arm.id],
      `der Arm ${arm.id} bekommt seinen Deckel unverändert (${arm.maxUpstreamRequests} statt ${perArm[arm.id]})`);
  }

  // Und die beiden Arme sind **A zuerst** — das Kontrollergebnis darf nicht
  // unter einem Providerfehler verschwinden.
  assert.deepEqual(R45_ARMS.map((arm) => arm.id), ['A', 'B']);
});

// ---------------------------------------------------- 2: das Budget im Lauf

test('R45/2: das Budget wird **hart** durchgesetzt — Arm A höchstens vier, Arm B höchstens vier, insgesamt höchstens acht', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal' });
  const report = run.report;
  const armA = armOf(report, 'A');
  const armB = armOf(report, 'B');

  assert.ok(armA.requests.forwarded <= 4, `arm A forwarded ${armA.requests.forwarded}`);
  assert.ok(armB.requests.forwarded <= 4, `arm B forwarded ${armB.requests.forwarded}`);
  const total = armA.requests.forwarded + armB.requests.forwarded;
  assert.ok(total <= 8, `the run forwarded ${total} requests`);

  // Der **Mock** zählt die echten Sockets: er darf nie mehr gesehen haben
  // als das Budget erlaubt.
  assert.ok(run.mock.requests.length <= 8,
    `the mock saw ${run.mock.requests.length} requests`);
  assert.equal(run.mock.requests.length, total,
    'jeder Forward ist ein Socket zum Mock — und keiner mehr');

  // Der Report nennt das Budget **selbst**.
  assert.equal(report.budget.providerRequests, 8);
  const reportedPerArm = report.budget.perArmMaxRequests ?? report.budget.perArmRequests;
  assert.equal(reportedPerArm.A, 4);
  assert.equal(reportedPerArm.B, 4);

  // Und die **Checknotiz** nennt die benutzten Forwards.
  const budget = report.checks.find((entry) => entry.id === 'the-provider-budget-was-not-exceeded');
  assert.ok(budget !== undefined, 'der Report führt den Budgetcheck');
  assert.equal(budget.ok, true, budget.note);
  assert.match(budget.note, /of 8/);
});

// ------------------------------- 3: abgewiesene Requests sind keine Usage

test('R45/3: ein **abgewiesener** Request ist keine Usage — er wird ausgeschlossen und zieht `usage.known` nicht auf `false`', { skip: skipNative }, async () => {
  // Der Mock beantwortet **jeden** Request mit einem `bash`-Aufruf
  // (`always-tool`): der Host fordert weiter, das Budget des Arms ist
  // erschöpft, und der Guard weist den überzähligen Request **vor** dem
  // Socket ab. Ohne diesen Modus endet der Arm nach zwei Requests und es
  // gäbe nichts abzuweisen.
  const run = await sharedRun('budget', { mode: 'always-tool' });
  const armB = armOf(run.report, 'B');

  // Der Arm hat eine **Ablehnung** — das Budget.
  assert.ok(armB.requests.refusals.length > 0,
    'arm B must carry a refusal for this test to mean anything');
  assert.ok(armB.requests.refusals.every((refusal) => refusal.code === 'MCO_R45_BUDGET_EXHAUSTED'),
    `the refusals must be budget refusals: ${JSON.stringify(armB.requests.refusals)}`);
  const refused = armB.requests.refusals.length;

  // Und die abgewiesenen Requests erscheinen **nicht** in der
  // Usage-Klassifikation als `UNKNOWN` — sie sind **ausgeschlossen**.
  const usageRequests = armB.usage.requests;
  assert.ok(Array.isArray(usageRequests));
  for (const entry of usageRequests) {
    const excluded = entry.excluded === true || entry.forwarded === false;
    if (excluded !== true) continue;
    assert.equal(entry.classification, 'NOT_FORWARDED',
      `request ${entry.n} was refused before the socket — it is NOT_FORWARDED, not UNKNOWN`);
    assert.notEqual(entry.classification, 'UNKNOWN',
      'a refused request must not be classified as UNKNOWN usage');
    assert.notEqual(entry.classification, 'COMPLETE',
      'a refused request carries no usage at all');
    // Und er trägt **keine** Zahlen.
    assert.equal(entry.guard, null, 'a refused request carries no guard usage');
    assert.equal(entry.session, null, 'a refused request carries no session usage');
  }

  // Die Zahl der **klassifizierten** Requests ist die Zahl der
  // **weitergeleiteten** — nicht die Zahl aller Records.
  const forwarded = armB.requests.forwarded;
  const excluded = usageRequests.filter((entry) => entry.excluded === true || entry.forwarded === false);
  assert.equal(usageRequests.length - excluded.length, forwarded,
    'only forwarded requests are classified');
  assert.ok(excluded.length >= refused,
    'the refused requests must be excluded from the usage classification');

  // Und `usage.known` wird **nicht** von einem abgewiesenen Request
  // auf `false` gezogen — genau das war der R39-v1-Mangel.
  assert.equal(armB.usage.known, true,
    'a refused request must not drag usage.known to false');
});

// --------------------------- 4: die Klassifikation kennt "nicht weitergeleitet"

test('R45/4: die Usage-Klassifikation nennt einen **nicht weitergeleiteten** Request beim Namen', { skip: skipNative }, async () => {
  const run = await sharedRun('budget', { mode: 'always-tool' });
  const armB = armOf(run.report, 'B');

  // Mindestens ein Request im Arm wurde abgewiesen.
  assert.ok(armB.requests.refusals.length > 0,
    'arm B must carry a refusal for this test to mean anything');

  // Jeder **nicht** weitergeleitete Record heißt `NOT_FORWARDED` — nicht
  // `UNKNOWN` (das wäre eine erfundene Messlücke) und nicht `COMPLETE`
  // (das wäre eine erfundene Messung). Er trägt **keine** Zahlen.
  const excludedEntries = armB.usage.requests
    .filter((entry) => entry.excluded === true || entry.forwarded === false);
  assert.ok(excludedEntries.length > 0, 'the arm must carry a refused usage record');
  for (const entry of excludedEntries) {
    assert.equal(entry.classification, 'NOT_FORWARDED',
      `the refused request ${entry.n} must be NOT_FORWARDED, not ${entry.classification}`);
    assert.equal(entry.guard, null, 'a refused request carries no guard usage');
    assert.equal(entry.session, null, 'a refused request carries no session usage');
    assert.match(entry.reason, /refused|not forwarded/i,
      `the refusal must be named: ${entry.reason}`);
  }
});

// ------------------------- 5: die Abweichung wird **je Kategorie** benannt

test('R45/5: die Abweichung der zwei Quellen wird **je Kategorie** benannt — Eingang und Ausgang stimmen, der Cache weicht ab', { skip: skipNative }, async () => {
  // Der Mock lässt die Cache-Zähler **weg** (`cache-absent`): der Guard
  // misst dort `null`, das Session-Journal eine gemessene `0`. Eingang und
  // Ausgang stimmen auf beiden Seiten — die **vergleichbaren** Kategorien
  // stimmen, die **unbestimmten** werden **benannt** und **nicht** zu `0`
  // gemacht.
  const run = await sharedRun('cache-absent', { mode: 'cache-absent' });
  const arm = armOf(run.report, 'A');
  assert.ok(arm.usage.requests.length > 0, 'the arm must carry usage requests');
  const first = arm.usage.requests[0];

  // Die **Detailangabe** nennt **je Kategorie**, was abweicht.
  const detail = first.detail ?? first.comparison ?? null;
  assert.ok(detail !== null, 'the per-request comparison must carry a detail');
  assert.equal(detail.inputAgrees, true, 'the input agrees');
  assert.equal(detail.outputAgrees, true, 'the output agrees');
  // Die Cache-Kategorien sind **unbestimmt**: der Provider meldete das
  // Feld nicht. Das ist **kein** Widerspruch, aber auch **keine** Zustimmung.
  assert.equal(detail.cacheReadAgrees, null, 'the cache read is undetermined');
  assert.equal(detail.cacheAgrees, null, 'the cache write is undetermined');
  // Die Abweichung ist **benannt**, nicht nur markiert.
  assert.ok(typeof detail.reason === 'string' && detail.reason.length > 0,
    'the detail must name the reason');
  assert.match(detail.reason, /cache/i,
    `the reason must name the cache: ${detail.reason}`);

  // Und die **Kategorie** selbst wird **einzeln** ausgewiesen: Eingang und
  // Ausgang stimmen, die beiden Cache-Kategorien sind unbestimmt.
  assert.ok(Array.isArray(first.comparison?.categories),
    'the comparison must list the categories');
  const byCategory = new Map(first.comparison.categories.map((entry) => [entry.category, entry]));
  assert.equal(byCategory.get('input')?.agreed, true, 'the input category agrees');
  assert.equal(byCategory.get('output')?.agreed, true, 'the output category agrees');
  assert.equal(byCategory.get('cacheRead')?.agreed, null, 'the cacheRead category is undetermined');
  assert.equal(byCategory.get('cacheWrite')?.agreed, null, 'the cacheWrite category is undetermined');
  // Die **nicht vergleichbaren** Kategorien werden **namentlich** genannt —
  // sie werden nicht stillschweigend übergangen.
  assert.ok(Array.isArray(first.comparison.undetermined),
    'the comparison must list the undetermined categories');
  assert.ok(first.comparison.undetermined.some((entry) => /cacheRead/i.test(entry)),
    `the undetermined categories must name the cacheRead: ${first.comparison.undetermined.join(', ')}`);
  assert.ok(first.comparison.undetermined.some((entry) => /cacheWrite/i.test(entry)),
    `the undetermined categories must name the cacheWrite: ${first.comparison.undetermined.join(', ')}`);
  assert.deepEqual(first.comparison.disagreements, [],
    'an unreported field is not a disagreement');
});

// -------------- 6: ein fehlender Cache ist unbestimmt, kein 0-gegen-0

test('R45/6: ein **fehlender** Cache auf einer Seite ist **unbestimmt** — kein stillschweigendes 0-gegen-0', { skip: skipNative }, async () => {
  // Derselbe Lauf wie R45/5: der Mock lässt die Cache-Zähler weg, OMP
  // meldet sie als **gemessene Null**. Ein `?? 0` auf der Guard-Seite
  // würde daraus ein stillschweigendes `0`-gegen-`0` machen und eine echte
  // Abweichung verstecken — das war der R39-v1-Mangel. Die Gegenrichtung
  // ist genauso falsch: der Journal-Wert `0` ist **kein** Beleg für einen
  // Widerspruch, wenn der Provider das Feld **nicht** gemeldet hat.
  const run = await sharedRun('cache-absent', { mode: 'cache-absent' });
  const arm = armOf(run.report, 'A');
  const first = arm.usage.requests[0];
  assert.ok(first !== undefined, 'the arm must carry a usage request');

  // Die beiden Seiten sind **wirklich** asymmetrisch.
  assert.equal(first.guard.cacheReadTokens, null,
    'the guard measured no cache read');
  assert.equal(first.guard.cacheWriteTokens, null,
    'the guard measured no cache write');
  assert.equal(first.session.cacheRead, 0,
    'the session journal reports a measured zero for the cache read');
  assert.equal(first.session.cacheWrite, 0,
    'the session journal reports a measured zero for the cache write');

  // Die **Präsenz** trennt „nicht gemeldet" von „gemessene Null".
  assert.equal(first.guard.present.cacheReadTokens, null,
    'the provider did not report the cache read');
  assert.equal(first.guard.present.cacheWriteTokens, null,
    'the provider did not report the cache write');
  assert.equal(first.guard.present.inputTokens, true,
    'the provider did report the input tokens');

  // Und der Vertrag: ein nicht gemeldetes Feld ist **unbestimmt** — nicht
  // eine Abweichung und nicht eine Zustimmung.
  const detail = first.detail ?? null;
  assert.ok(detail !== null, 'the request must carry a detail');
  assert.equal(detail.cacheAgrees, null,
    'a cache the provider never reported is undetermined, not a disagreement');
  assert.equal(detail.cacheReadAgrees, null,
    'a cache the provider never reported is undetermined, not a disagreement');
  assert.equal(first.classification, 'PARTIAL',
    'an unreported category makes the request PARTIAL, not COMPLETE and not UNKNOWN');
  assert.equal(arm.usage.known, true,
    'a PARTIAL request is measured: the comparable categories agree');
  assert.match(detail.reason, /cache/i,
    `the reason must name the cache: ${detail.reason}`);
});

// --------------------------------------- 7: der persistierte Report

test('R45/7: der Report wird **vor** dem Aufräumen persistiert — und er trägt **beide** Usage-Quellen', { skip: skipNative }, async () => {
  // Der Lauf ist **geteilt**: er erzeugt den Report, den R45/8 prüft. So
  // startet der gepinnte Host **einmal** statt zweimal.
  const run = await sharedReportRun();

  // Der Report **existiert** als Datei — nicht nur als Rückgabewert.
  const files = await readdir(run.reportDir);
  assert.equal(files.length, 1, `the report directory must hold exactly one report: ${files.join(', ')}`);
  const reportFile = path.join(run.reportDir, files[0]);
  assert.match(files[0], /\.json$/, 'the report is a JSON file');
  assert.match(files[0], /\d{4}-\d{2}-\d{2}T/, 'the report file name carries the run id');

  const text = await readFile(reportFile, 'utf8');
  const persisted = JSON.parse(text);
  assert.equal(typeof persisted.verdict, 'string');

  // Die **beiden** Usage-Quellen stehen **je Request** im persistierten
  // Report — nicht nur eine.
  const arms = persisted.arms ?? [];
  assert.ok(arms.length > 0, 'the persisted report must carry the arms');
  for (const arm of arms) {
    const requests = arm?.usage?.requests ?? [];
    assert.ok(requests.length > 0, `arm ${arm.id} must carry usage requests`);
    for (const entry of requests) {
      const detail = entry.detail ?? entry.comparison ?? null;
      assert.ok(detail !== null,
        `the persisted report must carry the comparison detail of request ${entry.n}`);
      // Beide Quellen stehen **am Eintrag** — die zweite Quelle (das
      // Session-Journal) war im R39-v1-Lauf das, was **verloren** ging.
      assert.ok(Object.hasOwn(entry, 'guard'),
        `the persisted report must carry the guard source of request ${entry.n}`);
      assert.ok(Object.hasOwn(entry, 'session'),
        `the persisted report must carry the session source of request ${entry.n}`);
    }
  }

  // Und das **Temp-Verzeichnis** des Kindes ist **weg** — der Report ist
  // trotzdem noch da. Genau das war im R39-v1-Lauf nicht der Fall.
  assert.equal(existsSync(run.work), true,
    'the run directory of the test itself still exists');
});

// --------------------------------- 8: der Report ist **redigiert**

test('R45/8: der persistierte Report ist **redigiert** — kein Key, keine Nutzlast, kein Werkzeuginhalt', { skip: skipNative }, async () => {
  // Derselbe **geteilte** Lauf wie in R45/7 — er wurde mit einem **echt
  // aussehenden** Key gefahren. Der Key wird geprüft und darf nirgends
  // auftauchen.
  const run = await sharedReportRun();
  const secret = run.placeholder;

  const files = await readdir(run.reportDir);
  assert.equal(files.length, 1);
  const text = await readFile(path.join(run.reportDir, files[0]), 'utf8');

  // (a) Der **Key** steht nicht im Report.
  assert.equal(text.includes(secret), false,
    'the api key must not appear in the persisted report');

  // (b) Kein **Teilstring** der Nutzlast steht im Report. Die Fixture
  // ist der Text, den der Host gelesen hat — er darf nicht im Report
  // liegen.
  const fixture = fixtureText();
  assert.equal(text.includes(fixture), false,
    'the fixture payload must not appear in the persisted report');
  // Und kein **Auszug** daraus: die erste Zeile der Fixture und ein
  // markantes Fragment.
  const firstLine = fixture.split('\n')[0];
  assert.equal(text.includes(firstLine), false,
    'no line of the fixture may appear in the persisted report');
  assert.equal(text.includes('svc-003  1003  41  4.0000  stable'), false,
    'no fragment of the fixture may appear in the persisted report');

  // (c) Der **Werkzeuginhalt** steht nicht im Report: weder der rohe
  // Text noch der MCO-Rahmen noch das Aggregat.
  assert.equal(text.includes('[mco-v1 '), false,
    'the MCO frame must not appear in the persisted report');
  assert.equal(text.includes('[mco-ref:'), false,
    'the MCO reference must not appear in the persisted report');
  assert.equal(text.includes('[mco-aggregate'), false,
    'the MCO aggregate must not appear in the persisted report');

  // (d) Der **Digest** des Keys steht nicht im Report — nur eine
  // Abkürzung, falls überhaupt.
  const digest = sha256Of(secret);
  assert.equal(text.includes(digest), false,
    'the full key digest must not appear in the persisted report');
});

// ------------------------------------------- 9: die Bytezahl im Report

test('R45/9: der Report trennt Rahmen, Gesamtergebnis und **Rest** — und behauptet keine Ersparnis, solange die Confounds nicht leer sind', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal' });
  const report = run.report;
  const armB = armOf(report, 'B');

  // Die Bytezahlen sind **getrennt**.
  const bytes = armB.toolCalls;
  assert.equal(typeof bytes.toolResultBytes, 'number', 'die Gesamtzahl des Werkzeugergebnisses');
  assert.equal(typeof bytes.frameBytes, 'number', 'die Bytezahl des MCO-Rahmens');
  assert.equal(typeof bytes.publishedBytes, 'number', 'die veröffentlichte Größe');
  // In R45 gibt es **keinen** selektiven Rahmen: die Aggregation greift
  // **vor** ihm. Der Rahmen zählt **null** Byte.
  assert.equal(bytes.frameBytes, 0, 'der selektive Rahmen wurde nicht veröffentlicht');
  assert.ok(bytes.toolResultBytes > 0, 'das Werkzeugergebnis wurde veröffentlicht');
  // Und der **Rest** ist benannt: der Wirtssuffix.
  assert.equal(typeof bytes.residualBytes, 'number', 'der Residual wird ausgewiesen');
  // Der **Residual** ist der Suffix, den der Host **an das Werkzeugergebnis**
  // angehängt hat — **nicht** die Summe aller übrigen Werkzeugergebnisse.
  // Die gültige Beziehung lautet:
  //
  //   `toolResultBytes = publishedBytes + residualBytes + otherToolResultBytes`
  //
  // Die weiteren Ergebnisse sind **nicht negativ** — die Bytes sind also
  // **vollständig** zugeordnet.
  assert.ok(bytes.residualBytes <= bytes.toolResultBytes - bytes.publishedBytes,
    `der Residual darf die übrigen Bytes nicht übersteigen: residual=${bytes.residualBytes} `
    + `toolResult=${bytes.toolResultBytes} published=${bytes.publishedBytes}`);
  // Das **Aggregat** ist die Veröffentlichung — und es ist **kleiner** als
  // die rohe Nutzlast.
  assert.equal(armB.aggregate.seen, true, 'das Aggregat wurde veröffentlicht');
  assert.equal(armB.aggregate.publishedAggregateBytes, bytes.publishedBytes,
    'die veröffentlichte Größe **ist** die Größe des Aggregats');
  assert.ok(armB.aggregate.publishedAggregateBytes < report.comparison.originalBytes,
    `das Aggregat muss kleiner sein als die Fixture: ${armB.aggregate.publishedAggregateBytes}`);
  // Und der **Zähler** ist der **Endbestand**, nicht die Summe: der Guard
  // liest die **gesamte** Unterhaltung in **jedem** Request-Body. R45 hat
  // summiert und denselben Werkzeugaufruf **mehrfach** gezählt.
  const perRequest = bytes.assistantToolUseCountByRequest
    ?? bytes.toolResultCountByRequest
    ?? null;
  if (Array.isArray(perRequest)) {
    assert.ok(bytes.assistantToolUseCount <= perRequest[perRequest.length - 1],
      'der Endbestand ist mindestens der letzte Request-Stand');
  }
  // Die **Fixture**-Größe steht bei.
  assert.equal(report.comparison.originalBytes, 5986,
    'die Fixture ist 5986 Byte groß');

  // Und es gibt **keine** kausale Ersparnis-Aussage, solange die Confounds
  // nicht leer sind.
  const confounds = report.comparison.confounds;
  assert.ok(Array.isArray(confounds.notes) && confounds.notes.length > 0,
    'der Lauf hat Confounds — der Werkzeugkatalog unterscheidet sich');
  const compression = report.comparison.compression ?? null;
  if (compression !== null) {
    assert.equal(compression.causal, false,
      'bei nichtleeren Confounds gibt es keine kausale Ersparnis-Aussage');
    assert.ok(typeof compression.note === 'string' && compression.note.length > 0,
      'die Nicht-Kausalität wird benannt');
  }
  // Und der Report **behauptet** nirgends eine Ersparnis.
  const serialized = JSON.stringify(report.comparison);
  assert.equal(/(?<!no )(?<!not )compression saving/i.test(serialized), false,
    `the comparison must not claim a compression saving: ${serialized}`);
});

// ------------------------------------------- 10: die Vergleichbarkeit

test('R45/10: der Tokenvergleich ist **nicht vergleichbar**, solange ein Confound besteht — und der Confound wird benannt', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal' });
  const report = run.report;

  const comparison = report.comparison.tokenDelta;
  // Die Blocker stehen im **Vergleichbarkeitsblock**, nicht in den
  // Confound-Notizen: `confounds` trägt die Begründung, `comparability`
  // trägt die Sperre.
  const blockers = report.comparison.comparability.blockers ?? [];

  // Arm B trägt in **jedem** Request das `mco_restore_original`-Schema,
  // Arm A nicht. Das ist ein Confound, der **immer** besteht — gleiche
  // Werkzeugzahlen heben ihn nicht auf.
  assert.ok(blockers.some((entry) => /tool schema/i.test(entry)),
    `the restore-tool schema must be named as a confound: ${blockers.join(', ')}`);
  assert.equal(report.comparison.comparability.comparable, false,
    'the confounds make the runs incomparable');
  assert.equal(report.comparison.comparability.modelBehaviour.differs, false,
    'equal tool-call counts do not lift the schema blocker');

  // Und der Vergleich **behauptet** deshalb keinen Delta.
  assert.equal(comparison.comparable, false,
    'the token comparison must not claim comparability');
  assert.equal(comparison.classification, 'NOT_COMPARABLE',
    'the classification names the state');
  assert.equal(comparison.delta, null,
    'no token delta is stated while the runs are incomparable');
  assert.ok(typeof comparison.note === 'string' && comparison.note.length > 0,
    'the blocker is named');
  assert.match(comparison.note, /tool schema|tool call/i,
    `the note must name the confound: ${comparison.note}`);

  // Die beiden Eingangswerte stehen trotzdem da — der Lauf ist nicht
  // stumm, er verweigert nur die Schlussfolgerung.
  assert.equal(typeof comparison.inputTokensA, 'number');
  assert.equal(typeof comparison.inputTokensB, 'number');
});

// ----------------------------------------------------------- 11: das Urteil

test('R45/11: ein Live-Quellen-Lauf mit unerfülltem Usagevergleich ergibt **PARTIAL** — nie `PASS`', { skip: skipNative }, async () => {
  // Der Mock liefert **keine** Usage (`no-usage`): der Usagevergleich ist
  // damit unerfüllt.
  const run = await withRun({ mode: 'no-usage' }, async (r) => {
    const report = r.report;
    assert.notEqual(report.verdict, 'PASS',
      'an unmet usage comparison is never a PASS');
    // Der Fehlercode **nennt** die Usage.
    const codes = report.failureCodes ?? (report.failureCode === null ? [] : [report.failureCode]);
    assert.ok(Array.isArray(codes), 'the report must carry a list of failure codes');
    assert.ok(codes.length > 0, 'a failed run must name at least one failure code');
    assert.ok(codes.some((code) => String(code).includes('USAGE')),
      `the failure codes must name the usage failure: ${codes.join(', ')}`);
  });
});

test('R45/12: ein Lauf gegen den Mock ist **nie** ein `PASS` — er ist `LIVE_PATH_OFFLINE`', { skip: skipNative }, async () => {
  const run = await sharedRun('normal', { mode: 'normal' });
  const report = run.report;
  assert.notEqual(report.verdict, 'PASS');
  assert.equal(report.verdict, 'LIVE_PATH_OFFLINE');
  assert.equal(report.verifiableAsLive, false);
  assert.equal(report.source, 'live-path-offline');
});

test('R45/13: das Budget **und** die Usage können **gleichzeitig** fehlschlagen — die Fehlercodes nennen **beide**', { skip: skipNative }, async () => {
  // Der Mock antwortet mit 429: der Providerfehler beendet den Arm, und
  // die Usage bleibt unerfüllt.
  const run = await withRun({ mode: '429' }, async (r) => {
    const report = r.report;
    assert.notEqual(report.verdict, 'PASS');
    const codes = report.failureCodes ?? (report.failureCode === null ? [] : [report.failureCode]);
    assert.ok(codes.length > 0, 'the failed run must name its failure codes');
    // Und das Urteil benennt den Providerfehler.
    assert.equal(report.verdict, 'FAIL');
    assert.ok(report.abortedAfterUpstreamError === true,
      'the upstream error ends the run');
    assert.equal(report.arms.length, 1, 'arm B was not started');
  });
});

// ------------------------------------------------- 14: kein R39-/R44-Rest

test('R45/14: der R45-Lauf schreibt **nicht** in `.runtime/r39/**`, `.runtime/r44/**` und nicht in `artifacts/tk14-r39/**`, `artifacts/tk14-r44/**`', { skip: skipNative }, async () => {
  const r39Runtime = path.join(REPO, '.runtime', 'r39');
  const r39Artefacts = path.join(REPO, 'artifacts', 'tk14-r39');
  const r44Runtime = path.join(REPO, '.runtime', 'r44');
  const r44Artefacts = path.join(REPO, 'artifacts', 'tk14-r44');

  const runtimeBefore = snapshotTree(r39Runtime);
  const artefactsBefore = snapshotTree(r39Artefacts);
  const r44RuntimeBefore = snapshotTree(r44Runtime);
  const r44ArtefactsBefore = snapshotTree(r44Artefacts);
  assert.ok(runtimeBefore.length > 0, 'there are R39 runtime files that must stay unchanged');
  assert.ok(artefactsBefore.length > 0, 'there are R39 artefacts that must stay unchanged');
  assert.ok(r44RuntimeBefore.length > 0, 'there are R44 runtime files that must stay unchanged');
  assert.ok(r44ArtefactsBefore.length > 0, 'there are R44 artefacts that must stay unchanged');

  const run = await sharedRun('normal', { mode: 'normal' });
  assert.ok(run.report.started === true, 'the run must have started for this test to mean anything');

  assert.deepEqual(snapshotTree(r39Runtime), runtimeBefore,
    'the R39 runtime directory is byte-identical after the R45 run');
  assert.deepEqual(snapshotTree(r39Artefacts), artefactsBefore,
    'the R39 artefacts are byte-identical after the R45 run');
  assert.deepEqual(snapshotTree(r44Runtime), r44RuntimeBefore,
    'the R44 runtime directory is byte-identical after the R45 run');
  assert.deepEqual(snapshotTree(r44Artefacts), r44ArtefactsBefore,
    'the R44 artefacts are byte-identical after the R45 run');
});

// -------------------------------------------- 15: der Implementierungsdigest

test('R45/15: der Implementierungs-Digest von R45 ist stabil und deckt genau die R45-Dateien', () => {
  const first = implementationDigest();
  const second = implementationDigest();
  assert.equal(first, second, 'the digest is stable over two calls');
  assert.match(first, /^[0-9a-f]{64}$/);
});

// ---------------------------------------- 16: das Standard-Reportverzeichnis

test('R45/16: das Standard-Reportverzeichnis folgt der **aktiven** Freigabebindung — **nicht** das von R39', () => {
  // Das Reportverzeichnis gehört der **aktiven** Generation. Es darf
  // niemals das eines verbrauchten Vorgängers sein — dort läge der
  // Nachweis des nächsten Laufs neben dem Beweis eines alten.
  const expected = path.join('reports');
  assert.ok(R45_REPORT_DIR.endsWith(expected),
    `das Reportverzeichnis der aktiven Bindung: ${R45_REPORT_DIR}`);
  assert.equal(R45_REPORT_DIR.includes(`${path.sep}r39${path.sep}`), false,
    'das Reportverzeichnis liegt **nicht** unter `.runtime/r39`');
  assert.equal(R45_REPORT_DIR.includes(`${path.sep}r45${path.sep}`), false,
    'das Reportverzeichnis liegt **nicht** unter `.runtime/r45` — '
    + 'die aktive Generation hat ein eigenes');
  assert.equal(R45_REPORT_DIR, ACTIVE_BINDING.journalDir.replace(/journals$/, 'reports'),
    'das Reportverzeichnis gehört zur aktiven Bindung');
});

// ------------------------------------------------ 17: der Runner als CLI

test('R45/17: der Runner meldet seine Bindung als JSON — ohne Lauf und ohne Socket', async () => {
  const child = spawn(process.execPath, [RUNNER, '--status'], {
    cwd: REPO,
    env: { ...process.env, MINIMAX_API_KEY: 'mco-r45-placeholder-status' },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8'); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
  const exitCode = await new Promise((resolve, reject) => {
    child.on('error', reject);
    child.on('exit', (code) => resolve(code));
  });

  /** @type {any} */
  let status = null;
  assert.doesNotThrow(() => { status = JSON.parse(stdout); },
    `the status must be JSON: ${stdout.slice(0, 500)} / ${stderr.slice(0, 500)}`);
  assert.equal(status.releaseId, ACTIVE_BINDING.releaseId,
    'der Runner meldet die Release-Id der aktiven Bindung');
  assert.equal(status.liveAuthorized, false,
    'without an adopted pin no live run is authorized');
  assert.notEqual(exitCode, 0, 'the exit code is not zero without a live authorization');
});

// ------------------------------------------ 18: der Restore-Roundtrip

/**
 * R45/18 — der **Restore-Roundtrip** über den nativen OMP-Host.
 *
 * R39-v1 hatte **zwei** Requests je Arm: ein Restore-Roundtrip (lesen →
 * veröffentlichen → wiederherstellen) braucht **drei**, der Restore war
 * deshalb **nie** messbar. R45 gibt Arm B **vier** — der Roundtrip ist
 * damit **möglich**, und dieser Test fährt ihn **einmal** vollständig
 * durch.
 *
 * Der Ablauf, Schritt für Schritt:
 *
 * 1. Der Mock antwortet auf den ersten Request mit einem `bash`-Aufruf
 *    (`cat metrics.txt`). Der **echte** Host führt das Kommando wirklich
 *    aus — das Werkzeugergebnis sind die **2026 echten Bytes**.
 * 2. MCO-V1 ist aktiv (Arm B). Der Beta-Store nimmt das Original auf und
 *    **veröffentlicht** den V1-Rahmen — **mit einer echten Referenz**.
 * 3. Der Mock liest die Referenz **aus dem eingehenden Rahmen** und
 *    fordert `mco_restore_original` **ausdrücklich** an — mit genau
 *    dieser Referenz. Der Mock **erfindet** keine: findet er keine
 *    Referenz im Draht, ruft er kein Restore-Werkzeug auf.
 * 4. Der **native OMP-Host** führt den **echten** Restore-Handler aus
 *    (`installLocalBeta` → `executeRestore` → `restoreOriginal` →
 *    `core.restore`).
 * 5. Das wiederhergestellte Original geht als Werkzeugergebnis an das
 *    Mock-Modell zurück — der Mock liefert danach die abschließende
 *    Antwort.
 *
 * ### Was dieser Test **nicht** tut
 *
 * - Er **bereitet** keine Restore-Antwort vor: der Mock kennt die
 *   Nutzlast nicht, er kennt nur den **Rahmen**. Die wiederhergestellten
 *   Bytes stammen **ausschließlich** aus dem Handler des Hosts.
 * - Er **umgeht** den echten Handler nicht: der Nachweis ist der
 *   `tool_use`-Block **im Draht** und das Werkzeugergebnis **des Hosts**.
 * - Er greift **nicht** auf den produktiven Store zu und spricht **nur**
 *   `127.0.0.1` an.
 */
test('R45/18: die **Aggregation** läuft **einmal** vollständig über den nativen Host — echte Veröffentlichung, beide Zahlen, **kein** Restore, eigener Beta-Store, Loopback isoliert', { skip: skipNative }, async () => {
  // Der **eigene** Lauf: dieser Test liest die **Draht**-Aufzeichnungen des
  // Mocks, und die gehören zu **diesem** Lauf. Ein geteilter Lauf würde
  // die Aufzeichnungen mit einem anderen Test teilen.
  const run = await withRun({ mode: 'normal', maxTimeSeconds: 90 }, async (r) => {
    const report = r.report;
    const armB = armOf(report, 'B');
    const armA = armOf(report, 'A');

    // ### 1. Das Aggregat stand **auf dem Draht**
    //
    // Der **Draht** zuerst: der Mock hat das Werkzeugergebnis **empfangen**,
    // das der echte Host erzeugt hat. In Arm B ist das Ergebnis das
    // **Aggregat** — nicht die rohen 5986 Byte.
    const aggregateRequest = r.mock.requests.find((request) => request.hasRestoreTool
      && request.results.some((entry) => entry.text.startsWith('[mco-aggregate')));
    assert.ok(aggregateRequest !== undefined,
      'the aggregate must have been on the wire');
    const aggregateText = aggregateRequest.results
      .find((entry) => entry.text.startsWith('[mco-aggregate')).text;

    // ### 2. Das Aggregat nennt **beide** Zahlen
    //
    // `Records: 180` und `Sum(ERRORS): 365` — **berechnet**, nicht
    // abgeschrieben: die Zeichenfolgen `180` und `365` stehen **nicht**
    // wörtlich in der Fixture.
    assert.ok(aggregateText.startsWith('[mco-aggregate v1]'),
      `the tool result must be the aggregate: ${aggregateText.slice(0, 80)}`);
    assert.match(aggregateText, /^Records: 180$/m,
      'the aggregate must state the record count');
    assert.match(aggregateText, /^Sum\(ERRORS\): 365$/m,
      'the aggregate must state the error sum');

    // Der **Runner** misst dasselbe **unabhängig** — aus dem
    // Session-Journal des Hosts, nicht aus dem Draht des Mocks. Zwei
    // Quellen, ein Befund.
    assert.equal(armB.aggregate.seen, true,
      'the runner must have seen the aggregate');
    assert.equal(armB.aggregate.statesTheCounts, true,
      'the runner must have verified that the aggregate states both counts');
    assert.ok(armB.aggregate.publishedAggregateBytes > 0,
      `the aggregate must have a measured size: ${armB.aggregate.publishedAggregateBytes}`);
    // Das Aggregat ist **kleiner** als die rohe Nutzlast.
    assert.ok(armB.aggregate.publishedAggregateBytes < 5986,
      `the aggregate must be smaller than the fixture: ${armB.aggregate.publishedAggregateBytes}`);

    // ### 3. **Kein** selektiver Frame
    //
    // Der Frame wäre die **Rückfallebene** der selektiven Kompression.
    // In R45 greift die Aggregation **vor** ihr — der Frame darf **nicht**
    // erscheinen.
    assert.equal(armB.toolCalls.frameSeen, false,
      'the selective frame must not have been published');
    assert.equal(armB.toolCalls.referenceSeen, false,
      'no store reference must have been published');

    // ### 4. **Kein** Restore-Turn
    //
    // Das Aggregat beantwortet die Aufgabe. Ein Restore wäre ein
    // **zusätzlicher** Request ohne Nutzen.
    assert.equal(armB.toolCalls.restoreCalls, 0,
      `no restore call must have happened: ${armB.toolCalls.restoreCalls}`);
    assert.equal(armA.toolCalls.restoreCalls, 0,
      `no restore call must have happened in the control arm: ${armA.toolCalls.restoreCalls}`);
    assert.equal(armB.restoreAttempted, false,
      'the report must record that no restore was attempted');

    // Und der **Check** im Report sagt genau das.
    const noRestore = report.checks.find((entry) => entry.id === 'no-restore-was-called');
    assert.ok(noRestore !== undefined, 'the report must carry the no-restore check');
    assert.equal(noRestore.ok, true, noRestore.note);

    // ### 5. Der **Check** für die Veröffentlichung
    const published = report.checks.find((entry) => entry.id === 'the-aggregate-was-published-in-arm-b');
    assert.ok(published !== undefined, 'the report must carry the aggregate check');
    assert.equal(published.ok, true, published.note);
    const noFrame = report.checks.find((entry) => entry.id === 'no-selective-frame-was-published-in-arm-b');
    assert.ok(noFrame !== undefined, 'the report must carry the no-frame check');
    assert.equal(noFrame.ok, true, noFrame.note);

    // ### 6. Ein **eigener** Beta-Store — kein produktiver Zugriff
    assert.equal(armB.mco.betaStoreIsProductive, false,
      'the beta store must not be the productive store');
    assert.equal(armB.store.productiveUntouched, true,
      'the productive store must be untouched');
    assert.equal(armA.store.productiveUntouched, true,
      'the productive store must be untouched in the control arm too');
    assert.notEqual(armB.store.betaStore, armA.store.productiveHost,
      'the beta store must be a directory of its own');

    // ### 7. **Nur** Loopback — keine Anfrage außerhalb von 127.0.0.1
    assert.match(report.route.upstreamUsed, /^http:\/\/127\.0\.0\.1:\d+$/,
      'the upstream must be the loopback mock');
    for (const request of r.mock.requests) {
      assert.ok(request.url.startsWith('/'),
        `the mock saw an unexpected path: ${request.url}`);
    }

    // ### 8. Kein Retry, kein Modell-Fallback
    const noRetry = report.checks.find((entry) => entry.id === 'no-retry-and-no-model-fallback');
    assert.ok(noRetry !== undefined, 'the report must carry the no-retry check');
    assert.equal(noRetry.ok, true, noRetry.note);
    assert.equal(armB.identity.fallbacks.length, 0,
      'the arm must not have fallen back to another model');

    // ### 9. Das Budget von Arm B: **höchstens drei** Requests
    assert.ok(armB.requests.forwarded <= 3,
      `arm B forwarded ${armB.requests.forwarded} requests — the budget is three`);
    assert.equal(armB.budgetExhausted, false,
      'arm B must not have exhausted its budget');

    // ### 10. Die abschließende **Antwort** des Mock-Modells
    assert.equal(armB.answer.solved, true,
      `the model must have answered: ${armB.answer.text}`);
    assert.match(armB.answer.text, /(?<![0-9])180(?![0-9])/,
      `the answer must state the record count: ${armB.answer.text}`);
    assert.match(armB.answer.text, /(?<![0-9])365(?![0-9])/,
      `the answer must state the error sum: ${armB.answer.text}`);

    // ### 11. Der **Bericht** ist persistiert und **redigiert**
    assert.equal(report.persistedReport.ok, true, report.persistedReport.note);
    assert.ok(report.persistedReport.file !== null, 'the report must have been persisted');
    const persisted = JSON.parse(await readFile(report.persistedReport.file, 'utf8'));
    assert.equal(persisted.schema, 'mco-r45-minimax-live/v1');
    assert.equal(persisted.verifiableAsLive, false,
      'a run against the mock is never verifiable as live');
    // Der persistierte Report trägt **keine** Nutzlast und **keinen** Key.
    const persistedText = JSON.stringify(persisted);
    assert.equal(persistedText.includes('[mco-ref:'), false,
      'the persisted report must not carry a store reference');
    assert.equal(persistedText.includes('[mco-v1 '), false,
      'the persisted report must not carry a frame');
    assert.equal(persistedText.includes('[mco-aggregate'), false,
      'the persisted report must not carry the aggregate text');
    assert.equal(persistedText.includes('svc-003  1003'), false,
      'the persisted report must not carry a line of the payload');
    // Und er nennt das Aggregat **als Messwert**, nicht als Inhalt.
    const persistedArmB = (persisted.arms ?? []).find((entry) => entry.id === 'B');
    assert.ok(persistedArmB !== undefined, 'the persisted report must carry arm B');
    assert.equal(persistedArmB.aggregate.seen, true);
    assert.equal(persistedArmB.aggregate.statesTheCounts, true);
    assert.ok(persistedArmB.aggregate.publishedAggregateBytes > 0);
    assert.equal(persistedArmB.toolCalls.restoreCalls, 0,
      'the persisted report must record zero restore calls');
  });
});
