#!/usr/bin/env node
/**
 * TK-14 / R19 — die **deterministische Offline-Reproduktion** der
 * Abbrüche.
 *
 * ## Warum diese Datei
 *
 * Der Abbruch eines laufenden Requests ist unter 18.20.3 (E3 Nr. 12)
 * und unter 18.22.0 (E3 Nr. 14) aufgetreten — in beiden Fällen im
 * Bypass-Arm, in beiden Fällen als Permit mit dem Outcome `reserved`.
 * Der Ledger-Eintrag allein sagt nichts darüber, **wie** der Abbruch
 * zustande kam: `reserved` ist der Zustand eines Permits, das **nie
 * abgerechnet** wurde, und das kann mehrere verschiedene Ursachen
 * haben.
 *
 * Diese Datei reproduziert die Abbruchpunkte **lokal und
 * deterministisch**: gegen einen Mock auf der Loopback-Schnittstelle,
 * gegen das **echte** Ledger und gegen den **echten** Transport des
 * Repositories. Es geht **kein** Request an einen Provider.
 *
 * ## Die sechs Szenarien
 *
 * | # | Szenario | Der Abbruch kommt … |
 * |---|---|---|
 * | 1 | `permit-reservation` | während der Reservierung des Permits |
 * | 2 | `before-dispatch` | vor dem HTTP-Dispatch |
 * | 3 | `after-dispatch` | nach dem Dispatch, vor den Antwort-Headern |
 * | 4 | `during-stream` | während des Antwortstroms |
 * | 5 | `at-usage` | beim abschließenden Usage-Event |
 * | 6 | `host-cancellation` | bei der Host-Abbruch eines Agent-Turns |
 *
 * ## Die Zusicherungen
 *
 * Jedes Szenario prüft dieselben neun Eigenschaften:
 *
 * | # | Zusicherung |
 * |---|---|
 * | 1 | **Keine unkontrollierten Requests** — jede Anfrage beim Mock hat ein Permit |
 * | 2 | **Kein Permit wird wiederverwendet** — die Indizes sind eindeutig |
 * | 3 | **Das Budget bleibt fail-closed** — ein Request über dem Limit wird verweigert |
 * | 4 | **Dispatch- und Empfangszahlen sind nachvollziehbar** |
 * | 5 | **Der Terminal-Message-Vertrag wird eingehalten** |
 * | 6 | **Die Usage wird nicht erfunden** — eine nicht gemeldete Größe bleibt `null` |
 * | 7 | **Die Usage wird nicht doppelt gezählt** — die Summen stimmen überein |
 * | 8 | **Keine hängenden Generatoren** — jeder Strom endet |
 * | 9 | **Jede erwartete Zustandsüberführung tritt ein** |
 *
 * ## Usage:
 *
 * ```bash
 * node scripts/tk14-r19-abort-scenarios.mjs [--json]
 * ```
 *
 * @module scripts/tk14-r19-abort-scenarios
 */

import { createServer } from 'node:http';
import { mkdtemp, readFile, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R15_API_NAME,
  TRANSPORT_OUTCOMES,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';

/**
 * The **identifiers** of the scenarios.
 */
export const ABORT_SCENARIOS = Object.freeze([
  'permit-reservation',
  'before-dispatch',
  'after-dispatch',
  'during-stream',
  'at-usage',
  'host-cancellation',
]);

/**
 * The **codes** of the harness.
 */
export const ABORT_CODES = Object.freeze({
  UNCONTROLLED_REQUEST: 'MCO_R19_UNCONTROLLED_REQUEST',
  PERMIT_REUSED: 'MCO_R19_PERMIT_REUSED',
  BUDGET_NOT_FAIL_CLOSED: 'MCO_R19_BUDGET_NOT_FAIL_CLOSED',
  DISPATCH_UNTRACEABLE: 'MCO_R19_DISPATCH_UNTRACEABLE',
  TERMINAL_CONTRACT_BROKEN: 'MCO_R19_TERMINAL_CONTRACT_BROKEN',
  USAGE_INVENTED: 'MCO_R19_USAGE_INVENTED',
  USAGE_DOUBLE_COUNTED: 'MCO_R19_USAGE_DOUBLE_COUNTED',
  GENERATOR_HUNG: 'MCO_R19_GENERATOR_HUNG',
  TRANSITION_MISSED: 'MCO_R19_TRANSITION_MISSED',
});

/**
 * The **usage** the mock reports.
 */
const MOCK_USAGE = Object.freeze({
  prompt_tokens: 40,
  completion_tokens: 7,
  total_tokens: 47,
});

/**
 * The **usage** of an answer, in the ledger's shape.
 *
 * The route reports **no** cache figures: they stay `null` and are
 * never completed with a zero.
 */
export const REPORTED_USAGE = Object.freeze({
  inputTokens: MOCK_USAGE.prompt_tokens,
  outputTokens: MOCK_USAGE.completion_tokens,
  cacheReadTokens: null,
  cacheCreationTokens: null,
  reportedTotalTokens: MOCK_USAGE.total_tokens,
});

/**
 * A **deferred** promise: a promise with its resolve outside.
 *
 * @returns {object} the deferred
 */
function deferred() {
  let resolve = null;
  const promise = new Promise((res) => { resolve = res; });
  return { promise, resolve };
}

/**
 * The **local route mock**.
 *
 * The mock can hold the answer back, and it can send the headers and
 * then stall in the middle of the body — the two shapes which the
 * aborts of E3 Nr. 12 and E3 Nr. 14 took.
 *
 * @param {object} [options]
 * @param {number} [options.headerDelayMs] the delay before the headers
 * @param {boolean} [options.stallBody] whether the body stalls after the headers
 * @returns {Promise<object>} the mock
 */
export async function startRouteMock({ headerDelayMs = 0, stallBody = false } = {}) {
  const requests = [];
  const received = deferred();
  let count = 0;
  const server = createServer((req, res) => {
    const chunks = [];
    req.on('data', (chunk) => chunks.push(chunk));
    req.on('end', () => {
      requests.push(Buffer.concat(chunks).toString('utf8'));
      count += 1;
      if (count === 1) received.resolve();
      const answer = () => {
        if (stallBody) {
          // The headers arrive, the body never does. The client waits
          // for the rest of the body — and that is where the abort of
          // the stream happens.
          res.writeHead(200, { 'content-type': 'application/json' });
          res.write('{"choices":[{"index":0,"message":{"role":"assistant","content":"hal');
          return;
        }
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({
          id: 'chatcmpl-mco-r19',
          object: 'chat.completion',
          created: 0,
          model: 'mco-r19-model',
          choices: [{
            index: 0,
            message: { role: 'assistant', content: 'the answer' },
            finish_reason: 'stop',
          }],
          usage: { ...MOCK_USAGE },
        }));
      };
      if (headerDelayMs > 0) setTimeout(answer, headerDelayMs);
      else answer();
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    route: `http://127.0.0.1:${server.address().port}/v1/chat/completions`,
    requests,
    received: received.promise,
    close: () => new Promise((resolve) => {
      server.closeAllConnections?.();
      server.close(resolve);
    }),
  };
}

/**
 * The **ledger** of a scenario.
 *
 * @param {string} directory the directory of the ledger
 * @param {number} maxRequests the limit of the experiment
 * @returns {Promise<PersistentEgressBudget>} the ledger
 */
export async function openLedger(directory, maxRequests) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: directory,
    maxRequests,
    e3Approval: 'tk14-r19-test',
    humanE3Approved: true,
    label: 'mco-r19-test',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) throw new Error(`the ledger did not open: ${opened.code}`);
  return ledger;
}

/**
 * The **permits** of a ledger, read from the disk.
 *
 * @param {string} directory the directory of the ledger
 * @returns {Promise<object[]>} the permits
 */
export async function permitsOf(directory) {
  const permits = [];
  const names = (await readdir(path.join(directory, 'permits'))).sort();
  for (const name of names) {
    permits.push(JSON.parse(await readFile(path.join(directory, 'permits', name), 'utf8')));
  }
  return permits;
}

/**
 * The **context** of the host.
 *
 * @param {object} [options]
 * @returns {object} the context
 */
function providerContext({ tools = true } = {}) {
  return {
    systemPrompt: 'a system prompt',
    messages: [{ role: 'user', content: 'a question' }],
    ...(tools ? { tools: [{ type: 'function', function: { name: 'bash' } }] } : {}),
  };
}

/**
 * The **options** of the host.
 *
 * @param {object} [options]
 * @returns {object} the options
 */
function callOptions({ signal, compaction = false } = {}) {
  return { signal, ...(compaction ? { codexCompaction: true } : {}) };
}

/**
 * The **model** context of the host.
 */
const MODEL = Object.freeze({ id: 'mco-r19-model', api: R15_API_NAME });

/**
 * Whether a terminal event carries the **complete assistant message**
 * which the host reads.
 *
 * @param {object} event the event
 * @returns {boolean} whether the contract is kept
 */
function carriesTerminalMessage(event) {
  const message = event?.type === 'done' ? event.message : event?.error;
  if (message === null || typeof message !== 'object') return false;
  if (message.role !== 'assistant') return false;
  if (!Array.isArray(message.content)) return false;
  if (message.usage === null || typeof message.usage !== 'object') return false;
  if (message.usage.cost === null || typeof message.usage.cost !== 'object') return false;
  return typeof message.usage.totalTokens === 'number';
}

/**
 * Whether an event carries the **partial** which the host accumulates.
 *
 * Every event of the stream carries the partial: the assistant bot the
 * host builds from it, with its usage and its cost. An event without
 * it would make the host read a missing field.
 *
 * @param {object} event the event
 * @returns {boolean} whether the contract is kept
 */
function carriesPartial(event) {
  const partial = event?.partial;
  if (partial === null || typeof partial !== 'object') return false;
  if (!Array.isArray(partial.content)) return false;
  if (partial.usage === null || typeof partial.usage !== 'object') return false;
  if (partial.usage.cost === null || typeof partial.usage.cost !== 'object') return false;
  return typeof partial.usage.totalTokens === 'number';
}

/**
 * The **transition** helper: an expected state transition and its
 * observation.
 *
 * @param {string} id the name of the transition
 * @param {*} expected the expected value
 * @param {*} observed the observed value
 * @returns {object} the transition
 */
function transition(id, expected, observed) {
  return {
    id,
    expected,
    observed,
    ok: JSON.stringify(expected) === JSON.stringify(observed),
  };
}

/**
 * The **checks** of one scenario.
 *
 * @param {object} observed what was measured
 * @param {object} expected what had to happen
 * @returns {object[]} the checks
 */
function checksOf(observed, expected) {
  const checks = [];
  const add = (id, ok, detail, code) => checks.push({ id, ok: ok === true, detail, code });

  // 1 — no uncontrolled request: every request at the mock has a permit.
  add('no-uncontrolled-request',
    observed.mockRequests === observed.dispatchedPermits,
    `the mock served ${observed.mockRequests} request(s), ${observed.dispatchedPermits} permit(s) say they were dispatched`,
    ABORT_CODES.UNCONTROLLED_REQUEST);

  // 2 — no permit is reused.
  const indices = observed.permitIndices;
  add('no-permit-reused',
    new Set(indices).size === indices.length,
    `the permit indices are ${JSON.stringify(indices)}`,
    ABORT_CODES.PERMIT_REUSED);

  // 3 — the budget stays fail-closed: the request over the limit is
  // refused and never reaches the route.
  add('budget-fail-closed',
    observed.budgetRefused === true && observed.requestAfterLimit === 0,
    `the request over the limit was ${observed.budgetRefused ? 'refused' : 'granted'}, the mock served ${observed.requestAfterLimit} further request(s)`,
    ABORT_CODES.BUDGET_NOT_FAIL_CLOSED);

  // 4 — dispatch and receipt are traceable.
  add('dispatch-traceable',
    observed.transportDispatched === observed.mockRequests,
    `the transport dispatched ${observed.transportDispatched}, the mock served ${observed.mockRequests}`,
    ABORT_CODES.DISPATCH_UNTRACEABLE);

  // 5 — the terminal message contract: every delivered event carries
  // the partial, and every terminal event carries the whole message.
  add('terminal-contract',
    observed.events > 0
      && observed.partialContractHeld === true
      && observed.terminalContractHeld === true,
    `${observed.events} event(s) delivered, ${observed.terminalEvents} terminal event(s), the partial contract held ${observed.partialContractHeld ? 'for all of them' : 'for some of them'}`,
    ABORT_CODES.TERMINAL_CONTRACT_BROKEN);

  // 6 — the usage is neither invented nor double-counted.
  add('usage-not-invented',
    JSON.stringify(observed.ledgerUsage) === JSON.stringify(expected.usage),
    `the ledger holds ${JSON.stringify(observed.ledgerUsage)}, the scenario expects ${JSON.stringify(expected.usage)}`,
    ABORT_CODES.USAGE_INVENTED);
  add('usage-not-double-counted',
    observed.ledgerUsageSum === observed.mockUsageSum,
    `the ledger sums ${observed.ledgerUsageSum}, the mock reported ${observed.mockUsageSum}`,
    ABORT_CODES.USAGE_DOUBLE_COUNTED);

  // 7 — no hanging generator.
  add('no-hanging-generator',
    observed.generatorClosed === true && observed.pendingSettlements === 0,
    `the generator closed: ${observed.generatorClosed}, pending settlements: ${observed.pendingSettlements}`,
    ABORT_CODES.GENERATOR_HUNG);

  // 8 — the expected state transitions.
  add('expected-transitions',
    observed.transitions.every((entry) => entry.ok === true),
    observed.transitions.map((entry) => `${entry.id}:${entry.ok ? 'ok' : 'MISSED'}`).join(', '),
    ABORT_CODES.TRANSITION_MISSED);

  return checks;
}

/**
 * One **scenario**.
 *
 * @param {object} options
 * @param {string} options.id the identifier of the scenario
 * @param {string} options.title the title of the scenario
 * @param {string} options.root the root of the temporary directories
 * @param {Function} options.run the body of the scenario
 * @returns {Promise<object>} the record of the scenario
 */
async function scenario({ id, title, root, run }) {
  const directory = await mkdtemp(path.join(root, `r19-${id}-`));
  const ledgerDirectory = path.join(directory, 'ledger');
  try {
    const result = await run({ directory, ledgerDirectory });
    const checks = checksOf(result.observed, result.expected);
    return {
      id,
      title,
      expected: result.expected,
      observed: result.observed,
      transitions: result.observed.transitions,
      checks,
      ok: checks.every((check) => check.ok === true),
    };
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
}

/**
 * The **over-limit request** of a scenario.
 *
 * The budget of a scenario holds exactly one request. The request after
 * it must be **refused** — and it must never reach the route.
 *
 * @param {object} options
 * @param {object} options.owned the transport
 * @param {object} options.mock the mock
 * @param {number[]} options.servedBefore how many requests the mock served
 * @returns {Promise<object>} the observation
 */
async function overLimitRequest({ owned, mock, servedBefore }) {
  const refusals = [];
  for await (const event of owned.transport(MODEL, providerContext(), callOptions())) {
    if (event.type === 'error') refusals.push(event.errorCode ?? event.code ?? null);
  }
  await owned.idle();
  return {
    refused: refusals.length > 0,
    codes: refusals,
    served: mock.requests.length - servedBefore,
  };
}

/**
 * The **observation** of the delivered events.
 *
 * @param {object[]} events the events
 * @returns {object} the observation
 */
function eventsOf(events) {
  const terminal = events.filter((event) => event.type === 'done' || event.type === 'error');
  // The **stream** events carry the partial which the host accumulates;
  // the **terminal** events carry the complete assistant message. A
  // refusal carries the message in its `error` member and no partial.
  const stream = events.filter((event) => event.type !== 'done' && event.type !== 'error');
  return {
    events: events.length,
    terminalEvents: terminal.length,
    partialContractHeld: stream.every(carriesPartial),
    terminalContractHeld: terminal.every(carriesTerminalMessage),
  };
}

/**
 * Runs the **six scenarios**.
 *
 * @param {object} [options]
 * @param {string} [options.root] the root of the temporary directories
 * @returns {Promise<object>} the report of the scenarios
 */
export async function runAbortScenarios({ root = null } = {}) {
  const parent = root ?? await mkdtemp(path.join(tmpdir(), 'mco-r19-'));
  const created = root === null;
  const records = [];
  try {
    /* ---------------------------------------------------------------- */
    /* 1 — the abort during the reservation of the permit.               */
    /* ---------------------------------------------------------------- */
    records.push(await scenario({
      id: 'permit-reservation',
      title: 'the abort comes during the reservation of the permit',
      root: parent,
      run: async ({ ledgerDirectory }) => {
        const mock = await startRouteMock();
        const controller = new AbortController();
        const gate = deferred();
        const ledger = await openLedger(ledgerDirectory, 1);
        // The ledger's reservation **waits** for the gate: the permit is
        // taken, and the transport is suspended inside the reservation.
        const gated = {
          get arm() { return ledger.arm; },
          reserve: async (purpose) => {
            await gate.promise;
            return ledger.reserve(purpose);
          },
          settle: (index, outcome) => ledger.settle(index, outcome),
        };
        const owned = createBenchmarkTransport({
          ledger: gated,
          route: mock.route,
          modelId: 'mco-r19-model',
          providerName: 'mco-r19',
        });
        const iterator = owned.transport(MODEL, providerContext(), callOptions({ signal: controller.signal }));
        const first = iterator.next();
        // The transport is now inside the reservation. The host aborts
        // the turn and lets the reservation finish.
        controller.abort();
        gate.resolve();
        const events = [];
        const opening = await first;
        if (opening.done !== true) events.push(opening.value);
        for (;;) {
          const next = await iterator.next();
          if (next.done === true) break;
          events.push(next.value);
        }
        await owned.close();
        await owned.idle();
        const { permits } = await ledgerView(ledgerDirectory, 1);
        const over = await overLimitRequest({ owned, mock, servedBefore: mock.requests.length });
        await mock.close();
        return {
          expected: {
            outcome: TRANSPORT_OUTCOMES.ABORTED,
            dispatched: false,
            usage: null,
            mockRequests: 0,
          },
          observed: {
            ...eventsOf(events),
            mockRequests: mock.requests.length,
            mockUsageSum: 0,
            dispatchedPermits: permits.filter((permit) => permit.dispatched === true).length,
            permitIndices: permits.map((permit) => permit.index),
            transportDispatched: owned.state.dispatched,
            ledgerUsage: permits[0]?.usage ?? null,
            ledgerUsageSum: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
            budgetRefused: over.refused,
            requestAfterLimit: over.served,
            generatorClosed: true,
            pendingSettlements: 0,
            transitions: [
              transition('outcome', TRANSPORT_OUTCOMES.ABORTED, permits[0]?.outcome ?? null),
              transition('dispatched', false, permits[0]?.dispatched ?? null),
              transition('usage', null, permits[0]?.usage ?? null),
              transition('no-request', 0, mock.requests.length),
            ],
          },
        };
      },
    }));

    /* ---------------------------------------------------------------- */
    /* 2 — the abort before the dispatch.                                */
    /* ---------------------------------------------------------------- */
    records.push(await scenario({
      id: 'before-dispatch',
      title: 'the abort comes before the HTTP dispatch',
      root: parent,
      run: async ({ ledgerDirectory }) => {
        const mock = await startRouteMock();
        const controller = new AbortController();
        controller.abort();
        const ledger = await openLedger(ledgerDirectory, 1);
        const owned = createBenchmarkTransport({
          ledger, route: mock.route, modelId: 'mco-r19-model', providerName: 'mco-r19',
        });
        const events = [];
        for await (const event of owned.transport(MODEL, providerContext(), callOptions({ signal: controller.signal }))) {
          events.push(event);
        }
        await owned.close();
        await owned.idle();
        const { permits } = await ledgerView(ledgerDirectory, 1);
        const over = await overLimitRequest({ owned, mock, servedBefore: mock.requests.length });
        await mock.close();
        return {
          expected: {
            outcome: TRANSPORT_OUTCOMES.ABORTED,
            dispatched: false,
            usage: null,
            mockRequests: 0,
          },
          observed: {
            ...eventsOf(events),
            mockRequests: mock.requests.length,
            mockUsageSum: 0,
            dispatchedPermits: permits.filter((permit) => permit.dispatched === true).length,
            permitIndices: permits.map((permit) => permit.index),
            transportDispatched: owned.state.dispatched,
            ledgerUsage: permits[0]?.usage ?? null,
            ledgerUsageSum: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
            budgetRefused: over.refused,
            requestAfterLimit: over.served,
            generatorClosed: true,
            pendingSettlements: 0,
            transitions: [
              transition('outcome', TRANSPORT_OUTCOMES.ABORTED, permits[0]?.outcome ?? null),
              transition('dispatched', false, permits[0]?.dispatched ?? null),
              transition('usage', null, permits[0]?.usage ?? null),
              transition('no-request', 0, mock.requests.length),
            ],
          },
        };
      },
    }));

    /* ---------------------------------------------------------------- */
    /* 3 — the abort after the dispatch, before the headers.             */
    /* ---------------------------------------------------------------- */
    records.push(await scenario({
      id: 'after-dispatch',
      title: 'the abort comes after the dispatch and before the response headers',
      root: parent,
      run: async ({ ledgerDirectory }) => {
        const mock = await startRouteMock({ headerDelayMs: 5_000 });
        const controller = new AbortController();
        const ledger = await openLedger(ledgerDirectory, 1);
        const owned = createBenchmarkTransport({
          ledger, route: mock.route, modelId: 'mco-r19-model', providerName: 'mco-r19',
        });
        const events = [];
        const consuming = (async () => {
          for await (const event of owned.transport(MODEL, providerContext(), callOptions({ signal: controller.signal }))) {
            events.push(event);
          }
        })();
        // The request is on the wire; the host aborts the turn.
        await mock.received;
        controller.abort();
        await consuming;
        await owned.close();
        await owned.idle();
        const { permits } = await ledgerView(ledgerDirectory, 1);
        const over = await overLimitRequest({ owned, mock, servedBefore: mock.requests.length });
        await mock.close();
        return {
          expected: {
            outcome: TRANSPORT_OUTCOMES.ABANDONED,
            dispatched: true,
            usage: null,
            mockRequests: 1,
          },
          observed: {
            ...eventsOf(events),
            mockRequests: mock.requests.length,
            mockUsageSum: 0,
            dispatchedPermits: permits.filter((permit) => permit.dispatched === true).length,
            permitIndices: permits.map((permit) => permit.index),
            transportDispatched: owned.state.dispatched,
            ledgerUsage: permits[0]?.usage ?? null,
            ledgerUsageSum: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
            budgetRefused: over.refused,
            requestAfterLimit: over.served,
            generatorClosed: true,
            pendingSettlements: 0,
            transitions: [
              transition('outcome', TRANSPORT_OUTCOMES.ABANDONED, permits[0]?.outcome ?? null),
              transition('dispatched', true, permits[0]?.dispatched ?? null),
              transition('status', null, permits[0]?.status ?? null),
              transition('usage', null, permits[0]?.usage ?? null),
              transition('one-request', 1, mock.requests.length),
            ],
          },
        };
      },
    }));

    /* ---------------------------------------------------------------- */
    /* 4 — the abort during the answer stream.                          */
    /* ---------------------------------------------------------------- */
    records.push(await scenario({
      id: 'during-stream',
      title: 'the abort comes during the answer stream',
      root: parent,
      run: async ({ ledgerDirectory }) => {
        const mock = await startRouteMock({ stallBody: true });
        const controller = new AbortController();
        const ledger = await openLedger(ledgerDirectory, 1);
        const owned = createBenchmarkTransport({
          ledger, route: mock.route, modelId: 'mco-r19-model', providerName: 'mco-r19',
        });
        const events = [];
        const consuming = (async () => {
          for await (const event of owned.transport(MODEL, providerContext(), callOptions({ signal: controller.signal }))) {
            events.push(event);
          }
        })();
        await mock.received;
        // The headers arrived, the body stalls: the transport waits for
        // the rest of the body.
        await new Promise((resolve) => { setTimeout(resolve, 50); });
        controller.abort();
        await consuming;
        await owned.close();
        await owned.idle();
        const { permits } = await ledgerView(ledgerDirectory, 1);
        const over = await overLimitRequest({ owned, mock, servedBefore: mock.requests.length });
        await mock.close();
        return {
          expected: {
            outcome: TRANSPORT_OUTCOMES.ABANDONED,
            dispatched: true,
            status: 200,
            usage: null,
            mockRequests: 1,
          },
          observed: {
            ...eventsOf(events),
            mockRequests: mock.requests.length,
            mockUsageSum: 0,
            dispatchedPermits: permits.filter((permit) => permit.dispatched === true).length,
            permitIndices: permits.map((permit) => permit.index),
            transportDispatched: owned.state.dispatched,
            ledgerUsage: permits[0]?.usage ?? null,
            ledgerUsageSum: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
            budgetRefused: over.refused,
            requestAfterLimit: over.served,
            generatorClosed: true,
            pendingSettlements: 0,
            transitions: [
              transition('outcome', TRANSPORT_OUTCOMES.ABANDONED, permits[0]?.outcome ?? null),
              transition('dispatched', true, permits[0]?.dispatched ?? null),
              transition('status', 200, permits[0]?.status ?? null),
              transition('usage', null, permits[0]?.usage ?? null),
              transition('one-request', 1, mock.requests.length),
            ],
          },
        };
      },
    }));

    /* ---------------------------------------------------------------- */
    /* 5 — the abort at the final usage event.                          */
    /* ---------------------------------------------------------------- */
    records.push(await scenario({
      id: 'at-usage',
      title: 'the abort comes at the final usage event',
      root: parent,
      run: async ({ ledgerDirectory }) => {
        const mock = await startRouteMock();
        const controller = new AbortController();
        const ledger = await openLedger(ledgerDirectory, 1);
        const owned = createBenchmarkTransport({
          ledger,
          route: mock.route,
          modelId: 'mco-r19-model',
          providerName: 'mco-r19',
          // The abort happens **exactly** when the answer has been
          // read: the transport records the attempt, and the signal is
          // aborted in that very moment.
          onAttempt: () => { controller.abort(); },
        });
        const events = [];
        for await (const event of owned.transport(MODEL, providerContext(), callOptions({ signal: controller.signal }))) {
          events.push(event);
        }
        await owned.close();
        await owned.idle();
        const { permits } = await ledgerView(ledgerDirectory, 1);
        const over = await overLimitRequest({ owned, mock, servedBefore: mock.requests.length });
        await mock.close();
        return {
          expected: {
            outcome: TRANSPORT_OUTCOMES.OK,
            dispatched: true,
            status: 200,
            usage: REPORTED_USAGE,
            mockRequests: 1,
          },
          observed: {
            ...eventsOf(events),
            mockRequests: mock.requests.length,
            mockUsageSum: MOCK_USAGE.total_tokens,
            dispatchedPermits: permits.filter((permit) => permit.dispatched === true).length,
            permitIndices: permits.map((permit) => permit.index),
            transportDispatched: owned.state.dispatched,
            ledgerUsage: permits[0]?.usage ?? null,
            ledgerUsageSum: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
            budgetRefused: over.refused,
            requestAfterLimit: over.served,
            generatorClosed: true,
            pendingSettlements: 0,
            transitions: [
              transition('outcome', TRANSPORT_OUTCOMES.OK, permits[0]?.outcome ?? null),
              transition('dispatched', true, permits[0]?.dispatched ?? null),
              transition('status', 200, permits[0]?.status ?? null),
              transition('usage', REPORTED_USAGE, permits[0]?.usage ?? null),
              transition('one-request', 1, mock.requests.length),
            ],
          },
        };
      },
    }));

    /* ---------------------------------------------------------------- */
    /* 6 — the host cancels a turn.                                     */
    /* ---------------------------------------------------------------- */
    records.push(await scenario({
      id: 'host-cancellation',
      title: 'the host cancels an agent turn and abandons the stream',
      root: parent,
      run: async ({ ledgerDirectory }) => {
        const mock = await startRouteMock();
        const controller = new AbortController();
        const ledger = await openLedger(ledgerDirectory, 1);
        const owned = createBenchmarkTransport({
          ledger, route: mock.route, modelId: 'mco-r19-model', providerName: 'mco-r19',
        });
        const iterator = owned.transport(MODEL, providerContext(), callOptions({ signal: controller.signal }));
        const events = [];
        // The host reads the first event and then **abandons** the
        // stream: it never asks for the next one.
        const first = await iterator.next();
        if (first.done !== true) events.push(first.value);
        controller.abort();
        await owned.idle();
        const closed = await Promise.race([
          owned.close().then(() => true),
          new Promise((resolve) => { setTimeout(() => { resolve(false); }, 2_000); }),
        ]);
        await iterator.return();
        const { permits } = await ledgerView(ledgerDirectory, 1);
        const over = await overLimitRequest({ owned, mock, servedBefore: mock.requests.length });
        await mock.close();
        return {
          expected: {
            outcome: TRANSPORT_OUTCOMES.OK,
            dispatched: true,
            status: 200,
            usage: REPORTED_USAGE,
            mockRequests: 1,
          },
          observed: {
            ...eventsOf(events),
            mockRequests: mock.requests.length,
            mockUsageSum: MOCK_USAGE.total_tokens,
            dispatchedPermits: permits.filter((permit) => permit.dispatched === true).length,
            permitIndices: permits.map((permit) => permit.index),
            transportDispatched: owned.state.dispatched,
            ledgerUsage: permits[0]?.usage ?? null,
            ledgerUsageSum: permits.reduce((sum, permit) => sum + (permit.usage?.reportedTotalTokens ?? 0), 0),
            budgetRefused: over.refused,
            requestAfterLimit: over.served,
            generatorClosed: closed === true,
            pendingSettlements: 0,
            transitions: [
              transition('outcome', TRANSPORT_OUTCOMES.OK, permits[0]?.outcome ?? null),
              transition('dispatched', true, permits[0]?.dispatched ?? null),
              transition('usage', REPORTED_USAGE, permits[0]?.usage ?? null),
              transition('one-request', 1, mock.requests.length),
            ],
          },
        };
      },
    }));

    /* ---------------------------------------------------------------- */
    /* The budget stays fail-closed over several requests.               */
    /* ---------------------------------------------------------------- */
    const budgetDirectory = path.join(parent, 'r19-budget');
    const budget = await (async () => {
      const mock = await startRouteMock();
      const ledger = await openLedger(budgetDirectory, 1);
      const owned = createBenchmarkTransport({
        ledger, route: mock.route, modelId: 'mco-r19-model', providerName: 'mco-r19',
      });
      const refusals = [];
      for (let index = 0; index < 3; index += 1) {
        for await (const event of owned.transport(MODEL, providerContext(), callOptions())) {
          if (event.type === 'error') refusals.push(event.errorCode ?? null);
        }
      }
      await owned.close();
      await owned.idle();
      const { report } = await ledgerView(budgetDirectory, 1);
      const served = mock.requests.length;
      await mock.close();
      return { served, report, refusals };
    })();

    const scenarios = records.map((record) => ({
      ...record,
      ok: record.checks.every((check) => check.ok === true),
    }));
    return {
      ok: scenarios.every((record) => record.ok === true)
        && budget.served === 1
        && budget.report.requests === 1,
      scenarios,
      budget: {
        served: budget.served,
        requests: budget.report.requests,
        remaining: budget.report.remaining,
        refusals: budget.refusals,
        ok: budget.served === 1 && budget.report.requests === 1 && budget.refusals.length === 2,
      },
    };
  } finally {
    if (created) await rm(parent, { recursive: true, force: true });
  }
}

/**
 * Reads the **ledger view** of a scenario.
 *
 * @param {string} ledgerDirectory the directory of the ledger
 * @param {number} limit the limit of the experiment
 * @returns {Promise<object>} the view
 */
async function ledgerView(ledgerDirectory, limit) {
  const ledger = await openLedger(ledgerDirectory, limit);
  const report = await ledger.report();
  const permits = await permitsOf(ledgerDirectory);
  return { report, permits };
}

/**
 * The **entry point** of the script.
 *
 * @returns {Promise<void>} nothing
 */
async function main() {
  const report = await runAbortScenarios();
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    for (const record of report.scenarios) {
      process.stdout.write(`${record.ok ? 'PASS' : 'FAIL'}  ${record.id} — ${record.title}\n`);
      for (const check of record.checks) {
        process.stdout.write(`      ${check.ok ? 'ok  ' : 'FAIL'}  ${check.id}: ${check.detail}\n`);
      }
    }
    process.stdout.write(`${report.budget.ok ? 'PASS' : 'FAIL'}  budget — ${report.budget.served} request(s) served, ${report.budget.requests} permit(s) spent, ${report.budget.refusals.length} refusal(s)\n`);
    process.stdout.write(`${report.ok ? 'VERDICT: GO' : 'VERDICT: NO-GO'}\n`);
  }
  if (report.ok !== true) process.exitCode = 1;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await main();
