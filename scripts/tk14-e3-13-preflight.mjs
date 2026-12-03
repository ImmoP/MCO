#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 13 — the **offline preflight** of the autonomous replication.
 *
 * The thirteenth E3 release repeats the autonomous A/B of R14 Task A against
 * the MiniMax M3 subscription route: one pair, **twelve** requests per arm and
 * **twenty-four** for the experiment.
 *
 * This script proves every boundary of that release **before** the first
 * external request:
 *
 * | # | gate | what it proves |
 * | --- | --- | --- |
 * | 1 | the qualified host is present | a file with the SHA-256 of `omp/18.20.3` exists on this machine |
 * | 2 | the ledger of the thirteenth release is new | it carries the identity of this release and holds no permit |
 * | 3 | the ledgers of the eleventh and twelfth releases are refused | a spent ledger is never continued |
 * | 4 | the arm budget is twelve | the thirteenth request of an arm is refused before the socket |
 * | 5 | the experiment budget is twenty-four | the twenty-fifth request is refused before the socket |
 * | 6 | a request without an arm permit is refused | a request of an arm needs the permit of the experiment **and** of its arm |
 * | 7 | the route outside the allowlist is refused | the transport opens a socket only for an approved route |
 * | 8 | no redirect is followed | a `302` is a failure, not a second request |
 * | 9 | the runner and the provider carry one identity | the extension opens the ledger of this release and registers the pinned route |
 * | 10 | the treatment is isolated | the bypass arm carries no MCO, the MCO arm compresses, writes and publishes |
 * | 11 | a contaminated arm is refused before any request | the start gate refuses a contaminated bypass arm |
 *
 * Every gate runs against the **local mock** and the **loopback interface**.
 * The script never reaches a provider and never spends a request of the
 * release: the ledger of the release is created and stays empty.
 *
 * @module scripts/tk14-e3-13-preflight
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TRANSPORT_CODES,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { EGRESS_CODES, PersistentEgressBudget } from './tk14-egress-budget.mjs';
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
  R15_QUALIFIED_OMP_SHA256S,
  R15_RUN_CODES,
  isolationGate,
} from './tk14-r15-controlled-run.mjs';
import { httpExceptionFor } from './real-model-pilot.mjs';
import { qualifiedRuntimeFor } from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **release** of the thirteenth E3 approval: the token which binds the
 * experiment budget, the arm budgets and the identity of the experiment to
 * **one** release.
 */
export const E3_13_APPROVAL = 'e3-2026-11-17-autonomous-live-replication-ab';

/**
 * The **identity of the experiment** of the thirteenth release.
 */
export const E3_13_EXPERIMENT = E3_13_APPROVAL;

/**
 * The **limits** of the release: twelve requests per arm, twenty-four for the
 * whole experiment.
 */
export const E3_13_ARM_LIMITS = Object.freeze({ A: 12, B: 12 });
export const E3_13_EXPERIMENT_LIMIT = 24;

/**
 * The **ledger** of the thirteenth release. It is new: the ledgers of the
 * eleventh and the twelfth release are spent and must not be continued.
 */
export const E3_13_LEDGER = path.resolve(
  SRC_DIR, '../artifacts/tk14-e3-13/egress-ledger',
);

/** The **spent** ledgers of the earlier releases. */
export const E3_11_LEDGER = path.resolve(
  SRC_DIR, '../artifacts/tk14-r15/egress-ledger',
);
export const E3_12_LEDGER = path.resolve(
  SRC_DIR, '../artifacts/tk14-e3-12/egress-ledger',
);

/**
 * The **codes** of the preflight.
 */
export const E3_13_CODES = Object.freeze({
  OMP_NOT_QUALIFIED: 'MCO_E3_13_OMP_NOT_QUALIFIED',
  LEDGER_MISMATCH: 'MCO_E3_13_LEDGER_MISMATCH',
  BUDGET_NOT_ENFORCED: 'MCO_E3_13_BUDGET_NOT_ENFORCED',
  PERMIT_MISSING: 'MCO_E3_13_PERMIT_MISSING',
  ROUTE_NOT_PINNED: 'MCO_E3_13_ROUTE_NOT_PINNED',
  REDIRECT_FOLLOWED: 'MCO_E3_13_REDIRECT_FOLLOWED',
  IDENTITY_NOT_BOUND: 'MCO_E3_13_IDENTITY_NOT_BOUND',
  TREATMENT_NOT_ISOLATED: 'MCO_E3_13_TREATMENT_NOT_ISOLATED',
  GATE_DID_NOT_REFUSE: 'MCO_E3_13_GATE_DID_NOT_REFUSE',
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
 * @returns {string|null} the version, or `null` when it does not report one
 */
export function versionOf(ompExe) {
  try {
    const output = execFileSync(ompExe, ['--version'], {
      encoding: 'utf8',
      timeout: 30_000,
      windowsHide: true,
    });
    const match = String(output).match(/omp\/([0-9]+\.[0-9]+\.[0-9]+)/);
    return match === null ? String(output).trim() : match[1];
  } catch {
    return null;
  }
}

/**
 * Opens a ledger with the **policy of the thirteenth release**.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {object} [options]
 * @param {string|null} [options.arm] the arm of the caller
 * @param {number} [options.maxRequests] the limit of the experiment
 * @param {object} [options.armLimits] the limits of the arms
 * @param {string} [options.approval] the release of the experiment
 * @param {string} [options.experimentId] the identity of the experiment
 * @returns {Promise<object>} the ledger and the outcome of the open
 */
export async function openE3_13Ledger(ledgerPath, {
  arm = null,
  maxRequests = E3_13_EXPERIMENT_LIMIT,
  armLimits = E3_13_ARM_LIMITS,
  approval = E3_13_APPROVAL,
  experimentId = E3_13_EXPERIMENT,
} = {}) {
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-e3-13-preflight',
    arm,
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  return { ledger, opened };
}

/**
 * Starts a **mock** which counts the requests it served.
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
        id: 'chatcmpl-mco-e3-13',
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
 * Starts a **mock** which answers with a redirect.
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
 * Sends **one** request through the transport and returns its events.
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
 * The **environment** the extension of the benchmark reads.
 *
 * These are the variables of the runner: the route, the release, the
 * identity of the experiment and the budgets. The probe sets them
 * exactly as the runner sets them for a live arm, so the evidence is
 * about the same wiring the live run uses.
 *
 * @param {object} options
 * @param {string} options.ledgerDir the directory of the ledger
 * @param {string} options.agentDir the agent home of the probe
 * @param {string} options.storeDir the store of the probe
 * @param {string} options.route the route of the probe
 * @returns {Record<string, string>} the variables
 */
function probeEnvironment({ ledgerDir, agentDir, storeDir, route }) {
  return {
    MCO_TK12_LAB_ALLOW: 'isolated-local-lab-only',
    PI_CODING_AGENT_DIR: agentDir,
    // OMP's own update is switched off for the run: the measurement must
    // not be able to replace the binary it runs against.
    PI_CONFIG_FILES: path.resolve(SRC_DIR, '../fixtures/tk14-r17-update-suppression.yml'),
    MCO_PILOT_STORE_DIR: storeDir,
    MCO_TK15_LEDGER_DIR: ledgerDir,
    MCO_TK15_ROUTE: route,
    MCO_TK15_MODEL_ID: 'mco-r15-model',
    MCO_TK15_WIRE_MODEL_ID: 'mco-r15-model',
    MCO_TK15_MAX_REQUESTS: String(E3_13_EXPERIMENT_LIMIT),
    MCO_TK15_ARM: 'A',
    MCO_TK15_ARM_LIMITS: 'A=12,B=12',
    MCO_TK15_EXPERIMENT_ID: E3_13_EXPERIMENT,
    MCO_TK15_E3_APPROVAL: E3_13_APPROVAL,
    MCO_TK15_ALLOWED_ROUTES: route,
    MCO_TK15_API_KEY: '',
    MCO_TK15_TREATMENT: '0',
  };
}

/**
 * Runs the **extension** of the benchmark in process and returns its
 * provider registration.
 *
 * The extension reads its environment when its factory is called, so the
 * probe can call it with different routes. No request is made here: the
 * factory only registers the provider.
 *
 * @param {object} options
 * @param {Record<string, string>} options.variables the environment of the probe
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
  const registration = registrations.find((entry) => entry.name === 'mco-r15');
  return registration?.definition ?? null;
}

/**
 * Proves that the **runner and the provider** carry one identity: the
 * provider registers the route of the release, and the transport of the
 * provider takes its permit from the ledger of this release.
 *
 * The proof has two halves, and both are offline:
 *
 * - the **registration** is made with the pinned route of the release, so
 *   the provider names the route of the allowlist and not another one,
 * - the **permit** is taken by the transport of the provider itself
 *   against the local mock, so the policy which lands on the disk is the
 *   one of this release.
 *
 * The request of the second half goes to the loopback interface. A
 * request to the gateway would be an external request, and this script
 * must not make one.
 *
 * @param {object} options
 * @param {string} options.ledgerDir the directory of the probe ledger
 * @param {string} options.agentDir the agent home of the probe
 * @param {string} options.storeDir the store of the probe
 * @param {string} options.mockRoute the route of the local mock
 * @returns {Promise<object>} the evidence
 */
export async function probeProviderIdentity({
  ledgerDir, agentDir, storeDir, mockRoute,
}) {
  // The **pinned** route of the release: the endpoint of the allowlist
  // plus the path of the chat completions.
  const pinnedRoute = `${R15_LIVE_ENDPOINT.replace(/\/+$/, '')}/chat/completions`;

  // The **registration**: the provider names the pinned route.
  const registered = await registerProvider(probeEnvironment({
    ledgerDir, agentDir, storeDir, route: pinnedRoute,
  }));
  const model = Array.isArray(registered?.models) ? registered.models[0] : null;

  // The **permit**: the transport of the provider asks the ledger of
  // this release, and the policy lands on the disk.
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
  const { ledger, opened } = await openE3_13Ledger(ledgerDir, { arm: 'A' });
  const report = await ledger.report();

  return {
    api: registered?.api ?? null,
    model: model?.id ?? null,
    registeredRoute: registered?.baseUrl ?? null,
    pinnedRoute,
    endpointOnAllowlist: httpExceptionFor(R15_LIVE_ENDPOINT) !== null,
    modelOnTheWire: R15_LIVE_MODEL,
    opened: opened.ok === true,
    policy: report.persistence?.policy ?? null,
    permits: report.requests,
    refusalCode: error?.error?.errorCode ?? null,
  };
}

/**
 * Runs the **offline preflight** of the thirteenth release.
 *
 * @param {object} options
 * @param {string|null} [options.ompExe] the host of the isolation arms
 * @param {string} [options.taskId] the task of the pair
 * @param {string|null} [options.root] the parent directory
 * @returns {Promise<object>} the report
 */
export async function runE3_13Preflight({
  ompExe = null, taskId = 'tk14-r14-a-log-diagnosis', root = null,
} = {}) {
  const gates = [];
  const failures = [];

  /**
   * Records the outcome of one gate.
   */
  const record = (id, pass, code = null, detail = {}) => {
    gates.push({ id, pass, code, ...detail });
    if (pass !== true) failures.push(code);
  };

  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-13-'));

  /* ------------------------------------------------------------------ */
  /* 1 — the qualified host.                                            */
  /* ------------------------------------------------------------------ */
  let host = null;
  if (ompExe !== null && ompExe.length > 0) {
    const digest = await sha256Of(ompExe);
    const version = versionOf(ompExe);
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
    host?.qualified === true ? null : E3_13_CODES.OMP_NOT_QUALIFIED, {
      host,
      expectedSha256: R15_QUALIFIED_OMP_SHA256S,
      note: 'the release is measured against a qualified runtime: version and digest match one entry of the registry',
    });

  /* ------------------------------------------------------------------ */
  /* 2 — the ledger of the thirteenth release is new.                    */
  /* ------------------------------------------------------------------ */
  const liveLedgerDir = E3_13_LEDGER;
  await mkdir(liveLedgerDir, { recursive: true });
  const { ledger: liveLedger, opened: liveOpened } = await openE3_13Ledger(liveLedgerDir);
  const liveReport = await liveLedger.report();
  record('the-ledger-of-the-thirteenth-release-is-new',
    liveOpened.ok === true
    && liveReport.requests === 0
    && liveReport.routeProbes.length === 0
    && liveReport.arms.A.spent === 0
    && liveReport.arms.B.spent === 0
    && liveReport.persistence.policy.experimentId === E3_13_EXPERIMENT
    && liveReport.persistence.policy.limit === E3_13_EXPERIMENT_LIMIT
    && liveReport.persistence.policy.armLimits.A === E3_13_ARM_LIMITS.A
    && liveReport.persistence.policy.armLimits.B === E3_13_ARM_LIMITS.B,
    E3_13_CODES.LEDGER_MISMATCH, {
      ledger: liveLedgerDir,
      policy: liveReport.persistence?.policy ?? null,
      permits: liveReport.requests,
      probes: liveReport.routeProbes.length,
      arms: liveReport.arms,
      note: 'the ledger of the release is new and holds no permit',
    });

  /* ------------------------------------------------------------------ */
  /* 3 — the ledgers of the earlier releases are refused.                */
  /* ------------------------------------------------------------------ */
  {
    const refused = [];
    for (const [name, ledgerPath] of [['eleventh', E3_11_LEDGER], ['twelfth', E3_12_LEDGER]]) {
      const { opened } = await openE3_13Ledger(ledgerPath, { arm: 'A' });
      refused.push({
        release: name,
        ledger: ledgerPath,
        opened: opened.ok,
        code: opened.code ?? null,
      });
    }
    record('the-ledgers-of-the-earlier-releases-are-refused',
      refused.every((entry) => entry.opened === false
        && entry.code === EGRESS_CODES.LEDGER_MISMATCH),
      E3_13_CODES.LEDGER_MISMATCH, {
        refused,
        note: 'a spent ledger belongs to its own release and is never continued',
      });
  }

  /* ------------------------------------------------------------------ */
  /* 4 — the arm budget is twelve.                                      */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'arm-budget');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openE3_13Ledger(ledgerDir, { arm: 'A' });
    const mock = await startCountingMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      for (let index = 0; index < 12; index += 1) await send(owned);
      const thirteenth = await send(owned);
      const report = await ledger.report();
      const error = thirteenth.find((event) => event.type === 'error');
      record('the-arm-budget-is-twelve',
        opened.ok === true
        && mock.requests() === 12
        && report.arms.A.spent === 12
        && error?.error?.errorCode === EGRESS_CODES.ARM_LIMIT_REACHED,
        E3_13_CODES.BUDGET_NOT_ENFORCED, {
          wireRequests: mock.requests(),
          ledgerRequests: report.requests,
          arms: report.arms,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the thirteenth request of an arm is refused before the socket',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 5 — the experiment budget is twenty-four.                           */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'experiment-budget');
    await mkdir(ledgerDir, { recursive: true });
    // The arms carry room on purpose: the limit of the experiment has to
    // be the one which refuses.
    const { ledger, opened } = await openE3_13Ledger(ledgerDir, {
      arm: 'A',
      armLimits: { A: 20, B: 20 },
    });
    const mock = await startCountingMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      for (let index = 0; index < 13; index += 1) await send(owned);
      const { ledger: ledgerB } = await openE3_13Ledger(ledgerDir, {
        arm: 'B',
        armLimits: { A: 20, B: 20 },
      });
      const ownedB = createBenchmarkTransport({
        ledger: ledgerB,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      for (let index = 0; index < 11; index += 1) await send(ownedB);
      const twentyFifth = await send(owned);
      const report = await ledger.report();
      const error = twentyFifth.find((event) => event.type === 'error');
      record('the-experiment-budget-is-twenty-four',
        opened.ok === true
        && mock.requests() === 24
        && report.requests === 24
        && report.remaining === 0
        && error?.error?.errorCode === EGRESS_CODES.LIMIT_REACHED,
        E3_13_CODES.BUDGET_NOT_ENFORCED, {
          wireRequests: mock.requests(),
          ledgerRequests: report.requests,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the twenty-fifth request is refused by the limit of the experiment',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 6 — both permits before the socket.                                */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'permits');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openE3_13Ledger(ledgerDir, { arm: null });
    const mock = await startCountingMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      const events = await send(owned);
      const error = events.find((event) => event.type === 'error');
      record('a-request-without-an-arm-permit-is-refused',
        opened.ok === true
        && mock.requests() === 0
        && error?.error?.errorCode === EGRESS_CODES.ARM_NOT_IN_POLICY,
        E3_13_CODES.PERMIT_MISSING, {
          wireRequests: mock.requests(),
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the experiment carries arm budgets: a caller without an arm gets no permit at all',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 7 — the route outside the allowlist is refused.                    */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'route');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openE3_13Ledger(ledgerDir, { arm: 'A' });
    const mock = await startCountingMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: `${R15_LIVE_ENDPOINT}/chat/completions`,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [],
      });
      const events = await send(owned);
      const error = events.find((event) => event.type === 'error');
      record('the-route-outside-the-allowlist-is-refused',
        opened.ok === true
        && mock.requests() === 0
        && owned.state.attempts.length === 0
        && error?.error?.errorCode === TRANSPORT_CODES.NON_LOOPBACK_ROUTE,
        E3_13_CODES.ROUTE_NOT_PINNED, {
          wireRequests: mock.requests(),
          attempts: owned.state.attempts.length,
          refusalCode: error?.error?.errorCode ?? null,
          endpointOnAllowlist: httpExceptionFor(R15_LIVE_ENDPOINT) !== null,
          note: 'the transport opens a socket only for a route of the allowlist of the run',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 8 — no redirect is followed.                                       */
  /* ------------------------------------------------------------------ */
  {
    const ledgerDir = path.join(parent, 'redirect');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openE3_13Ledger(ledgerDir, { arm: 'A' });
    const mock = await startRedirectMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      const events = await send(owned);
      const error = events.find((event) => event.type === 'error');
      record('no-redirect-is-followed',
        opened.ok === true
        && error?.error?.errorCode === TRANSPORT_CODES.REQUEST_FAILED
        && owned.state.attempts.length === 1
        && owned.state.attempts[0].status === 302,
        E3_13_CODES.REDIRECT_FOLLOWED, {
          status: owned.state.attempts[0]?.status ?? null,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the transport answers a redirect with a refusal and does not open a second socket',
        });
    } finally {
      await mock.close();
    }
  }

  /* ------------------------------------------------------------------ */
  /* 9 — the runner and the provider carry one identity.                */
  /* ------------------------------------------------------------------ */
  let provider = null;
  {
    const probeRoot = path.join(parent, 'provider');
    const ledgerDir = path.join(probeRoot, 'ledger');
    const agentDir = path.join(probeRoot, 'agent');
    const storeDir = path.join(probeRoot, 'store');
    await mkdir(ledgerDir, { recursive: true });
    await mkdir(agentDir, { recursive: true });
    await mkdir(storeDir, { recursive: true });
    const mock = await startCountingMock();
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
      && provider.registeredRoute === provider.pinnedRoute
      && provider.endpointOnAllowlist === true
      && provider.opened === true
      && provider.permits === 1
      && policy?.experimentId === E3_13_EXPERIMENT
      && policy?.limit === E3_13_EXPERIMENT_LIMIT
      && policy?.armLimits?.A === E3_13_ARM_LIMITS.A
      && policy?.armLimits?.B === E3_13_ARM_LIMITS.B
      && policy?.approvalSha256 === createHash('sha256')
        .update(Buffer.from(E3_13_APPROVAL, 'utf8')).digest('hex'),
      E3_13_CODES.IDENTITY_NOT_BOUND, {
        provider,
        note: 'the provider registers the pinned route and opens the ledger of this release',
      });
  }

  /* ------------------------------------------------------------------ */
  /* 10 and 11 — the treatment and the negative test.                   */
  /* ------------------------------------------------------------------ */
  let isolation = null;
  let negative = null;
  if (host !== null) {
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
          maxRequests: E3_13_EXPERIMENT_LIMIT,
          withSkills: false,
        }));
      }
      // The **contaminated bypass arm**: the bypass arm with the treatment
      // switched on. It is the negative test's arm.
      const contaminatedRecord = await runPreflightArm({
        ompExe: host.path,
        taskId,
        arm: PREFLIGHT_ARMS.A,
        mock,
        root: parent,
        ledgerDir,
        maxRequests: E3_13_EXPERIMENT_LIMIT,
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
        E3_13_CODES.TREATMENT_NOT_ISOLATED, {
          bypass,
          mco,
          note: 'the bypass arm carries the transport and no MCO; the MCO arm compresses, writes and publishes',
        });
      record('a-contaminated-arm-is-refused-before-any-request',
        negative.detected === true
        && negative.refused === true
        && negative.refusalCode === R15_RUN_CODES.TREATMENT_CONTAMINATED
        && negative.externalRequests === 0,
        E3_13_CODES.GATE_DID_NOT_REFUSE, {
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
    record('the-treatment-is-isolated', false, E3_13_CODES.TREATMENT_NOT_ISOLATED, {
      note: 'the isolation arms need a host: the qualified one is absent on this machine',
    });
    record('a-contaminated-arm-is-refused-before-any-request', false,
      E3_13_CODES.GATE_DID_NOT_REFUSE, {
        note: 'the negative test needs the contaminated arm of a real host',
      });
  }

  /* ------------------------------------------------------------------ */
  /* The start gate of the live run.                                    */
  /* ------------------------------------------------------------------ */
  const startGate = isolationGate({
    ok: host?.qualified === true
      && gates.every((gate) => gate.pass === true),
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

  const ok = failures.length === 0;
  const report = {
    ok,
    code: ok ? null : failures[0],
    failures,
    release: {
      approval: E3_13_APPROVAL,
      experimentId: E3_13_EXPERIMENT,
      armLimits: E3_13_ARM_LIMITS,
      experimentLimit: E3_13_EXPERIMENT_LIMIT,
      ledger: liveLedgerDir,
      taskId,
      route: `${R15_LIVE_ENDPOINT.replace(/\/+$/, '')}/chat/completions`,
      model: R15_LIVE_MODEL,
      qualifiedHost: R15_QUALIFIED_OMP_SHA256S,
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
    provider,
    startGate,
    ledger: {
      path: liveLedgerDir,
      requests: liveReport.requests,
      probes: liveReport.routeProbes.length,
      arms: liveReport.arms,
      policy: liveReport.persistence?.policy ?? null,
    },
    externalRequests: 0,
    // The **verdict** of the preflight. A green preflight is the
    // precondition of the live pair; a red one ends the attempt before
    // the first external request.
    verdict: ok
      ? 'GO — the pair may be driven'
      : `BLOCKED — ${failures.join(', ')}`,
    note: 'the model was the local mock and the transport was the MCO-owned one; no request left the loopback interface',
  };
  if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  const index = argv.indexOf('--omp');
  const ompExe = index === -1 ? null : (argv[index + 1] ?? null);
  const taskIndex = argv.indexOf('--tasks');
  const taskId = taskIndex === -1
    ? 'tk14-r14-a-log-diagnosis'
    : (argv[taskIndex + 1] ?? 'tk14-r14-a-log-diagnosis');
  const report = await runE3_13Preflight({ ompExe, taskId });
  const out = path.resolve(
    SRC_DIR, '../', 'artifacts/tk14-e3-13/preflight.json',
  );
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    failures: report.failures ?? [],
    host: report.host,
    externalRequests: report.externalRequests,
    ledger: {
      path: report.ledger.path,
      requests: report.ledger.requests,
      probes: report.ledger.probes,
    },
    startGate: {
      ok: report.startGate.ok,
      code: report.startGate.code ?? null,
    },
    gates: report.gates.map((gate) => ({
      id: gate.id,
      pass: gate.pass,
      code: gate.code ?? null,
    })),
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
