#!/usr/bin/env node
/**
 * TK-14-R6 — the **tool-call stability** probe of the bash tool.
 *
 * ## What this script proves
 *
 * Live test Nr. 3 (15.11.2026) read the task's log three times. The first
 * two calls returned the **readiness placeholder** of a supervised
 * service — `NOT ready — readiness timed out after 1s` — and not the
 * file. The cause was the **tool arguments the model itself sent**: a
 * `ready` block with an empty `log` and `port: 1`.
 *
 * This probe reproduces both calls against the **installed** OMP host and
 * a **local** mock on `127.0.0.1`, and it separates the two questions
 * which the live run conflated:
 *
 * | # | question | how it is answered |
 * | --- | --- | --- |
 * | 1 | **Is the file readable?** | the plain call's result carries the file's bytes |
 * | 2 | **Is the supervised service ready?** | the supervised call's readiness state, read from the host's own details |
 *
 * The two are **different** questions. The file was readable the whole
 * time; the **call** was a supervised service whose port never listened.
 *
 * ## What is reported
 *
 * The report carries **counts, lengths and states** — the tool arguments'
 * **keys**, the readiness **state**, the result **length** and the
 * **status**. It never carries the file's content, the tool's raw output
 * or any secret.
 *
 * ## The rule this script never breaks
 *
 * **No provider call.** The model is a local mock. **No change to the
 * global OMP host**: every case runs in its own agent home and its own
 * workspace.
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const MAX_CHILD_MS = 60_000;

/** The **file** the task reads. Its content is short on purpose. */
export const LOG_FILE = 'test-run.log';
export const LOG_CONTENT = 'FAIL  test/parser/tokenizer.test.ts\n  at src/parser/tokenizer.ts:148\n';

/**
 * The **bash tool arguments** of the reproduction, as the model sends them.
 *
 * The **plain** case is the same read without a supervised service and
 * without a readiness block. The **supervised** case names a service and
 * carries a readiness block whose `log` pattern is **empty** (which
 * disables the log check) and whose `port` is **1** (which enables the
 * port check against a port which never listens).
 *
 * @param {boolean} supervised whether the call names a supervised service
 * @returns {object} the bash tool arguments
 */
export function bashArguments(supervised) {
  if (!supervised) {
    return { command: `cat ${LOG_FILE}`, timeout: 30 };
  }
  // The service is a long-running process — that is what a supervised
  // service **is** — and the host's readiness probe runs **while** that
  // process runs. The `cat` comes after the wait, so the readiness window
  // sees no output: the host reports the placeholder, and the file is
  // never delivered to the model.
  return {
    command: `sleep 30; cat ${LOG_FILE}`,
    timeout: 30,
    name: 'read-test-log',
    ready: { log: '', port: 1, host: '127.0.0.1', timeout: 1 },
  };
}

/**
 * Writes one **SSE frame** of a chunked chat completion.
 *
 * The host asks for a **stream** (`"stream": true`), so the mock has to
 * answer in server-sent events.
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
 * A **local** mock which answers with exactly one bash tool call.
 *
 * @param {object} toolArguments the tool call of the first turn
 * @returns {Promise<{ baseUrl: string, close: () => Promise<void> }>}
 */
export async function startMock(toolArguments) {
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
        id: 'chatcmpl-mco-r6-tool',
        object: 'chat.completion.chunk',
        created: 1,
        model: 'mco-r6-tool',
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
            id: 'call_r6_tool_0001',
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
 * The report keeps **lengths and states**, never the content: a result's
 * text is measured, not copied.
 *
 * @param {string} agentDir
 * @returns {Promise<readonly object[]>}
 */
export async function toolResultsOf(agentDir) {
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
          const text = (parsed.message.content ?? []).map((part) => part?.text ?? '').join('\n');
          const details = parsed.message.details ?? null;
          results.push({
            length: text.length,
            /**
             * The **status** of the result, read from its own shape — not
             * from its content: a placeholder, a file's bytes or
             * something else.
             */
            status: classify(text),
            /**
             * The **readiness state** the host reported, when it reported
             * one. This is the host's own account of the supervised
             * service, and it is the only source for it.
             */
            readiness: details !== null && typeof details === 'object'
              && details.service !== null && typeof details.service === 'object'
              ? {
                named: typeof details.service.name === 'string',
                state: details.service.state ?? null,
                ready: details.service.ready ?? null,
                timedOut: details.service.timedOut ?? null,
              }
              : null,
          });
        }
      }
    }
  };
  await collect(agentDir, 0);
  return results;
}

/**
 * The **status** of a tool result, read from its shape.
 *
 * The classification is **content-free**: it says which of the three
 * known shapes the result has, and it never copies the result.
 *
 * @param {string} text the tool result's text
 * @returns {'placeholder'|'file'|'unknown'}
 */
export function classify(text) {
  if (typeof text !== 'string') return 'unknown';
  // The host's placeholder has a **fixed shape**: `NOT ready — readiness
  // timed out after Ns; process state: X.` The marker must appear in that
  // shape, so a payload which merely **quotes** the words is not mistaken
  // for the placeholder.
  if (/NOT ready — readiness timed out after \d+(?:\.\d+)?s; process state: [a-z]+\./.test(text)) {
    return 'placeholder';
  }
  if (text.includes('src/parser/tokenizer.ts:148')) return 'file';
  return 'unknown';
}

/**
 * Runs one OMP session which performs exactly one bash call.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function runCase({ ompExe, agentDir, workspace, endpoint, toolArguments }) {
  const model = 'mco-r6/fixture';
  const provider = 'mco-r6';
  const modelId = 'fixture';
  const models = [
    'providers:',
    `  ${provider}:`,
    `    baseUrl: ${endpoint}`,
    '    api: openai-completions',
    '    auth: none',
    '    models:',
    `      - id: ${modelId}`,
    `        name: TK-14-R6 Fixture`,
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
export async function runCaseIsolated({ ompExe, endpoint, supervised }) {
  const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-r6-agent-'));
  const workspace = await mkdtemp(path.join(tmpdir(), 'mco-r6-ws-'));
  try {
    await writeFile(path.join(workspace, LOG_FILE), LOG_CONTENT, 'utf8');
    const toolArguments = bashArguments(supervised);
    const result = await runCase({
      ompExe,
      agentDir,
      workspace,
      endpoint,
      toolArguments,
    });
    return {
      /**
       * The **arguments' shape**, never their values: the keys which the
       * model sent and whether it named a service.
       */
      arguments: {
        keys: Object.keys(toolArguments).sort(),
        named: typeof toolArguments.name === 'string',
        hasReadyBlock: typeof toolArguments.ready === 'object' && toolArguments.ready !== null,
        readyKeys: typeof toolArguments.ready === 'object' && toolArguments.ready !== null
          ? Object.keys(toolArguments.ready).sort()
          : [],
      },
      exitCode: result.exitCode,
      results: result.results,
    };
  } finally {
    await rm(agentDir, { recursive: true, force: true }).catch(() => {});
    await rm(workspace, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The **report** of the probe.
 *
 * The two readiness questions are answered **separately**:
 *
 * | question | answer |
 * | --- | --- |
 * | **file readiness** | was the file's content delivered to the agent? |
 * | **service readiness** | was the supervised service ready? |
 *
 * @param {string} ompExe
 * @returns {Promise<object>}
 */
export async function probeToolCalls(ompExe) {
  const supervisedMock = await startMock(bashArguments(true));
  const plainMock = await startMock(bashArguments(false));
  try {
    const supervised = await runCaseIsolated({
      ompExe, endpoint: supervisedMock.baseUrl, supervised: true,
    });
    const plain = await runCaseIsolated({
      ompExe, endpoint: plainMock.baseUrl, supervised: false,
    });
    const fileDelivered = (run) => run.results.some((result) => result.status === 'file');
    const placeholderSeen = (run) => run.results.some((result) => result.status === 'placeholder');
    const readinessState = (run) => {
      for (const result of run.results) {
        if (result.readiness !== null) return result.readiness;
      }
      return null;
    };
    return {
      mode: 'offline-tool-call-probe',
      providerCalls: 0,
      /**
       * **File readiness**: was the file's content delivered to the
       * agent? This is the question the live run's task needed answered.
       */
      fileReadiness: {
        plainCallDeliveredTheFile: fileDelivered(plain),
        supervisedCallDeliveredTheFile: fileDelivered(supervised),
      },
      /**
       * **Service readiness**: was the supervised service ready? This is
       * a **different** question, and it is the one the `ready` block
       * asks.
       */
      serviceReadiness: {
        supervisedState: readinessState(supervised),
        plainState: readinessState(plain),
      },
      placeholderObserved: placeholderSeen(supervised),
      cases: { supervised, plain },
      conclusion: fileDelivered(plain) && !fileDelivered(supervised) && placeholderSeen(supervised)
        ? 'the plain call delivered the file; the same command with a name and a ready block '
          + 'was treated as a supervised service and delivered the readiness placeholder instead'
        : 'the probe did not show the expected difference',
    };
  } finally {
    await supervisedMock.close();
    await plainMock.close();
  }
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  const argv = process.argv.slice(2);
  const ompIndex = argv.findIndex((value) => value === '--omp' || value.startsWith('--omp='));
  const ompExe = ompIndex === -1
    ? null
    : (argv[ompIndex].startsWith('--omp=')
      ? argv[ompIndex].slice('--omp='.length)
      : argv[ompIndex + 1]);
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    process.stderr.write('usage: node scripts/tk14-r6-tool-call-probe.mjs --omp <path>\n');
    process.exitCode = 1;
  } else {
    const report = await probeToolCalls(ompExe);
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    process.exitCode = report.fileReadiness.plainCallDeliveredTheFile ? 0 : 1;
  }
}
