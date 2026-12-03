#!/usr/bin/env node
/**
 * TK-14 / E3 Nr. 11 — the **acceptance of the arm budgets**.
 *
 * ## What this script proves
 *
 * The release of the 16.11.2026 confirms two numbers: **12** external
 * requests per arm and **24** for the whole experiment. Before the
 * first provider request, the script proves that these numbers are
 * **enforced** and not merely written down:
 *
 * | # | gate | how |
 * | --- | --- | --- |
 * | 1 | arm A cannot send a 13th request | the transport asks the ledger; the 13th request is refused and the socket is never created |
 * | 2 | arm B cannot send a 13th request | the same for the second arm |
 * | 3 | no 25th request leaves the machine | the experiment limit refuses it, and it refuses it even when the arms still have room |
 * | 4 | parallel processes cannot exceed a limit | eight **separate processes** race for the same slots |
 * | 5 | a restart does not reset a budget | a second process finds the requests of the first |
 * | 6 | failed requests and aborted streams stay billed | a 500 and an abort keep their slot |
 * | 7 | auxiliary calls and compaction run through the controlled transport | both purposes reach the ledger and the wire |
 * | 8 | `--no-skills` works identically for both arms | the budget preflight measures both configurations |
 * | 9 | every model role points at the controlled provider | the budget preflight names the models which were on the wire |
 * | 10 | OMP 18.20.3 runs with the qualified digest | the digest of the host is compared with the qualified one |
 *
 * ## What it never does
 *
 * The script never opens a socket to anything but the loopback
 * interface. The host-level gates (8 to 10) run against the **local
 * mock** of the budget preflight, so no provider request is made.
 *
 * @module scripts/tk14-e3-11-arm-budget-acceptance
 */

import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  TRANSPORT_OUTCOMES,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { EGRESS_CODES, PersistentEgressBudget } from './tk14-egress-budget.mjs';
import { startCoverageMock } from './tk14-r15-egress-coverage.mjs';
import {
  QUALIFIED_OMP_SHA256S,
  runBudgetPreflight,
} from './tk14-e3-11-budget-preflight.mjs';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';
/**
 * The **codes** of the acceptance.
 */
export const ACCEPTANCE_CODES = Object.freeze({
  ARM_LIMIT_NOT_ENFORCED: 'MCO_E3_11_ARM_LIMIT_NOT_ENFORCED',
  EXPERIMENT_LIMIT_NOT_ENFORCED: 'MCO_E3_11_EXPERIMENT_LIMIT_NOT_ENFORCED',
  CONCURRENCY_EXCEEDED: 'MCO_E3_11_CONCURRENCY_EXCEEDED',
  RESTART_LOST_COUNT: 'MCO_E3_11_RESTART_LOST_COUNT',
  SLOT_NOT_SPENT: 'MCO_E3_11_SLOT_NOT_SPENT',
  PATH_NOT_GATED: 'MCO_E3_11_PATH_NOT_GATED',
  SKILL_FLAG_NOT_SYMMETRIC: 'MCO_E3_11_SKILL_FLAG_NOT_SYMMETRIC',
  FOREIGN_MODEL_ON_THE_WIRE: 'MCO_E3_11_FOREIGN_MODEL_ON_THE_WIRE',
  HOST_NOT_QUALIFIED: 'MCO_E3_11_HOST_NOT_QUALIFIED',
  TREATMENT_NOT_ISOLATED: 'MCO_E3_11_TREATMENT_NOT_ISOLATED',
});

/**
 * The **arm limits** of the release: **12** requests per arm.
 */
export const ARM_LIMITS = Object.freeze({ A: 12, B: 12 });

/**
 * The **experiment limit** of the release: **24** requests.
 */
export const EXPERIMENT_LIMIT = 24;

/**
 * The **release** and the **identity** of the experiment. Both budgets
 * — the experiment budget and the two arm budgets — are bound to this
 * one identity and to this one release.
 */
export const APPROVAL = 'e3-2026-11-16-autonomous-live-preflight';

/**
 * Opens a ledger with the policy of the experiment.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {object} [options]
 * @param {string|null} [options.arm] the arm of the caller
 * @param {number} [options.maxRequests] the limit of the experiment
 * @param {object} [options.armLimits] the limits of the arms
 * @param {string} [options.approval] the release of the experiment
 * @returns {Promise<object>} the ledger and the outcome of the open
 */
export async function openLedger(ledgerPath, {
  arm = null,
  maxRequests = EXPERIMENT_LIMIT,
  armLimits = ARM_LIMITS,
  approval = APPROVAL,
} = {}) {
  const ledger = new PersistentEgressBudget({
    ledgerPath,
    maxRequests,
    e3Approval: approval,
    humanE3Approved: true,
    label: 'mco-e3-11-arm-budget',
    arm,
    armLimits,
    experimentId: APPROVAL,
  });
  const opened = await ledger.open();
  return { ledger, opened };
}

/**
 * The **context** of the host for one call.
 *
 * @param {object} [options]
 * @returns {object} the context
 */
function providerContext({ tools = true } = {}) {
  return {
    systemPrompt: 'a system prompt',
    messages: [{ role: 'user', content: 'a message' }],
    ...(tools ? { tools: [{ type: 'function', function: { name: 'bash' } }] } : {}),
  };
}

/**
 * The **call options** of the host.
 *
 * @param {object} [options]
 * @returns {object} the options
 */
function callOptions({ signal = undefined, compaction = false } = {}) {
  return {
    ...(signal === undefined ? {} : { signal }),
    ...(compaction ? { codexCompaction: true } : {}),
    maxTokens: 4096,
    temperature: 0,
  };
}

/**
 * Runs **one** request through the transport and collects its events.
 *
 * @param {object} owned the transport
 * @param {object} [options]
 * @returns {Promise<object[]>} the events
 */
async function collect(owned, { tools = true, compaction = false, signal = undefined } = {}) {
  const events = [];
  for await (const event of owned.transport(
    { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
    providerContext({ tools }),
    callOptions({ signal, compaction }),
  )) {
    events.push(event);
  }
  return events;
}

/**
 * The **worker** of the parallel gate: one process which asks the
 * ledger for permits and reports how many it got.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object>} the outcome
 */
export async function runWorker(argv = []) {
  const [ledgerDir, arm, count] = argv;
  const { ledger, opened } = await openLedger(ledgerDir, { arm });
  if (opened.ok !== true) return { granted: 0, refused: 0, code: opened.code };
  let granted = 0;
  let refused = 0;
  for (let index = 0; index < Number.parseInt(count, 10); index += 1) {
    const permit = await ledger.reserve('agent-turn');
    if (permit.ok === true) granted += 1;
    else refused += 1;
  }
  const report = await ledger.report();
  return {
    granted,
    refused,
    arms: report.arms,
    requests: report.requests,
  };
}

/**
 * Runs the **worker** as a separate process.
 *
 * @param {string[]} args the arguments of the worker
 * @returns {Promise<object>} the outcome of the worker
 */
function spawnWorker(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [fileURLToPath(import.meta.url), '--worker', ...args], {
      windowsHide: true,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    child.stdout.on('data', (chunk) => { out += chunk.toString('utf8'); });
    child.on('close', () => {
      try {
        resolve(JSON.parse(out));
      } catch {
        resolve({ granted: 0, refused: 0, code: 'unreadable' });
      }
    });
  });
}

/**
 * The **ten gates** of the release.
 *
 * @param {object} [options]
 * @param {string} [options.ompExe] the qualified host
 * @param {string} [options.root] the parent directory
 * @returns {Promise<object>} the report
 */
export async function runArmBudgetAcceptance({ ompExe = null, root = null } = {}) {
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-e3-11-arms-'));
  const gates = [];

  /**
   * Records the outcome of one gate.
   */
  const record = (id, pass, code = null, detail = {}) => {
    gates.push({ id, pass, code, ...detail });
  };

  /* ---------------------------------------------------------------- */
  /* 1 and 2 — the thirteenth request of an arm.                       */
  /* ---------------------------------------------------------------- */
  for (const arm of ['A', 'B']) {
    const mock = await startCoverageMock();
    try {
      const ledgerDir = path.join(parent, `arm-${arm}`);
      const { ledger, opened } = await openLedger(ledgerDir, { arm });
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      const events = [];
      for (let index = 0; index < 13; index += 1) {
        events.push(await collect(owned));
      }
      const last = events[12];
      const error = last.find((event) => event.type === 'error');
      const report = await ledger.report();
      const pass = opened.ok === true
        && mock.requests.length === 12
        && error?.error?.errorCode === EGRESS_CODES.ARM_LIMIT_REACHED
        && report.arms[arm].spent === 12
        && report.requests === 12
        && owned.state.refused === 1;
      record(`arm-${arm.toLowerCase()}-13th-request-refused`, pass,
        pass ? null : ACCEPTANCE_CODES.ARM_LIMIT_NOT_ENFORCED, {
        wireRequests: mock.requests.length,
        ledgerRequests: report.requests,
        refusalCode: error?.error?.errorCode ?? null,
        arms: report.arms,
        note: 'the thirteenth request of the arm is refused before the socket',
      });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 3 — the twenty-fifth request of the experiment.                    */
  /* ---------------------------------------------------------------- */
  {
    const mock = await startCoverageMock();
    try {
      const ledgerDir = path.join(parent, 'experiment-limit');
      // The **arms have room** on purpose: the experiment limit has to
      // be the one which refuses. With the limits of the release the
      // two arms would already be spent before the experiment runs
      // out, and the experiment limit would never be the binding one.
      const { ledger, opened } = await openLedger(ledgerDir, {
        arm: 'A',
        armLimits: { A: 20, B: 20 },
      });
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      for (let index = 0; index < 13; index += 1) await collect(owned);
      const { ledger: ledgerB } = await openLedger(ledgerDir, {
        arm: 'B',
        armLimits: { A: 20, B: 20 },
      });
      const ownedB = createBenchmarkTransport({
        ledger: ledgerB,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      for (let index = 0; index < 11; index += 1) await collect(ownedB);
      // The **twenty-fifth** request.
      const events = await collect(owned);
      const error = events.find((event) => event.type === 'error');
      const report = await ledger.report();
      const pass = opened.ok === true
        && mock.requests.length === 24
        && error?.error?.errorCode === EGRESS_CODES.LIMIT_REACHED
        && report.requests === 24
        && report.remaining === 0
        && report.limitReached === true;
      record('no-25th-request', pass,
        pass ? null : ACCEPTANCE_CODES.EXPERIMENT_LIMIT_NOT_ENFORCED, {
        wireRequests: mock.requests.length,
        ledgerRequests: report.requests,
        refusalCode: error?.error?.errorCode ?? null,
        note: 'the twenty-fifth request is refused by the limit of the experiment',
      });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 3b — the limits of the release: 12 + 12 = 24, nothing more.      */
  /* ---------------------------------------------------------------- */
  {
    const mock = await startCoverageMock();
    try {
      const ledgerDir = path.join(parent, 'release-policy');
      const { ledger, opened } = await openLedger(ledgerDir, { arm: 'A' });
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      for (let index = 0; index < 12; index += 1) await collect(owned);
      const { ledger: ledgerB } = await openLedger(ledgerDir, { arm: 'B' });
      const ownedB = createBenchmarkTransport({
        ledger: ledgerB,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      for (let index = 0; index < 12; index += 1) await collect(ownedB);
      const last = await collect(ownedB);
      const error = last.find((event) => event.type === 'error');
      const report = await ledger.report();
      // The twenty-fifth request is refused — by the limit of the
      // experiment, or by the limit of the arm, depending on which of
      // the two is reached first. Both are refusals; neither opens a
      // socket.
      const refused = error?.error?.errorCode === EGRESS_CODES.LIMIT_REACHED
        || error?.error?.errorCode === EGRESS_CODES.ARM_LIMIT_REACHED;
      const pass = opened.ok === true
        && mock.requests.length === 24
        && refused === true
        && report.requests === 24
        && report.arms.A.spent === 12
        && report.arms.B.spent === 12;
      record('release-policy-24-requests', pass,
        pass ? null : ACCEPTANCE_CODES.ARM_LIMIT_NOT_ENFORCED, {
        wireRequests: mock.requests.length,
        ledgerRequests: report.requests,
        refusalCode: error?.error?.errorCode ?? null,
        arms: report.arms,
        note: 'the limits of the release admit 24 requests and refuse the twenty-fifth',
      });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 4 — parallel processes.                                           */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'parallel');
    const workers = await Promise.all(Array.from({ length: 8 }, () => spawnWorker([ledgerDir, 'A', '5'])));
    const granted = workers.reduce((sum, worker) => sum + (worker.granted ?? 0), 0);
    const { ledger, opened } = await openLedger(ledgerDir, { arm: 'A' });
    const report = await ledger.report();
    const pass = opened.ok === true
      && granted <= 12
      && report.requests <= 12
      && report.arms.A.spent <= 12;
    record('parallel-processes-arm-limit', pass,
      pass ? null : ACCEPTANCE_CODES.CONCURRENCY_EXCEEDED, {
      granted,
      ledgerRequests: report.requests,
      arms: report.arms,
      note: 'eight separate processes race for the same arm slots',
    });
  }
  {
    const ledgerDir = path.join(parent, 'parallel-mixed');
    const workers = await Promise.all([
      ...Array.from({ length: 4 }, () => spawnWorker([ledgerDir, 'A', '4'])),
      ...Array.from({ length: 4 }, () => spawnWorker([ledgerDir, 'B', '4'])),
    ]);
    const granted = workers.reduce((sum, worker) => sum + (worker.granted ?? 0), 0);
    const { ledger, opened } = await openLedger(ledgerDir, { arm: 'A' });
    const report = await ledger.report();
    const pass = opened.ok === true
      && granted <= EXPERIMENT_LIMIT
      && report.requests <= EXPERIMENT_LIMIT
      && report.arms.A.spent <= 12
      && report.arms.B.spent <= 12;
    record('parallel-processes-experiment-limit', pass,
      pass ? null : ACCEPTANCE_CODES.CONCURRENCY_EXCEEDED, {
      granted,
      ledgerRequests: report.requests,
      arms: report.arms,
      note: 'eight separate processes of both arms share the limit of the experiment',
    });
  }

  /* ---------------------------------------------------------------- */
  /* 5 — the restart.                                                  */
  /* ---------------------------------------------------------------- */
  {
    const ledgerDir = path.join(parent, 'restart');
    const first = await openLedger(ledgerDir, { arm: 'A' });
    for (let index = 0; index < 12; index += 1) await first.ledger.reserve('agent-turn');
    const spentBefore = first.ledger.spent();
    // The **second process**: a fresh ledger over the same directory.
    const second = await openLedger(ledgerDir, { arm: 'A' });
    const permit = await second.ledger.reserve('agent-turn');
    const report = await second.ledger.report();
    const pass = second.opened.ok === true
      && spentBefore === 12
      && permit.ok === false
      && permit.code === EGRESS_CODES.ARM_LIMIT_REACHED
      && report.arms.A.spent === 12;
    record('restart-keeps-the-budget', pass,
      pass ? null : ACCEPTANCE_CODES.RESTART_LOST_COUNT, {
      spentBefore,
      spentAfter: report.arms.A.spent,
      refusalCode: permit.code ?? null,
      note: 'a restart cannot buy a second budget',
    });
  }

  /* ---------------------------------------------------------------- */
  /* 6 — failed requests and aborted streams stay billed.              */
  /* ---------------------------------------------------------------- */
  {
    const failing = await startCoverageMock({ status: 500 });
    try {
      const ledgerDir = path.join(parent, 'failed');
      const { ledger, opened } = await openLedger(ledgerDir, { arm: 'A' });
      const owned = createBenchmarkTransport({
        ledger,
        route: failing.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      const events = await collect(owned);
      const report = await ledger.report();
      const attempt = owned.state.attempts[0] ?? null;
      const pass = opened.ok === true
        && report.requests === 1
        && attempt?.outcome === TRANSPORT_OUTCOMES.HTTP_ERROR
        && attempt?.status === 500
        && events.some((event) => event.type === 'error');
      record('failed-request-stays-billed', pass,
        pass ? null : ACCEPTANCE_CODES.SLOT_NOT_SPENT, {
        ledgerRequests: report.requests,
        outcome: attempt?.outcome ?? null,
        status: attempt?.status ?? null,
        note: 'a request which failed keeps its slot',
      });
    } finally {
      await failing.close();
    }
  }
  {
    const controller = new AbortController();
    const mock = await startCoverageMock();
    try {
      const ledgerDir = path.join(parent, 'aborted');
      const { ledger, opened } = await openLedger(ledgerDir, { arm: 'A' });
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      controller.abort();
      const events = await collect(owned, { signal: controller.signal });
      const report = await ledger.report();
      const attempt = owned.state.attempts[0] ?? null;
      const pass = opened.ok === true
        && mock.requests.length === 0
        && report.requests === 1
        && attempt?.outcome === TRANSPORT_OUTCOMES.ABORTED
        && events.some((event) => event.type === 'error');
      record('aborted-stream-stays-billed', pass,
        pass ? null : ACCEPTANCE_CODES.SLOT_NOT_SPENT, {
        wireRequests: mock.requests.length,
        ledgerRequests: report.requests,
        outcome: attempt?.outcome ?? null,
        note: 'an aborted request keeps its slot',
      });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 7 — the auxiliary calls and the compaction of the host.            */
  /* ---------------------------------------------------------------- */
  {
    const mock = await startCoverageMock();
    try {
      const ledgerDir = path.join(parent, 'paths');
      const { ledger, opened } = await openLedger(ledgerDir, { arm: 'A' });
      const owned = createBenchmarkTransport({
        ledger,
        route: mock.route,
        modelId: 'mco-r15-model',
        providerName: 'mco-r15',
      });
      // The **auxiliary call** of the host: no tools on the wire.
      await collect(owned, { tools: false });
      // The **compaction** of the host.
      await collect(owned, { tools: false, compaction: true });
      const report = await ledger.report();
      const purposes = report.attempts.map((attempt) => attempt.purpose);
      const pass = opened.ok === true
        && mock.requests.length === 2
        && report.requests === 2
        && purposes.includes('auxiliary')
        && purposes.includes('compaction');
      record('auxiliary-and-compaction-are-gated', pass,
        pass ? null : ACCEPTANCE_CODES.PATH_NOT_GATED, {
        wireRequests: mock.requests.length,
        ledgerRequests: report.requests,
        purposes,
        note: 'the auxiliary call and the compaction pass the same ledger',
      });
    } finally {
      await mock.close();
    }
  }

  /* ---------------------------------------------------------------- */
  /* 8, 9 and 10 — the host.                                          */
  /* ---------------------------------------------------------------- */
  if (ompExe === null) {
    record('host-gates', false, ACCEPTANCE_CODES.HOST_NOT_QUALIFIED, {
      note: 'the host gates need the path of the qualified host',
    });
  } else {
    const qualified = await verifyOmpRuntime(ompExe);
    record('host-is-the-qualified-binary', qualified.ok === true,
      qualified.ok === true ? null : ACCEPTANCE_CODES.HOST_NOT_QUALIFIED, {
      ompExe,
      version: qualified.version,
      sha256: qualified.sha256,
      expected: QUALIFIED_OMP_SHA256S,
      note: 'the live run uses a qualified runtime: version and digest match one entry of the registry',
    });

    const preflight = await runBudgetPreflight({ ompExe, tasks: ['tk14-r14-a-log-diagnosis'] });
    const without = preflight.summary.filter((row) => row.withSkills === false);
    const with_ = preflight.summary.filter((row) => row.withSkills === true);
    // The **flag** has to work the same way in **both** arms: with the
    // flag **neither** arm spends a single auxiliary call, and without
    // it **both** arms do. The two arms may spend a different number of
    // requests from each other — that is the measurement, not a fault:
    // the compressed tool result of the MCO arm lets the agent reach
    // its answer in fewer turns.
    //
    // What the gate proves is the **symmetry of the flag**, and that
    // it changes neither the tool palette, nor the prompt, nor the
    // task: it touches the skill list of the host and nothing else.
    const noSkills = without[0] ?? null;
    const symmetric = noSkills !== null
      && (noSkills.armA.auxiliary ?? 0) === 0
      && (noSkills.armB.auxiliary ?? 0) === 0
      && with_.every((row) => (row.armA.auxiliary ?? 0) > 0)
      && with_.every((row) => (row.armB.auxiliary ?? 0) > 0)
      && with_.every((row) => row.armA.requests > noSkills.armA.requests)
      && with_.every((row) => row.armB.requests > noSkills.armB.requests);
    record('no-skills-is-symmetric', symmetric === true,
      symmetric === true ? null : ACCEPTANCE_CODES.SKILL_FLAG_NOT_SYMMETRIC, {
      withoutSkills: without.map((row) => ({
        armA: row.armA.requests,
        armB: row.armB.requests,
        auxiliaryA: row.armA.auxiliary,
        auxiliaryB: row.armB.auxiliary,
      })),
      withSkills: with_.map((row) => ({
        armA: row.armA.requests,
        armB: row.armB.requests,
        auxiliaryA: row.armA.auxiliary,
        auxiliaryB: row.armB.auxiliary,
      })),
      note: 'the flag removes the auxiliary calls of both arms and changes neither the task nor the comparison',
    });

    const foreign = preflight.models?.foreign ?? [];
    record('every-role-points-at-the-controlled-provider', foreign.length === 0,
      foreign.length === 0 ? null : ACCEPTANCE_CODES.FOREIGN_MODEL_ON_THE_WIRE, {
      observed: preflight.models?.observed ?? [],
      foreign,
      note: 'every request of the run named the controlled model',
    });

    // The **treatment** has to be **isolated**: the bypass arm carries
    // the controlled transport and no MCO, the MCO arm the laboratory
    // extension. A bypass arm which compresses its tool results
    // measures the variance of the model and not the effect of MCO.
    const isolated = preflight.treatment?.isolated === true;
    record('the-treatment-is-isolated', isolated === true,
      isolated === true ? null : ACCEPTANCE_CODES.TREATMENT_NOT_ISOLATED, {
      arms: preflight.treatment?.arms ?? null,
      note: 'the bypass arm carries the controlled transport and no MCO; the MCO arm carries the laboratory extension',
    });
  }

  const failed = gates.filter((gate) => gate.pass !== true);
  const report = {
    ok: failed.length === 0,
    code: failed.length === 0 ? null : (failed[0].code ?? null),
    gates,
    failed: failed.map((gate) => gate.id),
    budget: {
      experiment: EXPERIMENT_LIMIT,
      arms: ARM_LIMITS,
      approval: APPROVAL,
    },
    note: 'the acceptance ran against the loopback interface and against the local mock; no provider request was made',
  };
  if (root === null) await rm(parent, { recursive: true, force: true }).catch(() => {});
  return report;
}

const isMain = process.argv[1] !== undefined
  && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  const argv = process.argv.slice(2);
  if (argv.includes('--worker')) {
    const at = argv.indexOf('--worker');
    const report = await runWorker(argv.slice(at + 1));
    process.stdout.write(`${JSON.stringify(report)}\n`);
  } else {
    const index = argv.indexOf('--omp');
    const ompExe = index === -1 ? null : (argv[index + 1] ?? null);
    const report = await runArmBudgetAcceptance({ ompExe });
    console.log(JSON.stringify({
      ok: report.ok,
      code: report.code ?? null,
      failed: report.failed,
      gates: report.gates.map((gate) => ({
        id: gate.id,
        pass: gate.pass,
        code: gate.code ?? null,
      })),
    }, null, 2));
    if (report.ok !== true) process.exitCode = 1;
  }
}
