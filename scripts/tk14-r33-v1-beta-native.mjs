#!/usr/bin/env node
/**
 * TK-14/R33 — the **native end-to-end test** of the MCO-V1 local beta.
 *
 * **What it proves.** That a user's documented activation path works in the
 * real OMP host: `config.jsonc` (or `MCO_V1_ENABLED`) switches the beta on,
 * a large `read` result is published as an excerpt with a reference, the
 * whole original is restorable, and the tool result the model sees is
 * smaller than the file it read.
 *
 * **Boundary.** The only endpoint is a loopback mock on 127.0.0.1. No
 * provider request, no credential, no user store, no budget. The laboratory
 * authority opens laboratory gates only; the release gate's trust basis does
 * not exist and this run can never open it.
 *
 * Usage:
 *   node scripts/tk14-r33-v1-beta-native.mjs --omp <absolute path to omp>
 *   node scripts/tk14-r33-v1-beta-native.mjs --omp <path> --json
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { resolveConfigPaths } from '../packages/mco-config/src/index.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r33-v1-beta-native.ts');
const LIFECYCLE_FILE = 'tk14-r33-v1-lifecycle.jsonl';
const RESTORE_TOOL = 'mco_restore_original';
const TOOL_ID = 'call_mco_r33_v1_read';
const RESTORE_ID = 'call_mco_r33_v1_restore';
const MAX_CHILD_MS = 120_000;

/**
 * The table the agent reads. The outliers are `svc-003` and `svc-017`.
 *
 * It crosses the **selective** threshold (4 KiB): below it the V1 path
 * bypasses the result by design and the excerpt path — the thing this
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
 * published tool result, asks for the restore with a range and finally
 * answers in text. It never produces a tool result itself.
 */
async function startMock() {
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

      // OMP's own bookkeeping requests (skill routing hints) are offered no
      // tools. Answering them with a tool call sends the host into a loop
      // that never reaches the task; they are answered in plain text.
      const offersTools = Array.isArray(body?.tools) && body.tools.length > 0;
      let message;
      if (!offersTools) {
        message = { role: 'assistant', content: 'Use when relevant.' };
      } else if (readResult === undefined) {
        message = toolCallMessage(TOOL_ID, 'bash', { command: 'cat metrics.txt' });
      } else if (restoreResult === undefined && reference !== null) {
        message = toolCallMessage(RESTORE_ID, RESTORE_TOOL, { reference, chunkId: 'c0' });
      } else {
        message = { role: 'assistant', content: 'MCO_R33_V1_NATIVE_COMPLETE' };
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r33-v1',
          object: 'chat.completion',
          created: 100,
          model: 'fixture',
          choices: [{ index: 0, message, finish_reason: finished }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }));
        return;
      }
      // The host asks for a stream by default. A non-streaming answer is
      // not an answer to a streaming request: the run would stall until it
      // gave up, which is exactly the failure this branch removes.
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });
      const delta = message.tool_calls
        ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
        : { role: 'assistant', content: message.content };
      const chunk = (fragment, reason) => JSON.stringify({
        id: 'chatcmpl-mco-r33-v1',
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

/** The text of the tool result with the given call id. */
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
 * Runs the acceptance.
 *
 * @param {object} options
 * @param {string} options.ompExe the OMP binary
 * @param {boolean} [options.enable] whether `config.jsonc` switches V1 on
 * @param {boolean} [options.useEnvironment] switch on via `MCO_V1_ENABLED`
 * @returns {Promise<object>} the report
 */
export async function runV1BetaNative({
  ompExe, enable = true, useEnvironment = false, storeMaxBytes = null,
} = {}) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r33-v1-native-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const storeDir = path.join(temp, 'store');
  const configDir = path.join(temp, 'config');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, storeDir, configDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(path.join(project, 'metrics.txt'), ORIGINAL, 'utf8');

  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }

  // The **documented** activation: a real `config.jsonc`, written where the
  // child's own environment resolves it. `@mco/config` reads that path, so a
  // user's file works exactly the same way.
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
  await writeFile(configFile, [
    '// MCO-V1 local beta (R33). Delete this file to return to the default.',
    `{ "v1": { "enabled": ${enable ? 'true' : 'false'} } }`,
    '',
  ].join('\n'), 'utf8');

  const mock = await startMock();
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r33:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO R33 V1 Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title',
    // The run must measure the beta, not OMP's skill routing. Without this,
    // the host spends its time compressing the installed skill catalogue.
    '--no-skills',
    '--model=mco-r33/fixture',
    '--approval-mode=yolo',
    // A disabled beta registers no restore tool, so asking for it would be
    // an unknown-tool startup error and would prove nothing about the beta.
    // The tool list therefore follows the configuration under test.
    '--tools=' + (enable ? 'bash,' + RESTORE_TOOL : 'bash'),
    '--max-time=90', '-p',
    '--extension=' + EXTENSION,
    'Read metrics.txt and name every row whose ERROR_RATE is above 2 percent.',
  ], {
    cwd: project,
    env: {
      ...childEnvironment,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      // The **isolated laboratory** of this run. It is not the V1 switch.
      MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
      MCO_TK12_HI_STORE_DIR: storeDir,
      ...(useEnvironment ? { MCO_V1_ENABLED: enable ? 'true' : 'false' } : {}),
      // A store ceiling for the run, so the limit is exercised in the real
      // host rather than only in the unit tests. It is not a V1 switch.
      ...(storeMaxBytes === null ? {} : { MCO_R34_STORE_MAX_BYTES: String(storeMaxBytes) }),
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

  const lifecycle = await readFile(path.join(agentDir, LIFECYCLE_FILE), 'utf8').catch(() => '');
  const published = toolResultText(mock.requests, TOOL_ID);
  const restored = toolResultText(mock.requests, RESTORE_ID);
  const installedLine = lifecycle.split('\n').find((line) => line.includes('"ev":"installed"'));
  const installed = installedLine === undefined ? null : JSON.parse(installedLine);

  const checks = enable && storeMaxBytes !== null
    ? [
      {
        id: 'the-store-ceiling-is-enforced-in-the-host',
        // The configured ceiling is far below the table, so the store must
        // refuse the write and V1 must fall back. The observable is the same
        // as any other fallback: the agent sees **no** V1 frame.
        ok: published !== null && !published.startsWith('[mco-v1 '),
        note: `maxBytes=${storeMaxBytes}: an oversized original is not published`,
      },
      {
        id: 'the-oversized-result-is-the-original',
        ok: published !== null && published.length >= ORIGINAL.length - 2,
        note: 'the complete result still reaches the model',
      },
    ]
    : enable
    ? [
      {
        id: 'the-configuration-switched-the-beta-on',
        ok: installed !== null && installed.installed === true && installed.v1 === true,
        note: 'config.jsonc alone activated the beta; no test-only flag was passed',
      },
      {
        id: 'the-extension-was-admitted',
        ok: lifecycle.includes('"ev":"session-start"') && lifecycle.includes('"admitted":true'),
        note: 'the laboratory extension was admitted in the real host',
      },
      {
        id: 'excerpt-published',
        ok: published !== null && published.startsWith('[mco-v1 '),
        note: 'the large read result carries the V1 frame',
      },
      {
        id: 'excerpt-carries-the-asked-line',
        ok: published !== null && published.includes('svc-003') && published.includes('4.0000'),
        note: 'the outlier row and its rate are visible without a restore',
      },
      {
        id: 'excerpt-is-smaller-than-the-original',
        ok: published !== null && published.length < ORIGINAL.length,
        note: 'the excerpt is smaller than the file the model read',
      },
      {
        id: 'reference-published',
        ok: published !== null && /\[mco-ref:[^\]\r\n]+\]/.test(published),
        note: 'the excerpt carries the reference to the complete original',
      },
      {
        id: 'restore-with-a-range-delivers-the-slice',
        ok: restored !== null && restored.length > 0 && restored.length < ORIGINAL.length
          && ORIGINAL.includes(restored),
        note: 'the ranged restore returns a slice of the stored original',
      },
    ]
    : [
      {
        id: 'a-disabled-beta-installs-nothing',
        ok: installed !== null && installed.installed === false
          && installed.betaCode === 'MCO_V1_BETA_DISABLED',
        note: 'the default/off configuration leaves the host untouched',
      },
      {
        id: 'the-tool-result-carries-no-v1-frame',
        // With the beta off, the host's own tool result is what the model
        // sees. The run reads it, so "no V1 frame" is observable directly.
        ok: published !== null && !published.startsWith('[mco-v1 '),
        note: 'without the beta the host delivers its own tool result',
      },
    ];

  return {
    schema: 'mco-r33-v1-beta-native/v1',
    exitCode: result.code,
    checks,
    ok: checks.every((check) => check.ok),
    stderr: stderr.slice(0, 2000),
    publishedBytes: published === null ? null : published.length,
    restoredBytes: restored === null ? null : restored.length,
    originalBytes: ORIGINAL.length,
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r33-v1-native] --omp <absolute path to omp> is required');
    process.exitCode = 1;
  } else {
    const enable = !process.argv.includes('--disabled');
    const useEnvironment = process.argv.includes('--via-environment');
    const ceilingIndex = process.argv.indexOf('--store-max-bytes');
    const storeMaxBytes = ceilingIndex >= 0
      ? Number.parseInt(process.argv[ceilingIndex + 1], 10)
      : null;
    const report = await runV1BetaNative({ ompExe, enable, useEnvironment, storeMaxBytes });
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  }
}
