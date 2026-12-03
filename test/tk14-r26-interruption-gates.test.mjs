#!/usr/bin/env node
/**
 * TK-14 / R26 — die **Request-Ebene** der Abbruch- und Budgetgates.
 *
 * ## Warum eine eigene Datei
 *
 * Der R25 hat die Wiederaufnahme auf der **Arm-Ebene** geprüft: ein
 * unterbrochener Arm wird nicht erneut gestartet. Das ist die richtige
 * Zusage, aber sie ist nicht die, die der Auftrag verlangt:
 *
 * > *Nachweisen, dass unterbrochene Requests nicht automatisch erneut an den
 * > Provider geschickt werden.*
 *
 * Das ist eine Zusage auf der **Request-Ebene**, und sie ist strenger:
 * ein Request, dessen Antwort **abgeschnitten** wurde, hat den Provider
 * **erreicht** — der Provider hat ihn **vielleicht** in Rechnung gestellt.
 * Ein Wiederholen dieses Requests wäre kein Messfehler, sondern eine
 * **doppelte Ausgabe**, die sich als Zufallsrauschen in der Wirkungsmessung
 * zeigt.
 *
 * ## Was der Test beobachtet
 *
 * Der Test zählt, welche Requests der **Mock** tatsächlich gesehen hat. Die
 * Zahl der **Zulassungen** und die Zahl der **Antworten** sind zwei
 * verschiedene Dinge, und nur die zweite davon darf das Budget verbrauchen.
 *
 * Die Zusage des Transports ist keine Ausnahme: ein verweigerter Request
 * liefert ein **Fehlerereignis** mit einem `errorCode`. Der Test prüft
 * deshalb das `errorCode` und nicht das Werfen — ein Transport, der bei
 * einer Verweigerung wirft, wäre eine andere, ungewöhnlichere Zusage.
 *
 * @module test/tk14-r26-interruption-gates
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createBenchmarkTransport } from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { EGRESS_CODES, PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';
import { startValidationMock } from '../scripts/tk14-r25-validation.mjs';

/**
 * The **synthetic usage** of a complete answer.
 *
 * @param {number} input the input tokens
 * @param {number} output the output tokens
 * @returns {object} the usage
 */
function usage(input, output) {
  return {
    input_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
    prompt_tokens_details: { cached_tokens: 0 },
  };
}

/**
 * Creates the transport of one scenario.
 *
 * The caller keeps **one** transport for the whole scenario, because that
 * is how the runner uses it. A transport per request would not change the
 * ledger's behaviour, but it would hide which layer refuses.
 *
 * @param {object} ledger the ledger
 * @param {string} route the route
 * @returns {object} the transport
 */
function makeTransport(ledger, route) {
  return createBenchmarkTransport({
    ledger,
    route,
    modelId: 'synthetic',
    providerName: 'r26-validation',
    apiKey: 'r26-validation',
    allowedRoutes: [route],
    wireModelId: 'synthetic',
  });
}

/**
 * Runs one request against the mock and reports what happened.
 *
 * @param {object} transport the transport
 * @returns {Promise<object>} the outcome
 */
async function sendOnce(transport) {
  let done = false;
  let errorCode = null;
  let usage = null;
  const stream = transport.transport(
    { id: 'synthetic', api: 'mco-r15-benchmark' },
    {
      systemPrompt: 'the synthetic provider of the offline validation',
      messages: [{ role: 'user', content: 'hello' }],
      tools: [{ name: 'bash', description: 'synthetic tool', parameters: { type: 'object', properties: {} } }],
    },
    {},
  );
  for await (const event of stream) {
    if (event.type === 'done') {
      done = true;
      if (event.message?.usage) usage = event.message.usage;
    }
    if (event.type === 'error') errorCode = event.error?.errorCode ?? null;
  }
  return { done, errorCode, usage };
}

test('TK-14-R26 R1: an interrupted request is booked as unknown and never guessed', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-req-'));
  const mock = await startValidationMock([
    { kind: 'abort' },
    { kind: 'complete', usage: usage(100, 10) },
  ]);
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 10,
      e3Approval: 'r26-offline',
      humanE3Approved: true,
      label: 'mco-r26-interruption',
      arm: 'A',
      armLimits: { A: 10 },
      experimentId: 'r26-offline',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true);
    const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const transport = makeTransport(ledger, route);

    // The **first** request is cut off in the middle of the answer.
    const first = await sendOnce(transport);
    assert.equal(first.done, false, 'the interrupted request must not complete');
    // The mock has seen exactly **one** request.
    assert.equal(mock.served.length, 1);
    assert.equal(mock.served[0].kind, 'abort');

    // The **state** of the request: the usage is **unknown**, and it stays
    // unknown — it never becomes a zero and it never becomes an estimate.
    const report = await ledger.report();
    const attempt = report.attempts?.find((entry) => entry.outcome !== 'ok');
    assert.ok(attempt, 'the interrupted request must be booked');
    assert.equal(attempt.usage, null);
    assert.equal(attempt.status, null);
    assert.equal(attempt.dispatched, true);
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 R2: the arm limit refuses the surplus before the socket', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-req-'));
  const mock = await startValidationMock([
    { kind: 'complete', usage: usage(100, 10) },
    { kind: 'complete', usage: usage(100, 10) },
    { kind: 'complete', usage: usage(100, 10) },
  ]);
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 10,
      e3Approval: 'r26-offline',
      humanE3Approved: true,
      label: 'mco-r26-limit',
      arm: 'A',
      armLimits: { A: 2 },
      experimentId: 'r26-offline',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true);
    const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const transport = makeTransport(ledger, route);

    const first = await sendOnce(transport);
    const second = await sendOnce(transport);
    assert.equal(first.done, true);
    assert.equal(second.done, true);
    assert.equal(mock.served.length, 2);

    // The **third** request exceeds the arm limit: it is refused **before**
    // the socket, so the mock must not see it.
    const third = await sendOnce(transport);
    assert.equal(third.errorCode, EGRESS_CODES.ARM_LIMIT_REACHED);
    assert.equal(mock.served.length, 2, 'the surplus must not reach the provider');
    const report = await ledger.report();
    assert.ok(report.blocked >= 1, 'the surplus must be booked as blocked');
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 R3: the accounting separates the confirmed from the unknown', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-req-'));
  const mock = await startValidationMock([
    { kind: 'complete', usage: usage(1000, 100) },
    { kind: 'abort' },
    { kind: 'complete', usage: usage(3000, 300) },
  ]);
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 10,
      e3Approval: 'r26-offline',
      humanE3Approved: true,
      label: 'mco-r26-accounting',
      arm: 'A',
      armLimits: { A: 10 },
      experimentId: 'r26-offline',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true);
    const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const transport = makeTransport(ledger, route);

    await sendOnce(transport);
    await sendOnce(transport);
    await sendOnce(transport);

    const report = await ledger.report();
    const confirmed = report.attempts.filter((entry) => entry.outcome === 'ok');
    const unknown = report.attempts.filter((entry) => entry.outcome !== 'ok');
    assert.equal(confirmed.length, 2);
    assert.equal(unknown.length, 1);
    // The confirmed requests carry a usage; the unknown one does not.
    assert.ok(confirmed.every((entry) => entry.usage !== null && entry.usage !== undefined));
    assert.equal(unknown[0].usage, null);
    // The **total** of the confirmed requests is exact.
    const total = confirmed.reduce((sum, entry) => sum + entry.usage.reportedTotalTokens, 0);
    assert.equal(total, 1100 + 3300);
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 R4: a second ledger instance may not buy a second budget', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-req-'));
  const mock = await startValidationMock([
    { kind: 'complete', usage: usage(100, 10) },
    { kind: 'complete', usage: usage(100, 10) },
  ]);
  try {
    const options = {
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 10,
      e3Approval: 'r26-offline',
      humanE3Approved: true,
      label: 'mco-r26-single-budget',
      arm: 'A',
      armLimits: { A: 10 },
      experimentId: 'r26-offline',
    };
    const first = new PersistentEgressBudget(options);
    assert.equal((await first.open()).ok, true);
    const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const transport = makeTransport(first, route);
    await sendOnce(transport);
    assert.equal(mock.served.length, 1);

    // A **second** instance on the same ledger path must not grant a
    // second budget for the same experiment.
    const second = new PersistentEgressBudget({ ...options, arm: 'B', armLimits: { B: 10 } });
    const opened = await second.open();
    assert.equal(opened.ok, false, 'a second instance must not reopen the same ledger');
    assert.equal(mock.served.length, 1);
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R26 R5: the experiment limit refuses the surplus before the socket', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r26-req-'));
  const mock = await startValidationMock([
    { kind: 'complete', usage: usage(100, 10) },
    { kind: 'complete', usage: usage(100, 10) },
    { kind: 'complete', usage: usage(100, 10) },
  ]);
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'ledger'),
      maxRequests: 2,
      e3Approval: 'r26-offline',
      humanE3Approved: true,
      label: 'mco-r26-experiment-limit',
      arm: 'A',
      armLimits: { A: 10 },
      experimentId: 'r26-offline',
    });
    const opened = await ledger.open();
    assert.equal(opened.ok, true);
    const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const transport = makeTransport(ledger, route);

    assert.equal((await sendOnce(transport)).done, true);
    assert.equal((await sendOnce(transport)).done, true);
    const third = await sendOnce(transport);
    assert.equal(third.errorCode, EGRESS_CODES.LIMIT_REACHED);
    assert.equal(mock.served.length, 2, 'the surplus must not reach the provider');
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
});
