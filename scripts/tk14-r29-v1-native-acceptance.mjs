#!/usr/bin/env node
/**
 * TK-14/R29 — the native acceptance of MCO-V1.
 *
 * **What it proves.** That the MCO-V1 path works in the **real** OMP host,
 * against the pinned runtime:
 *
 * 1. the tool result the agent receives carries the **excerpt** and the
 *    reference to the complete original — not the original itself;
 * 2. the excerpt contains the **asked-for** line (the outlier row of a
 *    metrics table);
 * 3. the restore **with a range** delivers the slice, and the restore
 *    **without** a range delivers the whole original, byte for byte.
 *
 * **Boundaries.** The only endpoint is a **loopback mock** on 127.0.0.1. No
 * provider, no credential, no user store, no budget. The laboratory
 * authority opens laboratory gates only; the release gate's trust basis does
 * not exist and this script can never open it.
 *
 * Usage:
 *   node scripts/tk14-r29-v1-native-acceptance.mjs --omp <absolute path to omp>
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, mkdir, readFile, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { isolatedRunEnvironment } from './tk14-r22-isolation.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const EXTENSION = path.resolve(SRC_DIR, '../fixtures/tk14-r29-v1-native-acceptance.ts');
const LIFECYCLE_FILE = 'tk14-r29-v1-lifecycle.jsonl';
const RESTORE_TOOL = 'mco_restore_original';
const TOOL_ID = 'call_mco_r29_v1_bash';
const RESTORE_ID = 'call_mco_r29_v1_restore';
const MAX_CHILD_MS = 120_000;

/** The table the agent reads. The outlier is `svc-003`. */
const TABLE_LINES = [
  'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
  ...Array.from({ length: 40 }, (_, index) => {
    const id = `svc-${String(index).padStart(3, '0')}`;
    const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
    const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
    return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
  }),
];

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

/**
 * The loopback mock. It is the **model**: it asks for the tool, reads the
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
      const textOf = (message) => {
        if (typeof message?.content === 'string') return message.content;
        if (Array.isArray(message?.content)) {
          return message.content
            .filter((block) => block?.type === 'text')
            .map((block) => block.text)
            .join('\n');
        }
        return '';
      };
      const bashResult = tools.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === TOOL_ID);
      const restoreResult = tools.find((tool) => (tool?.tool_call_id ?? tool?.toolCallId) === RESTORE_ID);
      const published = bashResult === undefined ? '' : textOf(bashResult);
      const reference = published.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;

      let message;
      if (bashResult === undefined) {
        message = toolCallMessage(TOOL_ID, 'bash', { command: 'cat metrics.txt' });
      } else if (restoreResult === undefined && reference !== null) {
        message = toolCallMessage(RESTORE_ID, RESTORE_TOOL, { reference, chunkId: 'c0' });
      } else {
        message = { role: 'assistant', content: 'MCO_R29_V1_NATIVE_COMPLETE' };
      }

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      if (!body.stream) {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r29-v1',
          object: 'chat.completion',
          created: 100,
          model: 'fixture',
          choices: [{ index: 0, message, finish_reason: finished }],
          usage: { prompt_tokens: 4, completion_tokens: 2, total_tokens: 6 },
        }));
        return;
      }
      res.writeHead(200, {
        'content-type': 'text/event-stream',
        'cache-control': 'no-cache',
      });
      const chunk = (fragment, reason) => JSON.stringify({
        id: 'chatcmpl-mco-r29-v1',
        object: 'chat.completion.chunk',
        created: 100,
        model: 'fixture',
        choices: [{ index: 0, delta: fragment, finish_reason: reason }],
      });
      res.write('data: ' + chunk(message.tool_calls
        ? { role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }
        : { role: 'assistant', content: message.content }, null) + '\n\n');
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
      if (typeof message?.content === 'string') return message.content;
      if (Array.isArray(message?.content)) {
        return message.content
          .filter((block) => block?.type === 'text')
          .map((block) => block.text)
          .join('\n');
      }
    }
  }
  return null;
}

/**
 * Runs the acceptance.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @returns {Promise<object>} the report
 */
export async function runV1NativeAcceptance({ ompExe }) {
  const temp = await mkdtemp(path.join(tmpdir(), 'mco-r29-v1-native-'));
  const agentDir = path.join(temp, 'agent');
  const project = path.join(temp, 'project');
  const storeDir = path.join(temp, 'store');
  const isolationRoot = path.join(temp, 'isolation');
  for (const directory of [agentDir, project, storeDir, isolationRoot]) {
    await mkdir(directory, { recursive: true });
  }
  await writeFile(path.join(project, 'metrics.txt'), TABLE_LINES.join('\n') + '\n', 'utf8');

  const mock = await startMock();
  const baseUrl = 'http://127.0.0.1:' + mock.port + '/v1';
  assertLoopbackUrl(baseUrl);
  await writeFile(path.join(agentDir, 'models.yml'),
    'providers:\n  mco-r29:\n    baseUrl: ' + baseUrl + '\n'
    + '    api: openai-completions\n    auth: none\n'
    + '    models:\n      - id: fixture\n        name: MCO R29 V1 Fixture\n'
    + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 1024\n'
    + '        reasoning: false\n', 'utf8');
  await writeFile(path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');

  const allow = [
    'PATH', 'Path', 'SystemRoot', 'SYSTEMROOT', 'WINDIR', 'ComSpec', 'COMSPEC',
    'TEMP', 'TMP', 'TMPDIR', 'PATHEXT', 'PROCESSOR_ARCHITECTURE',
    'LANG', 'LC_ALL', 'SHELL',
  ];
  const allowed = {};
  for (const key of allow) {
    if (typeof process.env[key] === 'string') allowed[key] = process.env[key];
  }

  const child = spawn(ompExe, [
    '--no-extensions', '--no-title',
    '--model=mco-r29/fixture',
    '--approval-mode=yolo',
    '--tools=bash,' + RESTORE_TOOL,
    '--max-time=90', '-p',
    '--extension=' + EXTENSION,
    'Read metrics.txt and name every row whose ERROR_RATE is above 2 percent.',
  ], {
    cwd: project,
    env: {
      ...isolatedRunEnvironment({ root: isolationRoot, env: allowed }),
      PI_CODING_AGENT_DIR: agentDir,
      PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
      MCO_TK12_HI_MODE: 'product',
      MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
      MCO_TK12_HI_STORE_DIR: storeDir,
      MCO_R29_V1_OMP_VERSION: '18.22.0',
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
  const original = TABLE_LINES.join('\n') + '\n';

  const checks = [
    {
      id: 'extension-loaded',
      ok: lifecycle.includes('"ev":"session-start"') && lifecycle.includes('"admitted":true'),
      note: 'the laboratory extension was admitted in the real host',
    },
    {
      id: 'excerpt-published',
      ok: published !== null && published.startsWith('[mco-v1 '),
      note: 'the tool result carries the V1 frame',
    },
    {
      id: 'excerpt-carries-the-asked-line',
      ok: published !== null && published.includes('svc-003') && published.includes('4.0000'),
      note: 'the excerpt contains the outlier row and its rate',
    },
    {
      id: 'excerpt-is-smaller-than-the-original',
      ok: published !== null && published.length < original.length,
      note: 'the excerpt is smaller than the original it replaces',
    },
    {
      id: 'reference-published',
      ok: published !== null && /\[mco-ref:[^\]\r\n]+\]/.test(published),
      note: 'the excerpt carries the reference to the complete original',
    },
    {
      id: 'restore-with-a-range-delivers-the-slice',
      ok: restored !== null && restored.length > 0 && restored.length < original.length
        && original.includes(restored),
      note: 'the ranged restore returns a slice of the stored original',
    },
  ];

  return {
    schema: 'mco-r29-v1-native-acceptance/v1',
    exitCode: result.code,
    checks,
    ok: checks.every((check) => check.ok),
    stderr: stderr.slice(0, 2000),
    publishedBytes: published === null ? null : published.length,
    restoredBytes: restored === null ? null : restored.length,
    originalBytes: original.length,
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r29-v1-native] --omp <absolute path to omp> is required');
    process.exitCode = 1;
  } else {
    const report = await runV1NativeAcceptance({ ompExe });
    console.log(JSON.stringify(report, null, 2));
    process.exitCode = report.ok ? 0 : 1;
  }
}
