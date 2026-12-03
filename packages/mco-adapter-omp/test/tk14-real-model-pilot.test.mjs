/**
 * The **real-model pilot**: the lock, the preconditions, the budget and the
 * abort conditions.
 *
 * Sources: `docs/planning/external-approvals.md` (E3), Issue #11,
 * `docs/spec/mco-mvp-spec.md §10.7` (the error classes), `§10.9` (what may
 * not be claimed).
 *
 * **No test in this file calls a provider.** The pilot's whole point is
 * that the default state is the safe one, and a test which reached a
 * provider would contradict that.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import {
  BudgetLedger,
  E3_VARIABLE,
  PILOT_ARMS,
  PILOT_CODES,
  PILOT_DEFAULTS,
  PILOT_ROUTE,
  UsageLedger,
  checkPreconditions,
  classifyArmWire,
  containsLeakedSecret,
  dryRun,
  emptyUsage,
  inspectRestore,
  isolatedEnvironment,
  liveRun,
  offlinePreflight,
  parseUsage,
  pilotArmArgs,
  syntheticTask,
  verifyTaskSolution,
} from '../../../scripts/real-model-pilot.mjs';

/* ===================================================================== *
 * The lock.
 * ===================================================================== */

test('the pilot refuses to start without an E3 approval', async () => {
  const previous = process.env[E3_VARIABLE];
  delete process.env[E3_VARIABLE];
  try {
    const report = await liveRun({
      e3Approval: null,
      budgetUsd: 1,
      maxRequests: 5,
      ompExe: 'C:/omp.exe',
      model: 'some-model',
      endpoint: 'https://provider.example',
    });
    assert.equal(report.started, false);
    assert.equal(report.code, PILOT_CODES.E3_REQUIRED);
    assert.equal(report.providerCalls, 0, 'no provider call may be made without E3');
  } finally {
    if (previous !== undefined) process.env[E3_VARIABLE] = previous;
  }
});

test('the pilot refuses a missing or malformed budget', () => {
  for (const budget of [null, 0, -1, Number.NaN, 'ten']) {
    const checked = checkPreconditions({
      e3Approval: 'approval',
      humanE3Approved: true,
      budgetUsd: budget,
      maxRequests: 5,
      ompExe: 'C:/omp.exe',
      model: 'some-model',
      endpoint: 'https://provider.example',
    });
    assert.equal(checked.ok, false, `the budget ${String(budget)} must be refused`);
    assert.equal(checked.code, PILOT_CODES.BUDGET_INVALID);
  }
});

test('the pilot refuses a missing or malformed request limit', () => {
  for (const limit of [null, 0, -3, 1.5, 'many']) {
    const checked = checkPreconditions({
      e3Approval: 'approval',
      humanE3Approved: true,
      budgetUsd: 1,
      maxRequests: limit,
      ompExe: 'C:/omp.exe',
      model: 'some-model',
      endpoint: 'https://provider.example',
    });
    assert.equal(checked.ok, false, `the request limit ${String(limit)} must be refused`);
    assert.equal(checked.code, PILOT_CODES.REQUEST_LIMIT_INVALID);
  }
});

test('the pilot demands an absolute OMP path, a model and an endpoint', () => {
  const base = {
    e3Approval: 'approval',
    humanE3Approved: true,
    budgetUsd: 1,
    maxRequests: 5,
    ompExe: 'C:/omp.exe',
    model: 'some-model',
    endpoint: 'https://provider.example',
  };
  assert.equal(checkPreconditions({ ...base, ompExe: 'omp' }).code, PILOT_CODES.OMP_EXE_REQUIRED);
  assert.equal(checkPreconditions({ ...base, model: '' }).code, PILOT_CODES.MODEL_REQUIRED);
  assert.equal(checkPreconditions({ ...base, endpoint: '' }).code, PILOT_CODES.ENDPOINT_REQUIRED);
});

test('the pilot refuses a non-https or loopback endpoint', () => {
  const base = {
    e3Approval: 'approval',
    humanE3Approved: true,
    budgetUsd: 1,
    maxRequests: 5,
    ompExe: 'C:/omp.exe',
    model: 'some-model',
  };
  assert.equal(
    checkPreconditions({ ...base, endpoint: 'http://provider.example' }).code,
    PILOT_CODES.ENDPOINT_NOT_HTTPS,
  );
  for (const loopback of ['https://127.0.0.1/v1', 'https://[::1]/v1', 'https://localhost/v1']) {
    assert.equal(
      checkPreconditions({ ...base, endpoint: loopback }).code,
      PILOT_CODES.ENDPOINT_LOOPBACK,
      `the loopback endpoint ${loopback} must be refused: a pilot against the mock would measure nothing`,
    );
  }
});

test('a complete set of preconditions is accepted', () => {
  const checked = checkPreconditions({
    e3Approval: 'approval',
    humanE3Approved: true,
    budgetUsd: 1,
    maxRequests: 5,
    ompExe: 'C:/omp.exe',
    model: 'some-model',
    endpoint: 'https://provider.example/v1',
  });
  assert.equal(checked.ok, true);
  assert.equal(checked.code, null);
});

/* ===================================================================== *
 * The budget.
 * ===================================================================== */

test('the budget stops the run at the request limit', () => {
  const ledger = new BudgetLedger(10, 2);
  assert.equal(ledger.mayRequest(), true);
  assert.equal(ledger.beginRequest().ok, true);
  assert.equal(ledger.settleRequest({ providerReportedUsd: 0 }).ok, true);
  assert.equal(ledger.mayRequest(), true);
  assert.equal(ledger.beginRequest().ok, true);
  assert.equal(ledger.settleRequest({ providerReportedUsd: 0 }).ok, true);
  assert.equal(ledger.mayRequest(), false, 'no request may follow the limit');
  const overflow = ledger.beginRequest();
  assert.equal(overflow.ok, false);
  assert.equal(overflow.code, PILOT_CODES.REQUEST_LIMIT_REACHED);
});

test('the budget stops the run at the dollar ceiling', () => {
  const ledger = new BudgetLedger(1.0, 100);
  ledger.beginRequest();
  assert.equal(ledger.account({ providerReportedUsd: 0.9 }).ok, true);
  ledger.beginRequest();
  const crossed = ledger.account({ providerReportedUsd: 0.2 });
  assert.equal(crossed.ok, false);
  assert.equal(crossed.code, PILOT_CODES.BUDGET_EXCEEDED);
  assert.equal(ledger.mayRequest(), false);
});

test('the ledger keeps the provider-reported and the calculated tokens apart', () => {
  const ledger = new BudgetLedger(10, 100);
  ledger.beginRequest();
  ledger.account({ providerReportedUsd: 0, providerReportedTokens: 500, calculatedTokens: 42 });
  const report = ledger.report();
  assert.equal(report.providerReportedTokens, 500);
  assert.equal(report.calculatedTokens, 42);
  assert.equal(report.providerReportedTokens === report.calculatedTokens, false);
  assert.match(report.tokenEvidenceType, /provider_reported vs calculated/);
});

/* ===================================================================== *
 * The tasks.
 * ===================================================================== */

test('the synthetic tasks are harmless and self-contained', () => {
  for (let index = 0; index < 5; index += 1) {
    const task = syntheticTask(index);
    assert.match(task.file, /^[a-z0-9]+\.ts$/);
    assert.ok(task.content.includes('export function'));
    // A synthetic task must not carry a credential, an absolute path or a
    // URL: it is generated, and it stays harmless.
    assert.equal(/[A-Za-z]:\\/.test(task.content), false);
    assert.equal(/https?:\/\//.test(task.content), false);
    assert.equal(containsLeakedSecret(task.content), false);
    assert.equal(containsLeakedSecret(task.prompt), false);
  }
});

test('the leak detector recognises a credential shape', () => {
  assert.equal(containsLeakedSecret('sk-abcdefghijklmnopqrstuvwxyz'), true);
  assert.equal(containsLeakedSecret('ghp_abcdefghijklmnopqrstuvwxyz0123'), true);
  assert.equal(containsLeakedSecret('AKIAIOSFODNN7EXAMPLE'), true);
  assert.equal(containsLeakedSecret('-----BEGIN RSA PRIVATE KEY-----'), true);
  assert.equal(containsLeakedSecret('nothing sensitive here'), false);
  assert.equal(containsLeakedSecret(''), false);
});

/* ===================================================================== *
 * The isolation.
 * ===================================================================== */

test('the child environment names the isolated agent home and the isolated store', () => {
  const env = isolatedEnvironment({
    agentDir: 'C:/tmp/agent',
    storeDir: 'C:/tmp/store',
    mode: 'live',
  });
  assert.equal(env.PI_CODING_AGENT_DIR, 'C:/tmp/agent');
  assert.equal(env.MCO_PILOT_AGENT_DIR, 'C:/tmp/agent');
  assert.equal(env.MCO_PILOT_STORE_DIR, 'C:/tmp/store');
});

test('the child environment carries no provider credential', () => {
  const previous = process.env.OPENAI_API_KEY;
  process.env.OPENAI_API_KEY = 'sk-should-never-reach-the-child';
  try {
    const env = isolatedEnvironment({ agentDir: 'C:/tmp/agent', storeDir: 'C:/tmp/store', mode: 'live' });
    assert.equal(env.OPENAI_API_KEY, undefined, 'no provider key may be inherited by the child');
    for (const value of Object.values(env)) {
      assert.equal(containsLeakedSecret(value), false, `the environment must carry no secret: ${value}`);
    }
  } finally {
    if (previous === undefined) delete process.env.OPENAI_API_KEY;
    else process.env.OPENAI_API_KEY = previous;
  }
});

test('the child environment replaces the productive per-user store path', () => {
  const previous = process.env.LOCALAPPDATA;
  process.env.LOCALAPPDATA = 'C:/productive';
  try {
    const env = isolatedEnvironment({
      agentDir: 'C:/tmp/agent',
      storeDir: 'C:/tmp/store',
      mode: 'live',
    });
    assert.equal(env.LOCALAPPDATA, join('C:/tmp/agent', 'appdata'));
    assert.equal(env.APPDATA, join('C:/tmp/agent', 'appdata'));
    assert.notEqual(env.LOCALAPPDATA, 'C:/productive');
  } finally {
    if (previous === undefined) delete process.env.LOCALAPPDATA;
    else process.env.LOCALAPPDATA = previous;
  }
});

/* ===================================================================== *
 * The dry run.
 * ===================================================================== */

test('the dry run makes no provider call and cleans up after itself', async () => {
  const report = await dryRun({ taskCount: 2 });
  assert.equal(report.mode, 'dry-run');
  assert.equal(report.providerCalls, 0);
  // The task set is bounded to **one to five** pairs. The pilot is
  // measured pair by pair, and a run which stops after the first pair
  // has measured exactly one pair; a request for more is cut to five.
  assert.equal(report.tasks.length, 2);
  assert.equal(report.taskCount, 2);
  assert.equal(report.budget.requests, 0);
  assert.equal(report.h15, undefined, 'the dry run makes no H-15 statement');
  // The two paired arms are named, so a reader can see what would run.
  assert.deepEqual(report.arms, ['bypass', 'mco']);
  // Every task carries a deterministic criterion.
  for (const task of report.tasks) {
    assert.equal(typeof task.criterion, 'string');
    assert.ok(task.criterion.length > 0);
  }
  // The usage split is announced: input, output and cache are separate.
  assert.ok('inputTokens' in report.usage);
  assert.ok('outputTokens' in report.usage);
  assert.ok('cacheReadTokens' in report.usage);
  assert.ok('cacheCreationTokens' in report.usage);
  // The abort conditions are named, so a reader can see what would stop a
  // live run.
  assert.deepEqual(report.abortConditions, [
    PILOT_CODES.SECRET_LEAK,
    PILOT_CODES.RESTORE_FAILED,
    PILOT_CODES.QUALITY_VIOLATION,
    PILOT_CODES.TASK_FILE_UNREADABLE,
    PILOT_CODES.TASK_NOT_SOLVED,
    PILOT_CODES.ROUTE_DRIFT,
    PILOT_CODES.ROUTE_FALLBACK_REJECTED,
    PILOT_CODES.USAGE_UNVERIFIABLE,
    PILOT_CODES.COMPRESSION_UNUSED,
    PILOT_CODES.TASK_NOT_READY,
    PILOT_CODES.REQUEST_LIMIT_REACHED,
    PILOT_CODES.ENDPOINT_HTTP_NOT_ALLOWED,
    PILOT_CODES.TAILSCALE_UNVERIFIED,
  ]);
});

test('the task count is bounded to one to five pairs', async () => {
  assert.equal((await dryRun({ taskCount: 1 })).tasks.length, 1);
  assert.equal((await dryRun({ taskCount: 3 })).tasks.length, 3);
  assert.equal((await dryRun({ taskCount: 5 })).tasks.length, 5);
  assert.equal((await dryRun({ taskCount: 9 })).tasks.length, 5);
});

test('the route pins exactly one provider, one tier and no fallback', () => {
  assert.equal(PILOT_ROUTE.fallback_index, 0);
  assert.equal(typeof PILOT_ROUTE.provider, 'string');
  assert.equal(typeof PILOT_ROUTE.routing_tier, 'string');
  assert.equal(PILOT_ROUTE.stream, false);
});

test('the defaults are hard ceilings', () => {
  assert.ok(PILOT_DEFAULTS.budgetUsd > 0);
  assert.ok(PILOT_DEFAULTS.maxRequests > 0);
  assert.ok(PILOT_DEFAULTS.maxExecutionMs > 0);
});

/* ===================================================================== *
 * The separated usage (input / output / cache).
 * ===================================================================== */

test('the usage ledger keeps input, output and cache apart', () => {
  const ledger = new UsageLedger();
  ledger.account({
    inputTokens: 1000,
    outputTokens: 200,
    cacheReadTokens: 4000,
    cacheCreationTokens: 500,
  });
  const report = ledger.report();
  assert.equal(report.inputTokens, 1000);
  assert.equal(report.outputTokens, 200);
  assert.equal(report.cacheReadTokens, 4000);
  assert.equal(report.cacheCreationTokens, 500);
  assert.equal(report.observations, 1);
  assert.equal(report.cacheReported, true);
  // The cache part is priced differently, so the report carries both the
  // grand total and the **billable** total, and names the difference.
  assert.equal(report.billableTokens, 1200);
  assert.equal(report.totalTokens, 5700);
  assert.equal(report.evidenceType, 'provider_reported');
});

test('a usage figure the provider did not report stays null, never zero', () => {
  const ledger = new UsageLedger();
  const observed = ledger.account({ inputTokens: 100, outputTokens: 20 });
  assert.equal(observed.cacheReadTokens, null);
  assert.equal(observed.cacheCreationTokens, null);
  const report = ledger.report();
  assert.equal(report.cacheReported, false);
  // "not reported" is not "zero": the cache columns stay null.
  assert.equal(report.cacheReadTokens, 0, 'the accumulated sum is zero');
  assert.equal(report.cacheReported, false, 'but the pilot never claims the provider reported zero');
});

test('the usage parser reads the three quantities without merging them', () => {
  const usage = parseUsage(JSON.stringify({
    usage: {
      prompt_tokens: 1200,
      completion_tokens: 340,
      prompt_tokens_details: { cached_tokens: 800 },
    },
  }));
  assert.equal(usage.inputTokens, 1200);
  assert.equal(usage.outputTokens, 340);
  assert.equal(usage.cacheReadTokens, 800);
  assert.equal(usage.cacheCreationTokens, null);
  assert.equal(usage.costUsd, null);
});

test('the usage parser leaves every figure null when the output carries none', () => {
  const usage = parseUsage('no usage here');
  assert.deepEqual(usage, emptyUsage());
});

/* ===================================================================== *
 * The deterministic solution check.
 * ===================================================================== */

test('the solution check reads the file, not the model\'s account', () => {
  const task = syntheticTask(0);
  const solved = task.content.replace(/\* \d+;/, '* 2;');
  assert.equal(verifyTaskSolution(solved, task).status, 'solved');
  // The unchanged file is not solved.
  assert.equal(verifyTaskSolution(task.content, task).status, 'not_solved');
  // A missing file is a hard abort, not a failed task.
  assert.equal(verifyTaskSolution('', task).status, 'unreadable');
  assert.equal(verifyTaskSolution(null, task).status, 'unreadable');
  // A file in which the function is gone is not solved.
  assert.equal(verifyTaskSolution('// nothing here\n', task).status, 'not_solved');
});

test('every synthetic task carries a decidable criterion', () => {
  for (let index = 0; index < 5; index += 1) {
    const task = syntheticTask(index);
    assert.equal(task.expectedMultiplier, 2);
    assert.match(task.criterion, /must contain the multiplier 2/);
    // The starting file must NOT already satisfy the criterion.
    assert.equal(verifyTaskSolution(task.content, task).status, 'not_solved');
  }
});

/* ===================================================================== *
 * The restore check.
 * ===================================================================== */

test('the restore check accepts an empty store and refuses an unreadable one', async () => {
  const empty = await mkdtemp(join(tmpdir(), 'mco-pilot-store-empty-'));
  const agent = await mkdtemp(join(tmpdir(), 'mco-pilot-agent-empty-'));
  try {
    const result = await inspectRestore(empty, agent);
    assert.equal(result.ok, true, 'nothing stored means nothing lost');
    assert.equal(result.resolved, false);
  } finally {
 await rm(empty, { recursive: true, force: true }).catch(() => {});
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }

  const broken = await mkdtemp(join(tmpdir(), 'mco-pilot-store-broken-'));
  const agent2 = await mkdtemp(join(tmpdir(), 'mco-pilot-agent-broken-'));
  try {
    await writeFile(join(broken, 'original.bin'), Buffer.alloc(0));
    const result = await inspectRestore(broken, agent2);
    assert.equal(result.ok, false, 'an empty stored original is a failed restore');
  } finally {
    await rm(broken, { recursive: true, force: true }).catch(() => {});
    await rm(agent2, { recursive: true, force: true }).catch(() => {});
  }
});

test('the restore check refuses a session which names a lost original', async () => {
  const store = await mkdtemp(join(tmpdir(), 'mco-pilot-store-lost-'));
  const agent = await mkdtemp(join(tmpdir(), 'mco-pilot-agent-lost-'));
  try {
    await writeFile(join(store, 'journal.jsonl'), '{"entry":1}\n');
    const id = 'a'.repeat(64);
    await writeFile(join(agent, 'session.jsonl'), `[mco-ref:${id}:tool-result:10:s:aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa]\n`);
    const result = await inspectRestore(store, agent);
    assert.equal(result.ok, false, 'a named reference without a payload is a lost original');
  } finally {
    await rm(store, { recursive: true, force: true }).catch(() => {});
    await rm(agent, { recursive: true, force: true }).catch(() => {});
  }
});

// --- targeted-review regressions -------------------------------------------

test('a missing provider cost fails closed instead of counting as zero', () => {
  const ledger = new BudgetLedger(1.0, 100);
  const accounted = ledger.account({ providerReportedUsd: null });
  assert.equal(accounted.ok, false);
  assert.equal(accounted.code, PILOT_CODES.COST_UNVERIFIABLE);
  assert.equal(ledger.mayRequest(), false);
});

test('a failed arm still consumes one request and its cost', () => {
  const ledger = new BudgetLedger(10, 2);
  assert.equal(ledger.beginRequest().ok, true);
  assert.equal(ledger.requests, 1);
  const failed = ledger.settleRequest({ providerReportedUsd: 0.25, taskSucceeded: false });
  assert.equal(failed.ok, true);
  assert.equal(ledger.requests, 1);
  assert.equal(ledger.providerReportedUsd, 0.25);
});

test('the technical release flag never replaces the documented human E3 decision', () => {
  const technical = checkPreconditions({
    e3Approval: 'technical-token',
    humanE3Approved: false,
    budgetUsd: 1,
    maxRequests: 5,
    ompExe: 'C:/omp.exe',
    model: 'some-model',
    endpoint: 'https://provider.example/v1',
  });
  assert.equal(technical.ok, false);
  assert.equal(technical.code, PILOT_CODES.E3_REQUIRED);

  const both = checkPreconditions({
    e3Approval: 'technical-token',
    humanE3Approved: true,
    budgetUsd: 1,
    maxRequests: 5,
    ompExe: 'C:/omp.exe',
    model: 'some-model',
    endpoint: 'https://provider.example/v1',
  });
  assert.equal(both.ok, true);
});

test('the A/B arm switch is observable in the OMP request arguments', () => {
  const bypass = pilotArmArgs({ arm: PILOT_ARMS.BYPASS, model: 'fixture', task: 'finish' });
  const mco = pilotArmArgs({
    arm: PILOT_ARMS.MCO,
    model: 'fixture',
    task: 'finish',
    extensionPath: 'C:/tmp/mco-extension.ts',
  });
  assert.equal(bypass.includes('--no-extensions'), true);
  assert.equal(bypass.some((arg) => arg.startsWith('--extension=')), false);
  assert.equal(mco.includes('--no-extensions'), true);
  assert.equal(mco.some((arg) => arg.startsWith('--extension=')), true);
});

test('the offline preflight requires a loopback mock and makes no provider call', async () => {
  const checked = checkPreconditions({
    mode: 'offline-preflight',
    budgetUsd: 1,
    maxRequests: 5,
    ompExe: 'C:/omp.exe',
    model: 'fixture',
    endpoint: 'http://127.0.0.1:1234/v1',
  });
  assert.equal(checked.ok, true);
  const report = await offlinePreflight({
    ompExe: 'C:/omp.exe',
    extensionPath: 'C:/tmp/mco-extension.ts',
  });
  assert.equal(report.mode, 'offline-preflight');
  assert.equal(report.providerCalls, 0);
  assert.deepEqual(report.arms, ['bypass', 'mco']);
});

test('the offline preflight proves the arm wire switch without a provider call', async () => {
  const report = await offlinePreflight({
    ompExe: 'C:/omp.exe',
    extensionPath: 'C:/tmp/mco-extension.ts',
  });
  assert.equal(report.started, true);
  assert.equal(report.providerCalls, 0);
  assert.equal(report.armEvidence.bypass.extensionLoaded, false);
  assert.equal(report.armEvidence.mco.extensionLoaded, true);
  assert.equal(
    report.armEvidence.bypass.args.some((arg) => arg.startsWith('--extension=')),
    false,
    'arm A must load no extension',
  );
  assert.equal(
    report.armEvidence.mco.args.some((arg) => arg.startsWith('--extension=')),
    true,
    'arm B must load the laboratory extension',
  );
});

test('the arm wire classifier proves the bypass and the compressed arm from bytes', () => {
  const bypass = { raw: JSON.stringify({ messages: [{ role: 'tool', content: 'original' }] }) };
  const mco = { raw: JSON.stringify({ messages: [{ role: 'tool', content: '[mco-ref:abc]' }] }) };
  const verified = classifyArmWire({ bypass, mco });
  assert.equal(verified.ok, true);
  assert.equal(verified.code, 'PILOT_ARM_WIRE_VERIFIED');

  const leaked = classifyArmWire({ bypass: mco, mco });
  assert.equal(leaked.ok, false);
  assert.equal(leaked.code, 'PILOT_ARM_A_NOT_BYPASS');

  const uncompressed = classifyArmWire({ bypass, mco: bypass });
  assert.equal(uncompressed.ok, false);
  assert.equal(uncompressed.code, 'PILOT_ARM_B_NOT_COMPRESSED');
});
