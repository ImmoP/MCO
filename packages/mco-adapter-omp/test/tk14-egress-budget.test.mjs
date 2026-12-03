/**
 * TK-14 / R11 — the **central egress budget**.
 *
 * The seventh live test issued more provider requests than its release
 * allowed, and nothing at the place where the request leaves the machine
 * could have stopped it. These tests pin down the control which now
 * sits there:
 *
 * - no request without a release,
 * - a spent budget refuses the next request,
 * - a request which fails or is aborted stays on the ledger,
 * - parallel requests cannot exceed the budget.
 *
 * The suite runs **without a host and without a provider**: the local
 * mock only plays the route.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';

import {
  EGRESS_CODES,
  EgressBudget,
} from '../../../scripts/tk14-egress-budget.mjs';
import {
  REPLAY_CODES,
  replayRequest,
} from '../../../scripts/tk14-controlled-context-replay.mjs';

/**
 * The **local route mock**.
 *
 * @param {object} [options]
 * @param {number} [options.status] the HTTP status it answers with
 * @returns {Promise<object>}
 */
async function startRouteMock({ status = 200 } = {}) {
  const requests = [];
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({
        choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 10, completion_tokens: 2, total_tokens: 12 },
      }));
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    endpoint: `http://127.0.0.1:${server.address().port}/v1`,
    requests,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * A **released** budget.
 *
 * @param {number} [maxRequests] the limit
 * @returns {EgressBudget}
 */
function releasedBudget(maxRequests = 2) {
  return new EgressBudget({
    maxRequests,
    e3Approval: 'a-token',
    humanE3Approved: true,
  });
}

/**
 * One prepared request against a route.
 *
 * @param {object} options
 * @param {string} options.endpoint the route
 * @param {object} options.budget the egress budget
 * @returns {Promise<object>}
 */
function request(options) {
  return replayRequest({
    endpoint: options.endpoint,
    model: 'minimax/MiniMax-M3-subscription',
    apiKey: 'test-key',
    body: { model: 'minimax/MiniMax-M3-subscription', messages: [] },
    budget: options.budget,
  });
}

/* ===================================================================== *
 * The gate.                                                              *
 * ===================================================================== */

test('TK-14-R11: without a release no permit is granted', () => {
  const withoutApproval = new EgressBudget({ maxRequests: 2, e3Approval: null, humanE3Approved: true });
  assert.equal(withoutApproval.reserve('probe').ok, false);
  assert.equal(withoutApproval.reserve('probe').code, EGRESS_CODES.NO_APPROVAL);
  const withoutHuman = new EgressBudget({ maxRequests: 2, e3Approval: 'a-token', humanE3Approved: false });
  assert.equal(withoutHuman.reserve('probe').ok, false);
  assert.equal(withoutHuman.reserve('probe').code, EGRESS_CODES.NO_APPROVAL);
  assert.equal(withoutHuman.reserved, 0);
});

test('TK-14-R11: a request without a budget is refused before the transport', async () => {
  const mock = await startRouteMock();
  try {
    const response = await replayRequest({
      endpoint: mock.endpoint,
      model: 'minimax/MiniMax-M3-subscription',
      apiKey: 'test-key',
      body: { messages: [] },
    });
    assert.equal(response.blocked, true);
    assert.equal(response.code, REPLAY_CODES.EGRESS_BUDGET_MISSING);
    assert.equal(response.ok, false);
    assert.equal(mock.requests.length, 0);
  } finally {
    await mock.close();
  }
});

test('TK-14-R11: a budget of two blocks the third request', async () => {
  const mock = await startRouteMock();
  const budget = releasedBudget(2);
  try {
    const first = await request({ endpoint: mock.endpoint, budget });
    const second = await request({ endpoint: mock.endpoint, budget });
    const third = await request({ endpoint: mock.endpoint, budget });
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);
    // The third request never reaches the route.
    assert.equal(third.blocked, true);
    assert.equal(third.code, EGRESS_CODES.LIMIT_REACHED);
    assert.equal(third.status, null);
    assert.equal(mock.requests.length, 2);
    assert.equal(budget.reserved, 2);
    assert.equal(budget.remaining, 0);
    assert.equal(budget.blocked, 1);
  } finally {
    await mock.close();
  }
});

test('TK-14-R11: a request which fails stays on the ledger', async () => {
  // A port which nothing listens on: the request leaves the machine and
  // fails. It is still a spent request.
  const budget = releasedBudget(2);
  const failed = await request({ endpoint: 'http://127.0.0.1:9/v1', budget });
  assert.equal(failed.ok, false);
  assert.equal(failed.blocked, false);
  assert.equal(typeof failed.error, 'string');
  assert.equal(budget.reserved, 1);
  assert.equal(budget.report().attempts[0].outcome, 'failed');
  // The second permit is still available — the budget counts attempts,
  // and the failed attempt is one of them.
  const second = await request({ endpoint: 'http://127.0.0.1:9/v1', budget });
  assert.equal(second.ok, false);
  assert.equal(budget.reserved, 2);
  const third = await request({ endpoint: 'http://127.0.0.1:9/v1', budget });
  assert.equal(third.blocked, true);
  assert.equal(third.code, EGRESS_CODES.LIMIT_REACHED);
  assert.equal(budget.reserved, 2);
});

test('TK-14-R11: parallel requests cannot exceed the budget', async () => {
  const mock = await startRouteMock();
  const budget = releasedBudget(2);
  try {
    const responses = await Promise.all([
      request({ endpoint: mock.endpoint, budget }),
      request({ endpoint: mock.endpoint, budget }),
      request({ endpoint: mock.endpoint, budget }),
      request({ endpoint: mock.endpoint, budget }),
    ]);
    const blocked = responses.filter((response) => response.blocked === true);
    const sent = responses.filter((response) => response.blocked !== true);
    assert.equal(sent.length, 2);
    assert.equal(blocked.length, 2);
    for (const response of blocked) {
      assert.equal(response.code, EGRESS_CODES.LIMIT_REACHED);
    }
    assert.equal(mock.requests.length, 2);
    assert.equal(budget.reserved, 2);
  } finally {
    await mock.close();
  }
});

test('TK-14-R11: the ledger reports every attempt and never the approval itself', () => {
  const budget = releasedBudget(2);
  budget.reserve('replay:minimax/MiniMax-M3-subscription');
  budget.settle(0, { outcome: 'answered', status: 200 });
  const report = budget.report();
  assert.equal(report.limit, 2);
  assert.equal(report.requests, 1);
  assert.equal(report.remaining, 1);
  assert.equal(report.attempts.length, 1);
  assert.equal(report.attempts[0].outcome, 'answered');
  assert.equal(report.attempts[0].status, 200);
  // The approval is a secret: the report carries its digest, not its value.
  assert.equal(typeof report.approvalSha256, 'string');
  assert.equal(report.approvalSha256.includes('a-token'), false);
  assert.equal(JSON.stringify(report).includes('a-token'), false);
});

test('TK-14-R11: a limit which is not a positive integer grants no permit', () => {
  for (const maxRequests of [0, -1, 1.5, Number.NaN]) {
    const budget = new EgressBudget({
      maxRequests,
      e3Approval: 'a-token',
      humanE3Approved: true,
    });
    const permit = budget.reserve('probe');
    assert.equal(permit.ok, false);
    assert.equal(permit.code, EGRESS_CODES.INVALID_LIMIT);
    assert.equal(budget.reserved, 0);
  }
});
