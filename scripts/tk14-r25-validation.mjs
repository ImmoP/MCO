#!/usr/bin/env node
/**
 * TK-14 / R25 — die **offline Messvalidierung**.
 *
 * ## Wozu
 *
 * Das R25 darf **keinen** Provideraufruf ohne neue Freigabe machen. Die
 * Messumgebung muss trotzdem geprüft werden, bevor sie ein Budget
 * bekommt — und die Prüfung muss die **echten** Komponenten benutzen:
 *
 * | Komponente | geprüft |
 * |---|---|
 * | das **persistente Ledger** | die Permits, die Abrechnung, die Arm- und Experimentgrenzen |
 * | der **MCO-eigene Transport** | die Antwort, die Usage, der Abbruch, die Abrechnung des Permits |
 * | die **Verbrauchsbilanz** des R25 | die Trennung von provider-bestätigt und unbekannt |
 *
 * Der Server des Validierungslaufs ist ein **Loopback-Mock**: er antwortet
 * mit synthetischen, aber **vollständigen** Providerantworten — und er
 * bricht einen Teil der Requests **mitten in der Antwort** ab.
 *
 * ## Die vier Szenarien
 *
 * | # | Szenario | Erwartung |
 * |---|---|---|
 * | V1 | eine **vollständige** Antwort mit Usage | der Permit ist `ok`, die Usage ist **provider-bestätigt**, die Summe ist **exakt** |
 * | V2 | eine **abgebrochene** Antwort (der Server bricht mitten in der Antwort ab) | der Permit ist `abandoned`, die Usage bleibt **unbekannt**, die Summe ist eine **untere Schranke** |
 * | V3 | ein Request, der die **Armgrenze** überschreiten würde | der Ledger **verweigert** den Permit, **vor** dem Socket |
 * | V4 | ein Request, der die **Experimentgrenze** überschreiten würde | der Ledger **verweigert** den Permit, **vor** dem Socket |
 *
 * @module scripts/tk14-r25-validation
 */

import { createServer } from 'node:http';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createBenchmarkTransport } from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import {
  consumptionOf,
  reconciliationOf,
  sensitivityOf,
} from './tk14-r25-consumption.mjs';

/**
 * The **codes** of the validation.
 */
export const R25_VALIDATION_CODES = Object.freeze({
  LEDGER_REQUIRED: 'MCO_R25_VALIDATION_LEDGER_REQUIRED',
});

/**
 * The **synthetic usage** of a complete answer.
 *
 * @param {number} input the input tokens
 * @param {number} output the output tokens
 * @param {number} cacheRead the cache read tokens
 * @returns {object} the usage in the shape of the route
 */
function syntheticUsage(input, output, cacheRead = 0) {
  return {
    input_tokens: input,
    completion_tokens: output,
    total_tokens: input + output,
    prompt_tokens_details: { cached_tokens: cacheRead },
  };
}

/**
 * Starts the **loopback mock** of the validation.
 *
 * The mock serves a scripted sequence of answers. An answer whose script
 * says `abort` is cut off after the headers — the client sees a stream
 * which ends without a body.
 *
 * @param {object[]} script the scripted answers
 * @returns {Promise<object>} the mock
 */
export async function startValidationMock(script) {
  const served = [];
  let index = 0;
  const server = createServer((request, response) => {
    if (request.method !== 'POST') {
      response.writeHead(404);
      response.end();
      return;
    }
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      // The mock serves **only** what the script holds. An unscripted
      // request is refused: a default answer would hide the difference
      // between a served and an unserved request.
      if (index >= script.length) {
        served.push({ kind: 'unscripted', bytes: 0 });
        response.writeHead(503);
        response.end();
        return;
      }
      const step = script[index];
      index += 1;
      const body = JSON.stringify({
        id: 'synthetic',
        object: 'chat.completion',
        model: 'synthetic',
        choices: [{ index: 0, message: { role: 'assistant', content: 'ok' }, finish_reason: 'stop' }],
        usage: step.usage ?? syntheticUsage(10, 5),
      });
      served.push({ kind: step.kind, bytes: Buffer.byteLength(body, 'utf8') });
      if (step.kind === 'abort') {
        // The answer is **cut off**: the headers go out, the body never
        // does. The client sees an incomplete stream.
        response.writeHead(200, {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body, 'utf8')),
        });
        response.write(body.slice(0, Math.floor(body.length / 2)));
        response.destroy();
        return;
      }
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(body);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  return {
    port: server.address().port,
    served,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * The **default script** of the validation: two complete answers, one
 * aborted answer, then more complete answers.
 *
 * @returns {object[]} the script
 */
export function defaultScript() {
  return [
    { kind: 'complete', usage: syntheticUsage(1000, 100, 800) },
    { kind: 'complete', usage: syntheticUsage(2000, 200, 1500) },
    { kind: 'abort' },
    { kind: 'complete', usage: syntheticUsage(3000, 300, 2500) },
    { kind: 'complete', usage: syntheticUsage(4000, 400, 3500) },
    { kind: 'complete', usage: syntheticUsage(5000, 500, 4500) },
  ];
}

/**
 * Runs the **validation** against the real transport and the real ledger.
 *
 * @param {object} [options] the options
 * @returns {Promise<object>} the report of the validation
 */
export async function validateMeasurement({
  script = null,
  armLimit = 4,
  experimentLimit = 6,
  surplus = 2,
} = {}) {
  const answer = script ?? defaultScript();
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r25-validation-'));
  const ledgerDir = path.join(root, 'ledger');
  const mock = await startValidationMock(answer);
  const route = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
  try {
    // The **ledger** of the validation. It is the **same instance** for
    // the runner and for the transport: the transport takes the permits
    // itself, and a second instance would spend the budget twice.
    const ledger = new PersistentEgressBudget({
      ledgerPath: ledgerDir,
      maxRequests: experimentLimit,
      e3Approval: 'r25-offline-validation',
      humanE3Approved: true,
      label: 'mco-r25-validation',
      arm: 'A',
      armLimits: { A: armLimit },
      experimentId: 'r25-offline-validation',
    });
    const opened = await ledger.open();
    if (opened.ok !== true) {
      return { ok: false, code: R25_VALIDATION_CODES.LEDGER_REQUIRED, detail: opened.detail };
    }
    const transport = createBenchmarkTransport({
      ledger,
      route,
      modelId: 'synthetic',
      providerName: 'r25-validation',
      apiKey: 'r25-validation',
      allowedRoutes: [route],
      wireModelId: 'synthetic',
    });

    const results = [];
    // The **number of attempts**: the script, plus a **surplus** whose
    // size is chosen so that the surplus is refused by the ledger
    // **before** the socket. The surplus is the point of the validation:
    // a budget which does not bind is not a budget.
    for (let index = 0; index < answer.length + surplus; index += 1) {
      const before = mock.served.length;
      let usage = null;
      let failure = null;
      try {
        const stream = transport.transport(
          { id: 'synthetic', api: 'mco-r15-benchmark' },
          {
            systemPrompt: 'the synthetic provider of the offline validation',
            messages: [{ role: 'user', content: `synthetic request ${index}` }],
            tools: [{ name: 'bash', description: 'synthetic tool', parameters: { type: 'object', properties: {} } }],
          },
          {},
        );
        for await (const event of stream) {
          if (event.type === 'done' && event.message?.usage) usage = event.message.usage;
        }
      } catch (error) {
        // The abort of the mock ends the stream with an error; the
        // transport settles the permit as `abandoned`.
        failure = String(error && error.message);
        usage = null;
      }
      results.push({
        index,
        reachedServer: mock.served.length > before,
        usage,
        failure,
      });
    }
    await transport.close();

    const report = await ledger.report();
    const reconciliation = reconciliationOf(report.attempts);
    const consumption = reconciliation.consumption;
    const span = sensitivityOf(consumption, consumption);
    const confirmed = report.attempts.filter((attempt) => attempt.usage !== undefined);
    const unconfirmed = report.attempts.filter((attempt) => attempt.usage === undefined);
    return {
      ok: true,
      scenario: {
        scripted: answer.length,
        attempted: results.length,
        armLimit,
        experimentLimit,
      },
      ledger: {
        requests: report.requests,
        blocked: report.blocked,
        limitReached: report.limitReached,
        arms: report.arms,
      },
      mock: { served: mock.served.length },
      results,
      attempts: report.attempts.map((attempt) => ({
        index: attempt.index,
        outcome: attempt.outcome,
        status: attempt.status,
        dispatched: attempt.dispatched,
        usage: attempt.usage ?? null,
      })),
      reconciliation: {
        permits: reconciliation.permits,
        spent: reconciliation.spent,
        dispatched: reconciliation.dispatched,
        notDispatched: reconciliation.notDispatched,
        unsettled: reconciliation.unsettled,
        consistent: reconciliation.consistent,
      },
      consumption: {
        confirmed: consumption.confirmed.length,
        unconfirmed: consumption.unconfirmedRequests,
        confirmedTokens: consumption.confirmedTokens,
        unconfirmedTokens: consumption.unconfirmedTokens,
        exact: consumption.exact,
        byState: consumption.byState,
      },
      span,
      confirmedCount: confirmed.length,
      unconfirmedCount: unconfirmed.length,
      releaseTrustBasis: null,
    };
  } finally {
    await mock.close();
    await rm(root, { recursive: true, force: true });
  }
}
