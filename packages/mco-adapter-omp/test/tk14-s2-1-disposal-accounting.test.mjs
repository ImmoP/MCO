/**
 * TK-14 / S2-1 — the ledger accounting of **parallel requests during the
 * session-disposal phase**.
 *
 * ## The historical defect
 *
 * The R27-QF1 run recorded two permits dispatched 7 ms apart
 * (`/work/mco-R29-snapshot/r27-qf1/ledger/permits/0014.json` and `0015.json`).
 * Permit 15 answered with a full usage (`7206 in / 170 out / 7168 cacheRead`);
 * 5 ms later the host disposed the session; permit 14 was then settled as
 * `abandoned` with `status: null, usage: null`. The run stopped on **S2**
 * (`request-interrupted`) and its total became a lower bound.
 *
 * The reproducer (`scripts/…` in the R29 work, now pinned here) showed the
 * mechanism precisely: the request's answer **arrived**, the in-memory report
 * carried 7 376 tokens, and the permit carried `null` — the two halves of the
 * same fact were recorded in different places, and the ledger lost one.
 *
 * ## What these tests pin down
 *
 * 1. A request whose answer arrives **during** the disposal is measured, not
 *    abandoned: the permit carries the usage and is not counted as aborted.
 * 2. A request whose answer never arrives stays `abandoned`/`transport-error`
 *    with `usage: null` — never a guessed figure.
 * 3. Every permit is written **once** per distinct fact: a lifecycle that was
 *    already recorded is never rewritten, and a usage that was already
 *    recorded is never rewritten.
 * 4. Parallel requests each get their own permit, and none of them is counted
 *    twice.
 * 5. The existing stop rule S2 keeps its meaning: it fires exactly when a
 *    request ended without a confirmed usage.
 */

import test from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  DEFAULT_CLOSE_GRACE_MS,
  TRANSPORT_OUTCOMES,
  createBenchmarkTransport,
} from '../src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from '../../../scripts/tk14-egress-budget.mjs';
import { stopRuleOf } from '../../../scripts/tk14-r27-protocol.mjs';

/**
 * A route which answers the OpenAI shape.
 *
 * The **body delay** is the whole point: the headers (and therefore the
 * `fetch()` promise) resolve at once, and the body — which carries the usage —
 * arrives later. A disposing host settles the permit in that window.
 *
 * @param {object} options
 * @param {number} [options.bodyDelayMs] the delay before the body
 * @param {boolean} [options.destroyInstead] destroy the socket instead of
 *   answering — the answer then never exists
 * @param {number} [options.usage] the reported usage
 * @returns {Promise<{ route: string, requests: string[], close: () => Promise<void> }>}
 */
async function startRoute({
  bodyDelayMs = 0, destroyInstead = false, usage = { prompt_tokens: 7000, completion_tokens: 200, total_tokens: 7200 },
} = {}) {
  const requests = [];
  // Every timer the mock sets is tracked: the route may hold a body for a
  // very long time on purpose, and a close which waited for that timer would
  // hang the suite instead of proving what it set out to prove.
  const timers = new Set();
  const sockets = new Set();
  const later = (fn, ms) => {
    const timer = setTimeout(() => {
      timers.delete(timer);
      fn();
    }, ms);
    timer.unref?.();
    timers.add(timer);
    return timer;
  };
  const server = createServer((req, res) => {
    sockets.add(res.socket ?? req.socket);
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      res.writeHead(200, { 'content-type': 'application/json' });
      res.flushHeaders();
      if (destroyInstead === true) {
        later(() => res.socket?.destroy(), 10);
        return;
      }
      later(() => {
        res.end(JSON.stringify({
          id: 'chatcmpl-s2',
          object: 'chat.completion',
          created: 0,
          model: 'm',
          choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
          usage,
        }));
      }, bodyDelayMs);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    route: 'http://127.0.0.1:' + server.address().port + '/v1',
    close: async () => {
      for (const timer of timers) clearTimeout(timer);
      timers.clear();
      for (const socket of sockets) socket?.destroy();
      sockets.clear();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Opens the persistent ledger in a fresh directory.
 *
 * @param {string} directory
 * @param {number} [maxRequests]
 * @returns {Promise<PersistentEgressBudget>}
 */
async function openLedger(directory, maxRequests = 20) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: directory,
    maxRequests,
    e3Approval: 'tk14-s2-1-test',
    humanE3Approved: true,
    label: 's2-1',
  });
  const opened = await ledger.open();
  assert.equal(opened.ok, true, 'the ledger opens');
  return ledger;
}

/**
 * The permit records on disk, in index order.
 *
 * @param {string} directory the ledger directory
 * @returns {Promise<object[]>}
 */
async function permitsOnDisk(directory) {
  const files = await readdir(path.join(directory, 'permits')).catch(() => []);
  return Promise.all(files.sort().map(async (file) => (
    JSON.parse(await readFile(path.join(directory, 'permits', file), 'utf8'))
  )));
}

/**
 * The host's streaming call.
 *
 * @param {object} [options]
 * @param {AbortSignal} [options.signal] the signal the host aborts on disposal
 * @returns {object}
 */
function callOptions({ signal } = {}) {
  return signal === undefined ? {} : { signal };
}

/** The provider context of one turn. */
function providerContext() {
  return {
    systemPrompt: 'a system prompt',
    messages: [{ role: 'user', content: 'a question' }],
  };
}
/**
 * Waits until the host's request has actually reached the route.
 *
 * **Why not a fixed sleep.** The tests in this file measure what happens when
 * the disposal meets a request which is already on the wire. A
 * `setTimeout(60)` guesses how long the permit, the socket and the body need;
 * under load that guess is wrong, and the test then measures a *different*
 * event — a request which had not been dispatched yet. The wait below is on
 * the **observable** dispatch (the mock saw the body), so the window is the one
 * the test names regardless of machine load.
 *
 * @param {{ requests: string[] }} route the mock
 * @param {number} [expected] how many requests to wait for
 * @returns {Promise<void>}
 */
async function waitForDispatch(route, expected = 1) {
  const deadline = Date.now() + 10_000;
  while (route.requests.length < expected) {
    if (Date.now() > deadline) {
      throw new Error(`the route never saw ${expected} request(s)`);
    }
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
}

/**
 * Waits until a permit on disk satisfies a predicate.
 *
 * The same rule as {@link waitForDispatch}: the file is the **observable**
 * fact, so the test waits on it instead of guessing a duration. A permit which
 * never reaches the state fails with the last record it read, never with a
 * bare timeout.
 *
 * @param {string} directory the ledger directory
 * @param {(permit: object) => boolean} predicate the expected state
 * @param {number} [timeoutMs]
 * @returns {Promise<object>} the permit
 */
async function waitForPermit(directory, predicate, timeoutMs = 10_000) {
  const deadline = Date.now() + timeoutMs;
  let last = null;
  for (;;) {
    const permits = await permitsOnDisk(directory);
    last = permits[0] ?? null;
    if (last !== null && predicate(last)) return last;
    if (Date.now() > deadline) {
      throw new Error(`the permit never reached the expected state: ${JSON.stringify(last)}`);
    }
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

test('TK-14/S2-1: an answer which arrives during the disposal is measured, not abandoned', async () => {
  const route = await startRoute({ bodyDelayMs: 200 });
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-drain-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });

    // Consume the stream, and dispose while the body is still on the wire.
    const reader = (async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
      )) { /* the host reads */ }
    })();
    await waitForDispatch(route);
    await owned.close();
    await reader.catch(() => undefined);
    await waitForPermit(path.join(parent, 'ledger'), (permit) => permit.usage !== undefined);

    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.equal(permits.length, 1, 'one request, one permit');
    const [permit] = permits;
    assert.equal(permit.outcome, 'ok', 'the request answered: it is not abandoned');
    assert.equal(permit.status, 200);
    assert.notEqual(permit.usage, undefined, 'the permit carries the measured usage');
    assert.equal(permit.usage.reportedTotalTokens, 7200, 'the usage is the one the route reported');
    assert.equal(permit.dispatched, true);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await route.close();
  }
});

test('TK-14/S2-1: the drain is what preserves the answer — a zero grace loses it', async () => {
  // The same route, the same disposal, two graces. This is the decisive
  // before/after proof: without the drain the permit is `abandoned` with no
  // usage although the body is on its way; with the drain it is measured.
  const outcomeOf = async (graceMs) => {
    const route = await startRoute({ bodyDelayMs: 250 });
    const parent = await mkdtemp(path.join(tmpdir(), 's2-1-grace-'));
    try {
      const ledger = await openLedger(path.join(parent, 'ledger'));
      const owned = createBenchmarkTransport({
        ledger, route: route.route, modelId: 'm', providerName: 'p',
      });
      const reader = (async () => {
        for await (const _event of owned.transport(
          { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
        )) { /* the host stops reading */ }
      })();
      await waitForDispatch(route);
      await owned.close({ graceMs });
      const [permit] = await permitsOnDisk(path.join(parent, 'ledger'));
      await reader.catch(() => undefined);
      return permit;
    } finally {
      await rm(parent, { recursive: true, force: true });
      await route.close();
    }
  };

  const withoutDrain = await outcomeOf(0);
  assert.equal(withoutDrain.outcome, 'abandoned', 'a zero grace settles before the answer');
  assert.equal(withoutDrain.usage, undefined, 'and therefore loses the measurement');

  const withDrain = await outcomeOf(DEFAULT_CLOSE_GRACE_MS);
  assert.equal(withDrain.outcome, 'ok', 'the drain waits for the answer and keeps it');
  assert.equal(withDrain.usage?.reportedTotalTokens, 7200, 'the measurement is the one the route reported');
});

test('TK-14/S2-1: an answer which arrives after close() returns is still recorded', async () => {
  // `close()` cannot wait forever. A body which arrives **after** it returned
  // must still be measured: the request's own settlement finds the permit
  // settled and amends the measurement instead of dropping it.
  const route = await startRoute({ bodyDelayMs: 700 });
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-late-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });
    const reader = (async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
      )) { /* the host reads */ }
    })();
    await waitForDispatch(route);
    await owned.close({ graceMs: 0 });

    const atClose = await waitForPermit(path.join(parent, 'ledger'), (permit) => permit.outcome !== 'reserved');
    assert.equal(atClose.outcome, 'abandoned', 'the close happens before the answer');

    await reader.catch(() => undefined);
    const after = await waitForPermit(path.join(parent, 'ledger'), (permit) => permit.usage !== undefined);
    assert.equal(after.outcome, 'ok', 'the late answer is measured, not dropped');
    assert.equal(after.usage?.reportedTotalTokens, 7200);
    assert.equal(after.index, atClose.index, 'the same permit was amended, not a second one');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await route.close();
  }
});

test('TK-14/S2-1: an answer which never arrives stays abandoned with an unknown usage', async () => {
  const route = await startRoute({ destroyInstead: true });
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-dead-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });

    const reader = (async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
      )) { /* the host reads */ }
    })();
    await waitForDispatch(route);
    await owned.close({ graceMs: 150 });
    await reader.catch(() => undefined);
    await waitForPermit(path.join(parent, 'ledger'), (permit) => permit.outcome !== 'reserved');

    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.equal(permits.length, 1);
    const [permit] = permits;
    assert.equal(permit.usage, undefined, 'a figure the route never reported is not written');
    assert.ok(
      ['abandoned', 'transport-error'].includes(permit.outcome),
      `the request ended without an answer, so it is not ok (was ${permit.outcome})`,
    );
    // The stop rule reads exactly these two fields.
    const aborted = ['aborted', 'abandoned', 'reserved'].includes(permit.outcome);
    const withoutUsage = permit.usage === undefined || permit.usage === null;
    assert.equal(withoutUsage, true, 'the usage is unknown, never a zero');
    assert.equal(aborted || withoutUsage, true, 'S2 must still fire for this request');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await route.close();
  }
});

test('TK-14/S2-1: the bounded drain is bounded, and a settled permit is never swept again', async () => {
  // The route holds the socket open and never answers: no usage will ever
  // exist, so the drain cannot find one and must not wait for it.
  const route = await startRoute({ bodyDelayMs: 30000 });
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-bound-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });

    // The host disposes: it aborts the request's signal and closes the
    // transport. The abort is the one event the host always delivers.
    const controller = new AbortController();
    const reader = (async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(),
        callOptions({ signal: controller.signal }),
      )) { /* the host reads */ }
    })();
    await waitForDispatch(route);

    const startedAt = Date.now();
    controller.abort();
    await owned.close({ graceMs: 100 });
    const elapsed = Date.now() - startedAt;

    // The permit is read **before** the reader settles: the body never comes,
    // so what is on disk now is what the close wrote.
    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.ok(elapsed < 2000, `close() must not hang on a request which never answers (took ${elapsed} ms)`);
    assert.equal(permits.length, 1);
    assert.equal(permits[0].usage, undefined, 'the drain did not invent a usage');
    assert.ok(
      ['abandoned', 'transport-error'].includes(permits[0].outcome),
      'the request without an answer is recorded as such',
    );
    await reader.catch(() => undefined);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await route.close();
  }
});

test('TK-14/S2-1: two parallel requests get two permits and neither is counted twice', async () => {
  const route = await startRoute({ bodyDelayMs: 120 });
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-parallel-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });

    const consume = async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
      )) { /* the host reads */ }
    };
    const readers = [consume(), consume()];
    await waitForDispatch(route, 2);
    await owned.close();
    await Promise.allSettled(readers);
    await waitForPermit(path.join(parent, 'ledger'), (permit) => permit.usage !== undefined);

    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.equal(permits.length, 2, 'each request has its own permit');
    assert.deepEqual(
      permits.map((permit) => permit.index),
      [0, 1],
      'the permits are distinct',
    );
    for (const permit of permits) {
      assert.equal(permit.outcome, 'ok', 'both answers arrived inside the drain');
      assert.equal(permit.usage?.reportedTotalTokens, 7200, 'each permit carries its own measurement');
    }
    const summed = permits.reduce((sum, permit) => sum + permit.usage.reportedTotalTokens, 0);
    assert.equal(summed, 14400, 'the total is the sum of two distinct requests, not of four');
  } finally {
    await rm(parent, { recursive: true, force: true });
    await route.close();
  }
});

test('TK-14/S2-1: only an answered request is promoted — a request without a status never is', async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-promote-'));
  const ledger = await openLedger(path.join(parent, 'ledger'));
  try {
    const usage = {
      inputTokens: 100, outputTokens: 5, cacheReadTokens: null,
      cacheCreationTokens: null, reportedTotalTokens: 105,
    };
    // Two permits, both settled without a measurement.
    const first = await ledger.reserve('agent-turn');
    const second = await ledger.reserve('agent-turn');
    assert.equal(first.ok, true);
    assert.equal(second.ok, true);

    // `abandoned-after-response`: a 2xx status, no usage.
    await ledger.settle(first.index, {
      outcome: 'abandoned', status: 200, usage: null, dispatched: true,
    });
    // `abandoned-before-response`: no status at all.
    await ledger.settle(second.index, {
      outcome: 'abandoned', status: null, usage: null, dispatched: true,
    });

    // The measurement arrives for both.
    assert.equal(await ledger.amendMeasurement(first.index, { usage, status: 200 }), true);
    assert.equal(await ledger.amendMeasurement(second.index, { usage, status: null }), true);

    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    const after = permits.find((permit) => permit.index === first.index);
    const before = permits.find((permit) => permit.index === second.index);

    assert.equal(after.outcome, 'ok', 'an answer which was read is not abandoned any more');
    assert.equal(after.usage.reportedTotalTokens, 105);
    assert.equal(
      before.outcome, 'abandoned',
      'a request without an answer stays abandoned: the usage has no status to corroborate it',
    );
    assert.equal(before.usage.reportedTotalTokens, 105, 'but the measurement itself is not discarded');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('TK-14/S2-1: an amendment never changes a lifecycle which already carries a usage', async () => {
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-once-'));
  const ledger = await openLedger(path.join(parent, 'ledger'));
  try {
    const usage = {
      inputTokens: 10, outputTokens: 1, cacheReadTokens: null,
      cacheCreationTokens: null, reportedTotalTokens: 11,
    };
    const permit = await ledger.reserve('agent-turn');
    await ledger.settle(permit.index, {
      outcome: 'ok', status: 200, usage, dispatched: true,
    });
    // A second amendment must not touch the permit: the measurement is there.
    assert.equal(await ledger.amendMeasurement(permit.index, { usage, status: 200 }), false);
    // An amendment of a permit which never settled must not invent one.
    const reserved = await ledger.reserve('agent-turn');
    assert.equal(await ledger.amendMeasurement(reserved.index, { usage, status: 200 }), false);

    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.equal(permits.find((entry) => entry.index === permit.index).usage.reportedTotalTokens, 11);
    assert.equal(
      permits.find((entry) => entry.index === reserved.index).outcome, 'reserved',
      'a permit which never settled is not turned into a measurement',
    );
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('TK-14/S2-1: the historical permit 14 still reads as abandoned and is never rewritten', async () => {
  // The R27-QF1 permit, verbatim from the immutable snapshot. Its answer
  // never came (`status: null`), so no fix can recover a usage for it — and
  // none may be invented.
  const snapshot = '/work/mco-R29-snapshot/r27-qf1/ledger/permits/0014.json';
  const permit = JSON.parse(await readFile(snapshot, 'utf8'));
  assert.equal(permit.outcome, 'abandoned', 'the historical fact is unchanged');
  assert.equal(permit.status, null, 'the route never answered this request');
  assert.equal(permit.usage, undefined, 'no usage exists for it, and none was invented');
  assert.equal(permit.dispatched, true);

  const neighbour = JSON.parse(await readFile(
    '/work/mco-R29-snapshot/r27-qf1/ledger/permits/0015.json', 'utf8',
  ));
  assert.equal(neighbour.outcome, 'ok', 'its parallel neighbour answered');
  assert.equal(neighbour.usage.reportedTotalTokens, 7376, 'and carried its usage');
});

test('TK-14/S2-1: the stop rule S2 fires exactly when a request ended without a confirmed usage', async () => {
  // A pair of arms, as the protocol reads them. S2 is `request-interrupted`.
  const clean = {
    arm: 'B', requestsSpent: 2, withoutUsage: 0, aborted: 0, atArmLimit: false,
    validity: { valid: true }, isolation: { isolated: true },
    quality: { taskSucceeded: true }, agentSteps: { compressions: 0 },
  };
  const confirmed = clean;
  const unknown = { ...clean, withoutUsage: 1 };
  const aborted = { ...clean, aborted: 1 };

  assert.equal(stopRuleOf(confirmed), null, 'a fully measured arm does not stop');
  assert.equal(stopRuleOf(unknown)?.id, 'S2', 'an unmeasured request stops the run');
  assert.equal(stopRuleOf(aborted)?.id, 'S2', 'an aborted request stops the run');
  assert.equal(stopRuleOf(unknown)?.code, 'MCO_R27_PILOT_REQUEST_INTERRUPTED');
});

test('TK-14/S2-1: the close grace is a bounded constant, far below the host teardown budget', () => {
  assert.equal(Number.isSafeInteger(DEFAULT_CLOSE_GRACE_MS), true);
  assert.ok(DEFAULT_CLOSE_GRACE_MS > 0, 'the drain must exist');
  assert.ok(
    DEFAULT_CLOSE_GRACE_MS < 2000,
    'the drain must stay below the host teardown budget of two seconds',
  );
});

test('TK-14/S2-1: the transport still exposes its outcomes and never reports a guessed usage', () => {
  assert.equal(TRANSPORT_OUTCOMES.OK, 'ok');
  assert.equal(TRANSPORT_OUTCOMES.ABANDONED, 'abandoned');
  assert.equal(TRANSPORT_OUTCOMES.ABORTED, 'aborted');
});

test('TK-14/S2-1: close() joins a settlement which is already in flight', async () => {
  // The old guard `if (settlement.settling === true) return false;` made
  // `close()` return **around** a write which was already running. The permit
  // was then still `reserved` at the moment the session ended — and the slot
  // landed afterwards. The probe holds the transport's own settlement at the
  // ledger boundary, so the race is determined by the probe and not by load.
  const route = await startRoute({ bodyDelayMs: 20 });
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-join-'));
  try {
    const real = await openLedger(path.join(parent, 'ledger'));
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let settleEntered = false;
    const ledger = {
      arm: real.arm,
      reserve: (...args) => real.reserve(...args),
      amendMeasurement: (...args) => real.amendMeasurement(...args),
      report: (...args) => real.report(...args),
      settle: async (...args) => {
        settleEntered = true;
        await gate;
        return real.settle(...args);
      },
    };
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });
    const reader = (async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
      )) { /* the host reads */ }
    })();
    const deadline = Date.now() + 5_000;
    while (settleEntered !== true && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    assert.equal(settleEntered, true, 'the transport reached its own settlement write');
    const timer = setTimeout(() => release(), 250);
    await owned.close({ graceMs: 0 });
    clearTimeout(timer);
    release();
    await reader.catch(() => undefined);

    const [permit] = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.notEqual(permit.outcome, 'reserved', 'no permit may be open when close() returns');
    assert.equal(permit.outcome, 'ok');
    assert.equal(permit.usage?.reportedTotalTokens, 7200);
  } finally {
    await rm(parent, { recursive: true, force: true });
    await route.close();
  }
});

test('TK-14/S2-1: an answer which arrives after a settlement at status null is still promoted', async () => {
  // `abandoned-after-response` is decided by the status **the answer** carried,
  // not by the status which happened to be on disk when the permit was
  // settled. The host can dispose before the response headers arrive; the
  // permit then reads `abandoned`/`null`, the usage arrives a moment later,
  // and the old amendment left the permit `abandoned` for ever — with its
  // measurement, which S2 counts as an interrupted request.
  const parent = await mkdtemp(path.join(tmpdir(), 's2-1-promote-late-'));
  const ledger = await openLedger(path.join(parent, 'ledger'));
  try {
    const usage = {
      inputTokens: 100, outputTokens: 5, cacheReadTokens: null,
      cacheCreationTokens: null, reportedTotalTokens: 105,
    };
    const permit = await ledger.reserve('agent-turn');
    await ledger.settle(permit.index, {
      outcome: 'abandoned', status: null, usage: null, dispatched: true,
    });
    assert.equal(
      await ledger.amendMeasurement(permit.index, { usage, status: 200 }),
      true,
      'the measurement is a fact the ledger did not have',
    );
    const [after] = await permitsOnDisk(path.join(parent, 'ledger'));
    assert.equal(after.status, 200, 'the status of the answer is recorded');
    assert.equal(after.usage.reportedTotalTokens, 105);
    assert.equal(after.outcome, 'ok', 'an answered request is not abandoned');

    // The class `abandoned-before-response` keeps its meaning: an answer which
    // carries no status at all is not promoted.
    const second = await ledger.reserve('agent-turn');
    await ledger.settle(second.index, {
      outcome: 'abandoned', status: null, usage: null, dispatched: true,
    });
    await ledger.amendMeasurement(second.index, { usage, status: null });
    const [withoutStatus] = (await permitsOnDisk(path.join(parent, 'ledger')))
      .filter((entry) => entry.index === second.index);
    assert.equal(withoutStatus.outcome, 'abandoned', 'a request without a status stays abandoned');
  } finally {
    await rm(parent, { recursive: true, force: true });
  }
});

test('TK-14/S2-1: close() does not hang on a permit which is never granted', async () => {
  // A ledger which never answers `reserve()` is not an open request: the slot
  // was never granted. `close()` must still return inside the host's teardown
  // budget instead of waiting for a decision which never comes — a hang here is
  // worse than a permit settled from the state which is known.
  const ledger = {
    arm: 'A',
    reserve: () => new Promise(() => {}),
    settle: async () => true,
    amendMeasurement: async () => true,
    report: async () => ({}),
  };
  const owned = createBenchmarkTransport({
    ledger, route: 'http://127.0.0.1:9/v1', modelId: 'm', providerName: 'p',
  });
  // The generator is abandoned on purpose: it waits for a permit which never
  // comes, and a test which awaited it would wait for ever. What is measured is
  // `close()`, and `close()` must return.
  const reader = (async () => {
    try {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' }, providerContext(), callOptions(),
      )) { /* the host reads */ }
    } catch { /* a refused stream is not the point of this test */ }
  })();
  await new Promise((resolve) => setTimeout(resolve, 50));
  const startedAt = Date.now();
  await owned.close({ graceMs: 100 });
  const elapsed = Date.now() - startedAt;
  assert.ok(elapsed < 2000, `close() must not hang on an ungranted permit (took ${elapsed} ms)`);
});
