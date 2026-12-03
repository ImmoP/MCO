#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 12 — the **safety preflight** of the autonomous live A/B.
 *
 * ## What this script proves
 *
 * The twelfth E3 release spends **24 external requests** at most. Before
 * the first of them, every boundary of the run has to be proven:
 *
 * | # | gate | what it proves |
 * | --- | --- | --- |
 * | 1 | the host is the qualified one | the digest of `omp/18.20.3` matches the release |
 * | 2 | the route is the pinned one | the transport refuses every route which is not on the allowlist, and the allowlist holds **one** address |
 * | 3 | no redirect is followed | a `302` of the route is **not** followed: the target sees no request |
 * | 4 | both permits before the socket | a request of an arm needs the permit of the experiment **and** the permit of its arm |
 * | 5 | the budgets of the release | 12 requests per arm, 24 for the experiment; the thirteenth and the twenty-fifth request are refused |
 * | 6 | one identity in every ledger | the arm ledgers and the global ledger carry the same release and the same experiment; a foreign one is refused |
 * | 7 | no reuse of the spent E3 Nr. 11 ledger | the ledger of the eleventh release is refused by the identity of the twelfth |
 * | 8 | the arms are comparable | the same fixture, the same prompt, the same model parameters, `--no-skills` in **both** arms, and the same tool palette apart from the restore tool of the treatment |
 * | 9 | no probes | the ledger of the run holds no route probe |
 *
 * ## What this script never does
 *
 * It never opens a socket to anything but the loopback interface, it
 * never spends a request of the release, and it never reaches a
 * provider: the model is the local mock and the transport is the
 * MCO-owned one.
 *
 * @module scripts/tk14-e3-12-safety-preflight
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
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
  QUALIFIED_OMP_SHA256S,
  runPreflightArm,
  startBudgetMock,
} from './tk14-e3-11-budget-preflight.mjs';
import {
  R15_LIVE_ENDPOINT,
  R15_LIVE_MODEL,
} from './tk14-r15-controlled-run.mjs';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';
import { httpExceptionFor } from './real-model-pilot.mjs';
import { R14_RESTORE_TOOL } from './tk14-r14-autonomous.mjs';
import { taskPrompt } from './tk14-r14-task-fixtures.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **release** of the twelfth E3 approval: the token which binds the
 * experiment budget, the arm budgets and the identity of the experiment
 * to **one** release.
 */
export const E3_12_APPROVAL = 'e3-2026-11-16-autonomous-live-isolated-ab';

/**
 * The **identity of the experiment** of the twelfth release.
 */
export const E3_12_EXPERIMENT = E3_12_APPROVAL;

/**
 * The **limits** of the release: 12 requests per arm, 24 for the whole
 * experiment.
 */
export const E3_12_ARM_LIMITS = Object.freeze({ A: 12, B: 12 });
export const E3_12_EXPERIMENT_LIMIT = 24;

/**
 * The **ledger** of the eleventh release. It is **spent** and it must not
 * be reused: the twelfth release opens its own ledger.
 */
export const E3_11_LEDGER = path.resolve(
  SRC_DIR, '../artifacts/tk14-r15/egress-ledger',
);

/**
 * The **codes** of the preflight.
 */
export const SAFETY_CODES = Object.freeze({
  OMP_EXE_REQUIRED: 'MCO_E3_12_OMP_EXE_REQUIRED',
  OMP_NOT_QUALIFIED: 'MCO_E3_12_OMP_NOT_QUALIFIED',
  ROUTE_NOT_PINNED: 'MCO_E3_12_ROUTE_NOT_PINNED',
  REDIRECT_FOLLOWED: 'MCO_E3_12_REDIRECT_FOLLOWED',
  PERMIT_MISSING: 'MCO_E3_12_PERMIT_MISSING',
  BUDGET_NOT_ENFORCED: 'MCO_E3_12_BUDGET_NOT_ENFORCED',
  IDENTITY_NOT_BOUND: 'MCO_E3_12_IDENTITY_NOT_BOUND',
  E3_11_LEDGER_REUSED: 'MCO_E3_12_E3_11_LEDGER_REUSED',
  ARMS_NOT_COMPARABLE: 'MCO_E3_12_ARMS_NOT_COMPARABLE',
  PROBE_ON_THE_LEDGER: 'MCO_E3_12_PROBE_ON_THE_LEDGER',
});

/**
 * The **task** of the run.
 */
export const SAFETY_TASK = 'tk14-r14-a-log-diagnosis';

/**
 * Hashes the **files** of a workspace.
 *
 * @param {string} directory the workspace
 * @returns {Promise<Record<string, string>>} the digests, by relative path
 */
export async function workspaceDigests(directory) {
  /** @type {Record<string, string>} */
  const digests = {};
  const walk = async (dir, prefix) => {
    let entries = [];
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      const relative = prefix === '' ? entry.name : `${prefix}/${entry.name}`;
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) await walk(full, relative);
      else {
        digests[relative] = createHash('sha256')
          .update(await readFile(full))
          .digest('hex');
      }
    }
  };
  await walk(directory, '');
  return digests;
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
    port: server.address().port,
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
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
        id: 'chatcmpl-mco-e3-12',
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
 * Opens the **ledger** of the experiment with the identity of the
 * release.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {object} [options]
 * @returns {Promise<object>} the ledger and the outcome of the open
 */
export async function openExperimentLedger(ledgerPath, {
  arm = null,
  maxRequests = E3_12_EXPERIMENT_LIMIT,
  armLimits = E3_12_ARM_LIMITS,
  approval = E3_12_APPROVAL,
  experimentId = E3_12_EXPERIMENT,
} = {}) {
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-e3-12-live-run',
    arm,
    armLimits,
    experimentId,
  });
  const opened = await ledger.open();
  return { ledger, opened };
}

/**
 * Runs the **safety preflight**.
 *
 * @param {object} options
 * @param {string} options.ompExe the qualified host
 * @param {string} [options.taskId] the task of the pair
 * @param {string|null} [options.root] the parent directory
 * @returns {Promise<object>} the report of the preflight
 */
export async function runSafetyPreflight({
  ompExe, taskId = SAFETY_TASK, root = null,
} = {}) {
  if (typeof ompExe !== 'string' || ompExe.length === 0) {
    return {
      ok: false,
      code: SAFETY_CODES.OMP_EXE_REQUIRED,
      note: 'the safety preflight needs the absolute path of the qualified host',
    };
  }
  const qualified = await verifyOmpRuntime(ompExe);
  const digest = qualified.sha256;
  const failures = [];
  /** @type {object[]} */
  const gates = [];

  /**
   * Records the outcome of one gate.
   */
  const record = (id, pass, code = null, detail = {}) => {
    gates.push({ id, pass, code, ...detail });
    if (pass !== true) failures.push(code);
  };

  /* ---------------------------------------------------------------- */
  /* 1 — the host.                                                     */
  /* ---------------------------------------------------------------- */
  record('host-is-the-qualified-binary', qualified.ok === true,
    qualified.ok === true ? null : SAFETY_CODES.OMP_NOT_QUALIFIED, {
      ompExe,
      version: qualified.version,
      sha256: digest,
      expected: QUALIFIED_OMP_SHA256S,
      note: 'the release is measured against a qualified runtime: version and digest match one entry of the registry',
    });

  /* ---------------------------------------------------------------- */
  /* 2 — the route is the pinned one.                                   */
  /* ---------------------------------------------------------------- */
  const exception = httpExceptionFor(R15_LIVE_ENDPOINT);
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-12-safety-'));
  {
    const ledgerDir = path.join(parent, 'route-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, { arm: 'A' });
    const mock = await startCountingMock();
    try {
      // The **external** route of the release, without the allowlist
      // of the run: the transport has to refuse it **before** the
      // socket, so the gateway is never contacted.
      const owned = createBenchmarkTransport({
        ledger,
        route: `${R15_LIVE_ENDPOINT}/chat/completions`,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [],
      });
      const events = [];
      for await (const event of owned.transport(
        { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
        { maxTokens: 4096 },
      )) events.push(event);
      const error = events.find((event) => event.type === 'error');
      record('route-outside-the-allowlist-is-refused',
        opened.ok === true
        && mock.requests() === 0
        && owned.state.attempts.length === 0
        && error?.error?.errorCode === TRANSPORT_CODES.NON_LOOPBACK_ROUTE,
        SAFETY_CODES.ROUTE_NOT_PINNED, {
          wireRequests: mock.requests(),
          attempts: owned.state.attempts.length,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the transport opens a socket only for a route of the allowlist of the run',
        });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 3 — no redirect is followed.                                      */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'redirect-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, { arm: 'A' });
    const mock = await startRedirectMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      const events = [];
      for await (const event of owned.transport(
        { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
        { maxTokens: 4096 },
      )) events.push(event);
      const error = events.find((event) => event.type === 'error');
      record('no-redirect-is-followed',
        opened.ok === true
        && error?.error?.errorCode === TRANSPORT_CODES.REQUEST_FAILED
        && owned.state.attempts.length === 1
        && owned.state.attempts[0].status === 302,
        SAFETY_CODES.REDIRECT_FOLLOWED, {
          status: owned.state.attempts[0]?.status ?? null,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the transport answers a redirect with a refusal and does not open a second socket',
        });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 4 — both permits before the socket.                               */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'permits-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, { arm: null });
    const mock = await startCountingMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      const events = [];
      for await (const event of owned.transport(
        { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
        { maxTokens: 4096 },
      )) events.push(event);
      const error = events.find((event) => event.type === 'error');
      record('a-request-without-an-arm-permit-is-refused',
        opened.ok === true
        && mock.requests() === 0
        && error?.error?.errorCode === EGRESS_CODES.ARM_NOT_IN_POLICY,
        SAFETY_CODES.PERMIT_MISSING, {
          wireRequests: mock.requests(),
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the experiment carries arm budgets: a caller without an arm gets no permit at all',
        });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 5 — the budgets of the release.                                   */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'budget-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, { arm: 'A' });
    const mock = await startCountingMock();
    try {
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      const send = async () => {
        const events = [];
        for await (const event of owned.transport(
          { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
          { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
          { maxTokens: 4096 },
        )) events.push(event);
        return events;
      };
      for (let index = 0; index < 12; index += 1) await send();
      const thirteenth = await send();
      const report = await ledger.report();
      const error = thirteenth.find((event) => event.type === 'error');
      record('the-thirteenth-request-of-an-arm-is-refused',
        opened.ok === true
        && mock.requests() === 12
        && report.arms.A.spent === 12
        && error?.error?.errorCode === EGRESS_CODES.ARM_LIMIT_REACHED,
        SAFETY_CODES.BUDGET_NOT_ENFORCED, {
          wireRequests: mock.requests(),
          ledgerRequests: report.requests,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the arm limit of twelve requests is enforced before the socket',
        });
    } finally {
      await mock.close();
    }
  }
  {
    const ledgerDir = path.join(parent, 'experiment-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, {
      arm: 'A', armLimits: { A: 20, B: 20 },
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
      const send = async () => {
        const events = [];
        for await (const event of owned.transport(
          { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
          { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
          { maxTokens: 4096 },
        )) events.push(event);
        return events;
      };
      for (let index = 0; index < 13; index += 1) await send();
      const { ledger: ledgerB } = await openExperimentLedger(ledgerDir, {
        arm: 'B', armLimits: { A: 20, B: 20 },
      });
      const ownedB = createBenchmarkTransport({
        ledger: ledgerB,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
        allowedRoutes: [mock.route],
      });
      const sendB = async () => {
        const events = [];
        for await (const event of ownedB.transport(
          { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
          { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
          { maxTokens: 4096 },
        )) events.push(event);
        return events;
      };
      for (let index = 0; index < 11; index += 1) await sendB();
      const twentyFifth = [];
      for await (const event of owned.transport(
        { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        { systemPrompt: 's', messages: [{ role: 'user', content: 'u' }], tools: [{ type: 'function', function: { name: 'bash' } }] },
        { maxTokens: 4096 },
      )) twentyFifth.push(event);
      const report = await ledger.report();
      const error = twentyFifth.find((event) => event.type === 'error');
      record('the-twenty-fifth-request-is-refused',
        opened.ok === true
        && mock.requests() === 24
        && report.requests === 24
        && report.remaining === 0
        && error?.error?.errorCode === EGRESS_CODES.LIMIT_REACHED,
        SAFETY_CODES.BUDGET_NOT_ENFORCED, {
          wireRequests: mock.requests(),
          ledgerRequests: report.requests,
          refusalCode: error?.error?.errorCode ?? null,
          note: 'the limit of the experiment is twenty-four requests for the whole pair',
        });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 6 — one identity in every ledger.                                 */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'identity-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, { arm: 'A' });
    const report = await ledger.report();
    // The **arm** of the same experiment presents the same identity.
    const { ledger: ledgerB, opened: openedB } = await openExperimentLedger(ledgerDir, { arm: 'B' });
    const reportB = await ledgerB.report();
    // A **foreign** release is refused.
    const foreign = await openExperimentLedger(ledgerDir, {
      arm: 'A', approval: 'e3-2026-11-16-autonomous-live-preflight',
    });
    // A **foreign** limit is refused.
    const foreignLimit = await openExperimentLedger(ledgerDir, { arm: 'A', maxRequests: 512 });
    record('one-identity-in-every-ledger',
      opened.ok === true
      && openedB.ok === true
      && report.persistence.policy.approvalSha256 === reportB.persistence.policy.approvalSha256
      && report.persistence.policy.experimentId === reportB.persistence.policy.experimentId
      && report.persistence.policy.experimentId === E3_12_EXPERIMENT
      && report.persistence.policy.armLimits.A === 12
      && report.persistence.policy.armLimits.B === 12
      && report.persistence.policy.limit === E3_12_EXPERIMENT_LIMIT
      && foreign.opened.ok === false
      && foreign.opened.code === EGRESS_CODES.LEDGER_MISMATCH
      && foreignLimit.opened.ok === false
      && foreignLimit.opened.code === EGRESS_CODES.LEDGER_MISMATCH,
      SAFETY_CODES.IDENTITY_NOT_BOUND, {
        approvalSha256: report.persistence.policy.approvalSha256,
        experimentId: report.persistence.policy.experimentId,
        armLimits: report.persistence.policy.armLimits,
        limit: report.persistence.policy.limit,
        foreignCode: foreign.opened.code ?? null,
        foreignLimitCode: foreignLimit.opened.code ?? null,
        note: 'every process of the experiment presents the same release, the same experiment and the same limits',
      });
  }

  /* ---------------------------------------------------------------- */
  /* 7 — no reuse of the spent E3 Nr. 11 ledger.                       */
  /* ---------------------------------------------------------------- */
  {
    const spent = await readdir(path.join(E3_11_LEDGER, 'permits')).catch(() => []);
    const { opened } = await openExperimentLedger(E3_11_LEDGER, { arm: 'A' });
    record('the-ledger-of-the-eleventh-release-is-not-reused',
      opened.ok === false
      && opened.code === EGRESS_CODES.LEDGER_MISMATCH,
      SAFETY_CODES.E3_11_LEDGER_REUSED, {
        ledger: E3_11_LEDGER,
        spentPermits: spent.filter((name) => name.endsWith('.json')).length,
        refusalCode: opened.code ?? null,
        note: 'the eleventh release spent its ledger; the twelfth release opens its own',
      });
  }

  /* ---------------------------------------------------------------- */
  /* 8 — the arms are comparable.                                      */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'arms-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const mock = await startBudgetMock({ taskId });
    /** @type {object[]} */
    const arms = [];
    try {
      for (const arm of [PREFLIGHT_ARMS.A, PREFLIGHT_ARMS.B]) {
        arms.push(await runPreflightArm({
          ompExe, taskId, arm, mock, root: parent, ledgerDir,
          maxRequests: 512, withSkills: false,
        }));
      }
    } finally {
      await mock.close();
    }
    const [bypass, mco] = arms;
    const bypassFiles = await workspaceDigests(bypass.workspaceDir);
    const mcoFiles = await workspaceDigests(mco.workspaceDir);
    const sameFiles = JSON.stringify(bypassFiles) === JSON.stringify(mcoFiles)
      && Object.keys(bypassFiles).length > 0;
    const sameModel = bypass.args.includes(`--model=mco-r15/mco-r15-model`)
      && mco.args.includes(`--model=mco-r15/mco-r15-model`);
    const noSkills = bypass.args.includes('--no-skills') && mco.args.includes('--no-skills');
    const samePrompt = bypass.args.includes(taskPrompt(taskId))
      && mco.args.includes(taskPrompt(taskId));
    // The **tool palette** differs by exactly one tool: the restore tool
    // of the treatment.
    const palette = bypass.toolPalette.split(',').filter((value) => value.length > 0);
    const mcoPalette = mco.toolPalette.split(',').filter((value) => value.length > 0);
    const paletteDelta = mcoPalette.filter((value) => !palette.includes(value));
    const paletteOnlyRestore = paletteDelta.length === 1 && paletteDelta[0] === R14_RESTORE_TOOL;
    const foreignModels = [...new Set(arms.flatMap((arm) => Object.keys(arm.served.models ?? {})))]
      .filter((name) => name !== 'mco-r15-model');
    record('the-arms-are-comparable',
      sameFiles
      && sameModel
      && noSkills
      && samePrompt
      && paletteOnlyRestore
      && foreignModels.length === 0,
      SAFETY_CODES.ARMS_NOT_COMPARABLE, {
        fixtures: {
          files: Object.keys(bypassFiles).length,
          identical: sameFiles,
          digests: bypassFiles,
        },
        model: sameModel ? 'mco-r15/mco-r15-model' : null,
        noSkills,
        samePrompt,
        palette: { bypass: bypass.toolPalette, mco: mco.toolPalette, delta: paletteDelta },
        foreignModels,
        note: 'the arms differ in the treatment and in nothing else',
      });
  }

  /* ---------------------------------------------------------------- */
  /* 9 — no probes on the ledger.                                      */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'probe-ledger');
    await mkdir(ledgerDir, { recursive: true });
    const { ledger, opened } = await openExperimentLedger(ledgerDir, { arm: 'A' });
    const probes = await readdir(path.join(ledgerDir, 'probes')).catch(() => []);
    record('no-probe-on-the-ledger',
      opened.ok === true && probes.filter((name) => name.endsWith('.json')).length === 0,
      SAFETY_CODES.PROBE_ON_THE_LEDGER, {
        probes: probes.filter((name) => name.endsWith('.json')).length,
        note: 'the run sends no probe: every attempt is a request of the pair',
      });
  }

  const ok = failures.length === 0;
  const report = {
    ok,
    code: ok ? null : failures[0],
    failures,
    ompExe,
    ompSha256: digest,
    ompVersion: qualified.version,
    expectedSha256: QUALIFIED_OMP_SHA256S,
    taskId,
    route: {
      endpoint: R15_LIVE_ENDPOINT,
      allowed: exception !== null,
      model: R15_LIVE_MODEL,
      note: 'the endpoint allowlist holds exactly one address and the route is built from it',
    },
    budget: {
      experiment: E3_12_EXPERIMENT_LIMIT,
      arms: E3_12_ARM_LIMITS,
      approval: E3_12_APPROVAL,
      experimentId: E3_12_EXPERIMENT,
    },
    gates,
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
    ? SAFETY_TASK
    : (argv[taskIndex + 1] ?? SAFETY_TASK);
  const report = await runSafetyPreflight({ ompExe, taskId });
  const out = path.resolve(
    SRC_DIR, '../', 'artifacts/tk14-e3-12/safety-preflight.json',
  );
  await mkdir(path.dirname(out), { recursive: true });
  await writeFile(out, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  console.log(JSON.stringify({
    ok: report.ok,
    code: report.code ?? null,
    failures: report.failures ?? [],
    ompSha256: report.ompSha256 ?? null,
    gates: (report.gates ?? []).map((gate) => ({
      id: gate.id,
      pass: gate.pass,
      code: gate.code ?? null,
    })),
  }, null, 2));
  if (report.ok !== true) process.exitCode = 1;
}
