#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 14 — the **offline preflight** of the fourteenth release.
 *
 * The fourteenth release is **one** autonomous A/B pair of R14 Task A
 * against the MiniMax-M3 subscription route: twelve external requests per
 * arm and twenty-four for the experiment. This script proves every
 * boundary of that release **before** the first external request.
 *
 * ## What is different from the thirteenth release
 *
 * The thirteenth release was BLOCKED because the qualified host
 * `omp/18.20.3` had been replaced by the OMP auto-updater. That cause is
 * gone: R17 qualified `omp/18.22.0` and R18 pinned it as a **versioned
 * local copy** with a verified digest, and every harness of this
 * repository suppresses OMP's own update. The preflight therefore proves
 * **four** new things which the thirteenth release did not need:
 *
 * | # | gate | what it proves |
 * | --- | --- | --- |
 * | 12 | the runtime cannot replace itself | the documented `update.auto` and `startup.checkUpdate` are `false` for the qualified binary |
 * | 13 | the capability is declared | the pinned route carries `reasoning: true`, so the host does **not** probe it |
 * | 14 | the host does not probe | the qualified host sends **no** tool-less request for a declared model |
 * | 15 | the ledger names what was dispatched | served, dispatched and granted are three separate counts |
 *
 * ## What it never does
 *
 * - It never reaches a provider. Every request of the probe goes to the
 *   loopback interface; the live ledger of the release is created and
 *   stays **empty**.
 * - It never touches the global OMP configuration and never writes to a
 *   binary.
 *
 * @module scripts/tk14-e3-14-preflight
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync, spawn } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EGRESS_CODES,
  PersistentEgressBudget,
} from './tk14-egress-budget.mjs';
import {
  PREFLIGHT_ARMS,
  runPreflightArm,
  startBudgetMock,
} from './tk14-e3-11-budget-preflight.mjs';
import {
  evidenceOf,
  runNegativeTest,
} from './tk14-e3-12-isolation-preflight.mjs';
import {
  R15_LIVE_ENDPOINT,
  R15_LIVE_MODEL,
  R15_QUALIFIED_OMP_RUNTIMES,
  R15_QUALIFIED_OMP_SHA256S,
  R15_RUN_CODES,
  isolationGate,
} from './tk14-r15-controlled-run.mjs';
import {
  BENCHMARK_OMP_VERSION,
  qualifiedRuntimeFor,
  qualifiedRuntimeForVersion,
} from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import {
  REPOSITORY_ROOT,
  UPDATE_SUPPRESSION_CONFIG_FILE,
  verifyOmpRuntime,
  verifyUpdateSuppression,
  versionedRuntimePath,
} from './tk14-r17-runtime-guard.mjs';
import { reasoningCapabilityOf } from './tk14-model-capability.mjs';
import { httpExceptionFor, tailscaleProbe, checkTailscaleRoute } from './real-model-pilot.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **release** of the fourteenth E3 approval: the token which binds the
 * experiment budget, the arm budgets and the identity of the experiment to
 * **one** release.
 */
export const E3_14_APPROVAL = 'e3-2026-11-17-autonomous-live-replication-ab-2';

/**
 * The **identity of the experiment** of the fourteenth release. It is its
 * **own** identity: the ledger of the thirteenth release is spent and may
 * never be continued.
 */
export const E3_14_EXPERIMENT = E3_14_APPROVAL;

/** The **limits** of the release: twelve per arm, twenty-four in total. */
export const E3_14_ARM_LIMITS = Object.freeze({ A: 12, B: 12 });
export const E3_14_EXPERIMENT_LIMIT = 24;

/** The **ledger** of the fourteenth release. */
export const E3_14_LEDGER = path.resolve(
  SRC_DIR, '../artifacts/tk14-e3-14/egress-ledger',
);

/** The **spent** ledgers of the earlier releases. */
export const E3_11_LEDGER = path.resolve(SRC_DIR, '../artifacts/tk14-r15/egress-ledger');
export const E3_12_LEDGER = path.resolve(SRC_DIR, '../artifacts/tk14-e3-12/egress-ledger');
export const E3_13_LEDGER = path.resolve(SRC_DIR, '../artifacts/tk14-e3-13/egress-ledger');

/**
 * The **branch** and the **base commit** the release is measured on.
 *
 * A measurement on another tree is not comparable, and the difference
 * is invisible in the numbers: the preflight therefore **names** the
 * tree instead of assuming it.
 */
export const E3_14_BRANCH = 'feat/tk13-pi-adapter';
export const E3_14_BASE_COMMIT = 'd794783d9f077ecb7a77698df0c1f232a1e14847';

/** The **codes** of the preflight. */
export const E3_14_CODES = Object.freeze({
  OMP_NOT_QUALIFIED: 'MCO_E3_14_OMP_NOT_QUALIFIED',
  LEDGER_MISMATCH: 'MCO_E3_14_LEDGER_MISMATCH',
  BUDGET_NOT_ENFORCED: 'MCO_E3_14_BUDGET_NOT_ENFORCED',
  PERMIT_MISSING: 'MCO_E3_14_PERMIT_MISSING',
  ROUTE_NOT_PINNED: 'MCO_E3_14_ROUTE_NOT_PINNED',
  REDIRECT_FOLLOWED: 'MCO_E3_14_REDIRECT_FOLLOWED',
  IDENTITY_NOT_BOUND: 'MCO_E3_14_IDENTITY_NOT_BOUND',
  TREATMENT_NOT_ISOLATED: 'MCO_E3_14_TREATMENT_NOT_ISOLATED',
  GATE_DID_NOT_REFUSE: 'MCO_E3_14_GATE_DID_NOT_REFUSE',
  UPDATE_NOT_SUPPRESSED: 'MCO_E3_14_UPDATE_NOT_SUPPRESSED',
  CAPABILITY_NOT_DECLARED: 'MCO_E3_14_CAPABILITY_NOT_DECLARED',
  PROBE_NOT_EXCLUDED: 'MCO_E3_14_PROBE_NOT_EXCLUDED',
  EGRESS_NOT_ATTRIBUTED: 'MCO_E3_14_EGRESS_NOT_ATTRIBUTED',
  /** The **repository** is not the one the release was measured on. */
  REPOSITORY_MISMATCH: 'MCO_E3_14_REPOSITORY_MISMATCH',
  /** A **terminal event** does not satisfy the host's contract. */
  TERMINAL_CONTRACT_BROKEN: 'MCO_E3_14_TERMINAL_CONTRACT_BROKEN',
  /** The **gateway** of the release is not reachable over the tailnet. */
  GATEWAY_NOT_PROVEN: 'MCO_E3_14_GATEWAY_NOT_PROVEN',
});

/**
 * The SHA-256 of a file.
 *
 * @param {string} file the file
 * @returns {Promise<string>} the digest
 */
export async function sha256Of(file) {
  return createHash('sha256').update(await readFile(file)).digest('hex');
}

/**
 * The **version** a host binary reports.
 *
 * @param {string} ompExe the binary
 * @returns {string|null} the version, or `null`
 */
export function versionOf(ompExe) {
  try {
    const output = execFileSync(ompExe, ['--version'], {
      encoding: 'utf8', timeout: 30_000, windowsHide: true,
    });
    const match = String(output).match(/omp\/([0-9]+\.[0-9]+\.[0-9]+)/);
    return match === null ? String(output).trim() : match[1];
  } catch {
    return null;
  }
}

/**
 * Opens a ledger with the **policy of the fourteenth release**.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {object} [options]
 * @returns {Promise<{ ledger: PersistentEgressBudget, opened: object }>}
 */
export async function openE3_14Ledger(ledgerPath, {
  arm = null,
  maxRequests = E3_14_EXPERIMENT_LIMIT,
  armLimits = E3_14_ARM_LIMITS,
  approval = E3_14_APPROVAL,
  experimentId = E3_14_EXPERIMENT,
} = {}) {
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-e3-14-preflight',
    arm,
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  return { ledger, opened };
}

/**
 * Starts a **counting mock** on the loopback interface.
 *
 * @returns {Promise<object>} the mock
 */
async function startCountingMock() {
  let requests = 0;
  const server = createServer((req, res) => {
    requests += 1;
    req.resume();
    req.on('end', () => {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        id: 'chatcmpl-mco-e3-14',
        object: 'chat.completion',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' } }],
        usage: { prompt_tokens: 10, completion_tokens: 1, total_tokens: 11 },
      }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    requests: () => requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Starts a mock which answers with a **redirect**.
 *
 * @returns {Promise<object>} the mock
 */
async function startRedirectMock() {
  const server = createServer((req, res) => {
    res.writeHead(302, { location: 'http://127.0.0.1:1/redirected' });
    res.end();
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **state of the repository** the release is measured on.
 *
 * The release names one branch and one base commit. A measurement on
 * another tree is not comparable, and the difference is invisible in
 * the numbers — so the tree is **named**, not assumed.
 *
 * @param {string} branch the branch of the release
 * @param {string} head the base commit of the release
 * @returns {object} the state of the repository
 */
export function repositoryState(branch, head) {
  const run = (args) => {
    try {
      return execFileSync('git', args, {
        cwd: REPOSITORY_ROOT, encoding: 'utf8', timeout: 30_000,
      }).trim();
    } catch {
      return null;
    }
  };
  const currentBranch = run(['branch', '--show-current']);
  const currentHead = run(['rev-parse', 'HEAD']);
  const status = run(['status', '--porcelain']);
  const changed = status === null
    ? null
    : status.split(/\r?\n/).filter((line) => line.length > 0);
  return {
    branch: currentBranch,
    head: currentHead,
    expectedBranch: branch,
    expectedHead: head,
    // The **working tree** must carry the changes of the release and
    // nothing else: an untracked artefact of another experiment would
    // make the tree a mixture of two releases.
    changed: changed === null ? null : changed.length,
    dirty: changed === null ? null : changed.length > 0,
  };
}

/**
 * The **terminal contract** of the transport, checked against the
 * **real host**.
 *
 * The host reads the terminal event as the final assistant message of
 * the request — including its `usage` and its `usage.cost`. A
 * refusal whose payload is not a complete assistant message makes the
 * host read a missing field, and the run dies with a `TypeError`
 * instead of a refusal. The contract is therefore checked against the
 * qualified host and not against the transport alone.
 *
 * @param {string} ompExe the qualified host
 * @param {string} parent the parent directory of the probe
 * @returns {Promise<object>} the evidence
 */
async function probeTerminalContract(ompExe, parent) {
  const { startR14Mock, toolPaletteOf, sessionFilesOf } = await import(
    './tk14-r14-autonomous.mjs'
  );
  const fixtures = await import('./tk14-r14-task-fixtures.mjs');
  const controlled = await import('./tk14-r15-controlled-run.mjs');
  const budget = await import('./tk14-egress-budget.mjs');

  const root = path.join(parent, 'terminal-contract');
  const agentDir = path.join(root, 'agent');
  const workspaceDir = path.join(root, 'workspace');
  const storeDir = path.join(root, 'store');
  const localAppData = path.join(root, 'appdata');
  const ledgerDir = path.join(root, 'ledger');
  await Promise.all([agentDir, storeDir, localAppData, ledgerDir].map((dir) => mkdir(dir, { recursive: true })));
  await fixtures.materializeTask('tk14-r14-a-log-diagnosis', workspaceDir);

  const ledger = new budget.PersistentEgressBudget({
    ledgerPath: ledgerDir,
    maxRequests: 24,
    armLimits: E3_14_ARM_LIMITS,
    experimentId: E3_14_EXPERIMENT,
    e3Approval: E3_14_APPROVAL,
    humanE3Approved: true,
    label: 'mco-e3-14-terminal-contract',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) return { ok: false, reason: `the ledger refused: ${opened.code}` };

  const mock = await startR14Mock({ taskId: 'tk14-r14-a-log-diagnosis' });
  try {
    const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const requestedModel = `${controlled.R15_PROVIDER}/${controlled.R15_MODEL}`;
    await writeFile(path.join(agentDir, 'models.yml'), '', 'utf8');
    await writeFile(path.join(agentDir, 'config.yml'), [
      'tools:', '  format: native', '  xdev: false', '  approvalMode: yolo',
      'modelRoles:', `  smol: ${requestedModel}`, `  tiny: ${requestedModel}`, '',
    ].join('\n'), 'utf8');
    const overlayPath = path.join(root, 'overlay.yml');
    await writeFile(overlayPath, `${JSON.stringify({ retry: { enabled: false, maxRetries: 0, modelFallback: false } }, null, 2)}\n`, 'utf8');
    const palette = toolPaletteOf('tk14-r14-a-log-diagnosis', 'bypass');
    const child = spawn(ompExe, [
      '--no-extensions', '--no-skills', '--no-title',
      `--model=${requestedModel}`, '--approval-mode=yolo', `--tools=${palette}`,
      '--max-time=300', `--config=${overlayPath}`,
      `--extension=${controlled.R15_EXTENSION}`, '-p',
      fixtures.taskPrompt('tk14-r14-a-log-diagnosis'),
    ], {
      cwd: workspaceDir,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: agentDir,
        PI_CONFIG_FILES: UPDATE_SUPPRESSION_CONFIG_FILE,
        LOCALAPPDATA: localAppData, APPDATA: localAppData,
        MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
        MCO_PILOT_STORE_DIR: storeDir,
        MCO_TK15_LEDGER_DIR: ledgerDir,
        MCO_TK15_TREATMENT: '0',
        MCO_TK15_ROUTE: route,
        MCO_TK15_MODEL_ID: controlled.R15_MODEL,
        MCO_TK15_MAX_REQUESTS: '24',
        MCO_TK15_WIRE_MODEL_ID: controlled.R15_MODEL,
        MCO_TK15_ARM: 'A',
        MCO_TK15_REASONING: '0',
        MCO_TK15_ARM_LIMITS: 'A=12,B=12',
        MCO_TK15_EXPERIMENT_ID: E3_14_EXPERIMENT,
        MCO_TK15_E3_APPROVAL: E3_14_APPROVAL,
        MCO_TK15_ALLOWED_ROUTES: '',
        MCO_TK15_API_KEY: '',
        ANTHROPIC_API_KEY: '', OPENAI_API_KEY: '', MINIMAX_API_KEY: '',
        NO_COLOR: '1',
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += chunk.toString('utf8'); });
    child.stdout.on('data', () => undefined);
    const exitCode = await new Promise((resolve) => {
      child.once('error', () => resolve(null));
      child.once('close', resolve);
    });

    const sessions = await sessionFilesOf(agentDir);
    const messages = sessions
      .flatMap((text) => text.split(/\r?\n/))
      .filter((line) => /"role":"assistant"/.test(line))
      .map((line) => { try { return JSON.parse(line).message; } catch { return null; } })
      .filter((message) => message !== null);
    const terminal = messages.length > 0 ? messages[messages.length - 1] : null;
    // The host reads `usage.cost.total` of the final message. Reading
    // it must not raise, and the whole usage must be present.
    let costTotal = null;
    let costException = null;
    try {
      costTotal = terminal?.usage?.cost?.total ?? null;
    } catch (error) {
      costException = String(error);
    }
    const usage = terminal?.usage ?? null;
    const complete = usage !== null
      && typeof usage.input === 'number'
      && typeof usage.output === 'number'
      && typeof usage.cacheRead === 'number'
      && typeof usage.cacheWrite === 'number'
      && typeof usage.totalTokens === 'number'
      && usage.cost !== undefined
      && typeof usage.cost.total === 'number';
    return {
      ok: exitCode === 0 && complete && costException === null,
      exitCode,
      assistantMessages: messages.length,
      usageKeys: usage === null ? null : Object.keys(usage).sort(),
      costKeys: usage?.cost === undefined ? null : Object.keys(usage.cost).sort(),
      costTotal,
      costException,
      stopReason: terminal?.stopReason ?? null,
      stderr: stderr.slice(0, 1000),
      note: 'the qualified host read the terminal usage of the final message without raising',
    };
  } finally {
    await mock.close();
  }
}

/**
 * Sends **one** request through a transport.
 *
 * @param {object} owned the transport
 * @returns {Promise<object[]>} the events
 */
async function send(owned) {
  const events = [];
  for await (const event of owned.transport(
    { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
    {
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'u' }],
      tools: [{ type: 'function', function: { name: 'bash' } }],
    },
    { maxTokens: 4096 },
  )) {
    events.push(event);
  }
  return events;
}

/**
 * The **environment** the benchmark extension reads.
 *
 * @param {object} options
 * @returns {Record<string, string>} the variables
 */
function probeEnvironment({ ledgerDir, agentDir, storeDir, route }) {
  return {
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    PI_CODING_AGENT_DIR: agentDir,
    PI_CONFIG_FILES: UPDATE_SUPPRESSION_CONFIG_FILE,
    MCO_PILOT_STORE_DIR: storeDir,
    MCO_TK15_LEDGER_DIR: ledgerDir,
    MCO_TK15_ROUTE: route,
    MCO_TK15_MODEL_ID: 'mco-r15-model',
    MCO_TK15_WIRE_MODEL_ID: 'mco-r15-model',
    MCO_TK15_MAX_REQUESTS: String(E3_14_EXPERIMENT_LIMIT),
    MCO_TK15_ARM: 'A',
    MCO_TK15_ARM_LIMITS: 'A=12,B=12',
    MCO_TK15_EXPERIMENT_ID: E3_14_EXPERIMENT,
    MCO_TK15_E3_APPROVAL: E3_14_APPROVAL,
    MCO_TK15_ALLOWED_ROUTES: route,
    MCO_TK15_API_KEY: '',
    // The **capability** of the pinned route: MiniMax-M3 reasons, so the
    // declaration is `true` and the host does not probe it.
    MCO_TK15_REASONING: reasoningCapabilityOf(R15_LIVE_MODEL) ? '1' : '0',
    MCO_TK15_TREATMENT: '0',
  };
}

/**
 * Runs the **extension** in process and returns its provider registration.
 *
 * @param {Record<string, string>} variables the environment of the probe
 * @returns {Promise<object|null>} the registration
 */
async function registerProvider(variables) {
  const module = await import('../fixtures/tk14-r15-benchmark-extension.ts');
  const registrations = [];
  const omp = {
    on: () => {},
    registerTool: () => {},
    registerProvider: (name, definition) => registrations.push({ name, definition }),
    getAllTools: () => [],
  };
  const saved = {};
  for (const [key, value] of Object.entries(variables)) {
    saved[key] = process.env[key];
    process.env[key] = value;
  }
  try {
    module.default(omp);
  } finally {
    for (const [key, value] of Object.entries(saved)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
  return registrations.find((entry) => entry.name === 'mco-r15')?.definition ?? null;
}

/**
 * Proves that **runner and provider** carry one identity: the provider
 * registers the pinned route, and its transport takes the permit from the
 * ledger of **this** release.
 *
 * @param {object} options
 * @returns {Promise<object>} the evidence
 */
export async function probeProviderIdentity({
  ledgerDir, agentDir, storeDir, mockRoute,
}) {
  const pinnedRoute = `${R15_LIVE_ENDPOINT.replace(/\/+$/, '')}/chat/completions`;
  const registered = await registerProvider(probeEnvironment({
    ledgerDir, agentDir, storeDir, route: pinnedRoute,
  }));
  const model = Array.isArray(registered?.models) ? registered.models[0] : null;
  const definition = await registerProvider(probeEnvironment({
    ledgerDir, agentDir, storeDir, route: mockRoute,
  }));
  const events = [];
  for await (const event of definition.stream(
    { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
    {
      systemPrompt: 's',
      messages: [{ role: 'user', content: 'u' }],
      tools: [{ type: 'function', function: { name: 'bash' } }],
    },
    { maxTokens: 4096 },
  )) {
    events.push(event);
  }
  const error = events.find((event) => event.type === 'error');
  const { ledger, opened } = await openE3_14Ledger(ledgerDir, { arm: 'A' });
  const report = await ledger.report();
  return {
    api: registered?.api ?? null,
    model: model?.id ?? null,
    modelReasoning: model?.reasoning ?? null,
    registeredRoute: registered?.baseUrl ?? null,
    pinnedRoute,
    endpointOnAllowlist: httpExceptionFor(R15_LIVE_ENDPOINT) !== null,
    modelOnTheWire: R15_LIVE_MODEL,
    opened: opened.ok === true,
    policy: report.persistence?.policy ?? null,
    permits: report.requests,
    dispatched: report.dispatched,
    refusalCode: error?.error?.errorCode ?? null,
  };
}

/**
 * Runs the **offline preflight** of the fourteenth release.
 *
 * @param {object} options
 * @param {string|null} [options.ompExe] the host of the isolation arms
 * @param {string} [options.taskId] the task of the pair
 * @param {string|null} [options.root] the parent directory
 * @returns {Promise<object>} the report
 */
export async function runE3_14Preflight({
  ompExe = null, taskId = 'tk14-r14-a-log-diagnosis', root = null,
} = {}) {
  const gates = [];
  const failures = [];
  const record = (id, pass, code = null, detail = {}) => {
    gates.push({ id, pass, code, ...detail });
    if (pass !== true) failures.push(code);
  };
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-14-'));

  /* ------------------------------------------------------------------ */
  /* 1 — the qualified host.                                            */
  /* ------------------------------------------------------------------ */
  let host = null;
  if (ompExe !== null && ompExe.length > 0) {
    const verified = await verifyOmpRuntime(ompExe);
    const version = verified.version ?? versionOf(ompExe);
    const digest = verified.sha256 ?? await sha256Of(ompExe).catch(() => null);
    const runtime = qualifiedRuntimeFor({ version, sha256: digest });
    host = {
      path: ompExe,
      sha256: digest,
      version,
      qualified: runtime.runtime !== null,
      runtime: runtime.runtime,
    };
  }
  record('the-qualified-host-is-present', host?.qualified === true,
    host?.qualified === true ? null : E3_14_CODES.OMP_NOT_QUALIFIED, {
      host,
      expectedSha256: R15_QUALIFIED_OMP_SHA256S,
      note: 'the release is measured against a qualified runtime: version and digest match one entry of the registry',
    });

  /* ------------------------------------------------------------------ */
  /* 2 — the runtime cannot replace itself.                             */
  /* ------------------------------------------------------------------ */
  let suppression = null;
  if (host?.qualified === true) {
    suppression = await verifyUpdateSuppression(host.path);
  }
  record('the-runtime-cannot-replace-itself', suppression?.ok === true,
    suppression?.ok === true ? null : E3_14_CODES.UPDATE_NOT_SUPPRESSED, {
      updateAuto: suppression?.updateAuto ?? null,
      checkUpdate: suppression?.checkUpdate ?? null,
      suppressionFile: UPDATE_SUPPRESSION_CONFIG_FILE,
      note: 'OMPs own documented update.auto and startup.checkUpdate are false for the qualified binary',
    });

  /* ------------------------------------------------------------------ */
  /* 3 — the versioned copy is the runtime.                             */
  /* ------------------------------------------------------------------ */
  const copy = versionedRuntimePath(REPOSITORY_ROOT, BENCHMARK_OMP_VERSION);
  const copyDigest = await sha256Of(copy).catch(() => null);
  const copyEntry = qualifiedRuntimeForVersion(BENCHMARK_OMP_VERSION);
  const copyOk = copyDigest !== null && copyEntry !== null && copyDigest === copyEntry.sha256;
  record('the-versioned-copy-carries-the-qualified-digest', copyOk,
    copyOk ? null : E3_14_CODES.OMP_NOT_QUALIFIED, {
      path: copy,
      sha256: copyDigest,
      expected: copyEntry?.sha256 ?? null,
      note: 'the benchmark runs the versioned copy, and its digest is the qualified one',
    });

  /* ------------------------------------------------------------------ */
  /* 4 — the capability of the pinned route is declared.                */
  /* ------------------------------------------------------------------ */
  const capabilityDeclared = reasoningCapabilityOf(R15_LIVE_MODEL);
  record('the-pinned-route-declares-its-capability', capabilityDeclared === true,
    capabilityDeclared === true ? null : E3_14_CODES.CAPABILITY_NOT_DECLARED, {
      model: R15_LIVE_MODEL,
      reasoning: capabilityDeclared,
      note: 'a model which declares its capability is not probed by the host (7 requests per cold agent home saved)',
    });

  /* ------------------------------------------------------------------ */
  /* 5 — the host sends no tool-less request for a declared model.      */
  /* ------------------------------------------------------------------ */
  let probeEvidence = null;
  if (host?.qualified === true) {
    probeEvidence = await probeDeclaredModelSilence(host.path, parent);
  }
  record('the-host-does-not-probe-the-declared-model',
    probeEvidence?.probes === 0,
    probeEvidence?.probes === 0 ? null : E3_14_CODES.PROBE_NOT_EXCLUDED, {
      probeEvidence,
      note: 'the qualified host answers the agent turn only: no request without a tool palette',
    });

  /* ------------------------------------------------------------------ */
  /* 6 — the repository is the one the release names.                  */
  /* ------------------------------------------------------------------ */
  const repository = repositoryState(E3_14_BRANCH, E3_14_BASE_COMMIT);
  record('the-repository-is-the-one-the-release-names',
    repository.branch === E3_14_BRANCH
    && repository.head === E3_14_BASE_COMMIT,
    E3_14_CODES.REPOSITORY_MISMATCH, {
      repository,
      note: 'the branch and the base commit of the release are named; a measurement on another tree is not comparable',
    });

  /* ------------------------------------------------------------------ */
  /* 7 — the terminal contract of the transport, against the real host.*/
  /* ------------------------------------------------------------------ */
  let terminalContract = null;
  if (host?.qualified === true) {
    terminalContract = await probeTerminalContract(host.path, parent);
  }
  record('the-terminal-usage-satisfies-the-host-contract',
    terminalContract?.ok === true,
    terminalContract?.ok === true ? null : E3_14_CODES.TERMINAL_CONTRACT_BROKEN, {
      terminalContract,
      note: 'the host reads the usage and the cost of the final message; a missing field would kill the run with a TypeError instead of a refusal',
    });

  /* ------------------------------------------------------------------ */
  /* 8 — the gateway of the release answers over the tailnet.          */
  /* ------------------------------------------------------------------ */
  const gateway = await checkTailscaleRoute({
    endpoint: R15_LIVE_ENDPOINT,
    probe: tailscaleProbe(),
  });
  record('the-gateway-of-the-release-answers-over-the-tailnet',
    gateway.ok === true,
    gateway.ok === true ? null : E3_14_CODES.GATEWAY_NOT_PROVEN, {
      endpoint: R15_LIVE_ENDPOINT,
      detail: gateway.detail ?? null,
      note: 'the allowlist holds only while the peer is a member of this tailnet and answers; the probe is a ping, not a provider request',
    });

  /* ------------------------------------------------------------------ */
  /* 9 — the ledger of the fourteenth release is new.                   */
  /* ------------------------------------------------------------------ */
  const liveLedgerDir = E3_14_LEDGER;
  await mkdir(liveLedgerDir, { recursive: true });
  const { ledger: liveLedger, opened: liveOpened } = await openE3_14Ledger(liveLedgerDir);
  const liveReport = await liveLedger.report();
  record('the-ledger-of-the-fourteenth-release-is-new',
    liveOpened.ok === true
    && liveReport.requests === 0
    && liveReport.persistence?.policy?.approvalSha256 === createHash('sha256')
      .update(Buffer.from(E3_14_APPROVAL, 'utf8')).digest('hex')
    && liveReport.persistence?.policy?.experimentId === E3_14_EXPERIMENT,
    E3_14_CODES.LEDGER_MISMATCH, {
      opened: liveOpened.ok === true,
      requests: liveReport.requests,
      policy: liveReport.persistence?.policy ?? null,
      note: 'the ledger of this release is created and holds no permit',
    });

  /* ------------------------------------------------------------------ */
  /* 10 — the ledgers of the earlier releases are refused.              */
  /* ------------------------------------------------------------------ */
  const earlier = [];
  for (const [label, directory] of [
    ['e3-11', E3_11_LEDGER],
    ['e3-12', E3_12_LEDGER],
    ['e3-13', E3_13_LEDGER],
  ]) {
    const foreign = new PersistentEgressBudget({
      ledgerPath: directory,
      maxRequests: E3_14_EXPERIMENT_LIMIT,
      armLimits: E3_14_ARM_LIMITS,
      e3Approval: E3_14_APPROVAL,
      humanE3Approved: true,
      label: `mco-e3-14-foreign-${label}`,
      experimentId: E3_14_EXPERIMENT,
    });
    const result = await foreign.open();
    earlier.push({ label, ok: result.ok === true, code: result.code ?? null });
  }
  record('the-ledgers-of-the-earlier-releases-are-refused',
    earlier.every((entry) => entry.ok !== true
      && entry.code === EGRESS_CODES.LEDGER_MISMATCH),
    E3_14_CODES.LEDGER_MISMATCH, {
      earlier,
      note: 'a spent ledger is never continued: its identity is another release',
    });

  /* ------------------------------------------------------------------ */
  /* 11 and 12 — the budgets: twelve per arm, twenty-four in total.     */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'arm-budget');
    await mkdir(ledgerDir, { recursive: true });
    await openE3_14Ledger(ledgerDir);
    const mock = await startCountingMock();
    try {
      const armLedger = await openE3_14Ledger(ledgerDir, { arm: 'A' });
      const { createBenchmarkTransport } = await import(
        '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js'
      );
      const owned = createBenchmarkTransport({
        ledger: armLedger.ledger,
        route: mock.route,
        allowedRoutes: [mock.route],
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      const outcomes = [];
      for (let index = 0; index < E3_14_ARM_LIMITS.A + 1; index += 1) {
        const events = await send(owned);
        const error = events.find((event) => event.type === 'error');
        outcomes.push(error?.error?.errorCode ?? null);
      }
      const refusals = outcomes.filter((code) => code === EGRESS_CODES.ARM_LIMIT_REACHED);
      record('the-arm-budget-is-twelve',
        outcomes.slice(0, E3_14_ARM_LIMITS.A).every((code) => code === null)
        && outcomes[E3_14_ARM_LIMITS.A] === EGRESS_CODES.ARM_LIMIT_REACHED
        && refusals.length === 1
        && mock.requests() === E3_14_ARM_LIMITS.A,
        E3_14_CODES.BUDGET_NOT_ENFORCED, {
          arm: 'A',
          requests: mock.requests(),
          refused: outcomes[E3_14_ARM_LIMITS.A],
          note: 'the thirteenth request of the arm is refused before the socket',
        });
    } finally {
      await mock.close();
    }
  }
  {
    const ledgerDir = path.join(parent, 'experiment-budget');
    await mkdir(ledgerDir, { recursive: true });
    const mock = await startCountingMock();
    try {
      const arms = [];
      for (const arm of ['A', 'B']) {
        const opened = await openE3_14Ledger(ledgerDir, { arm });
        const { createBenchmarkTransport } = await import(
          '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js'
        );
        const owned = createBenchmarkTransport({
          ledger: opened.ledger,
          route: mock.route,
          allowedRoutes: [mock.route],
          modelId: 'mco-r15-model',
          providerName: 'mco-r15',
        });
        const outcomes = [];
        for (let index = 0; index < E3_14_ARM_LIMITS[arm]; index += 1) {
          const events = await send(owned);
          outcomes.push(events.find((event) => event.type === 'error')?.error?.errorCode ?? null);
        }
        arms.push({ arm, outcomes });
      }
      const owner = await openE3_14Ledger(ledgerDir);
      const report = await owner.ledger.report();
      record('the-experiment-budget-is-twenty-four',
        report.requests === E3_14_EXPERIMENT_LIMIT
        && mock.requests() === E3_14_EXPERIMENT_LIMIT
        && report.dispatched === E3_14_EXPERIMENT_LIMIT
        && report.limitReached === true,
        E3_14_CODES.BUDGET_NOT_ENFORCED, {
          requests: report.requests,
          served: mock.requests(),
          dispatched: report.dispatched,
          limit: report.limit,
          note: 'twenty-four requests are the whole experiment; a twenty-fifth has no slot',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 13 — a request without an arm permit is refused.                   */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'no-arm');
    await mkdir(ledgerDir, { recursive: true });
    await openE3_14Ledger(ledgerDir);
    const mock = await startCountingMock();
    try {
      const noArm = await openE3_14Ledger(ledgerDir);
      const { createBenchmarkTransport } = await import(
        '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js'
      );
      const owned = createBenchmarkTransport({
        ledger: noArm.ledger,
        route: mock.route,
        allowedRoutes: [mock.route],
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      const events = await send(owned);
      const error = events.find((event) => event.type === 'error');
      record('a-request-without-an-arm-permit-is-refused',
        error?.error?.errorCode === EGRESS_CODES.ARM_NOT_IN_POLICY
        && mock.requests() === 0,
        E3_14_CODES.PERMIT_MISSING, {
          refused: error?.error?.errorCode ?? null,
          served: mock.requests(),
          note: 'a request of an arm needs the permit of the experiment and of its arm',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 14 and 15 — the route, the redirect and the dispatch attribution.  */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'route');
    await mkdir(ledgerDir, { recursive: true });
    const mock = await startCountingMock();
    try {
      const { createBenchmarkTransport } = await import(
        '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js'
      );
      const armA = await openE3_14Ledger(ledgerDir, { arm: 'A' });
      const outside = createBenchmarkTransport({
        ledger: armA.ledger,
        route: 'https://api.minimax.example/v1/chat/completions',
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      const events = await send(outside);
      const refused = events.find((event) => event.type === 'error');
      record('the-route-outside-the-allowlist-is-refused',
        refused?.error?.errorCode === 'MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE'
        && mock.requests() === 0,
        E3_14_CODES.ROUTE_NOT_PINNED, {
          refused: refused?.error?.errorCode ?? null,
          note: 'the transport opens a socket only for an approved route',
        });

      const redirectMock = await startRedirectMock();
      try {
        const armB = await openE3_14Ledger(ledgerDir, { arm: 'B' });
        const redirecting = createBenchmarkTransport({
          ledger: armB.ledger,
          route: redirectMock.route,
          allowedRoutes: [redirectMock.route],
          modelId: 'mco-r15-model',
          providerName: 'mco-r15',
        });
        const redirectEvents = await send(redirecting);
        const redirectRefused = redirectEvents.find((event) => event.type === 'error');
        record('no-redirect-is-followed',
          redirectRefused?.error?.errorCode === 'MCO_R15_TRANSPORT_REQUEST_FAILED',
          E3_14_CODES.REDIRECT_FOLLOWED, {
            refused: redirectRefused?.error?.errorCode ?? null,
            note: 'a 302 is a failure, not a second request',
          });
      } finally {
        await redirectMock.close();
      }
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 16 — the ledger attributes what was dispatched.                    */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'attribution');
    await mkdir(ledgerDir, { recursive: true });
    const mock = await startCountingMock();
    try {
      const { createBenchmarkTransport } = await import(
        '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js'
      );
      const armA = await openE3_14Ledger(ledgerDir, { arm: 'A' });
      const owned = createBenchmarkTransport({
        ledger: armA.ledger,
        route: mock.route,
        allowedRoutes: [mock.route],
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      await send(owned);
      const report = await armA.ledger.report();
      record('the-ledger-names-what-was-dispatched',
        report.requests === 1
        && report.dispatched === 1
        && report.outstanding === 0
        && mock.requests() === 1,
        E3_14_CODES.EGRESS_NOT_ATTRIBUTED, {
          requests: report.requests,
          dispatched: report.dispatched,
          outstanding: report.outstanding,
          served: mock.requests(),
          note: 'served, dispatched and granted are three separate counts and they agree',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 17 — the runner and the provider carry one identity.               */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'identity');
    const agentDir = path.join(parent, 'identity-agent');
    const storeDir = path.join(parent, 'identity-store');
    await mkdir(ledgerDir, { recursive: true });
    await mkdir(agentDir, { recursive: true });
    await mkdir(storeDir, { recursive: true });
    const mock = await startCountingMock();
    let provider = null;
    try {
      provider = await probeProviderIdentity({
        ledgerDir, agentDir, storeDir, mockRoute: mock.route,
      });
    } finally {
      await mock.close();
    }
    const policy = provider.policy ?? null;
    record('the-runner-and-the-provider-carry-one-identity',
      provider.api === 'mco-r15-benchmark'
      && provider.model === 'mco-r15-model'
      && provider.modelReasoning === true
      && provider.registeredRoute === provider.pinnedRoute
      && provider.endpointOnAllowlist === true
      && provider.opened === true
      && provider.permits === 1
      && provider.dispatched === 1
      && policy?.experimentId === E3_14_EXPERIMENT
      && policy?.limit === E3_14_EXPERIMENT_LIMIT
      && policy?.armLimits?.A === E3_14_ARM_LIMITS.A
      && policy?.armLimits?.B === E3_14_ARM_LIMITS.B
      && policy?.approvalSha256 === createHash('sha256')
        .update(Buffer.from(E3_14_APPROVAL, 'utf8')).digest('hex'),
      E3_14_CODES.IDENTITY_NOT_BOUND, {
        provider,
        note: 'the provider registers the pinned route, declares reasoning true and opens the ledger of this release',
      });
  }

  /* ------------------------------------------------------------------ */
  /* 18 and 19 — the treatment and the negative test.                   */
  /* ------------------------------------------------------------------ */
  let isolation = null;
  let negative = null;
  if (host !== null && host.qualified === true) {
    const mock = await startBudgetMock({ taskId });
    try {
      const ledgerDir = path.join(parent, 'isolation');
      await mkdir(ledgerDir, { recursive: true });
      const arms = [];
      for (const arm of [PREFLIGHT_ARMS.A, PREFLIGHT_ARMS.B]) {
        arms.push(await runPreflightArm({
          ompExe: host.path,
          taskId,
          arm,
          mock,
          root: parent,
          ledgerDir,
          maxRequests: E3_14_EXPERIMENT_LIMIT,
          withSkills: false,
        }));
      }
      const contaminatedRecord = await runPreflightArm({
        ompExe: host.path,
        taskId,
        arm: PREFLIGHT_ARMS.A,
        mock,
        root: parent,
        ledgerDir,
        maxRequests: E3_14_EXPERIMENT_LIMIT,
        withSkills: false,
        treatment: true,
      });
      const bypass = await evidenceOf(arms[0]);
      const mco = await evidenceOf(arms[1]);
      const contaminated = await evidenceOf(contaminatedRecord);
      negative = await runNegativeTest({
        ompExe: host.path, contaminated, root: parent,
      });
      isolation = { bypass, mco, contaminated };
      record('the-treatment-is-isolated',
        bypass.mcoInstalled !== true
        && bypass.hookObserved === 0
        && bypass.compressionApplied === 0
        && bypass.markers === 0
        && bypass.storeFiles === 0
        && mco.mcoInstalled === true
        && mco.compressionApplied >= 1
        && mco.storeWrites >= 1
        && mco.referencesPublished >= 1
        && mco.markers >= 1,
        E3_14_CODES.TREATMENT_NOT_ISOLATED, {
          bypass,
          mco,
          note: 'the bypass arm carries the transport and no MCO; the MCO arm compresses, writes and publishes',
        });
      record('a-contaminated-arm-is-refused-before-any-request',
        negative.detected === true
        && negative.refused === true
        && negative.refusalCode === R15_RUN_CODES.TREATMENT_CONTAMINATED
        && negative.externalRequests === 0,
        E3_14_CODES.GATE_DID_NOT_REFUSE, {
          negative: {
            detected: negative.detected,
            refused: negative.refused,
            refusalCode: negative.refusalCode,
            externalRequests: negative.externalRequests,
            ledgerPermits: negative.ledgerPermits,
          },
          note: 'the start gate refuses a contaminated bypass arm before every external request',
        });
    } finally {
      await mock.close();
    }
  } else {
    record('the-treatment-is-isolated', false, E3_14_CODES.TREATMENT_NOT_ISOLATED, {
      note: 'the isolation arms need the qualified host',
    });
    record('a-contaminated-arm-is-refused-before-any-request', false,
      E3_14_CODES.GATE_DID_NOT_REFUSE, {
        note: 'the negative test needs the contaminated arm of the qualified host',
      });
  }

  /* ------------------------------------------------------------------ */
  /* The start gate of the live run.                                    */
  /* ------------------------------------------------------------------ */
  const startGate = isolationGate({
    ok: host?.qualified === true && gates.every((gate) => gate.pass === true),
    ompSha256: host?.sha256 ?? null,
    ompVersion: host?.version ?? null,
    arms: isolation === null
      ? { bypass: null, mco: null }
      : { bypass: isolation.bypass, mco: isolation.mco },
    negative: negative === null
      ? null
      : {
        detected: negative.detected,
        refused: negative.refused,
        refusalCode: negative.refusalCode,
        externalRequests: negative.externalRequests,
      },
  });
  record('the-start-gate-of-the-live-run-is-open', startGate.ok === true,
    startGate.ok === true ? null : E3_14_CODES.TREATMENT_NOT_ISOLATED, {
      startGate,
    });

  /* The **live ledger** is read again: the probe must not have spent one. */
  const finalReport = await liveLedger.report();
  record('the-ledger-of-the-release-stays-empty', finalReport.requests === 0,
    finalReport.requests === 0 ? null : E3_14_CODES.LEDGER_MISMATCH, {
      requests: finalReport.requests,
      note: 'the preflight creates the ledger of the release and spends no permit of it',
    });

  if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});

  const ok = failures.length === 0;
  const report = {
    ok,
    code: ok ? null : failures[0],
    failures,
    release: {
      approval: E3_14_APPROVAL,
      experimentId: E3_14_EXPERIMENT,
      armLimits: E3_14_ARM_LIMITS,
      experimentLimit: E3_14_EXPERIMENT_LIMIT,
      ledger: liveLedgerDir,
      taskId,
      route: `${R15_LIVE_ENDPOINT.replace(/\/+$/, '')}/chat/completions`,
      model: R15_LIVE_MODEL,
      qualifiedHost: R15_QUALIFIED_OMP_SHA256S,
      runtime: R15_QUALIFIED_OMP_RUNTIMES.map((entry) => entry.label),
    },
    host,
    gates,
    isolation,
    negative: negative === null ? null : {
      detected: negative.detected,
      refused: negative.refused,
      refusalCode: negative.refusalCode,
      externalRequests: negative.externalRequests,
      ledgerPermits: negative.ledgerPermits,
    },
    startGate,
    ledger: {
      path: liveLedgerDir,
      requests: finalReport.requests,
      dispatched: finalReport.dispatched,
      outstanding: finalReport.outstanding,
    },
    note: 'no provider was contacted: the preflight proves every boundary of the release before the first external request',
  };

  const out = path.resolve(SRC_DIR, '../artifacts/tk14-e3-14/preflight.json');
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return report;
}

/**
 * Proves that the host sends **no** tool-less request for a model which
 * declares its capability.
 *
 * The probe runs the qualified host against a local mock in a **fresh**
 * agent home. A request without a tool palette is the host's capability
 * probe; a declared model must not produce one.
 *
 * @param {string} ompExe the qualified host
 * @param {string} parent the parent directory of the probe
 * @returns {Promise<object>} the evidence
 */
async function probeDeclaredModelSilence(ompExe, parent) {
  const { spawn } = await import('node:child_process');
  const home = path.join(parent, 'probe-home');
  await mkdir(home, { recursive: true });
  const captures = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      let body = null;
      try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { /* ignore */ }
      const tools = Array.isArray(body?.tools) ? body.tools : [];
      captures.push({ toolLess: tools.length === 0 });
      const message = { role: 'assistant', content: tools.length === 0 ? '391' : 'DONE' };
      res.writeHead(200, { 'content-type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({
        id: 'x', object: 'chat.completion.chunk', created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta: message, finish_reason: null }],
      })}\n\n`);
      res.write(`data: ${JSON.stringify({
        id: 'x', object: 'chat.completion.chunk', created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta: {}, finish_reason: 'stop' }],
      })}\n\n`);
      res.write('data: [DONE]\n\n');
      res.end();
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  try {
    await writeFile(path.join(home, 'models.yml'),
      `providers:\n  probe:\n    baseUrl: http://127.0.0.1:${server.address().port}/v1\n`
      + '    api: openai-completions\n    auth: none\n'
      + '    models:\n      - id: fixture\n        name: Fixture\n'
      + '        supportsTools: true\n        contextWindow: 32768\n        maxTokens: 4096\n'
      + '        reasoning: true\n', 'utf8');
    await writeFile(path.join(home, 'config.yml'),
      'tools:\n  format: native\n  xdev: false\n  approvalMode: yolo\n', 'utf8');
    const child = spawn(ompExe, [
      '--no-extensions', '--no-title', '--no-skills',
      '--model=probe/fixture', '--approval-mode=yolo',
      '--max-time=60', '-p',
      'Answer with the single word DONE.',
    ], {
      cwd: home,
      env: {
        ...process.env,
        PI_CODING_AGENT_DIR: home,
        HOME: home,
        USERPROFILE: home,
        NO_COLOR: '1',
        PI_CONFIG_FILES: UPDATE_SUPPRESSION_CONFIG_FILE,
      },
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    await new Promise((resolve) => {
      child.stdout.on('data', () => undefined);
      child.stderr.on('data', () => undefined);
      child.on('close', resolve);
    });
    return {
      requests: captures.length,
      probes: captures.filter((capture) => capture.toolLess).length,
      note: 'a tool-less request would be a capability probe',
    };
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

/**
 * The **CLI** of the preflight.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the report
 */
export async function runCli(argv = []) {
  const index = argv.indexOf('--omp');
  const ompExe = index === -1 ? null : (argv[index + 1] ?? null);
  const taskIndex = argv.indexOf('--tasks');
  const taskId = taskIndex === -1
    ? 'tk14-r14-a-log-diagnosis'
    : (argv[taskIndex + 1] ?? 'tk14-r14-a-log-diagnosis');
  const report = await runE3_14Preflight({ ompExe, taskId });
  process.stdout.write(`${JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    failures: report.failures,
    release: report.release,
    gates: report.gates.map((gate) => ({ id: gate.id, pass: gate.pass, code: gate.code ?? null })),
    ledger: report.ledger,
  }, null, 2)}\n`);
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const report = await runCli(process.argv.slice(2));
  process.exitCode = report.ok === true ? 0 : 1;
}
