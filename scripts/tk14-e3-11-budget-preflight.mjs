#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 11 — the **request budget preflight** of the autonomous live run.
 *
 * ## What this script is for
 *
 * The live run of R14 Task A against a real provider needs a **hard**
 * request ceiling, and the ceiling has to be a number which was
 * **measured**, not a number which was guessed. This script produces
 * that number, entirely **offline**:
 *
 * | arm | what it runs |
 * | --- | --- |
 * | **A** (`bypass`) | the qualified host, **without** the MCO extension |
 * | **B** (`mco`) | the same host, **with** the MCO extension |
 *
 * Both arms run **R14 Task A** against a **local mock** through the
 * **full R15 provider transport** — the MCO-owned transport with the
 * persistent ledger — so the request count is the count the live run
 * would produce, and not the count of a different harness.
 *
 * ## What it measures
 *
 * The transport classifies every call by its **purpose**, and the mock
 * counts every request it actually served. The script therefore reports
 * two numbers which must be equal:
 *
 * - the **mock** — what went over the wire,
 * - the **ledger** — what was permitted.
 *
 * A difference is an **uncontrolled** request, and the script says so.
 *
 * The purposes are:
 *
 * | purpose | which path of the host it is |
 * | --- | --- |
 * | `agent-turn` | the agent's own model request |
 * | `auxiliary` | a **skill-description compression** or another helper call of the host (no tools in the context) |
 * | `compaction` | the host's **context compaction** (`codexCompaction`) |
 *
 * ## The skill compaction
 *
 * The host compresses every skill description before the agent's first
 * request, and each compression is a **separate model call** on the
 * `smol` role. The script runs every configuration **twice**: once with
 * a skill file in the agent home (so the compression happens) and once
 * without it (so it does not). The two numbers are the **difference**
 * the skill compaction costs.
 *
 * ## The rules this script never breaks
 *
 * - **No request leaves the loopback interface.** The mock listens on
 *   `127.0.0.1`; the transport refuses any route which is not on the
 *   loopback interface.
 * - **The qualified host only.** The binary's SHA-256 is checked before
 *   the first arm starts; a host which does not match is refused.
 * - **No state crosses the arms.** Every arm has its own agent home,
 *   its own store, its own `LOCALAPPDATA` and its own workspace.
 * - **The ledger is persistent.** It is written to the disk and read
 *   back after the run, so the report is the report of the whole
 *   experiment and not of one process.
 *
 * @module scripts/tk14-e3-11-budget-preflight
 */

import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import {
  R14_TASK_IDS,
  materializeTask,
  taskLimits,
  taskPrompt,
} from './tk14-r14-task-fixtures.mjs';
// The **tool palette** of R14, unchanged: the preflight uses R14's own
// function, so the arms carry the same palette as the real A/B run.
import { sessionFilesOf, toolPaletteOf } from './tk14-r14-autonomous.mjs';
import { QUALIFIED_OMP_RUNTIMES } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/** The **benchmark extension** of the R15 run. */
export const R15_EXTENSION = path.resolve(
  SRC_DIR, '../fixtures/tk14-r15-benchmark-extension.ts',
);

/** The **provider** the controlled transport answers for. */
export const R15_PROVIDER = 'mco-r15';

/** The **model** the controlled transport answers for. */
export const R15_MODEL = 'mco-r15-model';

/**
 * The **digests** of the qualified hosts.
 *
 * The preflight is measured against a **binary**, not against a version
 * number: the version and the SHA-256 digest of the binary have to match
 * the same entry of the runtime registry. A build which was observed but
 * never qualified — `omp/18.21.0` — is refused.
 */
export const QUALIFIED_OMP_SHA256S = Object.freeze(
  QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.sha256),
);

/**
 * The **codes** of the preflight.
 */
export const PREFLIGHT_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_E3_11_OMP_EXE_REQUIRED',
  OMP_NOT_QUALIFIED: 'MCO_E3_11_OMP_NOT_QUALIFIED',
  HOST_DID_NOT_RUN: 'MCO_E3_11_HOST_DID_NOT_RUN',
  UNCONTROLLED_REQUEST: 'MCO_E3_11_UNCONTROLLED_REQUEST',
  LEDGER_MISMATCH: 'MCO_E3_11_LEDGER_MISMATCH',
  TASK_UNKNOWN: 'MCO_E3_11_TASK_UNKNOWN',
});

/** The **arms** of the pair. */
export const PREFLIGHT_ARMS = Object.freeze({
  A: 'bypass',
  B: 'mco',
});

/**
 * The **script** the mock plays for Task A.
 *
 * The mock is a **script**: it plays a fixed agent, so the harness is
 * deterministic. It proves the **wiring** and the **count** — not the
 * quality of a real model.
 *
 * @param {string} taskId the task
 * @returns {{ steps: {tool: string, args: object}[], answer: string }}
 */
function scriptOf(taskId) {
  if (taskId === 'tk14-r14-a-log-diagnosis') {
    return {
      steps: [
        { tool: 'bash', args: { command: 'cat test-run.log' } },
      ],
      answer: [
        'The test run reports four failures:',
        'test-run.log:214 — Expected 3 but received 4',
        'test-run.log:588 — Timeout of 5000ms exceeded',
        'test-run.log:1201 — TypeError: cannot read property id of undefined',
        'test-run.log:1744 — AssertionError: expected true to be false',
      ].join('\n'),
    };
  }
  return { steps: [], answer: 'Nothing to do.' };
}

/**
 * A **tool call message** of the mock.
 *
 * @param {string} id the call id
 * @param {string} name the tool name
 * @param {object} args the arguments
 * @returns {object}
 */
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
 * Starts the **local mock** of the model.
 *
 * The mock serves the **streamed** shape the host expects, records every
 * request it served, and reports a **usage** in every answer.
 *
 * @param {object} options
 * @param {string} options.taskId the task
 * @returns {Promise<object>} the mock
 */
export async function startBudgetMock({ taskId } = {}) {
  const script = scriptOf(taskId);
  /** @type {object[]} */
  const captures = [];
  const server = createServer((req, res) => {
    if (req.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(req.url)) {
      res.writeHead(404); res.end('not found'); return;
    }
    const buffers = [];
    let size = 0;
    let overflow = false;
    req.on('data', (chunk) => {
      size += chunk.length;
      if (size > 4 * 1024 * 1024) overflow = true;
      else buffers.push(chunk);
    });
    req.on('end', () => {
      if (overflow) { res.writeHead(413); res.end('too large'); return; }
      let body = null;
      try {
        body = JSON.parse(Buffer.concat(buffers).toString('utf8'));
      } catch {
        res.writeHead(400); res.end('bad request'); return;
      }
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolResults = messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
      const step = toolResults.length;
      const message = step < script.steps.length
        ? toolCallMessage(
          `call_mco_e3_11_${step}_${String(script.steps[step].tool)}`,
          script.steps[step].tool,
          script.steps[step].args,
        )
        : { role: 'assistant', content: script.answer };
      const raw = Buffer.concat(buffers).toString('utf8');
      const derived = Math.max(1, Math.ceil(Buffer.byteLength(raw, 'utf8') / 4));
      const usage = {
        prompt_tokens: derived,
        completion_tokens: 40,
        total_tokens: derived + 40,
      };
      captures.push({
        raw,
        body,
        bytes: Buffer.byteLength(raw, 'utf8'),
        usage,
        hasTools: Array.isArray(body?.tools) && body.tools.length > 0,
        toolResultCount: toolResults.length,
        // The **model** of the request. Every request the mock served
        // must name the controlled model: a request which names another
        // model would come from a path the transport does not own.
        model: typeof body?.model === 'string' ? body.model : null,
      });
      try {
        res.writeHead(200, { 'content-type': 'text/event-stream' });
        res.write('data: ' + JSON.stringify({
          id: 'chatcmpl-mco-e3-11',
          object: 'chat.completion.chunk',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, delta: message, finish_reason: null }],
        }) + '\n\n');
        res.write('data: ' + JSON.stringify({
          id: 'chatcmpl-mco-e3-11',
          object: 'chat.completion.chunk',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
          usage,
        }) + '\n\n');
        res.write('data: [DONE]\n\n');
        res.end();
      } catch {
        // The host may already be gone.
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    captures,
    script,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **environment** of one arm.
 *
 * @param {object} options
 * @returns {object} the environment
 */
function armEnvironment({
  agentDir, storeDir, localAppData, ledgerDir, route, modelId, maxRequests,
  treatment = false,
}) {
  return {
    ...process.env,
    PI_CODING_AGENT_DIR: agentDir,
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    LOCALAPPDATA: localAppData,
    APPDATA: localAppData,
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    MCO_PILOT_STORE_DIR: storeDir,
    MCO_TK15_LEDGER_DIR: ledgerDir,
    MCO_TK15_ROUTE: route,
    MCO_TK15_MODEL_ID: modelId,
    MCO_TK15_MAX_REQUESTS: String(maxRequests),
    // The **treatment** of the arm: the laboratory extension belongs to
    // the MCO arm alone.
    MCO_TK15_TREATMENT: treatment === true ? '1' : '0',
    // The **key** of the route is empty: the loopback mock does not
    // want one, and a stray key from the environment must not leak into
    // the run.
    ANTHROPIC_API_KEY: '',
    OPENAI_API_KEY: '',
    MINIMAX_API_KEY: '',
  };
}

/**
 * Runs **one arm** of the preflight.
 *
 * @param {object} options
 * @returns {Promise<object>} the record of the arm
 */
export async function runPreflightArm({
  ompExe, taskId, arm, mock, root, ledgerDir, maxRequests, withSkills,
  treatment = null,
} = {}) {
  const limits = taskLimits(taskId);
  const temp = await mkdtemp(path.join(root, `e3-11-${arm}-${withSkills ? 'skills' : 'noskills'}-`));
  const agentDir = path.join(temp, 'agent');
  const workspaceDir = path.join(temp, 'workspace');
  const storeDir = path.join(temp, 'store');
  const localAppData = path.join(temp, 'appdata');
  await mkdir(agentDir, { recursive: true });
  await mkdir(storeDir, { recursive: true });
  await mkdir(localAppData, { recursive: true });
  await materializeTask(taskId, workspaceDir);

  const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
  assertLoopbackUrl(route);

  const requestedModel = `${R15_PROVIDER}/${R15_MODEL}`;
  await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');

  // The **roles**: the skill-description compression uses the `smol`
  // role, and the title generation uses the title role. Both are
  // separate models whose `api` would otherwise be a built-in one, and
  // their requests would then bypass the registered transport. Pointing
  // the roles at the controlled provider closes the last open path.
  await writeFile(path.join(agentDir, 'config.yml'), [
    'tools:',
    '  format: native',
    '  xdev: false',
    '  approvalMode: yolo',
    'modelRoles:',
    `  smol: ${requestedModel}`,
    `  tiny: ${requestedModel}`,
    '',
  ].join('\n'), 'utf8');

  // The **skill**: a skill file in the agent home is what makes the
  // host compress its description before the agent's first request.
  // Without the file, the compression does not happen — and the
  // difference between the two runs is the price of the skill
  // compaction.
  if (withSkills === true) {
    await mkdir(path.join(agentDir, 'skills'), { recursive: true });
    await writeFile(path.join(agentDir, 'skills', 'mco-e3-11-demo.md'), [
      '---',
      'name: mco-e3-11-demo',
      'description: A demonstration skill whose description is long enough for the host to compress it into a routing hint before the agent starts, which costs one provider call per skill.',
      '---',
      'The body of the skill.',
      '',
    ].join('\n'), 'utf8');
  }

  // The **overlay**: the host's own retry and fallback behaviour is
  // bounded for this process only.
  const overlayPath = path.join(temp, 'overlay.yml');
  await writeFile(overlayPath, `${JSON.stringify({
    retry: { enabled: false, maxRetries: 0, modelFallback: false },
  }, null, 2)}\n`, 'utf8');

  const args = [
    '--no-extensions',
    '--no-title',
    `--model=${requestedModel}`,
    '--approval-mode=yolo',
    '--tools=',
    `--max-time=${Math.ceil(limits.maxWallClockMs / 1000)}`,
    `--config=${overlayPath}`,
    `--extension=${R15_EXTENSION}`,
    '-p',
    taskPrompt(taskId),
  ];
  // The **tool palette** of R14, unchanged: the bypass arm gets the
  // task's own palette, the MCO arm the same palette plus the restore
  // tool. The palette is part of the treatment, and it is the reason
  // the two arms differ in the number of compressed skill descriptions.
  const palette = toolPaletteOf(taskId, arm);
  args[args.indexOf('--tools=')] = `--tools=${palette}`;
  // `--no-skills` is the host's own switch. It is used in the
  // **without-skills** configuration; the **with-skills** configuration
  // omits it, so the host loads the skill and compresses its
  // description.
  if (withSkills !== true) args.splice(1, 0, '--no-skills');

  const capturesBefore = Array.isArray(mock?.captures) ? mock.captures.length : 0;
  const startedAt = Date.now();
  const child = spawn(ompExe, args, {
    cwd: workspaceDir,
    env: armEnvironment({
      agentDir, storeDir, localAppData, ledgerDir, route, modelId: R15_MODEL, maxRequests,
      // The **treatment** belongs to the MCO arm alone: the bypass arm
      // carries the controlled transport and nothing else. A caller
      // which sets `treatment` explicitly runs the arm **against** its
      // own rule — the contaminated bypass arm of the negative test.
      treatment: treatment === null
        ? arm === PREFLIGHT_ARMS.B
        : treatment === true,
    }),
    windowsHide: true,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let stdioBytes = 0;
  let hostOutput = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.on('data', (chunk) => {
      stdioBytes += chunk.length;
      if (hostOutput.length < 8192) hostOutput += chunk.toString('utf8').slice(0, 8192);
      if (stdioBytes > limits.maxOutputBytes) child.kill();
    });
  }
  const timer = setTimeout(() => child.kill(), limits.maxWallClockMs + 30_000);
  const exitCode = await new Promise((resolve) => {
    child.on('error', () => resolve(null));
    child.on('close', (code) => resolve(code));
  });
  clearTimeout(timer);
  const latencyMs = Date.now() - startedAt;

  // The **report of the transport**: it names every attempt by its
  // purpose, and it is written by the extension itself.
  /** @type {object|null} */
  let transportReport = null;
  try {
    transportReport = JSON.parse(
      await readFile(path.join(agentDir, 'tk15-transport-report.json'), 'utf8'),
    );
  } catch {
    transportReport = null;
  }

  const ownCaptures = Array.isArray(mock?.captures)
    ? mock.captures.slice(capturesBefore)
    : [];

  // The **classification** of the requests the mock actually served:
  // a request with tools in its context is the agent's own turn; a
  // request without tools is a helper call of the host.
  const served = {
    total: ownCaptures.length,
    agentTurn: ownCaptures.filter((capture) => capture.hasTools === true).length,
    auxiliary: ownCaptures.filter((capture) => capture.hasTools !== true).length,
    bytes: ownCaptures.reduce((sum, capture) => sum + capture.bytes, 0),
    // The **models** the requests named. Every entry must be the
    // controlled model: a request which named another model would come
    // from a path the transport does not own.
    models: ownCaptures.reduce((counts, capture) => {
      const name = capture.model ?? '(none)';
      counts[name] = (counts[name] ?? 0) + 1;
      return counts;
    }, /** @type {Record<string, number>} */ ({})),
  };

  return {
    arm,
    taskId,
    withSkills: withSkills === true,
    started: true,
    hostRan: exitCode === 0,
    exitCode,
    latencyMs,
    served,
    // The **tool palette** of the arm: the bypass arm gets the task's
    // own palette, the MCO arm the same palette plus the restore tool.
    toolPalette: palette,
    transport: transportReport,
    transportByPurpose: transportReport?.transport?.byPurpose ?? null,
    transportAttempts: transportReport?.transport?.attempts ?? null,
    // The **treatment** of the arm: whether the laboratory extension
    // was installed at all, and what it compressed. The bypass arm
    // carries the controlled transport and **no** MCO — a bypass arm
    // which compresses its tool results measures the variance of the
    // model and not the effect of MCO.
    treatment: {
      enabled: transportReport?.mco?.treatment === true,
      installed: transportReport?.mco?.registered === true,
      compressionApplied: transportReport?.mco?.diagnosis?.compressionApplied ?? 0,
      referencesPublished: transportReport?.mco?.diagnosis?.referencesPublished ?? 0,
      restoreCalls: transportReport?.mco?.diagnosis?.restoreCalls ?? 0,
    },
    // The **agent home** and the **session** of the arm. The session
    // is the evidence of what the agent was actually given: a
    // compressed tool result carries the MCO marker, and a bypass arm
    // which carries one was contaminated.
    agentDir,
    sessionFiles: await sessionFilesOf(agentDir),
    // The **command line** of the arm. It is the evidence that both
    // arms ran with the same flags — `--no-skills` above all — and
    // with the same model.
    args,
    workspaceDir,
    storeDir,
    hostOutputBytes: stdioBytes,
    hostOutput: hostOutput.slice(0, 2048),
  };
}

/**
 * Reads the **ledger** of a directory.
 *
 * @param {string} ledgerDir the ledger directory
 * @returns {Promise<object>} the permits on the disk
 */
async function readLedger(ledgerDir) {
  const permitsDir = path.join(ledgerDir, 'permits');
  let names = [];
  try {
    names = await readdir(permitsDir);
  } catch {
    return { permits: [], refusals: [], policy: null };
  }
  const permits = [];
  for (const name of names.sort()) {
    if (!name.endsWith('.json')) continue;
    try {
      permits.push(JSON.parse(await readFile(path.join(permitsDir, name), 'utf8')));
    } catch {
      // An unreadable permit is not counted; the accounting reports it.
    }
  }
  const refusalsDir = path.join(ledgerDir, 'refusals');
  let refusalNames = [];
  try {
    refusalNames = await readdir(refusalsDir);
  } catch {
    refusalNames = [];
  }
  const refusals = [];
  for (const name of refusalNames.sort()) {
    if (!name.endsWith('.json')) continue;
    try {
      refusals.push(JSON.parse(await readFile(path.join(refusalsDir, name), 'utf8')));
    } catch {
      // As above.
    }
  }
  /** @type {object|null} */
  let policy = null;
  try {
    policy = JSON.parse(await readFile(path.join(ledgerDir, 'policy.json'), 'utf8'));
  } catch {
    policy = null;
  }
  return { permits, refusals, policy };
}

/**
 * Runs the **budget preflight**.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string[]} [options.tasks] the tasks
 * @param {number} [options.maxRequests] the hard limit of the ledger
 * @param {string|null} [options.root] the parent directory
 * @returns {Promise<object>} the report
 */
export async function runBudgetPreflight({
  ompExe, tasks = ['tk14-r14-a-log-diagnosis'], maxRequests = 512, root = null,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: PREFLIGHT_CODES.OMP_EXE_REQUIRED,
      note: 'the preflight needs the absolute path of the qualified host',
    };
  }

  // The **qualification**: the binary has to be a qualified runtime.
  const qualified = await verifyOmpRuntime(ompExe);
  if (qualified.ok !== true) {
    return {
      ok: false,
      code: PREFLIGHT_CODES.OMP_NOT_QUALIFIED,
      note: 'the host is not a qualified runtime: version and digest do not match one entry of the registry',
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      expected: QUALIFIED_OMP_SHA256S,
    };
  }
  const digest = qualified.sha256;
  const ompVersion = qualified.version;

  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-11-'));
  /** @type {object[]} */
  const configurations = [];
  /** @type {object[]} */
  const failures = [];

  for (const taskId of tasks) {
    for (const withSkills of [false, true]) {
      // The **ledger** of the configuration. It is opened with the hard
      // limit and it is written to the disk, so a process which restarts
      // finds the requests of the process before it.
      const ledgerDir = path.join(parent, `ledger-${taskId}-${withSkills ? 'skills' : 'noskills'}`);
      await mkdir(ledgerDir, { recursive: true });
      const ledger = new PersistentEgressBudget({
        ledgerPath: ledgerDir,
        maxRequests,
        // The **same** approval token as the extension uses. The ledger
        // belongs to one experiment: a process which presents another
        // release is refused with `LEDGER_MISMATCH`, and the transport
        // then refuses every request before the socket.
        e3Approval: 'tk14-r15-offline-acceptance',
        humanE3Approved: true,
        label: 'mco-e3-11-budget-preflight',
      });
      const opened = await ledger.open();
      if (opened.ok !== true) {
        failures.push(`${taskId}/${withSkills ? 'skills' : 'noskills'}: ${opened.code}`);
        continue;
      }
      const mock = await startBudgetMock({ taskId });
      /** @type {object[]} */
      const arms = [];
      try {
        for (const arm of [PREFLIGHT_ARMS.A, PREFLIGHT_ARMS.B]) {
          const record = await runPreflightArm({
            ompExe, taskId, arm, mock, root: parent, ledgerDir, maxRequests, withSkills,
          });
          arms.push(record);
        }
      } finally {
        await mock.close();
      }

      // The **ledger** is read **after** the arms, from the disk: the
      // report is the report of the whole experiment.
      const ledgerState = await readLedger(ledgerDir);
      const report = await ledger.report();

      const servedTotal = arms.reduce((sum, arm) => sum + arm.served.total, 0);
      const ledgerRequests = report.requests ?? 0;
      // The **permits** of the ledger, by their outcome. A request
      // which the route answered is an `ok`; a request which was
      // authorised and cut off is an `aborted`; a request which was
      // authorised and never completed is `reserved` (the process ended
      // with it in flight); a request which was refused never left the
      // machine.
      //
      // The **uncontrolled** requests are the ones the route served and
      // the ledger does not know. The other direction is the safe one:
      // the ledger knows about requests the route never counted.
      const answered = ledgerState.permits.filter((permit) => permit.outcome === 'ok').length;
      const aborted = ledgerState.permits.filter((permit) => permit.outcome === 'aborted').length;
      const open = ledgerState.permits.filter((permit) => permit.outcome === 'reserved').length;
      const uncontrolled = servedTotal - answered;

      const configuration = {
        taskId,
        withSkills,
        arms: arms.map((arm) => ({
          arm: arm.arm,
          hostRan: arm.hostRan,
          exitCode: arm.exitCode,
          latencyMs: arm.latencyMs,
          served: arm.served,
          toolPalette: arm.toolPalette,
          byPurpose: arm.transportByPurpose,
          transportAttempts: arm.transportAttempts,
          // The **treatment** of the arm: whether the laboratory
          // extension was installed and what it compressed.
          treatment: arm.treatment,
          transportGranted: arm.transport?.transport?.granted ?? null,
          transportRefused: arm.transport?.transport?.refused ?? null,
          hostOutputBytes: arm.hostOutputBytes,
          hostOutputExcerpt: arm.hostOutput.slice(0, 600),
        })),
        ledger: {
          requests: ledgerRequests,
          spent: ledgerState.permits.filter((permit) => permit.outcome !== 'refused').length,
          refusals: ledgerState.refusals.length,
          remaining: report.remaining ?? 0,
          limit: report.limit ?? maxRequests,
          limitReached: report.limitReached === true,
          blocked: report.blocked ?? 0,
          permits: ledgerState.permits,
          policy: ledgerState.policy,
        },
        accounting: {
          mockRequests: servedTotal,
          ledgerRequests,
          answered,
          aborted,
          open,
          uncontrolled,
          note: 'the mock counts what it served; the ledger counts what was permitted — a request the mock served and the ledger does not know is an uncontrolled request; an aborted or an open permit is a request which was authorised and never completed, and its slot stays spent',
        },
      };
      configurations.push(configuration);
      if (uncontrolled !== 0) failures.push(`${taskId}: ${uncontrolled} uncontrolled requests`);
    }
  }

  // The **summary**: the per-arm request counts, with and without the
  // skill compaction.
  const summary = configurations.map((configuration) => {
    const armA = configuration.arms.find((arm) => arm.arm === PREFLIGHT_ARMS.A);
    const armB = configuration.arms.find((arm) => arm.arm === PREFLIGHT_ARMS.B);
    return {
      taskId: configuration.taskId,
      withSkills: configuration.withSkills,
      armA: {
        requests: armA?.served.total ?? 0,
        agentTurn: armA?.served.agentTurn ?? 0,
        auxiliary: armA?.served.auxiliary ?? 0,
        byPurpose: armA?.byPurpose ?? null,
        models: armA?.served.models ?? null,
      },
      armB: {
        requests: armB?.served.total ?? 0,
        agentTurn: armB?.served.agentTurn ?? 0,
        auxiliary: armB?.served.auxiliary ?? 0,
        byPurpose: armB?.byPurpose ?? null,
        models: armB?.served.models ?? null,
      },
      pair: (armA?.served.total ?? 0) + (armB?.served.total ?? 0),
      ledgerRequests: configuration.ledger.requests,
      uncontrolled: configuration.accounting.uncontrolled,
    };
  });

  const withSkillsRows = summary.filter((row) => row.withSkills === true);
  const withoutSkillsRows = summary.filter((row) => row.withSkills === false);
  const skillCost = withSkillsRows.map((row, index) => ({
    taskId: row.taskId,
    armA: (row.armA.requests) - (withoutSkillsRows[index]?.armA.requests ?? 0),
    armB: (row.armB.requests) - (withoutSkillsRows[index]?.armB.requests ?? 0),
  }));

  // The **models** which the requests named. Every request of the
  // experiment must name the controlled model: a request which named
  // another model would come from a path the transport does not own.
  const models = configurations.flatMap((configuration) => configuration.arms)
    .flatMap((arm) => Object.keys(arm.served.models ?? {}));
  const foreignModels = [...new Set(models)]
    .filter((name) => name !== R15_MODEL);

  // The **treatment** has to be **isolated**: the bypass arm carries
  // the controlled transport and no MCO at all, and the MCO arm carries
  // the laboratory extension. A bypass arm which compresses its tool
  // results measures the variance of the model and not the effect of
  // MCO.
  const treatment = configurations.map((configuration) => {
    const bypass = configuration.arms.find((arm) => arm.arm === PREFLIGHT_ARMS.A);
    const mco = configuration.arms.find((arm) => arm.arm === PREFLIGHT_ARMS.B);
    return {
      taskId: configuration.taskId,
      withSkills: configuration.withSkills,
      bypass: bypass?.treatment ?? null,
      mco: mco?.treatment ?? null,
      isolated: bypass?.treatment?.installed === false
        && bypass?.treatment?.compressionApplied === 0
        && mco?.treatment?.installed === true,
    };
  });
  const treatmentIsolated = treatment.every((entry) => entry.isolated === true);
  if (!treatmentIsolated) {
    failures.push('the treatment was not isolated: the bypass arm carried MCO as well');
  }

  const ok = failures.length === 0
    && configurations.every((configuration) => configuration.accounting.uncontrolled === 0)
    && configurations.every((configuration) => configuration.arms.every((arm) => arm.hostRan === true))
    && foreignModels.length === 0
    && treatmentIsolated;
  if (foreignModels.length > 0) {
    failures.push(`foreign models on the wire: ${foreignModels.join(', ')}`);
  }

  const report = {
    ok,
    code: ok ? null : (failures[0] ?? PREFLIGHT_CODES.HOST_DID_NOT_RUN),
    failures,
    ompExe,
    ompSha256: digest,
    ompVersion,
    tasks: [...tasks],
    maxRequests,
    configurations,
    summary,
    skillCost,
    // The **treatment** of the arms: the bypass arm carries the
    // controlled transport and no MCO, the MCO arm the laboratory
    // extension.
    treatment: {
      isolated: treatmentIsolated,
      arms: treatment,
      note: 'the bypass arm carries the controlled transport and no MCO; the MCO arm carries the laboratory extension',
    },
    models: {
      observed: [...new Set(models)],
      foreign: foreignModels,
      controlled: R15_MODEL,
    },
    note: 'the model was the loopback mock and the transport was the MCO-owned one; no request left the loopback interface',
  };
  if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  return report;
}

/**
 * The **CLI** of the preflight.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  let ompExe = null;
  const index = argv.indexOf('--omp');
  if (index !== -1) ompExe = argv[index + 1] ?? null;
  let tasks = ['tk14-r14-a-log-diagnosis'];
  const taskIndex = argv.indexOf('--tasks');
  if (taskIndex !== -1) {
    const raw = argv[taskIndex + 1] ?? '';
    tasks = raw.split(',').map((value) => value.trim()).filter((value) => value.length > 0);
  }
  let maxRequests = 512;
  const limitIndex = argv.indexOf('--max-requests');
  if (limitIndex !== -1) maxRequests = Number.parseInt(argv[limitIndex + 1] ?? '512', 10);

  if (ompExe === null) {
    return {
      ok: false,
      code: PREFLIGHT_CODES.OMP_EXE_REQUIRED,
      note: 'usage: node scripts/tk14-e3-11-budget-preflight.mjs --omp <absolute path to the qualified omp>',
    };
  }
  const report = await runBudgetPreflight({ ompExe, tasks, maxRequests });
  const out = path.resolve(SRC_DIR, '../artifacts/tk14-e3-11/budget-preflight.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    ompSha256: report.ompSha256 ?? null,
    failures: report.failures ?? [],
    summary: report.summary ?? null,
    skillCost: report.skillCost ?? null,
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
