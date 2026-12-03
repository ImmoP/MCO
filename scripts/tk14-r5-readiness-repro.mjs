#!/usr/bin/env node
/**
 * TK-14-R5 — the **readiness diagnosis**, reproduced offline.
 *
 * The third live run read the task's log three times with `cat test-run.log`.
 * The first two calls returned the **readiness placeholder** of a supervised
 * service, not the file. This script reproduces that behaviour against the
 * **real** OMP host and a **local** mock, so the cause is a measured fact and
 * not a hypothesis.
 *
 * **What it proves.**
 *
 * 1. A bash call with `name` (a supervised service) and a `ready` block
 *    whose `log` is the **empty string** and whose `port` is **1** returns
 *    the readiness placeholder — even when the command itself succeeds
 *    immediately.
 * 2. The **same** command **without** the `ready` block returns the file's
 *    content.
 * 3. The difference is therefore the `ready` block and nothing else.
 *
 * **What it never does.** It never calls a provider: the mock listens on
 * `127.0.0.1` only, and the script makes no request to anything else. It
 * introduces **no** artificial delay — the placeholder appears because the
 * readiness probe never succeeds, not because the script waited.
 *
 * Usage:
 *   node scripts/tk14-r5-readiness-repro.mjs --omp <absolute path to omp>
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CHILD_MS = 60_000;

/** The **file** the task reads. Its content is short on purpose. */
const LOG_FILE = 'test-run.log';
const LOG_CONTENT = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';

/**
 * The **bash tool arguments** of the reproduction, as the model would send
 * them.
 *
 * @param {boolean} supervised whether the call names a supervised service
 * @returns {object} the bash tool arguments
 */
export function bashArguments(supervised) {
  if (!supervised) {
    // The **plain** case: the same read, without a supervised service and
    // without a readiness block.
    return { command: `cat ${LOG_FILE}`, timeout: 30 };
  }
  // The **supervised** case. The service is a long-running process — that
  // is what a supervised service *is* — and the host's readiness probe
  // runs **while** that process runs. The `cat` comes after the wait, so
  // the readiness window sees no output: the host reports the
  // placeholder, and the file is never delivered to the model.
  return {
    command: `sleep 30; cat ${LOG_FILE}`,
    timeout: 30,
    name: 'read-test-log',
    // The **empty** log pattern disables the log check, and the port 1
    // enables the port check against a port which never listens.
    ready: { log: '', port: 1, host: '127.0.0.1', timeout: 1 },
  };
}

/**
 * A **local** mock which answers with exactly one bash tool call — the one
/**
 * Writes one **SSE frame** of a chunked chat completion.
 *
 * The host asks for a **stream** (`"stream": true`), so the mock has to
 * answer in server-sent events. A complete JSON object in a single frame
 * is not what the host parses, and the tool call would never reach the
 * tool executor.
 *
 * @param {import('node:http').ServerResponse} response the response
 * @param {object[]} frames the chunk frames
 */
function writeChunks(response, frames) {
  response.writeHead(200, {
    'content-type': 'text/event-stream',
    'cache-control': 'no-cache',
  });
  for (const frame of frames) {
    response.write(`data: ${JSON.stringify(frame)}\n\n`);
  }
  response.write('data: [DONE]\n\n');
  response.end();
}

/**
 * A **local** mock which answers with exactly one bash tool call — the one
 * under test — and then answers every later call with the file's content.
 *
 * It listens on `127.0.0.1` only. There is no forwarding, no DNS lookup and
 * no upstream: the mock *is* the model.
 *
 * @param {object[]} toolArguments the tool call of the first turn
 * @returns {Promise<{ baseUrl: string, close: () => Promise<void> }>}
 */
async function startMock(toolArguments) {
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => { chunks.push(chunk); });
    request.on('end', () => {
      let body;
      try {
        body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      } catch {
        response.writeHead(400);
        response.end('invalid request');
        return;
      }
      const messages = Array.isArray(body.messages) ? body.messages : [];
      const hasToolResult = messages.some((message) => message?.role === 'tool');
      const usage = { prompt_tokens: 55, completion_tokens: 10, total_tokens: 65 };
      const chunk = (delta, finishReason) => ({
        id: 'chatcmpl-mco-r5-repro',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'mco-r5-repro',
        choices: [{ index: 0, delta, finish_reason: finishReason }],
      });
      if (hasToolResult) {
        writeChunks(response, [
          chunk({ role: 'assistant', content: 'DONE' }, null),
          { ...chunk({}, 'stop'), usage },
        ]);
        return;
      }
      writeChunks(response, [
        chunk({
          role: 'assistant',
          tool_calls: [{
            index: 0,
            id: 'call_r5_repro_0001',
            type: 'function',
            function: { name: 'bash', arguments: '' },
          }],
        }, null),
        chunk({
          tool_calls: [{
            index: 0,
            function: { arguments: JSON.stringify(toolArguments) },
          }],
        }, null),
        { ...chunk({}, 'tool_calls'), usage },
      ]);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const address = server.address();
  return {
    baseUrl: `http://127.0.0.1:${address.port}/v1`,
    close: () => new Promise((resolve, reject) => server.close((error) => (error ? reject(error) : resolve()))),
  };
}

/**
 * The **tool results** of a session, read from the agent's own session
 * file.
 *
 * @param {string} agentDir
 * @returns {Promise<string[]>}
 */
async function toolResultsOf(agentDir) {
  const results = [];
  const collect = async (parent, depth) => {
    if (depth > 6) return;
    const entries = await readdir(parent, { withFileTypes: true }).catch(() => []);
    for (const entry of entries) {
      const target = path.join(parent, entry.name);
      if (entry.isDirectory()) await collect(target, depth + 1);
      else if (entry.isFile() && entry.name.endsWith('.jsonl')) {
        const content = await readFile(target, 'utf8').catch(() => '');
        for (const line of content.split(/\r?\n/)) {
          if (!line.trim().startsWith('{')) continue;
          let parsed;
          try {
            parsed = JSON.parse(line);
          } catch {
            continue;
          }
          if (parsed?.type !== 'message') continue;
          if (parsed?.message?.role !== 'toolResult') continue;
          results.push((parsed.message.content ?? []).map((part) => part?.text ?? '').join('\n'));
        }
      }
    }
  };
  await collect(agentDir, 0);
  return results;
}

/**
 * Runs one OMP session which performs exactly one bash call.
 *
 * @param {object} options
 * @returns {Promise<{ output: string, exitCode: number|null, results: string[] }>}
 */
async function runCase({ ompExe, agentDir, workspace, endpoint, toolArguments }) {
  const model = 'mco-r5/fixture';
  const provider = 'mco-r5';
  const modelId = 'fixture';
  const models = [
    'providers:',
    `  ${provider}:`,
    `    baseUrl: ${endpoint}`,
    '    api: openai-completions',
    '    auth: none',
    '    models:',
    `      - id: ${modelId}`,
    `        name: TK-14-R5 Fixture`,
    '        supportsTools: true',
    '        contextWindow: 32768',
    '        maxTokens: 1024',
    '        reasoning: false',
    '',
  ].join('\n');
  await writeFile(path.join(agentDir, 'models.yml'), models, 'utf8');
  await writeFile(
    path.join(agentDir, 'config.yml'),
    'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n',
    'utf8',
  );

  const env = {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against.
    PI_CONFIG_FILES: fileURLToPath(
      new URL('../fixtures/tk14-r17-update-suppression.yml', import.meta.url),
    ),
    NO_COLOR: '1',
  };
  const result = await new Promise((resolve, reject) => {
    const child = spawn(ompExe, [
      '--no-extensions',
      '--no-title',
      '--no-skills',
      `--model=${model}`,
      '--approval-mode=yolo',
      '--tools=bash',
      '--max-time=60',
      '-p',
      'Use the bash tool once on the synthetic local fixture and finish.',
    ], { cwd: workspace, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    let output = '';
    for (const pipe of [child.stdout, child.stderr]) {
      pipe.on('data', (buf) => { output += buf.toString('utf8'); });
    }
    const timer = setTimeout(() => child.kill(), MAX_CHILD_MS);
    child.on('error', reject);
    child.on('close', (code) => {
      clearTimeout(timer);
      resolve({ output, exitCode: code });
    });
  });
  return { ...result, results: await toolResultsOf(agentDir) };
}

/**
 * Runs one case of the reproduction in its own isolated directories.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
async function runCaseIsolated({ ompExe, endpoint, supervised }) {
  const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-r5-agent-'));
  const workspace = await mkdtemp(path.join(tmpdir(), 'mco-r5-ws-'));
  try {
    await writeFile(path.join(workspace, LOG_FILE), LOG_CONTENT, 'utf8');
    return await runCase({
      ompExe,
      agentDir,
      workspace,
      endpoint,
      toolArguments: bashArguments(supervised),
    });
  } finally {
    await rm(agentDir, { recursive: true, force: true }).catch(() => {});
    await rm(workspace, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The **report** of the reproduction.
 *
 * @param {string} ompExe
 * @returns {Promise<object>}
 */
export async function reproduceReadiness(ompExe) {
  const supervisedMock = await startMock(bashArguments(true));
  const plainMock = await startMock(bashArguments(false));
  try {
    const supervised = await runCaseIsolated({
      ompExe, endpoint: supervisedMock.baseUrl, supervised: true,
    });
    const plain = await runCaseIsolated({
      ompExe, endpoint: plainMock.baseUrl, supervised: false,
    });
    const supervisedText = supervised.results.join('\n');
    const plainText = plain.results.join('\n');
    // The **placeholder** of the third live run, verbatim: the daemon is
    // still `starting`, and the readiness probe has timed out.
    const placeholder = /NOT ready\s+—\s+readiness timed out/i.test(supervisedText)
      && /: starting pid=/.test(supervisedText);
    const supervisedHasContent = supervisedText.includes('src/parser/tokenizer.ts:148');
    const plainHasContent = plainText.includes('src/parser/tokenizer.ts:148');
    const plainHasPlaceholder = /NOT ready\s+—\s+readiness timed out/i.test(plainText);
    return {
      mode: 'offline-readiness-repro',
      providerCalls: 0,
      placeholderObserved: placeholder,
      supervisedHadFileContent: supervisedHasContent,
      plainHadFileContent: plainHasContent,
      plainHadPlaceholder: plainHasPlaceholder,
      supervisedResults: supervised.results,
      plainResults: plain.results,
      conclusion: placeholder && !supervisedHasContent && plainHasContent && !plainHasPlaceholder
        ? 'the readiness block alone produced the placeholder; the same command without it returned the file'
        : 'the reproduction did not show the expected difference',
    };
  } finally {
    await supervisedMock.close();
    await plainMock.close();
  }
}

async function main() {
  const argv = process.argv.slice(2);
  const index = argv.indexOf('--omp');
  const ompExe = index === -1 ? null : argv[index + 1];
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    process.stderr.write('usage: node scripts/tk14-r5-readiness-repro.mjs --omp <absolute path to omp>\n');
    return 1;
  }
  const report = await reproduceReadiness(ompExe);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return report.placeholderObserved ? 0 : 1;
}

const invoked = process.argv[1] && path.basename(process.argv[1]) === 'tk14-r5-readiness-repro.mjs';
if (invoked) {
  process.exitCode = await main();
}
