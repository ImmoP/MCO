/**
 * TK-14 / E3 Nr. 11 — the **arm budgets** of the egress ledger.
 *
 * The release of the 16.11.2026 confirms two numbers: **12** external
 * requests per arm and **24** for the whole experiment. These tests
 * pin down the control which enforces them:
 *
 * - an arm cannot send a thirteenth request,
 * - the experiment cannot send a twenty-fifth request,
 * - a restart does not reset a budget,
 * - parallel callers cannot exceed a limit,
 * - an arm without a limit in the policy gets no permit,
 * - a permit whose arm is unknown counts for every arm,
 * - the transport refuses the request of an exhausted arm **before** the
 *   socket.
 *
 * The suite runs **without a host and without a provider**: the local
 * mock only plays the route.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  EGRESS_CODES,
  PersistentEgressBudget,
} from '../../../scripts/tk14-egress-budget.mjs';
import {
  createBenchmarkTransport,
} from '../src/tk15-benchmark-transport.js';

/** The **arm limits** of the release. */
const ARM_LIMITS = Object.freeze({ A: 12, B: 12 });

/** The **experiment limit** of the release. */
const EXPERIMENT_LIMIT = 24;

/** The **release** of the experiment. */
const APPROVAL = 'e3-2026-11-16-autonomous-live-preflight';

/**
 * Opens a ledger with the policy of the experiment.
 *
 * @param {string} ledgerPath the directory of the ledger
 * @param {object} [options]
 * @returns {Promise<object>} the ledger and the outcome of the open
 */
async function openLedger(ledgerPath, {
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
 * The **local route mock**.
 *
 * @returns {Promise<object>} the mock
 */
async function startRouteMock() {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

test('TK-14-E3-11: an arm cannot send a thirteenth request', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-limit-'));
  try {
    for (const arm of ['A', 'B']) {
      const { ledger, opened } = await openLedger(path.join(root, arm), { arm });
      const grants = [];
      for (let index = 0; index < 13; index += 1) {
        grants.push(await ledger.reserve('agent-turn'));
      }
      assert.equal(opened.ok, true);
      assert.equal(grants.slice(0, 12).every((grant) => grant.ok === true), true);
      assert.equal(grants[12].ok, false);
      assert.equal(grants[12].code, EGRESS_CODES.ARM_LIMIT_REACHED);
      const report = await ledger.report();
      assert.equal(report.arms[arm].spent, 12);
      assert.equal(report.arms[arm].remaining, 0);
      assert.equal(report.requests, 12);
    }
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: the experiment cannot send a twenty-fifth request', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-experiment-limit-'));
  try {
    const ledgerDir = path.join(root, 'ledger');
    const first = await openLedger(ledgerDir, { arm: 'A' });
    for (let index = 0; index < 12; index += 1) await first.ledger.reserve('agent-turn');
    const second = await openLedger(ledgerDir, { arm: 'B' });
    for (let index = 0; index < 12; index += 1) await second.ledger.reserve('agent-turn');
    const last = await second.ledger.reserve('agent-turn');
    assert.equal(last.ok, false);
    assert.equal(last.code, EGRESS_CODES.LIMIT_REACHED);
    const report = await second.ledger.report();
    assert.equal(report.requests, 24);
    assert.equal(report.remaining, 0);
    assert.equal(report.limitReached, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: a restart does not reset the budget of an arm', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-restart-'));
  try {
    const ledgerDir = path.join(root, 'ledger');
    const first = await openLedger(ledgerDir, { arm: 'A' });
    for (let index = 0; index < 12; index += 1) await first.ledger.reserve('agent-turn');
    const second = await openLedger(ledgerDir, { arm: 'A' });
    const permit = await second.ledger.reserve('agent-turn');
    assert.equal(second.opened.ok, true);
    assert.equal(permit.ok, false);
    assert.equal(permit.code, EGRESS_CODES.ARM_LIMIT_REACHED);
    const report = await second.ledger.report();
    assert.equal(report.arms.A.spent, 12);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: parallel callers cannot exceed the budget of an arm', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-parallel-'));
  try {
    const ledgerDir = path.join(root, 'ledger');
    const ledgers = await Promise.all(
      Array.from({ length: 16 }, () => openLedger(ledgerDir, { arm: 'A' })),
    );
    const grants = await Promise.all(
      ledgers.map((entry) => entry.ledger.reserve('agent-turn')),
    );
    const granted = grants.filter((grant) => grant.ok === true).length;
    assert.equal(granted <= 12, true);
    const report = await ledgers[0].ledger.report();
    assert.equal(report.arms.A.spent <= 12, true);
    assert.equal(report.requests <= 12, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: an arm without a limit in the policy gets no permit', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-unknown-'));
  try {
    const { ledger, opened } = await openLedger(path.join(root, 'ledger'), { arm: 'C' });
    const permit = await ledger.reserve('agent-turn');
    assert.equal(opened.ok, true);
    assert.equal(permit.ok, false);
    assert.equal(permit.code, EGRESS_CODES.ARM_NOT_IN_POLICY);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: a caller without an arm gets no permit of an experiment with arm budgets', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-absent-'));
  try {
    const { ledger, opened } = await openLedger(path.join(root, 'ledger'), { arm: null });
    const permit = await ledger.reserve('agent-turn');
    assert.equal(opened.ok, true);
    assert.equal(permit.ok, false);
    assert.equal(permit.code, EGRESS_CODES.ARM_NOT_IN_POLICY);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: another policy of the arms is refused', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-policy-'));
  try {
    const ledgerDir = path.join(root, 'ledger');
    const first = await openLedger(ledgerDir, { arm: 'A' });
    assert.equal(first.opened.ok, true);
    const other = await openLedger(ledgerDir, { arm: 'A', armLimits: { A: 20, B: 20 } });
    assert.equal(other.opened.ok, false);
    assert.equal(other.opened.code, EGRESS_CODES.LEDGER_MISMATCH);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: a permit whose arm is unknown counts for every arm', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-unknown-permit-'));
  try {
    const ledgerDir = path.join(root, 'ledger');
    const { ledger } = await openLedger(ledgerDir, { arm: 'A' });
    await ledger.reserve('agent-turn');
    await writeFile(
      path.join(ledgerDir, 'permits', '0009.json'),
      `${JSON.stringify({ index: 9, purpose: 'agent-turn', outcome: 'reserved', status: null }, null, 2)}\n`,
      'utf8',
    );
    const report = await ledger.report();
    assert.equal(report.arms.A.spent, 2);
    assert.equal(report.arms.B.spent, 1);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: the transport refuses the request of an exhausted arm before the socket', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-transport-'));
  const mock = await startRouteMock();
  try {
    const { ledger, opened } = await openLedger(path.join(root, 'ledger'), { arm: 'A' });
    const owned = createBenchmarkTransport({
      ledger,
      route: mock.route,
      modelId: 'mco-r15-model',
      providerName: 'mco-r15',
    });
    const call = async () => {
      const events = [];
      for await (const event of owned.transport(
        { id: 'mco-r15-model', api: 'mco-r15-benchmark' },
        { systemPrompt: 'a system prompt', messages: [{ role: 'user', content: 'a message' }] },
        { maxTokens: 4096, temperature: 0 },
      )) {
        events.push(event);
      }
      return events;
    };
    for (let index = 0; index < 12; index += 1) await call();
    const last = await call();
    const error = last.find((event) => event.type === 'error');
    assert.equal(opened.ok, true);
    assert.equal(mock.requests.length, 12);
    assert.equal(error?.error?.errorCode, EGRESS_CODES.ARM_LIMIT_REACHED);
    assert.equal(owned.state.refused, 1);
    const report = await ledger.report();
    assert.equal(report.arms.A.spent, 12);
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-E3-11: the ledger reports the budget of every arm', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-arm-report-'));
  try {
    const ledgerDir = path.join(root, 'ledger');
    const first = await openLedger(ledgerDir, { arm: 'A' });
    await first.ledger.reserve('agent-turn');
    const report = await first.ledger.report();
    assert.deepEqual(report.armLimits, { A: 12, B: 12 });
    assert.deepEqual(report.arms, {
      A: { limit: 12, spent: 1, remaining: 11 },
      B: { limit: 12, spent: 0, remaining: 12 },
    });
    assert.equal(report.experimentId, APPROVAL);
    assert.equal(report.approvalSha256 !== null, true);
    assert.equal(report.approvalSha256 !== APPROVAL, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});
