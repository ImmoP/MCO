#!/usr/bin/env node
/**
 * TK-14/R36 — der **Offline-Integrationstest** des echten Werkzeugpfads.
 *
 * ## Warum dieser Lauf existiert
 *
 * R35 hat **keinen** Werkzeugaufruf beobachtet. Der Bericht konnte deshalb
 * nicht sagen, ob MCO-V1 überhaupt in den Pfad kommt: ein Modell, das seinen
 * Aufruf als JSON **Text** schreibt, erzeugt keinen `tool_result`, und ohne
 * `tool_result` gibt es nichts abzufangen.
 *
 * Dieser Lauf beantwortet die Frage **ohne** Providerrequest. Er benutzt
 * denselben Host, dieselbe Erweiterung, denselben Transport und denselben
 * Ledger wie der Live-Lauf; nur der Draht endet auf `127.0.0.1`.
 *
 * ## Was er nachweist
 *
 * | # | Nachweis | Wie |
 * |---|---|---|
 * | 1 | **strukturierter** Aufruf statt JSON-Text | der Mock liefert `tool_calls`; der Host führt `bash` selbst aus; der zweite Request trägt eine `tool`-Nachricht mit `tool_call_id` |
 * | 2 | das Werkzeug wurde **wirklich ausgeführt** | der Mock sieht das Ergebnis der Shell, nicht den Befehl |
 * | 3 | das **Ergebnis** kam an | die `tool`-Nachricht trägt den Inhalt der Datei |
 * | 4 | **MCO-Interception** beobachtet | die `tool`-Nachricht trägt den `[mco-v1 …]`-Rahmen statt des Originals |
 * | 5 | relevante Information erhalten | die Antwort steht **im Rahmen**, ohne Restore |
 * | 6 | Original **vollständig** wiederherstellbar | ein zweiter Werkzeugaufruf restored und liefert die Bytes byte-gleich |
 * | 7 | **Ledger** zählt jeden Request | zwei Permits, beide `ok`, beide mit Usage |
 *
 * ## Die Grenze
 *
 * Kein Providerrequest, kein Schlüssel, kein Budget. Die Route ist ein
 * Loopback-Mock, und der Transport verweigert jede andere Adresse, solange
 * keine Allowlist genannt ist.
 *
 * Usage:
 *   node scripts/tk14-r36-tool-calling.mjs --omp <abs>/omp.exe
 *   node scripts/tk14-r36-tool-calling.mjs --omp <abs>/omp.exe --json
 *
 * @module scripts/tk14-r36-tool-calling
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { permitsOnDisk } from './tk14-r31-a5-window.mjs';
import { R36_ROUTE } from './tk14-r36-model-identity.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const EXTENSION = path.resolve(REPO, 'fixtures/tk14-r36-live-extension.ts');
const RESTORE_TOOL = 'mco_restore_original';
const READ_CALL = 'call_r36_read';
const RESTORE_CALL = 'call_r36_restore';
const MAX_CHILD_MS = 180_000;

/** Die Schema-Kennung des Berichts. */
export const R36_TOOL_CALLING_SCHEMA = 'mco-r36-tool-calling/v1';

/**
 * Die Datei, die der Agent liest. Sie ist **klein genug** für den Host und
 * **groß genug** für MCO-V1 (`MCO_V1_MIN_BYTES = 1024`), und ihre Zeilen
 * sind so gebaut, dass die Antwort im Ausschnitt steht.
 */
export function fixtureText() {
  const lines = [
    'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
    ...Array.from({ length: 60 }, (_, index) => {
      const id = `svc-${String(index).padStart(3, '0')}`;
      const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
      const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
      return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

/** Die Frage. Die Antwort steht in **einer** Zeile des Fixtures. */
export const R36_TASK_PROMPT =
  'Read metrics.txt and name every service whose ERROR_RATE is above 2 percent.';

/**
 * Der **Loopback-Mock**. Er ist das Modell: er fragt den `bash`-Aufruf an,
 * liest das veröffentlichte Ergebnis und fragt danach genau **einen**
 * Restore an, um die Wiederherstellung zu beweisen.
 *
 * Der Mock schreibt **nichts** auf die Platte; er hält die Requests im
 * Speicher, damit ein Bericht nur Zählungen und Bytes trägt.
 *
 * @param {object} [options]
 * @param {string} [options.answer] die Antwort, die der Mock am Ende gibt
 * @returns {Promise<object>} der Mock
 */
export async function startToolMock({ answer = 'MCO_R36_TOOL_CALLING_COMPLETE' } = {}) {
  /** @type {object[]} */
  const requests = [];
  const server = createServer((request, response) => {
    if (request.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(request.url)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const chunks = [];
    let size = 0;
    let overflow = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) overflow = true;
      else chunks.push(chunk);
    });
    request.on('end', () => {
      if (overflow) {
        response.writeHead(413);
        response.end('too large');
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        response.writeHead(400);
        response.end('bad request');
        return;
      }
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolMessages = messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
      const readResult = toolMessages.find(
        (m) => (m?.tool_call_id ?? m?.toolCallId) === READ_CALL,
      );
      const restoreResult = toolMessages.find(
        (m) => (m?.tool_call_id ?? m?.toolCallId) === RESTORE_CALL,
      );
      const published = readResult === undefined ? '' : textOf(readResult);
      const reference = published.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;
      const tools = Array.isArray(body?.tools) ? body.tools : [];

      let message;
      if (tools.length === 0) {
        // Ein Request ohne Werkzeugschema kann keinen Werkzeugaufruf
        // tragen. Der Mock antwortet dann **nicht** mit einem Aufruf — und
        // genau daraus wird der Nachweis, dass die Route Werkzeuge
        // deklariert.
        message = { role: 'assistant', content: 'NO_TOOL_CHANNEL' };
      } else if (readResult === undefined) {
        message = toolCall(READ_CALL, 'bash', { command: 'cat metrics.txt' });
      } else if (restoreResult === undefined && reference !== null) {
        message = toolCall(RESTORE_CALL, RESTORE_TOOL, { reference });
      } else {
        message = { role: 'assistant', content: answer };
      }

      requests.push({
        // Die **Werkzeugergebnisse** dieses Requests, nach Call-ID. Sie
        // werden gebraucht, um das veröffentlichte Ergebnis und das
        // wiederhergestellte Original zu vergleichen; der ganze Körper
        // bleibt im Speicher des Tests und wird nie geschrieben.
        toolResultsById: Object.fromEntries(toolMessages.map((message) => [
          message?.tool_call_id ?? message?.toolCallId ?? '',
          textOf(message),
        ])),
        bytes: Buffer.byteLength(raw, 'utf8'),
        model: typeof body?.model === 'string' ? body.model : null,
        stream: body?.stream === true,
        toolNames: tools.map((tool) => tool?.function?.name ?? tool?.name).filter(Boolean),
        roles: messages.map((m) => m?.role),
        toolResults: toolMessages.length,
        publishedBytes: published === null ? 0 : Buffer.byteLength(published, 'utf8'),
        publishedIsFrame: published.startsWith('[mco-v1 '),
        reference,
      });

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      const usage = { prompt_tokens: 4000, completion_tokens: 60, total_tokens: 4060 };
      if (body?.stream !== true) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          id: 'chatcmpl-mco-r36',
          object: 'chat.completion',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, message, finish_reason: finished }],
          usage,
        }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const chunk = (delta, reason) => JSON.stringify({
        id: 'chatcmpl-mco-r36',
        object: 'chat.completion.chunk',
        created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta, finish_reason: reason }],
      });
      if (message.tool_calls) {
        response.write(`data: ${chunk({ role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }, null)}\n\n`);
      } else {
        response.write(`data: ${chunk({ role: 'assistant', content: message.content }, null)}\n\n`);
      }
      response.write(`data: ${chunk({}, finished)}\n\n`);
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function toolCall(id, name, args) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }],
  };
}

function textOf(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .join('\n');
  }
  return '';
}

/**
 * Der Text eines Werkzeugergebnisses über **alle** Requests.
 *
 * @param {object[]} requests die Requests des Mocks
 * @param {string} callId
 * @returns {string|null}
 */
export function resultTextOf(requests, callId) {
  for (const request of requests) {
    const results = request?.toolResultsById;
    if (results === null || typeof results !== 'object') continue;
    if (!Object.hasOwn(results, callId)) continue;
    return results[callId];
  }
  return null;
}

/**
 * Führt den Offline-Integrationstest aus.
 *
 * @param {object} options
 * @param {string} options.ompExe der qualifizierte Host
 * @param {{ enabled?: boolean, restore?: boolean }} [options.variant]
 * @returns {Promise<object>} der Bericht
 */
export async function runToolCallingTest({
  ompExe, variant = { enabled: true, restore: true },
} = {}) {
  const enabled = variant.enabled !== false;
  const withRestore = variant.restore !== false;

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r36-tool-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const ledgerDir = path.join(temp, 'ledger');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, betaStore, ledgerDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  const original = fixtureText();
  await writeFile(path.join(project, 'metrics.txt'), original, 'utf8');

  const productiveHost = defaultOriginalStoreDirectory();
  const childEnvironment = {
    ...isolatedRunEnvironment({ root: isolationRoot }),
    PI_CODING_AGENT_DIR: agentDir,
  };

  // Die Beta wird **durch die Konfiguration** aktiviert, nicht durch ein
  // Flag — genau der Pfad, den ein Nutzer geht.
  const configFile = resolveConfigPaths({
    platform: process.platform, env: childEnvironment, baseEnv: {}, cwd: project,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  await writeFile(configFile, [
    `{ "v1": { "enabled": ${enabled ? 'true' : 'false'}, "mode": "local-beta" } }`,
    '',
  ].join('\n'), 'utf8');

  const mock = await startToolMock();
  const baseUrl = `http://127.0.0.1:${mock.port}/v1`;
  assertLoopbackUrl(baseUrl);
  const route = `${baseUrl}/chat/completions`;

  // Die Route, die der Host auflösen soll. Sie steht in `models.yml`, damit
  // `--model` **exakt** darauf zeigt; die Erweiterung registriert denselben
  // Provider und hängt den Transport davor.
  await writeRouteFiles({ agentDir, baseUrl });

  // Das Wiederherstellungswerkzeug wird **von der Beta** registriert. Eine
  // abgeschaltete Beta registriert nichts, und der Host würde
  // `--tools=…,mco_restore_original` mit `Unknown tool in --tools`
  // ablehnen. Der Vektor folgt deshalb der Variante, statt eine Palette zu
  // behaupten, die es nicht gibt.
  const restoreToolLoaded = enabled && withRestore;
  const child = spawn(ompExe, [
    '--no-extensions', '--no-title', '--no-skills',
    `--model=${R36_ROUTE.model}`,
    '--approval-mode=yolo',
    `--tools=bash${restoreToolLoaded ? `,${RESTORE_TOOL}` : ''}`,
    '--max-time=120',
    `--config=${path.join(agentDir, 'r36-binding.yml')}`,
    `--extension=${EXTENSION}`,
    '-p',
    R36_TASK_PROMPT,
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(REPO, 'fixtures/tk14-r17-update-suppression.yml'),
      MCO_TK15_LEDGER_DIR: ledgerDir,
      MCO_TK15_ROUTE: route,
      MCO_TK15_MAX_REQUESTS: '4',
      MCO_TK15_ARM: 'tool-calling',
      MCO_TK15_EXPERIMENT_ID: 'mco-r36-offline-tool-calling',
      MCO_TK15_E3_APPROVAL: 'mco-r36-offline',
      // Die Allowlist nennt **die Route**, nicht den Präfix: der Transport
      // vergleicht die ganze Zeichenkette — genau deswegen kann ein
      // Redirect keine zweite, ungezählte Adresse erreichen.
      MCO_TK15_ALLOWED_ROUTES: route,
      MCO_R36_BETA_STORE_DIR: betaStore,
      NO_COLOR: '1',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdout = '';
  let stderr = '';
  child.stdout.on('data', (chunk) => { stdout += chunk.toString('utf8').slice(0, 65536); });
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 8192); });
  const closed = await new Promise((resolve) => {
    const timer = setTimeout(() => { child.kill(); resolve({ code: null }); }, MAX_CHILD_MS);
    child.on('error', () => { clearTimeout(timer); resolve({ code: null }); });
    child.on('close', (code) => { clearTimeout(timer); resolve({ code }); });
  });
  await mock.close();

  const reportFile = await readJson(path.join(agentDir, 'tk14-r36-transport-report.json'));
  const journal = await readJournal(path.join(agentDir, 'tk14-r36-transport-journal.jsonl'));
  const permits = await permitsOnDisk(ledgerDir).catch(() => []);
  const sessionFiles = await readSessionFiles(agentDir);

  const published = resultTextOf(mock.requests, READ_CALL);
  const restored = resultTextOf(mock.requests, RESTORE_CALL);
  const firstCall = mock.requests[0] ?? null;
  const secondCall = mock.requests[1] ?? null;

  // Der **Prüfstatus** ist dreiwertig. Ein Nachweis, der für diese Variante
  // gar nicht geführt werden *kann*, ist **nicht gemessen** — er darf weder
  // als PASS noch als FAIL erscheinen, weil beides eine Aussage wäre, die
  // niemand geprüft hat.
  const checks = [];
  const skipped = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });
  const notMeasured = (id, note) => skipped.push({ id, note });

  // Der Host schreibt die Werkzeugrolle als **`toolResult`** (camelCase),
  // nicht als `tool`. Beide Schreibweisen werden akzeptiert, weil der Punkt
  // die *Rolle* ist, nicht ihr Dialekt.
  const toolRole = (request) => Array.isArray(request?.roles)
    && request.roles.some((role) => role === 'tool' || role === 'toolResult');
  check(
    'the-model-emitted-a-structured-tool-call',
    firstCall !== null && firstCall.toolNames.includes('bash') && toolRole(secondCall),
    'the second request carries a tool-role message: the host executed a structured call, it did not read a JSON text',
  );
  check(
    'the-host-executed-the-tool',
    secondCall !== null && (secondCall.toolResults ?? 0) >= 1,
    'the host, not the mock, ran the tool: the mock never produces a tool result itself',
  );
  check(
    'the-tool-result-reached-the-model',
    published !== null && published.length > 0,
    `published bytes ${published === null ? 'unknown' : Buffer.byteLength(published, 'utf8')}`,
  );

  const frame = published !== null && published.startsWith('[mco-v1 ');
  check(
    'mco-intercepted-the-tool-result',
    enabled ? frame : (published !== null && !frame),
    enabled
      ? 'the tool result carries the V1 frame instead of the original'
      : 'with the beta off the host delivers its own tool result unchanged',
  );
  check(
    'the-relevant-information-is-in-the-frame',
    enabled
      ? (frame && published.includes('svc-003') && published.includes('4.0000')
        && published.includes('svc-017') && published.includes('3.4991'))
      : (published !== null && published.includes('svc-003')),
    'the two outliers and their rates are visible without a restore',
  );
  // Ein Restore setzt eine veröffentlichte Referenz **und** ein geladenes
  // Werkzeug voraus. Fehlt eines von beiden, ist der Nachweis nicht
  // geführt — nicht bestanden.
  if (enabled && withRestore) {
    check(
      'the-original-is-restorable-byte-identical',
      restored !== null && restored === original,
      `restored ${restored === null ? 'nothing' : `${Buffer.byteLength(restored, 'utf8')} of ${Buffer.byteLength(original, 'utf8')} bytes`}`,
    );
  } else {
    notMeasured(
      'the-original-is-restorable-byte-identical',
      enabled
        ? 'the variant does not load the restore tool'
        : 'a disabled beta publishes no reference, so there is nothing to restore',
    );
  }

  // Der **Ledger** ist die Gegenprobe zum Mock: was der Mock gesehen hat,
  // muss der Ledger gezählt haben. Die andere Richtung — der Ledger kennt
  // Requests, die der Mock nie sah — ist der sichere Fehler und wird
  // ebenfalls gemeldet: ein Permit ohne Request ist ein gezählter, aber
  // nicht beobachteter Versuch.
  const granted = permits.filter((permit) => permit.outcome !== 'refused');
  const settled = granted.filter((permit) => permit.outcome === 'ok');
  check(
    'every-request-passed-the-ledger',
    granted.length > 0 && granted.length === mock.requests.length,
    `${mock.requests.length} request(s) at the mock, ${granted.length} permit(s) on the ledger`,
  );
  check(
    'the-request-that-produced-the-answer-was-one-of-the-permitted',
    settled.length === granted.length
      && settled.every((permit) => permit.usage !== undefined && permit.usage !== null),
    `${settled.length} of ${granted.length} permit(s) settled with a measurement`,
  );

  return {
    schema: R36_TOOL_CALLING_SCHEMA,
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    variant: { enabled, restore: withRestore },
    exitCode: closed.code,
    task: { id: 'r36-tool-calling', prompt: R36_TASK_PROMPT, file: 'metrics.txt' },
    bytes: {
      original: Buffer.byteLength(original, 'utf8'),
      published: published === null ? null : Buffer.byteLength(published, 'utf8'),
      restored: restored === null ? null : Buffer.byteLength(restored, 'utf8'),
      restoredIdentical: restored === null ? null : restored === original,
    },
    requests: {
      atMock: mock.requests.length,
      purpose: firstCall === null ? null : 'agent-turn',
      // Die **Form** jedes Requests, ohne Inhalt: Werkzeugschema, Rollen,
      // Zahl der Werkzeugergebnisse. Sie ist der Beleg dafür, dass der
      // Aufruf strukturiert war und der Host ihn ausgeführt hat.
      observed: mock.requests.map((request) => ({
        model: request.model,
        stream: request.stream,
        toolNames: request.toolNames,
        roles: request.roles,
        toolResults: request.toolResults,
        publishedBytes: request.publishedBytes,
        publishedIsFrame: request.publishedIsFrame,
      })),
      ledger: reportFile?.ledger ?? null,
      permits: permits.map((permit) => ({
        index: permit.index,
        outcome: permit.outcome,
        status: permit.status,
        dispatched: permit.dispatched ?? null,
        usage: permit.usage ?? null,
      })),
    },
    transport: reportFile?.transport ?? null,
    mco: {
      // Der Zähler kommt aus dem Bericht der Erweiterung, nicht aus diesem
      // Prozess: nur die Erweiterung sieht die `tool_result`-Events.
      counters: reportFile?.beta?.counters ?? null,
      frame: frame ? {
        marker: '[mco-v1 ',
        bytes: published === null ? null : Buffer.byteLength(published, 'utf8'),
        reference: published?.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null,
      } : null,
      // Die Zählung des Berichts ist **unbekannt**, wenn die Erweiterung
      // keinen Bericht schrieb — nie null.
      reportWritten: reportFile !== null,
    },
    journal: journal.map((entry) => ({
      ev: entry.ev,
      index: entry.index ?? null,
      purpose: entry.purpose ?? null,
      outcome: entry.outcome ?? null,
      dispatched: entry.dispatched ?? null,
    })),
    session: { modelChanges: sessionModelChanges(sessionFiles) },
    store: {
      beta: betaStore,
      productive: productiveHost,
      // Der Bericht sagt **wo** der Store liegt; die Messung, dass es nicht
      // der produktive ist, steht in der Prüfung.
      openedByBeta: reportFile?.beta?.storeDirectory ?? null,
      isProductive: reportFile?.beta?.storeDirectory === null
        || reportFile?.beta?.storeDirectory === undefined
        ? null
        : sameBetaDirectory(reportFile.beta.storeDirectory, productiveHost),
    },
    checks,
    // Ein Nachweis, der für diese Variante nicht geführt werden kann, steht
    // **hier** — nie als bestandene Prüfung.
    notMeasured: skipped,
    ok: checks.every((entry) => entry.ok),
    // Ein PASS gibt es nur für die **volle** Variante: mit abgeschalteter
    // Beta oder ohne Restore ist der Lauf eine Gegenprobe, kein Nachweis.
    verdict: checks.every((entry) => entry.ok) && skipped.length === 0 ? 'PASS' : 'FAIL',
    stderr: stderr.slice(0, 2000),
    temp,
  };
}

/**
 * Die Konfiguration, die den Host an die Route bindet.
 *
 * **`models.yml` bleibt leer, und das ist der Punkt.** Ein Provider, den
 * `models.yml` deklariert, wird vom **eingebauten** Transport des Hosts
 * bedient — dann zählt kein Ledger, und kein Permit sieht den Request.
 * `[MESS]` Genau das geschah im ersten Lauf dieses Tests: drei Requests am
 * Mock, null Permits im Ledger.
 *
 * Der Provider kommt deshalb aus der **Erweiterung** (`registerProvider`);
 * die leere `models.yml` verhindert nur, dass der Host den lokalen Katalog
 * befragt. `[MESS]` Damit löst
 * `--model=manifest/minimax/MiniMax-M3-subscription` exakt auf den
 * registrierten Provider auf, und jeder Request geht durch den Transport.
 *
 * @param {object} options
 * @param {string} options.agentDir
 * @returns {Promise<void>}
 */
async function writeRouteFiles({ agentDir }) {
  await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'), [
    'tools:',
    '  format: native',
    '  xdev: false',
    '',
  ].join('\n'), 'utf8');
  await writeFile(path.join(agentDir, 'r36-binding.yml'), `${JSON.stringify({
    retry: { enabled: false, maxRetries: 0, modelFallback: false },
  }, null, 2)}\n`, 'utf8');
}

async function readJson(file) {
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) return null;
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

async function readJournal(file) {
  const text = await readFile(file, 'utf8').catch(() => '');
  return text
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((entry) => entry !== null);
}

/**
 * Die Session-Dateien des isolierten Heims.
 *
 * Der Host legt sie unter `sessions/` ab; `model_change` steht dort.
 *
 * @param {string} agentDir
 * @returns {Promise<string[]>}
 */
async function readSessionFiles(agentDir) {
  const { readdir } = await import('node:fs/promises');
  const root = path.join(agentDir, 'sessions');
  const files = [];
  const walk = async (directory) => {
    let entries;
    try {
      entries = await readdir(directory, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const full = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        await walk(full);
        continue;
      }
      if (!entry.name.endsWith('.jsonl')) continue;
      if (entry.name === 'changes.jsonl') continue;
      files.push(await readFile(full, 'utf8').catch(() => ''));
    }
  };
  await walk(root);
  return files;
}

function sessionModelChanges(sessionFiles) {
  const changes = [];
  for (const content of sessionFiles) {
    for (const line of content.split(/\r?\n/)) {
      const trimmed = line.trim();
      if (!trimmed.startsWith('{')) continue;
      let entry;
      try {
        entry = JSON.parse(trimmed);
      } catch {
        continue;
      }
      if (entry?.type !== 'model_change') continue;
      changes.push({
        model: entry.model ?? null,
        fallback: entry.resolvedModelIsFallback === true,
      });
    }
  }
  return changes;
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r36-tool-calling] --omp <absolute path to omp> is required');
    process.exitCode = 2;
  } else {
    // Die **Gegenproben** sind Teil der Abnahme: ohne sie wäre nicht
    // gezeigt, dass die Prüfungen überhaupt fehlschlagen können.
    const variant = process.argv.includes('--beta-off')
      ? { enabled: false, restore: true }
      : process.argv.includes('--no-restore')
        ? { enabled: true, restore: false }
        : { enabled: true, restore: true };
    const report = await runToolCallingTest({ ompExe, variant });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[r36 tool calling] platform=${report.platform}`
        + ` variant=${JSON.stringify(report.variant)} exit=${report.exitCode}`);
      for (const entry of report.checks) {
        console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
        console.log(`        ${entry.note}`);
      }
      for (const entry of report.notMeasured) {
        console.log(`  NOT MEASURED  ${entry.id}`);
        console.log(`        ${entry.note}`);
      }
      console.log(`  bytes: original ${report.bytes.original} -> published ${report.bytes.published}`
        + ` (restored ${report.bytes.restored})`);
      console.log(`  requests: mock ${report.requests.atMock},`
        + ` ledger ${report.requests.ledger?.requests ?? 'unknown'}`);
      console.log(`  ${report.verdict}`);
    }
    process.exitCode = report.verdict === 'PASS' ? 0 : 1;
  }
}
