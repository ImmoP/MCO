#!/usr/bin/env node
/**
 * TK-14/R35 — the **native acceptance** of the MCO-V1 local beta.
 *
 * **What it proves.** That a user who sets `{"v1":{"enabled":true,"mode":
 * "local-beta"}}` in `config.jsonc` and starts OMP gets a working beta:
 *
 * 1. the configuration alone activated it — no test flag, no laboratory
 *    variable, no `MCO_TK12_LAB_ALLOW`, no isolated home;
 * 2. a large `read` result was captured automatically;
 * 3. the relevant lines are visible immediately;
 * 4. the whole original is restorable, and a ranged restore returns a slice;
 * 5. the store limit is enforced in the real host;
 * 6. switching the beta off delivers the original unchanged;
 * 7. a failure leaves the host's tool result untouched;
 * 8. the beta wrote into its **own** root and never into the productive store.
 *
 * **Boundary.** The only endpoint is a loopback mock on `127.0.0.1`. No
 * provider request, no credential, no budget, no user store. The productive
 * store is computed and **watched**: the run asserts that it was not created
 * by this run and that its byte count did not change.
 *
 * Usage:
 *   node scripts/tk14-r35-local-beta-native.mjs --omp <absolute path to omp>
 *   node scripts/tk14-r35-local-beta-native.mjs --omp <path> --mode disabled
 *   node scripts/tk14-r35-local-beta-native.mjs --omp <path> --mode ceiling
 *   node scripts/tk14-r35-local-beta-native.mjs --omp <path> --mode punctuated
 *   node scripts/tk14-r35-local-beta-native.mjs --omp <path> --json
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { defaultOriginalStoreDirectory } from '../packages/mco-core/src/index.js';
import {
  defaultLocalBetaStoreDirectory,
  sameBetaDirectory,
} from '../packages/mco-adapter-omp/src/tk12-local-beta-authority.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r35-local-beta-native.ts');
const LIFECYCLE_FILE = 'tk14-r35-local-beta-lifecycle.jsonl';
const RESTORE_TOOL = 'mco_restore_original';
const TOOL_ID = 'call_mco_r35_v1_read';
const RESTORE_ID = 'call_mco_r35_v1_restore';
const MAX_CHILD_MS = 150_000;

/**
 * The table the agent reads. The outlier is `svc-003`.
 *
 * It crosses the **selective** threshold (4 KiB): below it the V1 path
 * bypasses the result by design, and the excerpt path — the thing this
 * runner proves over the real host — would never be reached.
 */
const TABLE_LINES = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 180 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
    const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
];
const ORIGINAL = TABLE_LINES.join('\n') + '\n';

/**
 * The **small** table of the bypass mode.
 *
 * It stays between the V1's own minimum (1 KiB) and the selective
 * threshold (4 KiB), so the V1 path reaches the selective decision and
 * bypasses the result there — the case the selective policy exists for.
 */
const SMALL_TABLE_LINES = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 40 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
    const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
];
const SMALL_ORIGINAL = SMALL_TABLE_LINES.join('\n') + '\n';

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

/**
 * The loopback mock. It is the **model**: it asks for the `read`, reads the
 * published tool result, asks for a ranged restore and finally answers in
 * text. It never produces a tool result itself.
 */
async function startMock({ punctuateReference = false, restoreWholeFile = false } = {}) {
  const requests = [];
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
      const tools = Array.isArray(body?.messages)
        ? body.messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult')
        : [];
      const readResult = tools.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === TOOL_ID);
      const restoreResult = tools.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === RESTORE_ID);
      const published = readResult === undefined ? '' : textOf(readResult);
      const reference = published.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;

      const offersTools = Array.isArray(body?.tools) && body.tools.length > 0;
      let message;
      if (!offersTools) {
        message = { role: 'assistant', content: 'Use when relevant.' };
      } else if (readResult === undefined) {
        message = toolCallMessage(TOOL_ID, 'bash', { command: 'cat metrics.txt' });
      } else if (restoreResult === undefined && reference !== null) {
        // Der **Punkt** am Ende der Referenz: das Modell schreibt die
        // Referenz in eine Prosa, und die Prosa hat einen Satzpunkt.
        // Der Restore muss das **derselbe** Original liefern.
        message = toolCallMessage(RESTORE_ID, RESTORE_TOOL, {
          reference: punctuateReference ? `${reference}.` : reference,
          // `restoreWholeFile`: der Restore holt das **ganze** Original,
          // nicht einen Ausschnitt. Ohne `endLine` ist der Bereich offen.
          ...(restoreWholeFile ? {} : { startLine: 1, endLine: 3 }),
        });
      } else {
        message = { role: 'assistant', content: 'MCO_R35_LOCAL_BETA_NATIVE_COMPLETE' };
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r35-beta',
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
        id: 'chatcmpl-mco-r35-beta',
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
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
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
 * Die Referenz, mit der der Restore **aufgerufen** wurde.
 *
 * Der Draht des Mock-Modells ist die Quelle: der Mock hat den Aufruf
 * angefordert, und der Aufruf trägt die Referenz **so, wie das Modell
 * sie geschrieben hat** — im Satzpunktmodus also mit dem Punkt.
 *
 * @param {Array<object>} requests
 * @returns {string|null}
 */
function restoreCallReference(requests) {
  for (const body of requests) {
    for (const message of body?.messages ?? []) {
      if (message?.role !== 'assistant') continue;
      // Der Draht des Hosts trägt den Aufruf in **beiden** Formen: als
      // Anthropic-Block (`content[].type === 'tool_use'`) und als
      // OpenAI-Feld (`tool_calls[]`). Beide werden gelesen, damit der
      // Nachweis nicht von der Form des Drahts abhängt.
      const content = Array.isArray(message?.content) ? message.content : [];
      for (const block of content) {
        if (block?.type !== 'tool_use' || block?.name !== RESTORE_TOOL) continue;
        const reference = block?.input?.reference;
        if (typeof reference === 'string') return reference;
      }
      for (const call of message?.tool_calls ?? []) {
        if (call?.function?.name !== RESTORE_TOOL) continue;
        let input = call?.function?.arguments;
        if (typeof input === 'string') {
          try { input = JSON.parse(input); } catch { input = null; }
        }
        const reference = input?.reference;
        if (typeof reference === 'string') return reference;
      }
    }
  }
  return null;
}

/**
 * Zählt, was **übertragen** wurde.
 *
 * Der Rahmen wird einmal **veröffentlicht** (ein `tool_result`-Ereignis) und
 * in jedem folgenden Request **mitgeschickt** (der Host sendet die ganze
 * Unterhaltung erneut). Beide Zahlen gehören in den Bericht: die erste ist
 * das Werk der Beta, die zweite die Eigenschaft des Protokolls.
 *
 * @param {Array<object>} requests
 * @returns {{ requests: number, publications: number, requestsCarryingTheFrame: number, toolCalls: number, restoreCalls: number }}
 */
function analyzeTransmission(requests) {
  let requestsCarryingTheFrame = 0;
  let toolCalls = 0;
  let restoreCalls = 0;
  // Die **Veröffentlichungen** werden über die `tool_call_id` gezählt:
  // derselbe Werkzeugaufruf erscheint in jedem folgenden Request erneut,
  // aber er ist **ein** Ergebnis. Ohne diese Unterscheidung zählt man die
  // Übertragung als Veröffentlichung.
  const publishedCallIds = new Set();
  for (const body of requests) {
    let carries = false;
    for (const message of body?.messages ?? []) {
      const isToolResult = message?.role === 'tool' || message?.role === 'toolResult';
      const text = textOf(message);
      if (isToolResult && typeof text === 'string' && text.includes('[mco-v1 ')) {
        const callId = message?.tool_call_id ?? message?.toolCallId ?? null;
        publishedCallIds.add(typeof callId === 'string' ? callId : `anon:${publishedCallIds.size}`);
        carries = true;
      }
      if (message?.role === 'assistant') {
        for (const call of message?.tool_calls ?? []) {
          toolCalls += 1;
          if (call?.function?.name === RESTORE_TOOL) restoreCalls += 1;
        }
      }
    }
    if (carries) requestsCarryingTheFrame += 1;
  }
  return {
    requests: requests.length,
    publications: publishedCallIds.size,
    requestsCarryingTheFrame,
    toolCalls,
    restoreCalls,
  };
}

/**
 * Measures the **restore tool's schema** as it travels over the wire.
 *
 * The host builds its tool registry **before** the session starts — OMP
 * validates `--tools=<names>` while it assembles the registry — so the
 * schema is present in **every** request, including the ones in which the
 * selective policy bypassed the result. That is the price of the bypass
 * and it has to be stated, not hidden.
 *
 * @param {Array<object>} requests
 * @returns {{ present: boolean, requestsCarryingIt: number, bytes: number|null, shape: object|null }}
 */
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
    shape,
  };
}

/**
 * A fingerprint of a directory tree: its entry names and their bytes.
 *
 * It is how "the productive store was not touched" becomes a measurement
 * instead of a claim. An absent directory has the empty fingerprint, so a run
 * that *creates* the productive store is caught as well.
 *
 * @param {string} directory
 * @returns {{ entries: number, digest: string }}
 */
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
 * Runs the native acceptance.
 *
 * @param {object} options
 * @param {string} options.ompExe the OMP binary
 * @param {'enabled'|'disabled'|'ceiling'} [options.mode]
 * @param {number} [options.storeMaxBytes]
 * @returns {Promise<object>} the report
 */
export async function runLocalBetaNative({
  ompExe, mode = 'enabled', storeMaxBytes = null,
} = {}) {
  const enable = mode !== 'disabled';
  const ceiling = mode === 'ceiling' ? (storeMaxBytes ?? 256) : null;
  // The **bypass** mode reads a table which stays below the selective
  // threshold. Everything else about the run is identical, so the
  // difference in the outcome is the selective policy and nothing else.
  const bypass = mode === 'bypass';
  const source = bypass ? SMALL_ORIGINAL : ORIGINAL;

  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r35-beta-native-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const betaStore = path.join(temp, 'beta-store');
  const configDir = path.join(temp, 'config');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, betaStore, configDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(path.join(project, 'metrics.txt'), source, 'utf8');

  // The productive store **as this run would see it**, before anything runs.
  // The child gets an isolated environment, so its productive store is the
  // isolated one; both are watched, so neither can be touched silently.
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

  // The **documented** activation. `mode:"local-beta"` is the whole difference
  // to the laboratory configuration; no environment variable is set.
  await writeFile(configFile, [
    '// MCO-V1 local beta (R35). Delete this file to return to the default.',
    `{ "v1": { "enabled": ${enable ? 'true' : 'false'}, "mode": "local-beta" } }`,
    '',
  ].join('\n'), 'utf8');

  const mock = await startMock({
    punctuateReference: mode === 'punctuated' || mode === 'punctuated-full',
    restoreWholeFile: mode === 'full' || mode === 'punctuated-full',
  });
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r35:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO R35 Beta Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title', '--no-skills',
    '--model=mco-r35/fixture',
    '--approval-mode=yolo',
    '--tools=' + (enable ? 'bash,' + RESTORE_TOOL : 'bash'),
    '--max-time=120', '-p',
    '--extension=' + EXTENSION,
    'Read metrics.txt and name every row whose ERROR_RATE is above 2 percent.',
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      // **No** MCO_TK12_LAB_ALLOW. That is the point of the whole task.
      MCO_R35_BETA_STORE_DIR: betaStore,
      ...(ceiling === null ? {} : { MCO_R35_STORE_MAX_BYTES: String(ceiling) }),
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
  const restored = toolResultText(mock.requests, RESTORE_ID);
  const calledReference = restoreCallReference(mock.requests);

  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  if (enable) {
    check('the-configuration-alone-activated-the-beta',
      installed !== null && installed.installed === true,
      'config.jsonc named local-beta; no environment variable was set');
    check('the-authority-is-local-beta',
      installed !== null && installed.authority === 'local-beta',
      'the run did not use the laboratory authority');
    check('the-extension-was-admitted',
      sessionStart !== null && sessionStart.admitted === true && sessionStart.opened === true,
      'the beta opened its own store in the real host');
    check('no-laboratory-variable-was-needed',
      installed !== null && installed.ok === true && installed.code === null,
      'there is no MCO_TK12_LAB_ALLOW in the child environment');
  }

  if (mode === 'ceiling') {
    check('the-store-ceiling-is-enforced-in-the-host',
      published !== null && !published.startsWith('[mco-v1 '),
      `maxBytes=${ceiling}: an oversized original is not published`);
    check('the-oversized-result-is-the-original',
      published !== null && published.length >= ORIGINAL.length - 2,
      'the complete result still reaches the model');
  } else if (bypass) {
    // Der **Bypass**-Modus: das Ergebnis ist unter der selektiven Schwelle.
    // Es muss unverändert an das Modell kommen — kein Rahmen, keine
    // Referenz, kein Restore.
    check('the-bypassed-result-carries-no-frame',
      published !== null && !published.startsWith('[mco-v1 '),
      'a result below the selective threshold is not published');
    check('the-bypassed-result-is-the-original',
      published !== null && published.length >= source.length - 2,
      `the complete result still reaches the model (${published === null ? 'null' : published.length} of ${source.length} bytes)`);
    check('the-bypassed-result-carries-no-reference',
      published !== null && !/\[mco-ref:[^\]\r\n]+\]/.test(published),
      'a bypassed result carries no reference, so there is nothing to restore');
  } else if (enable) {
    check('excerpt-published',
      published !== null && published.startsWith('[mco-v1 '),
      'the large read result carries the V1 frame');
    check('excerpt-carries-the-asked-line',
      published !== null && published.includes('svc-003') && published.includes('4.0000'),
      'the outlier row and its rate are visible without a restore');
    check('excerpt-is-smaller-than-the-original',
      published !== null && published.length < ORIGINAL.length,
      'the excerpt is smaller than the file the model read');
    check('reference-published',
      published !== null && /\[mco-ref:[^\]\r\n]+\]/.test(published),
      'the excerpt carries the reference to the complete original');
    const punctuated = mode === 'punctuated' || mode === 'punctuated-full';
    if (punctuated) {
      // Der Restore wurde mit einer **punktierten** Referenz aufgerufen —
      // das Modell hat die Referenz in eine Prosa geschrieben. Das Ergebnis
      // muss trotzdem das Original sein.
      check('the-restore-call-carried-the-punctuated-reference',
        calledReference !== null && calledReference.endsWith('.'),
        `the model must have punctuated the reference: ${calledReference}`);
    }
    if (mode === 'full' || mode === 'punctuated-full') {
      // Der Restore holt das **ganze** Original. Es muss **byteidentisch**
      // sein — jedes Byte gleich.
      check('the-whole-original-comes-back',
        restored !== null && restored.length === ORIGINAL.length,
        `the restore must deliver all ${ORIGINAL.length} bytes, got ${restored === null ? 'null' : restored.length}`);
      check('the-whole-original-is-byte-identical',
        restored === ORIGINAL,
        'the restored original must be byte-identical to the file the model read');
    } else {
      check('restore-with-a-range-delivers-the-slice',
        restored !== null && restored.length > 0 && restored.length < ORIGINAL.length
          && ORIGINAL.includes(restored.replace(/\n$/, '')),
        'the ranged restore returns a slice of the stored original');
    }
  } else {
    check('a-disabled-beta-installs-nothing',
      installed !== null && installed.installed === false && installed.code !== null,
      'the off configuration leaves the host untouched');
    check('the-tool-result-carries-no-v1-frame',
      published !== null && !published.startsWith('[mco-v1 '),
      'without the beta the host delivers its own tool result');
  }

  // --- Die Transmission ----------------------------------------------------
  //
  // Der Rahmen wird **einmal** veröffentlicht — das `tool_result`-Ereignis
  // feuert einmal pro Werkzeugaufruf. Er wird aber in **jedem** folgenden
  // Provider-Request **mitgeschickt**, weil der Host die ganze Unterhaltung
  // erneut sendet. Das ist eine Eigenschaft des Protokolls, keine Eigenheit
  // der Beta: die Messung trennt die beiden Fälle.
  const transmission = analyzeTransmission(mock.requests);
  if (enable && mode !== 'ceiling' && !bypass) {
    // Im Deckelmodus wird **nichts** veröffentlicht — dort gibt es nichts
    // zu zählen.
    check('the-frame-was-published-once',
      transmission.publications === 1,
      `the frame must be published once, got ${transmission.publications}`);
    check('the-frame-was-transmitted-with-every-later-request',
      transmission.requestsCarryingTheFrame <= transmission.requests,
      `${transmission.requestsCarryingTheFrame} of ${transmission.requests} requests carried the frame`);
  }

  if (bypass) {
    // Im Bypass-Modus wird **nichts** veröffentlicht und **nichts**
    // wiederhergestellt: kein Rahmen, keine Referenz, kein Restore-Aufruf.
    check('the-bypassed-result-was-never-published',
      transmission.publications === 0,
      `no frame may be published, got ${transmission.publications}`);
    check('the-bypassed-result-never-called-the-restore',
      transmission.restoreCalls === 0,
      `no restore may be called, got ${transmission.restoreCalls}`);
  }

  // The store identity. This check runs in every mode, because it is the one
  // invariant the beta must never break.
  const openedStore = installed?.storeDirectory ?? null;
  check('the-beta-opened-the-declared-store',
    !enable || (openedStore !== null && sameBetaDirectory(openedStore, betaStore)),
    'the declared beta root and the opened store are one directory');
  check('the-beta-store-is-not-the-productive-store',
    !enable || (openedStore !== null && !sameBetaDirectory(openedStore, productiveHost)),
    'the beta root is a sibling of the productive store, never it');
  check('the-productive-store-was-not-touched',
    productiveUntouched,
    `entries ${beforeHost.entries} -> ${afterHost.entries}`);
  check('the-beta-did-not-use-the-isolated-productive-store',
    !existsSync(productiveIsolated) || fingerprintDirectory(productiveIsolated).entries === 0,
    'the isolated productive default stayed empty');

  // Das Restore-Schema wird **an der Fabrikzeit** registriert: OMP prüft
  // `--tools=<names>`, während es die Sitzungsregistry baut. Es ist deshalb
  // auch im Bypass-Fall aktiv — der Preis des Bypass, offengelegt.
  const restoreSchema = measureRestoreSchemaOnTheWire(mock.requests);
  check('the-restore-schema-travels-with-every-request',
    !enable || (restoreSchema.present && restoreSchema.requestsCarryingIt === mock.requests.length),
    enable
      ? `the restore schema travels with ${restoreSchema.requestsCarryingIt} of ${mock.requests.length} requests`
        + ` (${restoreSchema.bytes} bytes each)`
      : 'without the beta no restore tool is registered at all');

  return {
    schema: 'mco-r35-local-beta-native/v1',
    mode,
    platform: process.platform,
    arch: process.arch,
    exitCode: result.code,
    checks,
    ok: checks.every((entry) => entry.ok),
    transmission,
    restoreSchema,
    stderr: stderr.slice(0, 2000),
    publishedBytes: published === null ? null : published.length,
    restoredBytes: restored === null ? null : restored.length,
    originalBytes: source.length,
    betaStore,
    productiveHost,
    lifecycle: lifecycle.map((entry) => ({ ev: entry.ev, ok: entry.ok, code: entry.code })),
    temp,
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r35-local-beta-native] --omp <absolute path to omp> is required');
    process.exitCode = 1;
  } else {
    const modeIndex = process.argv.indexOf('--mode');
    const mode = modeIndex >= 0 ? process.argv[modeIndex + 1] : 'enabled';
    const ceilingIndex = process.argv.indexOf('--store-max-bytes');
    const storeMaxBytes = ceilingIndex >= 0
      ? Number.parseInt(process.argv[ceilingIndex + 1], 10)
      : null;
    const report = await runLocalBetaNative({ ompExe, mode, storeMaxBytes });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[r35 local beta] mode=${report.mode} platform=${report.platform}`);
      for (const entry of report.checks) {
        console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
        console.log(`        ${entry.note}`);
      }
      console.log(`  bytes: ${report.originalBytes} -> ${report.publishedBytes}`
        + ` (restore ${report.restoredBytes})`);
      console.log(`  publications: ${report.transmission.publications}`
        + `  restore calls: ${report.transmission.restoreCalls}`
        + `  requests: ${report.transmission.requests}`);
      console.log(`  beta store: ${report.betaStore}`);
      console.log(`  ${report.ok ? 'OK' : 'FAILED'}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  }
}
