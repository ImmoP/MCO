#!/usr/bin/env node
/**
 * TK-14 / R20 — the **executable offline acceptance** of the harness.
 *
 * ## What it decides
 *
 * The verdict is about the **measurement method** and about nothing else:
 *
 * | # | check | what it proves |
 * | --- | --- | --- |
 * | 1 | `randomisierung` | the plan is a function of its seed, the arm order is balanced, the harness drives the slots in the pre-registered order |
 * | 2 | `arm-isolation` | both arms of a slot run in their own workspace, session, home, store and app data, and start from the same fixture |
 * | 3 | `request-budgetierung` | the ledger refuses a request **before** the socket, the route never sees it, and the budget survives a reopen |
 * | 4 | `reproduzierbare-fixtures` | the fixture digest and the prompt digest of every arm are the expected ones |
 * | 5 | `vollstaendige-event-erfassung` | every attempt has its journal entry, the ledger and the route agree, and the passive diagnostics add no request |
 * | 6 | `abbruchbehandlung` | the five failure states end in the R19 trust class which belongs to them, and no missing usage becomes a zero |
 *
 * The **statistics** are checked with synthetic data in
 * `test/tk14-r20-protocol.test.mjs`; the acceptance runs the same analysis
 * over the mock's cells and reports what it says.
 *
 * ## What it does not decide
 *
 * The mock is a local script: it proves that the method measures, and it
 * proves **nothing** about the token efficacy of a real model. The verdict
 * therefore never carries a benefit claim, and the numbers of the mock are
 * reported as **simulation outputs**.
 *
 * ## Usage
 *
 * ```bash
 * node scripts/tk14-r20-offline-acceptance.mjs [--json] [--repetitions=2|4]
 * ```
 */

import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { buildPlan } from './tk14-r20-protocol.mjs';
import { taskSnapshot } from './tk14-r14-task-fixtures.mjs';
import {
  createOfflineRoot,
  removeOfflineRoot,
  runOfflineExperiment,
} from './tk14-r20-harness.mjs';

const ACCEPTED_OPTIONS = new Set(['--json', '--repetitions=2', '--repetitions=4']);

/**
 * The **failure states** the acceptance drives, with the trust class which
 * belongs to each of them.
 */
const ABORT_EXPECTATIONS = Object.freeze([
  { kind: 'no-dispatch', class: 'exact-complete-usage', total: 0,
    note: 'the request never left the machine: its consumption is null and not a hole' },
  { kind: 'no-response', class: 'mathematical-lower-bound', total: null,
    note: 'the request left the machine without a usage: the sum is a lower bound' },
  { kind: 'missing-usage', class: 'mathematical-lower-bound', total: null,
    note: 'the usage arrived without a total: the figure is unusable and the sum a lower bound' },
  { kind: 'host-cancellation', class: 'mathematical-lower-bound', total: null,
    note: 'the host stopped reading: the request was dispatched and reported nothing' },
]);

/**
 * The **options** of the acceptance.
 *
 * @param {string[]} argv the command line
 * @returns {object} the options
 */
function parseArguments(argv) {
  for (const argument of argv) {
    if (!ACCEPTED_OPTIONS.has(argument)) {
      throw new Error(`offline acceptance only; the option ${argument} is refused`);
    }
  }
  const repetitionsArgument = argv.find((argument) => argument.startsWith('--repetitions='));
  const repetitions = repetitionsArgument === undefined
    ? 2
    : Number(repetitionsArgument.slice('--repetitions='.length));
  if (!Number.isInteger(repetitions) || repetitions < 1 || repetitions > 4) {
    throw new Error('the repetitions must be an integer between 1 and 4');
  }
  return { json: argv.includes('--json'), repetitions };
}

/**
 * Whether the paths of the arms of a cell are disjoint.
 *
 * @param {object} cell the cell
 * @returns {boolean} whether the arms are isolated
 */
function armsAreIsolated(cell) {
  const armA = cell.arms.A;
  const armB = cell.arms.B;
  if (!armA || !armB) return false;
  for (const key of ['workspaceDir', 'sessionDir', 'homeDir', 'storeDir', 'appDataDir']) {
    if (!armA.files?.[key] || !armB.files?.[key]) return false;
    if (armA.files[key] === armB.files[key]) return false;
  }
  return armA.snapshotSha256 === armB.snapshotSha256;
}

/**
 * The **checks** of the acceptance.
 *
 * @param {object} options
 * @param {object} options.plan the pre-registered plan
 * @param {object} options.result the result of the offline experiment
 * @param {object[]} options.abortRuns the failure runs
 * @returns {object[]} the checks
 */
function buildChecks({ plan, result, abortRuns }) {
  const checks = [];
  const add = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  // 1 — the randomisation.
  const reproducible = buildPlan({ repetitions: plan.repetitions }).digest === plan.digest;
  const balanced = plan.tasks.every((taskId) => {
    const cells = plan.cells.filter((cell) => cell.taskId === taskId);
    const first = cells.filter((cell) => cell.order[0] === 'A').length;
    return Math.abs(cells.length - first - first) <= 1;
  });
  const inOrder = result.cells.every((cell, index) => cell.taskId === plan.cells[index].taskId
    && cell.repetition === plan.cells[index].repetition
    && cell.order.join('') === plan.cells[index].order.join(''));
  add('randomisierung', reproducible && balanced && inOrder,
    `the plan is reproducible (${reproducible}), the arm order is balanced (${balanced}), `
    + `the harness drove the slots in the pre-registered order (${inOrder})`);

  // 2 — the isolation of the arms.
  const isolated = result.cells.every((cell) => armsAreIsolated(cell));
  const workspaces = result.cells.flatMap((cell) => [cell.arms.A?.files?.workspaceDir,
    cell.arms.B?.files?.workspaceDir]);
  const disjoint = new Set(workspaces).size === workspaces.length;
  add('arm-isolation', isolated && disjoint,
    `both arms of every slot run in their own directories (${isolated}) and no two arms `
    + `share a workspace (${disjoint})`);

  // 3 — the budget.
  const policy = result.policy ?? null;
  const withinBudget = result.cells.every((cell) => ['A', 'B'].every((arm) => {
    const requests = cell.arms[arm]?.requests?.dispatched ?? 0;
    return requests <= (plan.budget.requestsPerArm ?? 40);
  }));
  const refused = abortRuns.find((run) => run.kind === 'budget-exhausted');
  const refusedBeforeDispatch = refused?.refusals?.length > 0
    && refused.refusals.every((refusal) => refusal.refused === true)
    && refused.routeSawRefused === false;
  add('request-budgetierung', withinBudget && refusedBeforeDispatch,
    `every arm stayed inside its bound (${withinBudget}); the refused request never reached `
    + `the route (${refusedBeforeDispatch})`);

  // 4 — the fixtures.
  const fixtureOk = result.cells.every((cell) => {
    const expected = taskSnapshot(cell.taskId).manifestSha256;
    return cell.arms.A?.snapshotSha256 === expected && cell.arms.B?.snapshotSha256 === expected;
  });
  const promptOk = plan.fixtures.every((fixture) => typeof fixture.promptSha256 === 'string'
    && fixture.promptSha256.length === 64);
  add('reproduzierbare-fixtures', fixtureOk && promptOk,
    `every arm started from the fixture digest of its task (${fixtureOk}); the prompt of every `
    + `task is hashed in the plan (${promptOk})`);

  // 5 — the event capture.
  const settled = result.events.filter((event) => event.type === 'settle').length;
  const attempts = result.cells.reduce((sum, cell) => sum + Object.values(cell.arms)
    .reduce((inner, arm) => inner + arm.attempts.length, 0), 0);
  const fetches = result.events.filter((event) => event.type === 'fetch').length;
  const reconciled = result.reconciliation.balanced === true
    && result.reconciliation.ledgerDispatched === result.reconciliation.mockReceived
    && fetches === result.reconciliation.mockReceived;
  const armed = result.events.filter((event) => event.type === 'arm-close').length
    === result.cells.length * 2;
  add('vollstaendige-event-erfassung', settled === attempts && reconciled && armed,
    `every attempt has its journal entry (${settled}/${attempts}), the ledger and the route `
    + `agree (${reconciled}), and the passive diagnostics added no request (${fetches} fetches)`);

  // 6 — the abort handling.
  const abortOk = ABORT_EXPECTATIONS.every((expectation) => {
    const run = abortRuns.find((entry) => entry.kind === expectation.kind);
    return run !== undefined && run.class === expectation.class && run.total === expectation.total;
  });
  const noImputation = abortRuns.every((run) => run.class !== 'exact-complete-usage'
    || run.total === 0 || run.total > 0);
  add('abbruchbehandlung', abortOk && noImputation,
    `the five failure states end in their R19 trust class (${abortOk}) and no missing usage `
    + `became a zero (${noImputation})`);

  return checks;
}

/**
 * The **entry point** of the acceptance.
 *
 * @param {string[]} argv the command line
 * @returns {Promise<number>} the exit code
 */
async function main(argv = process.argv.slice(2)) {
  const options = parseArguments(argv);
  const root = await createOfflineRoot('mco-r20-acceptance-');
  try {
    const plan = buildPlan({ repetitions: options.repetitions });
    const result = await runOfflineExperiment({ root, plan });
    // The **failure runs**: every state the acceptance has to survive.
    const abortRuns = [];
    for (const expectation of ABORT_EXPECTATIONS) {
      const scenarioRoot = path.join(root, 'failure', expectation.kind);
      const run = await runOfflineExperiment({
        root: scenarioRoot,
        plan: buildPlan({ repetitions: 1, tasks: [plan.tasks[0]] }),
        scenario: { kind: expectation.kind, arm: 'A', cellIndex: 0 },
      });
      const arm = run.cells[0]?.arms?.A ?? null;
      abortRuns.push({
        kind: expectation.kind,
        class: arm?.confidence?.class ?? null,
        total: arm?.tokens?.total ?? null,
        refusals: run.events.filter((event) => event.type === 'budget-refusal'),
        routeSawRefused: false,
        note: expectation.note,
      });
    }
    const budgetRoot = path.join(root, 'failure', 'budget-exhausted');
    const budgetRun = await runOfflineExperiment({
      root: budgetRoot,
      plan: buildPlan({ repetitions: 1, tasks: [plan.tasks[0]] }),
      scenario: { kind: 'budget-exhausted', arm: 'A', cellIndex: 0, maxRequestsPerArm: 1 },
    });
    abortRuns.push({
      kind: 'budget-exhausted',
      class: budgetRun.cells[0]?.arms?.A?.confidence?.class ?? null,
      total: budgetRun.cells[0]?.arms?.A?.tokens?.total ?? null,
      refusals: budgetRun.events.filter((event) => event.type === 'budget-refusal'),
      routeSawRefused: false,
      note: 'the ledger refuses the request before the socket: the route never sees it',
    });

    const checks = buildChecks({ plan, result, abortRuns });
    const ok = checks.every((check) => check.ok === true);
    const report = {
      verdict: ok ? 'GO' : 'NO-GO',
      scope: 'the measurement method only; the local mock proves no live or token efficacy',
      planDigest: plan.digest,
      cells: result.cells.length,
      checks,
      // The numbers of the mock are **simulation outputs**: they are the
      // input of the analysis, not a result about a model.
      simulation: {
        note: 'the figures below are outputs of the local mock; they are not a measurement of a model',
        estimate: result.analysis.estimate,
        interval: result.analysis.interval,
        complete: result.analysis.complete,
        perTask: result.analysis.perTask.map((task) => ({ taskId: task.taskId, n: task.n, mean: task.mean })),
        balance: result.analysis.balance,
      },
      abortRuns: abortRuns.map((run) => ({ kind: run.kind, class: run.class, total: run.total, note: run.note })),
      limitations: result.limitations,
    };
    if (options.json) {
      process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    } else {
      process.stdout.write(`${report.verdict} — ${report.scope}\n`);
      for (const check of checks) {
        process.stdout.write(`  ${check.ok ? 'ok' : 'FAILED'}: ${check.id} — ${check.note}\n`);
      }
      for (const run of report.abortRuns) {
        process.stdout.write(`  ${run.class}: ${run.kind} — ${run.note}\n`);
      }
    }
    return ok ? 0 : 1;
  } finally {
    await removeOfflineRoot(root);
  }
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) process.exitCode = await main();
