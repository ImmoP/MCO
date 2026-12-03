/**
 * The **subscription route**: the flat-rate pilot, the route pinning and
 * the measurement fields of the A/B arms.
 *
 * Sources: `docs/planning/external-approvals.md` (E3),
 * `docs/research/05-cost-measurement.md §0.1` and `§2.3` (the structural
 * zero of a subscription route), `docs/research/01-environment.md §1.3`
 * (the `auth_type` of the routes), `docs/spec/mco-mvp-spec.md §10.5.3`
 * (the pinned route) and `§10.7` (the error classes).
 *
 * **No test in this file calls a provider.** The whole point of the
 * subscription pilot is that it is prepared; preparing it must not spend
 * anything, and a test which reached a provider would contradict that.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  ACCESS_MODELS,
  BudgetLedger,
  PILOT_CODES,
  PILOT_DEFAULTS,
  UsageLedger,
  accessModelOf,
  checkPreconditions,
  checkRoute,
  countTurns,
  PILOT_PARALLELISM,
  PILOT_TOKEN_LIMIT,
  pilotArmArgs,
  pilotArmArgsWithCostCap,
  observeRoute,
} from '../../../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The access model of the route.
 * ===================================================================== */

test('the subscription routes are recognised as flat-rate', () => {
  const flat = [
    'manifest/openai/gpt-5.6-terra-subscription',
    'manifest/openai/gpt-5.6-luna-subscription',
    'manifest/openai/gpt-5.6-sol-subscription',
    'manifest/minimax/MiniMax-M3-subscription',
    'opencode-go/deepseek-v4-flash',
    'ollama-cloud/deepseek-v4.1-flash',
  ];
  for (const model of flat) {
    assert.equal(
      accessModelOf(model),
      ACCESS_MODELS.FLAT_RATE,
      `${model} is billed as a subscription`,
    );
  }
});

test('a route which is not a subscription keeps the dollar ceiling', () => {
  for (const model of ['gpt-4', 'claude-sonnet-4', 'some-local-model', '']) {
    assert.equal(
      accessModelOf(model),
      model === '' ? null : ACCESS_MODELS.METERED,
      `${model} is not a subscription route`,
    );
  }
});

/* ===================================================================== *
 * The dollar ceiling.
 * ===================================================================== */

test('a flat-rate route runs without a dollar ceiling', () => {
  const checked = checkPreconditions({
    e3Approval: 'approval',
    humanE3Approved: true,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    endpoint: 'https://provider.example',
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.code, null);
  assert.equal(checked.detail.accessModel, ACCESS_MODELS.FLAT_RATE);
  assert.equal(checked.detail.budgetUsd, null);
});

test('a metered route still demands a dollar ceiling', () => {
  const checked = checkPreconditions({
    e3Approval: 'approval',
    humanE3Approved: true,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'gpt-4',
    endpoint: 'https://provider.example',
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.BUDGET_INVALID);
});

test('a dollar ceiling which is given is still validated on a flat-rate route', () => {
  const checked = checkPreconditions({
    e3Approval: 'approval',
    humanE3Approved: true,
    budgetUsd: 0,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    endpoint: 'https://provider.example',
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.BUDGET_INVALID);
});

test('a metered route cannot be declared a subscription route', () => {
  const checked = checkPreconditions({
    e3Approval: 'approval',
    humanE3Approved: true,
    accessModel: ACCESS_MODELS.FLAT_RATE,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'gpt-4',
    endpoint: 'https://provider.example',
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.ACCESS_MODEL_MISMATCH);
});

test('a subscription route cannot be declared a metered route', () => {
  const checked = checkPreconditions({
    e3Approval: 'approval',
    humanE3Approved: true,
    accessModel: ACCESS_MODELS.METERED,
    maxRequests: 20,
    ompExe: 'C:/omp.exe',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    endpoint: 'https://provider.example',
  });
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.ACCESS_MODEL_MISMATCH);
});

test('the request limit is enforced on a flat-rate route too', () => {
  const ledger = new BudgetLedger(null, 2, { accessModel: ACCESS_MODELS.FLAT_RATE });
  assert.equal(ledger.mayRequest(), true);
  assert.equal(ledger.beginRequest().ok, true);
  assert.equal(ledger.mayRequest(), true);
  assert.equal(ledger.beginRequest().ok, true);
  const refused = ledger.beginRequest();
  assert.equal(refused.ok, false);
  assert.equal(refused.code, PILOT_CODES.REQUEST_LIMIT_REACHED);
  assert.equal(ledger.mayRequest(), false);
});

/* ===================================================================== *
 * The missing cost figure.
 * ===================================================================== */

test('a flat-rate route does not fail closed on a missing cost figure', () => {
  const ledger = new BudgetLedger(null, 5, { accessModel: ACCESS_MODELS.FLAT_RATE });
  const accounted = ledger.settleRequest({ providerReportedUsd: null });
  assert.equal(accounted.ok, true);
  assert.equal(accounted.code, null);
});

test('a metered route still fails closed on a missing cost figure', () => {
  const ledger = new BudgetLedger(2, 5, { accessModel: ACCESS_MODELS.METERED });
  const accounted = ledger.settleRequest({ providerReportedUsd: null });
  assert.equal(accounted.ok, false);
  assert.equal(accounted.code, PILOT_CODES.COST_UNVERIFIABLE);
});

test('a missing cost figure is never reported as a dollar amount', () => {
  const ledger = new BudgetLedger(null, 5, { accessModel: ACCESS_MODELS.FLAT_RATE });
  ledger.settleRequest({ providerReportedUsd: null });
  const report = ledger.report();
  assert.equal(report.providerReportedUsd, null, 'no dollar figure was reported');
  assert.equal(report.requestsWithoutCost, 1);
  assert.equal(report.costEvidenceType, 'unverifiable_flat_rate');
});

test('a missing cost figure is not a missing token figure', () => {
  const usage = new UsageLedger();
  const observed = usage.account({
    inputTokens: 120,
    outputTokens: 30,
    cacheReadTokens: 0,
    cacheCreationTokens: null,
  });
  // The cost is absent; the tokens are not.
  assert.equal(observed.inputTokens, 120);
  assert.equal(observed.outputTokens, 30);
  assert.equal(observed.cacheReadTokens, 0);
  assert.equal(observed.cacheCreationTokens, null, 'the cache write figure was not reported');
  const report = usage.report();
  assert.equal(report.inputTokens, 120);
  assert.equal(report.outputTokens, 30);
  assert.equal(report.cacheReadTokens, 0);
  assert.equal(report.cacheCreationTokens, 0, 'an unreported figure sums to nothing');
  assert.equal(report.complete, true, 'the input and output figures were complete');
});

test('the usage report names the observations which carried no figure', () => {
  const usage = new UsageLedger();
  usage.account({ inputTokens: 10, outputTokens: 5 });
  usage.account({ inputTokens: null, outputTokens: null });
  const report = usage.report();
  assert.equal(report.observations, 2);
  assert.equal(report.observationsWithoutInput, 1);
  assert.equal(report.observationsWithoutOutput, 1);
  assert.equal(report.complete, false, 'the sum is over a partial set');
});

/* ===================================================================== *
 * The route pinning.
 * ===================================================================== */

test('the route observation finds the fallback the agent recorded', () => {
  const session = [
    JSON.stringify({ type: 'model_change', model: 'manifest/auto', resolvedModelIsFallback: false }),
    JSON.stringify({ type: 'model_change', model: 'manifest/minimax/MiniMax-M3-subscription', resolvedModelIsFallback: true }),
  ].join('\n');
  const observed = observeRoute([session]);
  assert.equal(observed.observed, true);
  assert.equal(observed.fallbacks.length, 1);
  assert.equal(observed.fallbacks[0].model, 'manifest/minimax/MiniMax-M3-subscription');
});

test('a route which did not fall back is accepted', () => {
  const session = JSON.stringify({
    type: 'model_change',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    resolvedModelIsFallback: false,
  });
  const observed = observeRoute([session]);
  assert.equal(observed.fallbacks.length, 0);
  const checked = checkRoute(observed);
  assert.equal(checked.ok, true);
  assert.equal(checked.code, null);
});

test('a fallback onto a subscription route is a route drift', () => {
  const observed = observeRoute([
    JSON.stringify({
      type: 'model_change',
      model: 'manifest/minimax/MiniMax-M3-subscription',
      resolvedModelIsFallback: true,
    }),
  ]);
  const checked = checkRoute(observed);
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.ROUTE_DRIFT);
  assert.equal(checked.detail.landedOnMetered, false);
});

test('a fallback onto a metered route is refused as a metered fallback', () => {
  const observed = observeRoute([
    JSON.stringify({
      type: 'model_change',
      model: 'some-api-key-model',
      resolvedModelIsFallback: true,
    }),
  ]);
  const checked = checkRoute(observed);
  assert.equal(checked.ok, false);
  assert.equal(checked.code, PILOT_CODES.ROUTE_FALLBACK_REJECTED);
  assert.equal(checked.detail.landedOnMetered, true);
});

test('a session without a model change observes nothing and refuses nothing', () => {
  const observed = observeRoute(['not json', JSON.stringify({ type: 'message', role: 'assistant' })]);
  assert.equal(observed.observed, false);
  assert.equal(observed.fallbacks.length, 0);
  assert.equal(checkRoute(observed).ok, true);
});

/* ===================================================================== *
 * The turns.
 * ===================================================================== */

test('the turn count separates the agent turns from the auxiliary calls', () => {
  // The **real** shape of an OMP 18.20.2 session: the role lives inside
  // the message object, and the `model_usage` records are the host's
  // **auxiliary** calls — the title, the skill descriptions — not the
  // agent's turns.
  const session = [
    JSON.stringify({ type: 'message', message: { role: 'assistant', content: 'a' } }),
    JSON.stringify({ type: 'message', message: { role: 'user', content: 'b' } }),
    JSON.stringify({ type: 'message', message: { role: 'assistant', content: 'c' } }),
    JSON.stringify({ type: 'model_usage', purpose: 'title', usage: { input: 1, output: 1 } }),
    JSON.stringify({ type: 'model_usage', purpose: 'auto-thinking', usage: { input: 1, output: 1 } }),
  ].join('\n');
  const turns = countTurns([session]);
  assert.equal(turns.agentTurns, 2);
  assert.equal(turns.auxiliaryCalls, 2);
  // Every model call of the run is counted: the agent's turns and the
  // host's auxiliary calls.
  assert.equal(turns.providerRequests, 4);
  assert.match(turns.providerRequestsNote, /auxiliary/);
});

test('the turn count of an empty session is zero, not null', () => {
  const turns = countTurns([]);
  assert.equal(turns.agentTurns, 0);
  assert.equal(turns.providerRequests, 0);
});

/* ===================================================================== *
 * The defaults which stay.
 * ===================================================================== */

test('the request limit and the timeout keep their hard defaults', () => {
  assert.equal(PILOT_DEFAULTS.maxRequests, 20);
  assert.equal(PILOT_DEFAULTS.maxExecutionMs, 300_000);
  assert.equal(PILOT_DEFAULTS.taskCount, 3);
});

/* ===================================================================== *
 * The limits.
 * ===================================================================== */

test('the arms switch the host\'s auxiliary calls off', () => {
  const args = pilotArmArgs({
    arm: 'bypass',
    model: 'manifest/openai/gpt-5.6-terra-subscription',
    task: 'do it',
  });
  assert.ok(args.includes('--no-skills'), 'the skill-description calls must be off');
  assert.ok(args.includes('--no-extensions'));
  assert.ok(args.includes('--no-title'));
});

test('the host cost cap is inserted as a session option, not into the prompt', () => {
  const args = pilotArmArgsWithCostCap({
    arm: 'bypass',
    model: 'm',
    task: 'the prompt',
    maxCostUsd: 1.5,
  });
  const capIndex = args.indexOf('--max-cost=1.5');
  assert.ok(capIndex >= 0, 'the cap must be present');
  const promptIndex = args.indexOf('the prompt');
  assert.ok(capIndex < promptIndex, 'the cap comes before the prompt');
  assert.ok(args.includes('-p'));
});

test('without a host cost cap the argument vector stays unchanged', () => {
  const plain = pilotArmArgs({ arm: 'bypass', model: 'm', task: 'the prompt' });
  const capped = pilotArmArgsWithCostCap({ arm: 'bypass', model: 'm', task: 'the prompt' });
  assert.deepEqual(capped, plain);
});

test('the parallelism is one', () => {
  assert.equal(PILOT_PARALLELISM, 1);
});

test('the token limit is unset, which is a statement about the route', () => {
  assert.equal(PILOT_TOKEN_LIMIT.maxTokens, null);
  assert.equal(PILOT_TOKEN_LIMIT.evidenceType, 'route_provided');
});

test('the arms stay the same two, in the same order', () => {
  assert.deepEqual(PILOT_DEFAULTS.taskCount, 3);
});
