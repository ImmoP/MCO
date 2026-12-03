#!/usr/bin/env node
/**
 * TK-14/R45 — die **Offline-Preflight** der aufgabenbewussten Aggregation.
 *
 * ## Was sie beweist
 *
 * Sie fährt den **echten nativen OMP-Host** mit einem Loopback-Mock als
 * Modell und misst drei Fälle:
 *
 * - **Fall A** — die R44-Aufgabe und die R44-Fixture. Beide Arme (MCO aus,
 *   Aggregat an) bekommen **dieselben Bytes** und **dieselbe Aufgabe**. Der
 *   Mock antwortet **aus dem, was er bekommen hat**: im Arm A aus den 180
 *   Zeilen, im Arm B aus `Records:` und `Sum(...)` des Aggregats. Er ruft
 *   **kein** Restore — das ist die Behauptung, die gemessen wird;
 * - **Fall B** — eine **andere** Tabelle (andere Zeilenzahl, andere Werte).
 *   Die Erwartung wird hier **gerechnet**, nicht eingetragen: eine fest
 *   verdrahtete Zahl würde eine falsche Summe nicht bemerken;
 * - **Fall C** — fünf **Verweigerungen**: kein Tabellenergebnis, eine
 *   ungültige Zelle, eine zeilenbezogene Aufgabe, eine gruppierte Aufgabe
 *   und eine Aufgabe ohne erkennbaren Auftrag. In **keinem** Fall darf
 *   `[mco-aggregate` auf der Leitung erscheinen.
 *
 * ## Was sie **nicht** ist
 *
 * - **kein** Live-Lauf: der einzige Endpunkt ist ein Loopback-Mock auf
 *   `127.0.0.1`; es gibt **keinen** Provider-Request, keinen Key, kein
 *   Budget;
 * - **keine** Token-Messung: der Mock meldet eine feste `usage`. Die
 *   Byte-Zahlen sind **Bytes**, keine Tokens;
 * - **keine** neue Benchmark-Architektur: dieselbe Host-Anbindung
 *   (`fixtures/tk14-r35-local-beta-native.ts`), dieselbe Konfiguration
 *   (`packages/mco-config`), dieselbe Isolation (`scripts/tk14-r22-isolation.mjs`).
 *
 * Usage:
 *   node scripts/tk14-r45-offline-preflight.mjs --omp <absolute path to omp>
 *   node scripts/tk14-r45-offline-preflight.mjs --omp <path> --json
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import { sameBetaDirectory } from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';
import { fixtureText, R44_EXPECTED_ERROR_TOTAL, R44_TASK } from './tk14-r44-fixture.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r35-local-beta-native.ts');
const LIFECYCLE_FILE = 'tk14-r35-local-beta-lifecycle.jsonl';
const RESTORE_TOOL = 'mco_restore_original';
const TOOL_ID = 'call_mco_r45_read';
const MAX_CHILD_MS = 150_000;
const AGGREGATE_MARKER = '[mco-aggregate';
const FRAME_MARKER = '[mco-v1 ';

/** Die R44-Fixture — der Originaltext beider Arme im Fall A. */
const ORIGINAL = fixtureText();
const ORIGINAL_BYTES = Buffer.byteLength(ORIGINAL, 'utf8');

/** Eine **andere** Tabelle: andere Zeilenzahl, andere Werte, gleiche Form. */
function alternateFixture({ rows = 137 } = {}) {
  const lines = ['SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE'];
  for (let index = 0; index < rows; index += 1) {
    const errors = index === 5 ? 29 : index === 11 ? 71 : (index % 5);
    lines.push(`svc-${String(index).padStart(3, '0')}  ${2000 + index}  ${errors}  0.2000  stable`);
  }
  return { text: `${lines.join('\n')}\n`, rows, sum: expectedSum(rows) };
}

function expectedSum(rows) {
  let total = 0;
  for (let index = 0; index < rows; index += 1) {
    total += index === 5 ? 29 : index === 11 ? 71 : (index % 5);
  }
  return total;
}

/** Eine Tabelle derselben Größe, aber mit einer **ungültigen** Zelle. */
function brokenFixture() {
  const lines = ['SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE'];
  for (let index = 0; index < 140; index += 1) {
    const errors = index === 7 ? 'n/a' : (index % 4);
    lines.push(`svc-${String(index).padStart(3, '0')}  ${3000 + index}  ${errors}  0.3000  stable`);
  }
  return `${lines.join('\n')}\n`;
}

/**
 * Dieselbe Tabelle, aber **mit erlaubtem Zusatzoutput** am Ende.
 *
 * Der Wirt hängt an das Ergebnis eines Bash-Aufrufs seine eigenen Hinweise
 * (`Wall time: N.NN seconds`, `Command exited with code N`), und ein Modell
 * verkettet hinter dem Lesen gern einen zweiten Befehl. Beides gehört zum
 * Werkzeugergebnis und **nicht** zur Tabelle. Die Aggregation muss auch
 * dann zählen, wenn solche Zeilen hinter der Tabelle stehen — und darf
 * keine von ihnen als Zeile der Tabelle lesen.
 *
 * @returns {string}
 */
function extraOutputFixture() {
  const lines = ORIGINAL.replace(/\n$/, '').split('\n');
  // Eine Leerzeile **innerhalb** der Tabelle (zulässig) und danach die
  // Hinweise des Wirts (zulässig).
  return [
    ...lines.slice(0, 50),
    '',
    ...lines.slice(50),
    '',
    'Wall time: 1.23 seconds',
    '',
    'Command exited with code 0',
    '',
  ].join('\n');
}

function toolCallMessage(id, name, args) {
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

function toolResultText(requests, callId) {
  for (const body of requests) {
    for (const message of body?.messages ?? []) {
      if (message?.role !== 'tool' && message?.role !== 'toolResult') continue;
      if ((message?.tool_call_id ?? message?.toolCallId) !== callId) continue;
      return textOf(message);
    }
  }
  return null;
}

/**
 * Liest die zwei Zahlen aus dem, was das Modell **bekommen hat**.
 *
 * Zwei Wege, und beide sind zulässig:
 *
 * - das **Aggregat** trägt sie als `Records:` und `Sum(<SPALTE>):`;
 * - die **Rohtabelle** trägt sie als Zeilen, die gezählt und summiert
 *   werden müssen.
 *
 * Ein Ausschnitt trägt **keine** der beiden Formen; dann ist die Antwort
 * `null`, und der Mock kann die Aufgabe nicht lösen. Genau das ist der
 * Unterschied, den R45 behauptet: das Aggregat ist die **einzige**
 * kompakte Form, aus der die Antwort folgt.
 *
 * @param {string} payload
 * @returns {{ records: number, sum: number, from: 'aggregate'|'rows' }|null}
 */
function parsePublished(payload) {
  if (typeof payload !== 'string' || payload === '') return null;

  const aggregated = payload.match(/Records:\s*(\d+)[\s\S]*?Sum\([^)\r\n]*\):\s*(\d+)/);
  if (aggregated !== null) {
    return { records: Number(aggregated[1]), sum: Number(aggregated[2]), from: 'aggregate' };
  }

  const rows = payload.split('\n').filter((line) => /^svc-\d{3}\s/.test(line));
  if (rows.length === 0) return null;
  let sum = 0;
  for (const row of rows) {
    const parts = row.trim().split(/\s+/);
    const errors = Number.parseInt(parts[2], 10);
    if (!Number.isFinite(errors) || !/^\d+$/.test(parts[2])) return null;
    sum += errors;
  }
  return { records: rows.length, sum, from: 'rows' };
}

/**
 * Der Loopback-Mock. Er ist das **Modell**: er antwortet aus der Nutzlast,
 * die er tatsächlich bekommen hat, und ruft **kein** Restore-Werkzeug —
 * auch dann nicht, wenn es angeboten wird.
 *
 * @returns {Promise<object>}
 */
async function startMock() {
  const requests = [];
  const answers = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    req.on('data', (chunk) => { buffers.push(chunk); });
    req.on('end', () => {
      let body = {};
      try { body = JSON.parse(Buffer.concat(buffers).toString('utf8')); } catch { /* shape */ }
      requests.push(body);
      const toolMessages = Array.isArray(body?.messages)
        ? body.messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult')
        : [];
      const read = toolMessages.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === TOOL_ID);
      const published = read === undefined ? '' : textOf(read);
      const computed = read === undefined ? null : parsePublished(published);

      const offersTools = Array.isArray(body?.tools) && body.tools.length > 0;
      let message;
      if (!offersTools) {
        message = { role: 'assistant', content: 'Use when relevant.' };
      } else if (read === undefined) {
        message = toolCallMessage(TOOL_ID, 'bash', { command: 'cat metrics.txt' });
      } else if (computed !== null) {
        message = {
          role: 'assistant',
          content: `services=${computed.records} errors=${computed.sum}`,
        };
      } else {
        message = { role: 'assistant', content: 'MCO_R45_PREFLIGHT_INCOMPLETE' };
      }
      if (typeof message.content === 'string' && message.content !== '') {
        answers.push(message.content);
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r45',
          object: 'chat.completion',
          created: 100,
          model: 'fixture',
          choices: [{ index: 0, message, finish_reason: finished }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }));
        return;
      }
      res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const delta = message.tool_calls
        ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
        : { role: 'assistant', content: message.content };
      const chunk = (fragment, reason) => JSON.stringify({
        id: 'chatcmpl-mco-r45',
        object: 'chat.completion.chunk',
        created: 100,
        model: 'fixture',
        choices: [{ index: 0, delta: fragment, finish_reason: reason }],
      });
      res.write('data: ' + chunk(delta, null) + '\n\n');
      res.write('data: ' + chunk({}, finished) + '\n\n');
      res.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    answers,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

function finalAnswer(answers) {
  for (const text of [...answers].reverse()) {
    if (typeof text === 'string' && text !== '') return text;
  }
  return null;
}

/**
 * Zählt, was **übertragen** wurde.
 *
 * `aggregatePublications` zählt die `tool_result`-Ereignisse, die ein
 * Aggregat trugen; `requestsCarryingTheAggregate` zählt die Requests, in
 * denen es (der Host sendet die Konversation erneut) wieder mitfuhr.
 *
 * @param {Array<object>} requests
 * @returns {object}
 */
function analyzeTransmission(requests) {
  let requestsCarryingTheAggregate = 0;
  let toolCalls = 0;
  let restoreCalls = 0;
  // A publication is **one** `tool_result` event. The host re-sends the whole
  // conversation in every later request, so counting per request would count
  // one publication once per turn.
  const aggregateCallIds = new Set();
  const frameCallIds = new Set();
  for (const body of requests) {
    let carries = false;
    for (const message of body?.messages ?? []) {
      const isToolResult = message?.role === 'tool' || message?.role === 'toolResult';
      const text = textOf(message);
      if (isToolResult && typeof text === 'string') {
        const callId = message?.tool_call_id ?? message?.toolCallId;
        if (typeof callId !== 'string') continue;
        if (text.startsWith(AGGREGATE_MARKER)) {
          aggregateCallIds.add(callId);
          carries = true;
        } else if (text.startsWith(FRAME_MARKER)) {
          frameCallIds.add(callId);
        }
      }
      if (message?.role === 'assistant') {
        for (const call of message?.tool_calls ?? []) {
          toolCalls += 1;
          if (call?.function?.name === RESTORE_TOOL) restoreCalls += 1;
        }
      }
    }
    if (carries) requestsCarryingTheAggregate += 1;
  }
  // The **whole** request bodies: the number a context budget actually pays.
  // It includes the tool schemas, the system prompt and the conversation, so
  // it is the only figure in which the restore schema's cost is visible.
  let transmittedBytes = 0;
  for (const body of requests) transmittedBytes += Buffer.byteLength(JSON.stringify(body), 'utf8');
  return {
    requests: requests.length,
    aggregates: aggregateCallIds.size,
    framesPublished: frameCallIds.size,
    requestsCarryingTheAggregate,
    toolCalls,
    restoreCalls,
    transmittedBytes,
  };
}

function measureRestoreSchemaOnTheWire(requests) {
  let requestsCarryingIt = 0;
  let shape = null;
  for (const body of requests) {
    const tools = Array.isArray(body?.tools) ? body.tools : [];
    const restore = tools.find((tool) => tool?.function?.name === RESTORE_TOOL
      || tool?.name === RESTORE_TOOL);
    if (restore === undefined) continue;
    requestsCarryingIt += 1;
    if (shape === null) shape = restore;
  }
  return {
    present: shape !== null,
    requestsCarryingIt,
    bytes: shape === null ? null : Buffer.byteLength(JSON.stringify(shape), 'utf8'),
  };
}

export function fingerprintDirectory(directory) {
  if (!existsSync(directory)) return { entries: 0, digest: 'absent' };
  const hash = createHash('sha256');
  let entries = 0;
  const walk = (current) => {
    for (const name of readdirSync(current).sort()) {
      const full = path.join(current, name);
      const info = statSync(full);
      if (info.isDirectory()) { walk(full); continue; }
      entries += 1;
      hash.update(name, 'utf8');
      hash.update('\0', 'utf8');
      hash.update(readFileSync(full));
      hash.update('\0', 'utf8');
    }
  };
  walk(directory);
  return { entries, digest: hash.digest('hex') };
}

/**
 * Fährt **einen** Lauf über den echten nativen Host.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @param {boolean} options.enable MCO-V1 an (`true`) oder aus (`false`)
 * @param {boolean} options.aggregate die Aggregation erlauben
 * @param {string} options.id der Name des Laufs
 * @param {string} options.text das Werkzeugergebnis, das die Datei trägt
 * @param {string} options.prompt die Aufgabe
 * @returns {Promise<object>}
 */
export async function runCase({ ompExe, enable, aggregate, id, text, prompt }) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r45-preflight-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, betaStore, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(path.join(project, R44_TASK.file), text, 'utf8');

  const originalBytes = Buffer.byteLength(text, 'utf8');
  const productiveHost = defaultOriginalStoreDirectory();
  const productiveIsolated = defaultOriginalStoreDirectory({
    env: isolatedRunEnvironment({ root: isolationRoot }),
  });
  const beforeHost = fingerprintDirectory(productiveHost);

  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }

  const childEnvironment = {
    ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }),
    PI_CODING_AGENT_DIR: agentDir,
  };
  const configFile = resolveConfigPaths({
    platform: process.platform,
    env: childEnvironment,
    baseEnv: {},
    cwd: project,
  }).global;
  await mkdir(path.dirname(configFile), { recursive: true });
  // Die **Konfiguration allein** aktiviert den Beta und die Aggregation. Es
  // gibt keinen zusätzlichen Schalter und keine Laboratoriumsvariable.
  await writeFile(configFile, [
    `// MCO-V1 local beta (R45 offline preflight, ${id}).`,
    JSON.stringify({
      v1: {
        enabled: enable === true,
        mode: 'local-beta',
        aggregate: { enabled: enable === true && aggregate === true },
      },
    }),
    '',
  ].join('\n'), 'utf8');

  const mock = await startMock();
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r45:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO R45 Preflight Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title', '--no-skills',
    '--model=mco-r45/fixture',
    '--approval-mode=yolo',
    // The restore tool is registered by the beta. Without the beta there is
    // no such tool, and naming it would make the host refuse its registry.
    '--tools=' + (enable ? 'bash,' + RESTORE_TOOL : 'bash'),
    '--max-time=120', '-p',
    '--extension=' + EXTENSION,
    prompt,
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      MCO_R35_BETA_STORE_DIR: betaStore,
      NO_COLOR: '1',
    },
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stderr = '';
  child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8').slice(0, 4096); });
  const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
  const closed = new Promise((resolve) => {
    child.on('error', () => resolve({ code: null }));
    child.on('close', (code) => resolve({ code }));
  });
  const result = await closed;
  clearTimeout(timer);
  await mock.close();

  const afterHost = fingerprintDirectory(productiveHost);
  const productiveUntouched = beforeHost.digest === afterHost.digest
    && beforeHost.entries === afterHost.entries;

  const lifecycleText = await readFile(path.join(agentDir, LIFECYCLE_FILE), 'utf8').catch(() => '');
  const lifecycle = lifecycleText
    .split('\n')
    .filter((line) => line.trim().startsWith('{'))
    .map((line) => { try { return JSON.parse(line); } catch { return null; } })
    .filter((entry) => entry !== null);
  const installed = lifecycle.find((entry) => entry.ev === 'installed') ?? null;
  const sessionStart = lifecycle.find((entry) => entry.ev === 'session-start') ?? null;

  const published = toolResultText(mock.requests, TOOL_ID);
  const answer = finalAnswer(mock.answers);
  const transmission = analyzeTransmission(mock.requests);
  const restoreSchema = measureRestoreSchemaOnTheWire(mock.requests);
  const parsed = published === null ? null : parsePublished(published);

  const checks = [];
  const check = (cid, ok, note) => checks.push({ id: cid, ok: ok === true, note });

  check('the-run-finished-without-an-error', result.code === 0,
    `the host exited with ${String(result.code)}`);
  check('the-productive-store-was-not-touched', productiveUntouched,
    `entries ${beforeHost.entries} -> ${afterHost.entries}`);
  check('the-beta-did-not-use-the-isolated-productive-store',
    !existsSync(productiveIsolated) || fingerprintDirectory(productiveIsolated).entries === 0,
    'the isolated productive default stayed empty');

  if (enable === true) {
    const openedStore = installed?.storeDirectory ?? null;
    check('the-configuration-alone-activated-the-beta',
      installed !== null && installed.installed === true,
      'config.jsonc named local-beta; no environment variable was set');
    check('the-extension-was-admitted',
      sessionStart !== null && sessionStart.admitted === true && sessionStart.opened === true,
      'the beta opened its own store in the real host');
    check('the-beta-opened-the-declared-store',
      openedStore !== null && sameBetaDirectory(openedStore, betaStore),
      'the declared beta root and the opened store are one directory');
    check('the-beta-store-is-not-the-productive-store',
      openedStore !== null && !sameBetaDirectory(openedStore, productiveHost),
      'the beta root is a sibling of the productive store, never it');
  } else {
    check('a-disabled-beta-installs-nothing',
      installed !== null && installed.installed === false && installed.code !== null,
      'the off configuration leaves the host untouched');
  }

  const ok = checks.every((entry) => entry.ok);
  // A run copies the whole agent home; keeping it for a green case leaked
  // ~148 MB per case and filled the disk. A **failed** case keeps its
  // directory, because that is the one somebody has to read.
  if (ok) await rm(temp, { recursive: true, force: true });

  return {
    id,
    enable,
    aggregate,
    exitCode: result.code,
    checks,
    ok,
    answer,
    publishedBytes: published === null ? null : Buffer.byteLength(published, 'utf8'),
    publishedStartsWithAggregate: published !== null && published.startsWith(AGGREGATE_MARKER),
    publishedStartsWithFrame: published !== null && published.startsWith(FRAME_MARKER),
    publishedIsByteIdenticalToTheFile: published === text,
    published,
    parsed,
    transmission,
    restoreSchema,
    originalBytes,
    betaStore,
    stderr: stderr.slice(0, 2000),
    temp: ok ? null : temp,
  };
}

function solvedAnswer(answer, records, sum) {
  return answer === `services=${records} errors=${sum}`;
}

/**
 * Fährt **alle** Fälle und vergleicht sie.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @returns {Promise<object>}
 */
export async function runOfflinePreflight({ ompExe } = {}) {
  // ---------------------------------------------------------------- Fall A
  const off = await runCase({
    ompExe, enable: false, aggregate: false, id: 'A-off',
    text: ORIGINAL, prompt: R44_TASK.prompt,
  });
  const on = await runCase({
    ompExe, enable: true, aggregate: true, id: 'A-aggregate',
    text: ORIGINAL, prompt: R44_TASK.prompt,
  });

  // ---------------------------------------------------------------- Fall B
  const alternate = alternateFixture();
  const alternateCase = await runCase({
    ompExe, enable: true, aggregate: true, id: 'B-aggregate',
    text: alternate.text, prompt: R44_TASK.prompt,
  });

  // ---------------------------------------------------------------- Fall C
  const negative = await Promise.all([
    runCase({
      ompExe, enable: true, aggregate: true, id: 'C-not-a-table',
      text: 'The metrics file could not be parsed.\nIt contains 42 lines of prose.\n',
      prompt: R44_TASK.prompt,
    }),
    runCase({
      ompExe, enable: true, aggregate: true, id: 'C-invalid-cell',
      text: brokenFixture(), prompt: R44_TASK.prompt,
    }),
    runCase({
      ompExe, enable: true, aggregate: true, id: 'C-row-level-task',
      text: ORIGINAL,
      prompt: R44_TASK.prompt + ' Name the service with the most errors.',
    }),
    runCase({
      ompExe, enable: true, aggregate: true, id: 'C-no-task',
      text: ORIGINAL, prompt: 'Describe metrics.txt briefly.',
    }),
    runCase({
      ompExe, enable: true, aggregate: true, id: 'C-grouped-task',
      text: ORIGINAL,
      prompt: R44_TASK.prompt + ' Report the sum of errors per service type.',
    }),
  ]);

  // ---------------------------------------------------------------- Fall D
  // Erlaubter Zusatzoutput: die Aggregation muss auch dann zählen, wenn das
  // Werkzeugergebnis mehr enthält als die Tabelle — und darf keine der
  // Zusatzzeilen als Zeile der Tabelle lesen.
  const extraOutput = await runCase({
    ompExe, enable: true, aggregate: true, id: 'D-extra-output',
    text: extraOutputFixture(), prompt: R44_TASK.prompt,
  });

  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  // Fall A: beide Arme lösen die Aufgabe, ohne Restore, mit zwei Requests.
  const offSolved = solvedAnswer(off.answer, R44_TASK.expectServiceCount, R44_EXPECTED_ERROR_TOTAL);
  const onSolved = solvedAnswer(on.answer, R44_TASK.expectServiceCount, R44_EXPECTED_ERROR_TOTAL);
  check('A/off-solved-the-task', offSolved,
    `answer ${JSON.stringify(off.answer)}`);
  check('A/aggregate-solved-the-task', onSolved,
    `answer ${JSON.stringify(on.answer)}`);
  check('A/off-delivered-the-raw-table',
    off.publishedBytes === ORIGINAL_BYTES,
    `${String(off.publishedBytes)} of ${ORIGINAL_BYTES} bytes`);
  check('A/aggregate-was-published',
    on.publishedStartsWithAggregate === true,
    'the tool result carries the aggregate marker');
  check('A/aggregate-cannot-carry-the-rows',
    on.published !== null && !/^svc-\d{3}\s/m.test(on.published),
    'the aggregate carries no service row');
  check('A/aggregate-answered-from-the-aggregate-alone',
    on.parsed?.from === 'aggregate',
    `the mock read its numbers from ${String(on.parsed?.from)}`);
  check('A/no-restore-was-called-in-either-arm',
    off.transmission.restoreCalls === 0 && on.transmission.restoreCalls === 0,
    `A-off=${off.transmission.restoreCalls} A-aggregate=${on.transmission.restoreCalls}`);
  check('A/no-frame-was-published',
    off.transmission.framesPublished === 0
      && on.transmission.framesPublished === 0,
    `A-off=${off.transmission.framesPublished} A-aggregate=${on.transmission.framesPublished}`);
  check('A/both-arms-took-two-requests',
    off.transmission.requests === 2 && on.transmission.requests === 2,
    `A-off=${off.transmission.requests} A-aggregate=${on.transmission.requests}`);

  // **Phase 4: MCO verursacht keinen zusätzlichen Modellrequest.**
  //
  // Die Aussage ist nur dann belastbar, wenn beide Arme **denselben**
  // Request-Ablauf hatten. Deshalb wird nicht nur "2 Requests" behauptet,
  // sondern die **Gleichheit** der beiden Arme geprüft: MCO darf keinen
  // Request hinzufügen. Der Aggregat-Zweig ersetzt **keinen** Request,
  // er macht nur das **Ergebnis** eines vorhandenen Requests kleiner.
  check('A/the-aggregate-arm-took-no-more-requests-than-the-raw-arm',
    on.transmission.requests <= off.transmission.requests,
    `A-off=${off.transmission.requests} A-aggregate=${on.transmission.requests}`);
  check('A/the-aggregate-arm-took-no-more-tool-calls-than-the-raw-arm',
    on.transmission.toolCalls <= off.transmission.toolCalls,
    `A-off=${off.transmission.toolCalls} A-aggregate=${on.transmission.toolCalls}`);

  // Die **übertragene** Kontextmenge — inklusive Werkzeugschemata und
  // Systemprompt — ist die Größe, die ein Budget bezahlt. Sie muss mit MCO
  // **kleiner** sein: die Ersparnis am Werkzeugergebnis muss den Preis des
  // Restore-Schemas übersteigen, das der Beta in **jedem** Request mitführt.
  check('A/the-transmitted-bytes-are-lower-with-the-aggregate',
    on.transmission.transmittedBytes < off.transmission.transmittedBytes,
    `A-off=${off.transmission.transmittedBytes} `
      + `A-aggregate=${on.transmission.transmittedBytes} bytes`);

  // Und dieselbe Aussage für den **zweiten** Datensatz: die Ersparnis ist
  // kein Zufall der ersten Tabelle.
  check('B/the-alternate-table-was-compressed-as-well',
    alternateCase.transmission.transmittedBytes
      < off.transmission.transmittedBytes,
    `A-off=${off.transmission.transmittedBytes} `
      + `B-aggregate=${alternateCase.transmission.transmittedBytes} bytes`);
  check('B/the-alternate-arm-took-no-more-requests-than-the-raw-arm',
    alternateCase.transmission.requests <= off.transmission.requests,
    `A-off=${off.transmission.requests} `
      + `B-aggregate=${alternateCase.transmission.requests}`);
  check('B/no-restore-was-called',
    alternateCase.transmission.restoreCalls === 0,
    `restore calls: ${alternateCase.transmission.restoreCalls}`);

  // Fall B: die Zahlen werden **gerechnet**, nicht eingetragen.
  const alternateSolved = solvedAnswer(alternateCase.answer, alternate.rows, alternate.sum);
  check('B/the-aggregate-recomputed-the-numbers', alternateSolved,
    `expected services=${alternate.rows} errors=${alternate.sum}; `
      + `answer ${JSON.stringify(alternateCase.answer)}`);
  check('B/the-second-table-differs-from-the-first',
    alternateCase.parsed?.records !== R44_TASK.expectServiceCount
      || alternateCase.parsed?.sum !== R44_EXPECTED_ERROR_TOTAL,
    `B=${String(alternateCase.parsed?.records)}/${String(alternateCase.parsed?.sum)} `
      + `A=${R44_TASK.expectServiceCount}/${R44_EXPECTED_ERROR_TOTAL}`);

  // Fall C: keine Verweigerung darf ein Aggregat veröffentlichen.
  for (const run of negative) {
    check(`C/${run.id}/no-aggregate-was-published`,
      run.publishedStartsWithAggregate === false,
      'the aggregate gate must decline');
    check(`C/${run.id}/no-service-row-was-invented`,
      run.published === null || run.parsed === null || run.parsed.from !== 'aggregate',
      `the mock read its numbers from ${String(run.parsed?.from ?? 'nothing')}`);
  }

  // **Der sichere Durchlass.** Ein Werkzeugergebnis, das **keine**
  // antwortbare Tabelle ist, darf **kein** Aggregat tragen und **keine**
  // Zeile erfinden. Das ist der wichtigste Negativfall — ein Beta, der
  // bei einem unpassenden Ergebnis Zahlen ausgibt, wäre **still erfundene
  // Daten** für das Modell.
  //
  // Der **selektive Rahmen** ist ein **eigenes** Verfahren und bleibt
  // unberührt: er greift, sobald das Ergebnis das Größenfenster
  // überschreitet, und das ist **nicht** der Aggregatpfad. Deshalb wird
  // hier nur der Aggregatpfad geprüft.
  for (const run of negative) {
    check(`C/${run.id}/no-restore-was-called`,
      run.transmission.restoreCalls === 0,
      `restore calls: ${run.transmission.restoreCalls}`);
    check(`C/${run.id}/no-aggregate-was-published`,
      run.transmission.aggregates === 0,
      `aggregates published: ${run.transmission.aggregates}`);
  }

  // Ein Ergebnis **unterhalb** des Größenfensters geht in **beiden** Pfaden
  // **bytegleich** durch: kein Rahmen, kein Aggregat, kein Umbau. Das ist
  // der stärkste Durchlass-Beweis, weil dort nichts entschieden werden
  // musste.
  const notATable = negative.find((run) => run.id === 'C-not-a-table');
  check('C/not-a-table/the-original-was-delivered-unchanged',
    notATable.publishedIsByteIdenticalToTheFile === true,
    `${String(notATable.publishedBytes)} bytes, byte-identical=${String(notATable.publishedIsByteIdenticalToTheFile)}`);
  check('C/not-a-table/below-the-selective-window',
    notATable.publishedStartsWithFrame === false,
    'a result below the window is passed through by both paths');
  check('C/not-a-table/no-frame-was-published',
    notATable.transmission.framesPublished === 0,
    `frames published: ${notATable.transmission.framesPublished}`);

  // Fall D: erlaubter Zusatzoutput ändert die Zahl der Sätze nicht.
  const extraOutputSolved = solvedAnswer(
    extraOutput.answer, R44_TASK.expectServiceCount, R44_EXPECTED_ERROR_TOTAL);
  check('D/the-aggregate-was-published-despite-the-extra-output',
    extraOutput.publishedStartsWithAggregate === true,
    'the aggregate gate must accept a result with permitted extra output');
  check('D/the-extra-output-did-not-change-the-numbers',
    extraOutputSolved,
    `expected services=${R44_TASK.expectServiceCount} `
      + `errors=${R44_EXPECTED_ERROR_TOTAL}; `
      + `answer ${JSON.stringify(extraOutput.answer)}`);
  check('D/the-extra-output-was-not-counted-as-a-row',
    extraOutput.parsed?.records === R44_TASK.expectServiceCount
      && extraOutput.parsed?.sum === R44_EXPECTED_ERROR_TOTAL,
    `the aggregate reported ${String(extraOutput.parsed?.records)}`
      + `/${String(extraOutput.parsed?.sum)}`);
  check('D/no-restore-was-called',
    extraOutput.transmission.restoreCalls === 0,
    `restore calls: ${extraOutput.transmission.restoreCalls}`);
  check('D/the-run-took-two-requests',
    extraOutput.transmission.requests === 2,
    `requests: ${extraOutput.transmission.requests}`);

  const payload = {
    originalBytes: ORIGINAL_BYTES,
    armAOffBytes: off.publishedBytes,
    armBAggregateBytes: on.publishedBytes,
    aggregateSavingsBytes: on.publishedBytes === null
      ? null
      : ORIGINAL_BYTES - on.publishedBytes,
    aggregateSavingsRatio: on.publishedBytes === null
      ? null
      : (ORIGINAL_BYTES - on.publishedBytes) / ORIGINAL_BYTES,
    // Das Schema des Restore-Werkzeugs fährt in **jedem** Request mit, weil
    // der Host seine Werkzeugliste vor dem Sitzungsstart baut. Das ist eine
    // Eigenschaft der Architektur, nicht der Aggregation — aber es ist ein
    // Preis, also wird er genannt.
    restoreSchemaBytesPerRequest: on.restoreSchema.bytes,
    restoreSchemaRequests: on.restoreSchema.requestsCarryingIt,
    // Die **Nettorechnung**, soweit sie offline messbar ist: die Ersparnis am
    // Werkzeugergebnis minus das Schema des Restore-Werkzeugs, das der Beta
    // in jedem Request mitführt (es ist registriert, auch wenn die Aufgabe
    // es nicht braucht).
    restoreSchemaOverheadBytes: on.restoreSchema.bytes === null
      ? null
      : on.restoreSchema.bytes * on.transmission.requests,
    netBytes: on.publishedBytes === null || on.restoreSchema.bytes === null
      ? null
      : (ORIGINAL_BYTES - on.publishedBytes)
        - (on.restoreSchema.bytes * on.transmission.requests),
    // Fall D: dieselbe Rechnung für den Lauf mit erlaubtem Zusatzoutput. Der
    // **Zusatzoutput** zählt zur Ersparnis, weil er mitgeliefert wurde und
    // nun wegfällt — die Tabelle selbst ist unverändert.
    extraOutputOriginalBytes: Buffer.byteLength(extraOutputFixture(), 'utf8'),
    extraOutputPublishedBytes: extraOutput.publishedBytes,
    extraOutputSavingsBytes: extraOutput.publishedBytes === null
      ? null
      : Buffer.byteLength(extraOutputFixture(), 'utf8') - extraOutput.publishedBytes,
    extraOutputRestoreSchemaOverheadBytes: extraOutput.restoreSchema.bytes === null
      ? null
      : extraOutput.restoreSchema.bytes * extraOutput.transmission.requests,
    extraOutputNetBytes: extraOutput.publishedBytes === null
      || extraOutput.restoreSchema.bytes === null
      ? null
      : (Buffer.byteLength(extraOutputFixture(), 'utf8') - extraOutput.publishedBytes)
        - (extraOutput.restoreSchema.bytes * extraOutput.transmission.requests),
    // Die **übertragene** Kontextmenge beider Arme — inklusive Schemata und
    // Systemprompt. Sie ist die Größe, die ein Budget bezahlt.
    transmittedBytesOff: off.transmission.transmittedBytes,
    transmittedBytesAggregate: on.transmission.transmittedBytes,
    transmittedSavingsBytes: off.transmission.transmittedBytes - on.transmission.transmittedBytes,
    transmittedSavingsRatio: off.transmission.transmittedBytes === 0 ? null
      : (off.transmission.transmittedBytes - on.transmission.transmittedBytes)
        / off.transmission.transmittedBytes,
  };

  return {
    schema: 'mco-r45-offline-preflight/v1',
    platform: process.platform,
    arch: process.arch,
    task: { id: R44_TASK.id, prompt: R44_TASK.prompt },
    expectations: {
      recordCount: R44_TASK.expectServiceCount,
      columnSum: R44_EXPECTED_ERROR_TOTAL,
      alternateRowCount: alternate.rows,
      alternateColumnSum: alternate.sum,
    },
    cases: {
      'A-off': off,
      'A-aggregate': on,
      'D-extra-output': extraOutput,
      'B-aggregate': alternateCase,
      ...Object.fromEntries(negative.map((run) => [run.id, run])),
    },
    payload,
    checks,
    ok: checks.every((entry) => entry.ok),
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r45-offline-preflight] --omp <absolute path to omp> is required');
    process.exitCode = 1;
  } else {
    const report = await runOfflinePreflight({ ompExe });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[r45 offline preflight] platform=${report.platform} task=${report.task.id}`);
      for (const entry of report.checks) {
        console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
        if (!entry.ok) console.log(`        ${entry.note}`);
      }
      for (const [id, run] of Object.entries(report.cases)) {
        console.log(`  ${id}: requests ${run.transmission.requests}`
          + `  restores ${run.transmission.restoreCalls}`
          + `  bytes ${run.originalBytes} -> ${String(run.publishedBytes)}`
          + `  aggregate=${String(run.publishedStartsWithAggregate)}`
          + `  answer=${JSON.stringify(run.answer)}`);
      }
      console.log(`  payload: ${JSON.stringify(report.payload)}`);
      console.log(`  ${report.ok ? 'OK' : 'FAILED'}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  }
}
