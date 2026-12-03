#!/usr/bin/env node
/**
 * TK-14/R37 — die **Generalprobe** des R37-Laufs und ihre Gegenproben.
 *
 * ## Warum sie existiert
 *
 * Der Live-Lauf ist freigabepflichtig, und diese Aufgabe darf keinen
 * Providerrequest auslösen. Ein Live-Bericht, den niemand vorher gesehen
 * hat, ist aber ein Bericht, dessen Felder beim ersten echten Lauf zum
 * ersten Mal funktionieren müssen.
 *
 * Die Generalprobe fährt deshalb **denselben Code**: dasselbe Relais,
 * denselben Transport, denselben Ledger, dieselbe Erweiterung, dieselbe
 * Identitätsprüfung, dieselbe Berichtsform. Nur das Ziel des Relais ist ein
 * Loopback-Mock statt der gepinnten Route.
 *
 * ## Was sie zusätzlich prüft, weil R37 es verlangt
 *
 * | Frage | Antwort |
 * |---|---|
 * | greift das Vier-Request-Limit **technisch**? | der Ledger vergibt vier Permits und verweigert den fünften; das Relais hat eine **eigene** Obergrenze |
 * | wird eine **fehlende** Freigabe vor dem Dispatch abgewiesen? | ja — kein Marker, kein Socket, kein Byte |
 * | wird eine **falsche** Freigabe vor dem Dispatch abgewiesen? | ja, und sie verbrennt die echte Freigabe **nicht** |
 * | wird eine **verbrauchte** Freigabe abgewiesen? | ja, der zweite Verbrauch scheitert an `wx` |
 * | endet HTTP 429 **fail-closed**? | ja — ein 429-Mock, ein Request, Urteil FAIL, kein zweiter Versuch |
 *
 * ## Grenze
 *
 * Kein Providerrequest, kein echter Schlüssel, kein echter Freigabetoken.
 * Der Upstream der Relais-Naht ist Loopback, und `startRelay` akzeptiert das
 * nur, wenn der Aufrufer es ausdrücklich nennt.
 *
 * Usage:
 *   node scripts/tk14-r37-rehearsal.mjs --omp <abs>/omp.exe
 *   node scripts/tk14-r37-rehearsal.mjs --omp <abs>/omp.exe --json
 *
 * @module scripts/tk14-r37-rehearsal
 */

import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import {
  R37_LIVE_BUDGET,
  R37_LIVE_CODES,
  R37_LIVE_TASK,
  R37_ROUTE,
  consumeMarker,
  runR37Live,
  sha256Of,
  spendRelease,
  startRelay,
  verifyRuntime,
} from './tk14-r37-live.mjs';
import { bindingOverlay, checkModelIdentity, observeModelIdentity } from './tk14-r36-model-identity.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const EXTENSION = path.resolve(REPO, 'fixtures/tk14-r37-live-extension.ts');
const RESTORE_TOOL = 'mco_restore_original';
const READ_CALL = 'call_r37_rehearsal_read';
const RESTORE_CALL = 'call_r37_rehearsal_restore';
const MAX_CHILD_MS = 180_000;

/**
 * Das Budget der Generalprobe. Es ist bewusst **größer** als das Live-Budget,
 * damit der Test beweisen kann, dass das Live-Budget greift: die Probe nimmt
 * fünf Permits, das Live-Budget erlaubt vier.
 */
export const REHEARSAL_LIMIT = 5;

/** Die Schema-Kennung der Generalprobe. */
export const R37_REHEARSAL_SCHEMA = 'mco-r37-rehearsal/v1';

/**
 * Die Datei, die der Agent liest.
 *
 * **Byte-gleich zu R36.** Die beiden Läufe sollen dieselbe Aufgabe auf
 * dieselben Bytes stellen; ein anderer Fixture wäre ein anderer Test. Die
 * Größe liegt über `MCO_V1_MIN_BYTES = 1024` und die beiden Ausreißer stehen
 * im Ausschnitt.
 *
 * @returns {string}
 */
export function fixtureText() {
  const lines = [
    'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
    ...Array.from({ length: 60 }, (_, index) => {
      const id = `svc-${String(index).padStart(3, '0')}`;
      const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
      const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
      return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

/** Die Frage. Die Antwort steht in **einer** Zeile des Fixtures. */
export const R37_TASK_PROMPT = R37_LIVE_TASK.prompt;

function toolCall(id, name, args) {
  return {
    role: 'assistant',
    content: null,
    tool_calls: [{
      id,
      type: 'function',
      function: { name, arguments: JSON.stringify(args) },
    }],
  };
}

function textOf(message) {
  if (typeof message?.content === 'string') return message.content;
  if (Array.isArray(message?.content)) {
    return message.content
      .filter((block) => block?.type === 'text')
      .map((block) => block.text)
      .join('\n');
  }
  return '';
}

/**
 * Der Text eines Werkzeugergebnisses über **alle** Requests.
 *
 * @param {object[]} requests
 * @param {string} callId
 * @returns {string|null}
 */
export function resultTextOf(requests, callId) {
  for (const request of requests) {
    const results = request?.toolResultsById;
    if (results === null || typeof results !== 'object') continue;
    if (!Object.hasOwn(results, callId)) continue;
    return results[callId];
  }
  return null;
}

/**
 * Der **Loopback-Mock** des Modells.
 *
 * Er fragt den `bash`-Aufruf an, liest das veröffentlichte Ergebnis und
 * fragt danach genau **einen** Restore an, um die Wiederherstellung zu
 * beweisen. Er schreibt **nichts** auf die Platte.
 *
 * @param {object} [options]
 * @param {string} [options.answer]
 * @returns {Promise<object>}
 */
export async function startToolMock({ answer = 'svc-003 and svc-017 exceed 2 percent.' } = {}) {
  /** @type {object[]} */
  const requests = [];
  const server = createServer((request, response) => {
    if (request.method !== 'POST'
        || !['/v1/chat/completions', '/chat/completions'].includes(request.url)) {
      response.writeHead(404);
      response.end('not found');
      return;
    }
    const chunks = [];
    let size = 0;
    let overflow = false;
    request.on('data', (chunk) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) overflow = true;
      else chunks.push(chunk);
    });
    request.on('end', () => {
      if (overflow) {
        response.writeHead(413);
        response.end('too large');
        return;
      }
      const raw = Buffer.concat(chunks).toString('utf8');
      let body = {};
      try {
        body = JSON.parse(raw);
      } catch {
        response.writeHead(400);
        response.end('bad request');
        return;
      }
      const messages = Array.isArray(body?.messages) ? body.messages : [];
      const toolMessages = messages.filter((m) => m?.role === 'tool' || m?.role === 'toolResult');
      const readResult = toolMessages.find(
        (m) => (m?.tool_call_id ?? m?.toolCallId) === READ_CALL,
      );
      const restoreResult = toolMessages.find(
        (m) => (m?.tool_call_id ?? m?.toolCallId) === RESTORE_CALL,
      );
      const published = readResult === undefined ? '' : textOf(readResult);
      const reference = published.match(/\[mco-ref:[^\]\r\n]+\]/)?.[0] ?? null;
      const tools = Array.isArray(body?.tools) ? body.tools : [];

      let message;
      if (tools.length === 0) {
        message = { role: 'assistant', content: 'NO_TOOL_CHANNEL' };
      } else if (readResult === undefined) {
        message = toolCall(READ_CALL, 'bash', { command: 'cat metrics.txt' });
      } else if (restoreResult === undefined && reference !== null) {
        message = toolCall(RESTORE_CALL, RESTORE_TOOL, { reference });
      } else {
        message = { role: 'assistant', content: answer };
      }

      requests.push({
        toolResultsById: Object.fromEntries(toolMessages.map((entry) => [
          entry?.tool_call_id ?? entry?.toolCallId ?? '',
          textOf(entry),
        ])),
        bytes: Buffer.byteLength(raw, 'utf8'),
        model: typeof body?.model === 'string' ? body.model : null,
        stream: body?.stream === true,
        toolNames: tools.map((tool) => tool?.function?.name ?? tool?.name).filter(Boolean),
        roles: messages.map((m) => m?.role),
        toolResults: toolMessages.length,
        publishedBytes: Buffer.byteLength(published, 'utf8'),
        publishedIsFrame: published.startsWith('[mco-v1 '),
        reference,
      });

      const finished = message.tool_calls ? 'tool_calls' : 'stop';
      const usage = { prompt_tokens: 4000, completion_tokens: 60, total_tokens: 4060 };
      if (body?.stream !== true) {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          id: 'chatcmpl-mco-r37',
          object: 'chat.completion',
          created: 0,
          model: body?.model ?? 'fixture',
          choices: [{ index: 0, message, finish_reason: finished }],
          usage,
        }));
        return;
      }
      response.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache' });
      const chunk = (delta, reason) => JSON.stringify({
        id: 'chatcmpl-mco-r37',
        object: 'chat.completion.chunk',
        created: 0,
        model: body?.model ?? 'fixture',
        choices: [{ index: 0, delta, finish_reason: reason }],
      });
      if (message.tool_calls) {
        response.write(`data: ${chunk({ role: 'assistant', tool_calls: [{ index: 0, ...message.tool_calls[0] }] }, null)}\n\n`);
      } else {
        response.write(`data: ${chunk({ role: 'assistant', content: message.content }, null)}\n\n`);
      }
      response.write(`data: ${chunk({}, finished)}\n\n`);
      response.end('data: [DONE]\n\n');
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Der **429-Mock**. Er beantwortet **jeden** Request mit HTTP 429 und trägt
 * `retry-after` sowie einen strukturierten Fehlercode.
 *
 * Er dient dem einen Nachweis, den R36 nicht führen konnte: dass der Pfad
 * fail-closed endet — ein Request, dann kein zweiter.
 *
 * @param {object} [options]
 * @param {string} [options.code] der `error.code` des Körpers
 * @param {string} [options.retryAfter] der `retry-after`-Kopf
 * @returns {Promise<object>}
 */
export async function start429Mock({
  code = 'rate_limit_exceeded', retryAfter = '60',
} = {}) {
  /** @type {object[]} */
  const requests = [];
  const server = createServer((request, response) => {
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      requests.push({
        at: new Date().toISOString(),
        url: request.url,
        method: request.method,
        bytes: Buffer.concat(chunks).length,
      });
      response.writeHead(429, {
        'content-type': 'application/json',
        'retry-after': retryAfter,
      });
      response.end(JSON.stringify({
        error: {
          message: 'the usage limit has been reached',
          type: 'request_error',
          code,
        },
      }));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    requests,
    port: server.address().port,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Führt die Generalprobe aus.
 *
 * @param {object} options
 * @param {string} options.ompExe der qualifizierte Host
 * @returns {Promise<object>} der Bericht
 */
export async function runRehearsal({ ompExe } = {}) {
  const mock = await startToolMock();
  const upstream = `http://127.0.0.1:${mock.port}/v1`;
  assertLoopbackUrl(upstream);

  let live;
  try {
    live = await runR37Live({
      ompExe,
      rehearsal: { upstream, apiKey: 'mco-r37-rehearsal-key' },
    });
  } finally {
    await mock.close().catch(() => undefined);
  }

  // Der Arbeitsbereich des Laufs wird **nach** der Auswertung entfernt; die
  // Zahlen stehen zu diesem Zeitpunkt im Bericht.
  const cleanup = live?.cleanup ?? null;
  const counters = live?.providerRequests ?? null;
  const countersAgree = counters !== null
    && counters.observed === counters.granted
    && counters.settled === counters.observed;

  const budgetProbe = await probeBudget();
  const identityProbe = probeIdentity();
  const completeness = reportCompleteness(live);
  const toolPath = {
    structuredCall: mock.requests.length > 1
      && (mock.requests[0]?.toolNames ?? []).includes('bash')
      && mock.requests.slice(1).some((request) => request.roles.includes('tool')
        || request.roles.includes('toolResult')),
    executed: mock.requests.slice(1).some((request) => request.toolResults >= 1),
    frameSeen: mock.requests.some((request) => request.publishedIsFrame === true),
    restoredIdentical: resultTextOf(mock.requests, RESTORE_CALL) === fixtureText(),
    originalBytes: Buffer.byteLength(fixtureText(), 'utf8'),
    publishedBytes: live?.mco?.publishedBytes ?? null,
    restoredBytes: Buffer.byteLength(resultTextOf(mock.requests, RESTORE_CALL) ?? '', 'utf8'),
    requestsAtMock: mock.requests.length,
  };

  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  check(
    'the-rehearsal-ran-the-live-pipeline',
    live?.started === true && live.source === 'rehearsal',
    'the same relay, transport, ledger, extension and identity check as the live run',
  );
  check(
    'the-rehearsal-is-not-a-live-pass',
    live?.verdict === 'REHEARSAL' && live.verifiableAsLive === false,
    'a rehearsal never yields PASS: that verdict belongs to the pinned route',
  );
  check(
    'the-two-counters-agree',
    countersAgree,
    `${counters?.observed ?? 'unknown'} request(s) at the relay,`
      + ` ${counters?.granted ?? 'unknown'} permit(s) on the ledger`,
  );
  check(
    'the-budget-refuses-the-request-beyond-the-limit',
    budgetProbe.refused === true && budgetProbe.granted === REHEARSAL_LIMIT,
    `${budgetProbe.granted} permit(s) granted, the next refused with ${budgetProbe.code ?? 'no code'}`,
  );
  check(
    'the-identity-check-refuses-an-unexpected-model',
    identityProbe.refused === true,
    identityProbe.detail,
  );
  check(
    'the-report-does-not-impute-a-missing-value',
    completeness.ok === true,
    completeness.note,
  );
  check(
    'the-tool-call-and-the-frame-were-observed',
    live?.toolCalls?.real > 0 && live?.mco?.countersKnown === true,
    `${live?.toolCalls?.real ?? 'unknown'} tool call(s), V1 counters ${live?.mco?.countersKnown === true ? 'known' : 'unknown'}`,
  );
  check(
    'the-original-is-restored-byte-identical',
    toolPath.restoredIdentical === true && toolPath.structuredCall === true && toolPath.executed === true,
    `original ${toolPath.originalBytes} bytes, published ${toolPath.publishedBytes ?? 'unknown'},`
      + ` restored ${toolPath.restoredBytes} bytes`,
  );

  await cleanup?.().catch(() => undefined);
  return {
    schema: R37_REHEARSAL_SCHEMA,
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    upstream,
    live,
    budgetProbe,
    identityProbe,
    completeness,
    toolPath,
    checks,
    ok: checks.every((entry) => entry.ok),
    verdict: checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL',
  };
}

/**
 * Nimmt `REHEARSAL_LIMIT + 1` Permits aus einem frischen Ledger.
 *
 * Der letzte muss abgelehnt werden. Das ist die Eigenschaft, die den
 * Live-Lauf bindet: **kein** Request ohne Permit, und der Permit ist die
 * harte Grenze.
 *
 * @returns {Promise<object>}
 */
export async function probeBudget() {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r37-budget-'));
  try {
    const ledger = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'budget-probe'),
      maxRequests: REHEARSAL_LIMIT,
      e3Approval: 'mco-r37-rehearsal',
      humanE3Approved: true,
      label: 'mco-r37-budget-probe',
      arm: 'r37-live',
      armLimits: { 'r37-live': REHEARSAL_LIMIT },
      experimentId: 'mco-r37-rehearsal',
    });
    const opened = await ledger.open();
    if (opened.ok !== true) {
      return { granted: 0, refused: false, code: opened.code, note: 'the probe ledger did not open' };
    }
    let granted = 0;
    for (let index = 0; index < REHEARSAL_LIMIT; index += 1) {
      const permit = await ledger.reserve('budget-probe');
      if (permit.ok === true) granted += 1;
    }
    const beyond = await ledger.reserve('budget-probe');
    // Die **Persistenz**: ein zweiter Ledger über dasselbe Verzeichnis
    // findet die fünf Versuche und gibt keinen sechsten.
    const second = new PersistentEgressBudget({
      ledgerPath: path.join(root, 'budget-probe'),
      maxRequests: REHEARSAL_LIMIT,
      e3Approval: 'mco-r37-rehearsal',
      humanE3Approved: true,
      label: 'mco-r37-budget-probe',
      arm: 'r37-live',
      armLimits: { 'r37-live': REHEARSAL_LIMIT },
      experimentId: 'mco-r37-rehearsal',
    });
    const reopened = await second.open();
    const sixth = reopened.ok === true ? await second.reserve('budget-probe') : { ok: true };
    return {
      limit: REHEARSAL_LIMIT,
      granted,
      refused: beyond.ok !== true,
      code: beyond.code ?? null,
      persisted: reopened.ok === true && second.spent() === REHEARSAL_LIMIT,
      refusedAfterReopen: sixth.ok !== true,
      report: await ledger.report(),
    };
  } finally {
    await rm(root, { recursive: true, force: true }).catch(() => undefined);
  }
}

/**
 * Prüft die Identitätsprüfung gegen fünf Fälle, die alle **abweisen** müssen
 * — bis auf den richtigen.
 *
 * @returns {object}
 */
export function probeIdentity() {
  const expected = R37_ROUTE.model;
  const right = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: false }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const wrong = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: 'ollama/qwen25-coder-baseline:latest' }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const fallback = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: true }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const silent = checkModelIdentity({
    identity: observeModelIdentity([]),
    expected,
    toolsDeclared: true,
    overlay: bindingOverlay(),
  });
  const unbounded = checkModelIdentity({
    identity: observeModelIdentity([
      JSON.stringify({ type: 'model_change', model: expected, resolvedModelIsFallback: false }),
    ]),
    expected,
    toolsDeclared: true,
    overlay: { retry: { enabled: true, maxRetries: 2, modelFallback: true } },
  });

  const problems = [];
  if (right.ok !== true) problems.push('the expected model was refused');
  if (wrong.ok !== false) problems.push('the ollama model was accepted');
  if (fallback.ok !== false) problems.push('a fallback was accepted');
  if (silent.ok !== false) problems.push('an unresolved model was accepted');
  if (unbounded.ok !== false) problems.push('an unbounded retry was accepted');

  return {
    refused: problems.length === 0,
    detail: problems.length === 0
      ? 'a wrong model, a fallback, an unresolved model and an unbounded retry are each refused'
      : problems.join('; '),
    cases: {
      expected: { ok: right.ok, code: right.code },
      wrongModel: { ok: wrong.ok, code: wrong.code },
      fallback: { ok: fallback.ok, code: fallback.code },
      unresolved: { ok: silent.ok, code: silent.code },
      unboundedRetry: { ok: unbounded.ok, code: unbounded.code },
    },
  };
}

/**
 * Prüft, ob der Bericht einen gemessenen Wert von einem unbekannten trennt.
 *
 * @param {object|null} live
 * @returns {{ ok: boolean, note: string, unknown: object[] }}
 */
export function reportCompleteness(live) {
  if (live === null || live === undefined) {
    return { ok: false, note: 'no report', unknown: [] };
  }
  const problems = [];
  const unknown = [];

  const required = ['schema', 'source', 'route', 'providerRequests', 'toolCalls', 'mco', 'store', 'answer', 'http429'];
  for (const field of required) {
    if (!Object.hasOwn(live, field)) problems.push(`the report has no \`${field}\``);
  }
  if (live.route?.observedWireModel !== R37_ROUTE.wireModelId) {
    problems.push(`the wire model is ${String(live.route?.observedWireModel)}, not ${R37_ROUTE.wireModelId}`);
  }
  if (live.route?.identityOk !== true) {
    problems.push('the identity check did not pass');
  }
  if (live.route?.retry?.enabled !== false || live.route?.retry?.maxRetries !== 0
      || live.route?.retry?.modelFallback !== false) {
    problems.push('the run allowed a retry or a model fallback');
  }
  for (const [name, value] of Object.entries(live.mco ?? {})) {
    if (value === 0) unknown.push({ field: `mco.${name}`, value });
  }
  if (live.providerRequests?.observed === 0) {
    problems.push('the run observed no provider request: the rehearsal did not exercise the relay');
  }
  if (live.providerRequests?.countersAgree !== true) {
    problems.push('the relay and the ledger disagree');
  }
  if (live.answer?.text === null) {
    problems.push('the run produced no answer text');
  }
  return {
    ok: problems.length === 0,
    note: problems.length === 0
      ? 'every reported field has a measured source; unknown values are named'
      : problems.join('; '),
    unknown,
  };
}

/**
 * Die **Gate-Reihenfolge**, gemessen statt behauptet.
 *
 * Jede Ablehnung wird mit einem `fetch`-Spion gefahren: wenn ein Gate
 * versagt, darf `fetch` **nie** gerufen werden. Der Spion zählt die Aufrufe,
 * und der Zähler ist der Nachweis.
 *
 * Zusätzlich wird geprüft, dass eine **falsche** Freigabe keinen Marker
 * schreibt und dass eine **verbrauchte** Freigabe den zweiten Lauf abweist.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @returns {Promise<object>}
 */
export async function probeGates({ ompExe } = {}) {
  const realFetch = globalThis.fetch;
  let fetchCalls = 0;
  globalThis.fetch = (...args) => {
    fetchCalls += 1;
    void args;
    throw new Error('MCO_R37_PROBE: a refused gate must not reach the network');
  };
  try {
    const ledgerDir = await mkdtemp(path.join(tmpdir(), 'mco-r37-gates-'));
    try {
      const results = {};

      const missing = await runR37Live({ ompExe, release: undefined, acknowledged: true });
      results.missingRelease = summariseRefusal(missing);

      const wrong = await runR37Live({ ompExe, release: 'MCO-R37-NOT-THE-TOKEN', acknowledged: true });
      results.wrongRelease = summariseRefusal(wrong);

      const unacknowledged = await runR37Live({ ompExe, release: 'anything', acknowledged: false });
      results.unacknowledged = summariseRefusal(unacknowledged);

      const wrongRoute = await runR37Live({
        ompExe,
        release: 'anything',
        acknowledged: true,
        model: 'ollama/qwen25-coder-baseline:latest',
      });
      results.wrongRoute = summariseRefusal(wrongRoute);

      // Die **verbrauchte** Freigabe: der Marker wird zweimal versucht. Der
      // erste legt ihn an, der zweite scheitert an `wx`. Der Test benutzt
      // einen **Testdigest**, nicht den echten Token — die echte Freigabe
      // bleibt unberührt und der Mechanismus ist trotzdem derselbe Code.
      const spentDir = path.join(ledgerDir, 'spent');
      const testDigest = sha256Of('mco-r37-spent-release-probe');
      const firstSpend = await consumeMarker({ digest: testDigest, directory: spentDir });
      const secondSpend = await consumeMarker({ digest: testDigest, directory: spentDir });
      results.spentRelease = {
        first: { ok: firstSpend.ok, code: firstSpend.code },
        second: { ok: secondSpend.ok, code: secondSpend.code },
        markers: (await readdir(spentDir).catch(() => [])).length,
      };

      // Eine Freigabe mit **falschem** Token darf **keinen** Marker erzeugen:
      // sonst würde ein Tippfehler die eine echte Freigabe verbrennen.
      const before = (await readdir(spentDir).catch(() => [])).length;
      const wrongToken = await spendRelease('not-the-pinned-token', { directory: spentDir });
      results.wrongTokenLeavesNoMarker = {
        ok: wrongToken.ok,
        code: wrongToken.code,
        markersBefore: before,
        markersAfter: (await readdir(spentDir).catch(() => [])).length,
      };

      const runtime = await verifyRuntime(ompExe);
      return {
        fetchCalls,
        results,
        runtime,
        ok: fetchCalls === 0
          && results.missingRelease.started === false
          && results.missingRelease.providerRequests === 0
          && results.missingRelease.codes.includes(R37_LIVE_CODES.NO_RELEASE)
          && results.wrongRelease.codes.includes(R37_LIVE_CODES.TOKEN_MISMATCH)
          && results.unacknowledged.codes.includes(R37_LIVE_CODES.NO_ACKNOWLEDGEMENT)
          && results.wrongRoute.codes.includes(R37_LIVE_CODES.ROUTE_UNPINNED)
          && results.spentRelease.first.ok === true
          && results.spentRelease.second.ok === false
          && results.spentRelease.second.code === R37_LIVE_CODES.RELEASE_SPENT
          && results.spentRelease.markers === 1
          && results.wrongTokenLeavesNoMarker.ok === false
          && results.wrongTokenLeavesNoMarker.code === R37_LIVE_CODES.TOKEN_MISMATCH
          && results.wrongTokenLeavesNoMarker.markersAfter
            === results.wrongTokenLeavesNoMarker.markersBefore,
      };
    } finally {
      await rm(ledgerDir, { recursive: true, force: true }).catch(() => undefined);
    }
  } finally {
    globalThis.fetch = realFetch;
  }
}

/**
 * Fasst eine Ablehnung zusammen.
 *
 * @param {object} report
 * @returns {{ started: boolean, providerRequests: number, verdict: string, codes: string[] }}
 */
function summariseRefusal(report) {
  return {
    started: report.started === true,
    providerRequests: report.providerRequests ?? null,
    verdict: report.verdict ?? null,
    codes: (report.problems ?? []).map((problem) => problem.code),
  };
}

/**
 * Der **429-Fall**, gefahren durch die echte Pipeline.
 *
 * Der Mock antwortet mit 429, `retry-after` und `error.code`. Der Lauf muss
 * genau **einen** Request senden, danach enden und `FAIL` melden. Der
 * zweite Request wäre der stille Retry, den R37 ausschließt.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @returns {Promise<object>}
 */
export async function probeHttp429({ ompExe } = {}) {
  const mock = await start429Mock();
  const upstream = `http://127.0.0.1:${mock.port}/v1`;
  let live;
  try {
    live = await runR37Live({
      ompExe,
      rehearsal: { upstream, apiKey: 'mco-r37-429-probe' },
    });
  } finally {
    await mock.close().catch(() => undefined);
  }
  // Ein Host, der **vor** dem ersten Request scheitert, ist kein 429-Pfad.
  // Ohne diese Unterscheidung würde ein Umgebungsfehler als „fail-closed"
  // gelesen — der Bericht nennt deshalb den Host-Ausgang mit.
  await live?.cleanup?.().catch(() => undefined);
  const report = live?.http429 ?? null;
  return {
    // Was die **Antwort** hergab — nicht, was wir über den Provider wissen.
    observed: report?.observed === true,
    hostExit: live?.exitCode ?? null,
    hostReachedRelay: (live?.providerRequests?.observed ?? 0) > 0,
    requestsAtMock: mock.requests.length,
    requestsAtRelay: live?.providerRequests?.observed ?? null,
    permitsOnLedger: live?.providerRequests?.granted ?? null,
    retryAfterSeen: report?.retryAfterSeen === true,
    retryAfter: report?.retryAfter ?? null,
    errorCodeSeen: report?.errorCodeSeen === true,
    errorCode: report?.errorCode ?? null,
    requestsAfterFirst429: report?.requestsAfterFirst429 ?? null,
    failClosed: report?.failClosed === true,
    verdict: live?.verdict ?? null,
    failureCode: live?.failureCode ?? null,
    ok: live?.exitCode !== null
      && report?.observed === true
      && mock.requests.length === 1
      && live?.providerRequests?.observed === 1
      && live?.providerRequests?.granted === 1
      && report?.retryAfterSeen === true
      && report?.errorCodeSeen === true
      && report?.failClosed === true
      && live?.verdict === 'FAIL'
      && live?.failureCode === R37_LIVE_CODES.HTTP_429,
  };
}

/**
 * Prüft, ob das Relais seine **eigene** Obergrenze hält.
 *
 * Unabhängig vom Ledger: fünf Weiterleitungen sind erlaubt, die sechste
 * wird mit `MCO_R37_RELAY_LIMIT` beantwortet und **nicht** weitergegeben.
 * Der Upstream ist ein Loopback-Mock, der jede Anfrage zählt.
 *
 * @param {object} [options]
 * @param {number} [options.maxForwards]
 * @returns {Promise<object>}
 */
export async function probeRelayCeiling({ maxForwards = R37_LIVE_BUDGET.providerRequests } = {}) {
  const mock = await startToolMock();
  const relay = await startRelay({
    upstream: `http://127.0.0.1:${mock.port}/v1`,
    apiKey: 'mco-r37-ceiling-probe',
    allowLoopbackUpstream: true,
    maxForwards,
  });
  try {
    const statuses = [];
    for (let index = 0; index < maxForwards + 1; index += 1) {
      const answer = await fetch(`http://127.0.0.1:${relay.port}/chat/completions`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'probe', messages: [], tools: [] }),
      });
      statuses.push(answer.status);
      await answer.text();
    }
    return {
      maxForwards,
      forwarded: relay.seen.length,
      refused: relay.overLimit.length,
      statuses,
      upstreamRequests: mock.requests.length,
      ok: relay.seen.length === maxForwards
        && relay.overLimit.length === 1
        && mock.requests.length === maxForwards,
    };
  } finally {
    await relay.close().catch(() => undefined);
    await mock.close().catch(() => undefined);
  }
}

/**
 * Prüft, dass die **R36-Historie** byte-gleich ist — als Teil der Abnahme.
 *
 * @returns {object}
 */
export async function probeHistory() {
  const { verifyHistoryIntact, verifyPlanBinding, R37_PLAN_SHA256, R36_FROZEN_IMPLEMENTATION } =
    await import('./tk14-r37-live.mjs');
  const plan = verifyPlanBinding();
  const history = verifyHistoryIntact();
  return {
    plan: { ok: plan.ok, code: plan.code, expected: R37_PLAN_SHA256, detail: plan.detail },
    history: { ok: history.ok, code: history.code, expected: R36_FROZEN_IMPLEMENTATION, detail: history.detail },
    ok: plan.ok === true && history.ok === true,
  };
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : null;
  if (ompExe === null) {
    console.error('[r37-rehearsal] --omp <absolute path to omp> is required');
    process.exitCode = 2;
  } else {
    const report = await runRehearsal({ ompExe });
    if (process.argv.includes('--json')) {
      console.log(JSON.stringify(report, null, 2));
    } else {
      console.log(`[r37 rehearsal] platform=${report.platform} verdict=${report.verdict}`);
      for (const entry of report.checks) {
        console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
        console.log(`        ${entry.note}`);
      }
      console.log(`  live verdict: ${report.live?.verdict ?? 'unknown'}`
        + ` (source ${report.live?.source ?? 'unknown'})`);
      console.log(`  ${report.verdict}`);
    }
    process.exitCode = report.ok ? 0 : 1;
  }
}
