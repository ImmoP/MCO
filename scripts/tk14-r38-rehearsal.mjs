#!/usr/bin/env node
/**
 * TK-14/R38 — die **Generalprobe** des R38-Laufs, mit echtem Kindprozess.
 *
 * ## Warum diese Datei existiert
 *
 * Die Regression in `test/tk14-r38-lifecycle.test.mjs` beweist den
 * Modulzyklus und den begrenzten Shutdown **isoliert**. Sie beweist nicht,
 * dass die ganze Kette — Relais, echtes `omp.exe`, Transport, Ledger,
 * Beta-Einstieg, Journal, Shutdown — zusammen durchläuft. Genau diese Kette
 * ist der Live-Runner; ein Runner, den nur seine Teile überleben, ist kein
 * Runner.
 *
 * Die Probe fährt deshalb **denselben** `runR38Live`-Pfad wie der Live-Lauf.
 * Nur das Ziel des Relais ist ein Loopback-Mock statt der gepinnten Route,
 * und die Freigabe fehlt, weil eine Probe keine verbrauchen darf.
 *
 * ## Was sie prüft
 *
 * | Frage | Prüfung |
 * |---|---|
 * | startet der Lauf überhaupt? | echter `spawn`, Exitcode des Kindes |
 * | endet der Prozess? | die Probe selbst endet — kein Exitcode 13 |
 * | ist das Journal vollständig? | alle neun Pflichtfelder, ein `report`-Datensatz |
 * | ist der Shutdown begrenzt? | `waitedMs`, `forced`, `openAtCooked` |
 * | wird kein Providerrequest gesendet? | Upstream ist Loopback |
 * | bleibt der produktive Store unberührt? | Fingerprint vor/nach |
 *
 * ## Grenze
 *
 * Kein Providerrequest, kein echter Schlüssel, kein echter Freigabetoken.
 *
 * Usage:
 *   node scripts/tk14-r38-rehearsal.mjs --omp <abs>/omp.exe
 *   node scripts/tk14-r38-rehearsal.mjs --omp <abs>/omp.exe --json
 *
 * @module scripts/tk14-r38-rehearsal
 */

import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { assertLoopbackUrl } from '../packages/mco-benchmarks/src/loopback-mock.js';
import { compareToolResultBytes } from '../packages/mco-adapter-omp/src/tk14-tool-result-bytes.js';
import { R38_JOURNAL_REQUIRED_FIELDS } from './tk14-r38-journal.mjs';
import { R38_LIVE_CODES, runR38Live } from './tk14-r38-live.mjs';
import { fixtureText } from './tk14-r38-fixture.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');
const OMP = path.join(REPO, '.runtime', 'omp', '18.22.0', 'omp.exe');
const RESTORE_TOOL = 'mco_restore_original';
const READ_CALL = 'call_r38_rehearsal_read';
const RESTORE_CALL = 'call_r38_rehearsal_restore';

/** Die Schema-Kennung der Generalprobe. */
export const R38_REHEARSAL_SCHEMA = 'mco-r38-rehearsal/v1';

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
 * Der **Loopback-Mock** des Modells.
 *
 * Er fragt den `bash`-Aufruf an, liest das veröffentlichte Ergebnis und
 * fragt danach genau **einen** Restore an, um die Wiederherstellung zu
 * beweisen. Er schreibt **nichts** auf die Platte.
 *
 * @param {object} [options]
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
          id: 'chatcmpl-mco-r38',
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
        id: 'chatcmpl-mco-r38',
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
 * Führt die Generalprobe aus.
 *
 * Das Journal liegt in einem eigenen temporären Verzeichnis, damit die Probe
 * die Journale echter Läufe nicht mit ihren eigenen vermischt.
 *
 * @param {object} options
 * @param {string} options.ompExe
 * @param {number} [options.childMs]
 * @returns {Promise<object>}
 */
export async function runRehearsal({ ompExe, childMs } = {}) {
  const mock = await startToolMock();
  const journals = await mkdtemp(path.join(tmpdir(), 'mco-r38-rehearsal-journal-'));
  const upstream = `http://127.0.0.1:${mock.port}/v1`;
  assertLoopbackUrl(upstream);

  let live;
  let cleanupResult = null;
  try {
    live = await runR38Live({
      ompExe,
      rehearsal: { upstream, apiKey: 'mco-r38-rehearsal-key' },
      journalDir: journals,
      ...(childMs === undefined ? {} : { childMs }),
    });
    // Der Bericht liegt vor; **jetzt** darf der Arbeitsbereich weg. Ein
    // fehlgeschlagener Cleanup ist ein Befund, kein Abbruch.
    cleanupResult = typeof live.cleanup === 'function' ? await live.cleanup() : null;
  } finally {
    await mock.close().catch(() => undefined);
  }

  // Das Journal wird **nach** dem Cleanup gelesen: es muss ihn überleben.
  const journalText = await readFile(live.journal.file, 'utf8').catch(() => '');
  const journal = journalText.trim().length === 0
    ? []
    : journalText.trim().split('\n').map((line) => JSON.parse(line));
  const last = journal.at(-1) ?? null;

  const counters = live.providerRequests ?? null;
  const countersAgree = counters !== null
    && counters.observed === counters.granted;
  const restored = resultTextOf(mock.requests, RESTORE_CALL);
  // Der Host hängt an ein bash-Ergebnis `\n\nWall time: N.NN seconds`, wenn
  // der Befehl ≥ 1 s gedauert hat. Das ist die **Last der Maschine**, nicht
  // die Nutzlast — bei paralleler Suite trat genau dieser Fall auf
  // (`restored 2051 of 2026 bytes`). Die bestehende, getestete Vergleichs-
  // funktion **benennt** den Unterschied, statt ihn wegzunormieren.
  const restoredComparison = compareToolResultBytes(restored, fixtureText());

  const checks = [];
  const check = (id, ok, note) => checks.push({ id, ok: ok === true, note });

  check(
    'the-run-started-and-the-child-exited',
    live.started === true && typeof live.exitCode === 'number',
    `started=${live.started} exitCode=${live.exitCode}`,
  );
  check(
    'the-relay-shutdown-is-bounded-and-complete',
    live.shutdown?.relay?.openForwards === 0
      && live.shutdown?.relay?.openSockets === 0
      && live.shutdown?.relay?.waitedMs <= 5_000,
    JSON.stringify(live.shutdown?.relay ?? null),
  );
  check(
    'the-journal-exists-and-carries-every-required-field',
    journal.length > 0 && R38_JOURNAL_REQUIRED_FIELDS.every((field) => field in last),
    `${journal.length} record(s), last phase ${last?.phase ?? 'none'}`,
  );
  check(
    'the-journal-survived-the-cleanup',
    cleanupResult?.removed === true && journal.length > 0,
    `cleanup removed=${cleanupResult?.removed} records=${journal.length}`,
  );
  check(
    'the-relay-and-the-ledger-agree',
    countersAgree,
    `${counters?.observed} at the relay, ${counters?.granted} permits`,
  );
  check(
    // Die Frage ist **Wiederholung**, nicht Usage. Seit R38 den
    // 429-Lauf richtig als `UNKNOWN` klassifiziert, ist eine unbekannte
    // Usage kein Beleg für einen zweiten Request — sie hat einen eigenen
    // Check. Die Klammer hier ließ den 429-Pfad als „kein Duplikat"
    // durchgehen, ohne die Zahl zu vergleichen.
    'no-request-was-sent-twice',
    live.providerRequests?.observed === live.providerRequests?.granted,
    `observed=${live.providerRequests?.observed} granted=${live.providerRequests?.granted}`,
  );
  check(
    'the-structured-call-was-executed',
    // Ein Werkzeugergebnis **im** Request ist der Beleg: der Host hat den
    // strukturierten Aufruf ausgeführt und die Antwort zurückgespeist. Der
    // Rollenname ist Sache des Hosts (`tool` oder `toolResult`); die Zahl
    // der Werkzeugergebnisse ist die invariante Messung.
    mock.requests.length > 1
      && (mock.requests[0]?.toolNames ?? []).includes('bash')
      && mock.requests.some((request) => request.toolResults >= 1),
    `${mock.requests.length} request(s) at the mock, `
      + `${mock.requests.reduce((sum, request) => sum + request.toolResults, 0)} tool result(s)`,
  );
  check(
    'the-original-was-restored-byte-identically',
    // `identical` und `payload_plus_wall_time_notice` sind beide ein
    // vollständiger Restore: der zweite enthält **nur** den Host-Hinweis
    // zusätzlich, und der wird benannt, nicht stillschweigend akzeptiert.
    restoredComparison.status === 'identical'
      || restoredComparison.status === 'payload_plus_wall_time_notice',
    `${restoredComparison.status}: ${restoredComparison.reason}`,
  );
  check(
    'the-productive-store-was-not-touched',
    live.store?.productiveUntouched === true,
    `entries before ${live.store?.productiveHost ?? 'unknown'}`,
  );
  check(
    'no-provider-request-left-the-machine',
    live.route?.upstreamUsed?.startsWith('http://127.0.0.1:') === true,
    String(live.route?.upstreamUsed ?? 'none'),
  );

  const report = {
    schema: R38_REHEARSAL_SCHEMA,
    at: new Date().toISOString(),
    platform: process.platform,
    arch: process.arch,
    ompExe,
    verdict: checks.every((entry) => entry.ok) ? 'PASS' : 'FAIL',
    ok: checks.every((entry) => entry.ok),
    checks,
    live: {
      verdict: live.verdict,
      source: live.source,
      verifiableAsLive: live.verifiableAsLive,
      exitCode: live.exitCode,
      child: live.child,
      providerRequests: live.providerRequests,
      shutdown: live.shutdown,
      journal: { ...live.journal, lastPhase: last?.phase ?? null },
      journalRecords: journal,
      route: live.route,
      mco: live.mco,
      store: live.store,
      checks: live.checks,
    },
    mock: {
      requests: mock.requests.length,
      toolResults: mock.requests.reduce((sum, request) => sum + request.toolResults, 0),
      frameSeen: mock.requests.some((request) => request.publishedIsFrame === true),
      // Der Restore ist **byte-gleich** oder **byte-gleich plus Host-Hinweis**;
      // beides ist ein vollständiger Restore, und der Unterschied wird benannt.
      restoredIdentical: restoredComparison.status === 'identical',
      restored: {
        status: restoredComparison.status,
        bytes: restoredComparison.bytes,
        payloadBytes: restoredComparison.payloadBytes,
        reason: restoredComparison.reason,
      },
    },
    // Ein Rehearsal ist **nie** ein Live-PASS.
    liveTest: 'NOT_RUN',
    providerRequestsOutsideLoopback: 0,
    cleanup: cleanupResult,
  };

  await rm(journals, { recursive: true, force: true });
  return report;
}

const isMain = process.argv[1]
  && fileURLToPath(import.meta.url) === path.resolve(process.argv[1]);
if (isMain) {
  const index = process.argv.indexOf('--omp');
  const ompExe = index >= 0 ? process.argv[index + 1] : OMP;
  const report = await runRehearsal({ ompExe });
  if (process.argv.includes('--json')) {
    console.log(JSON.stringify(report, null, 2));
  } else {
    console.log(`[r38 rehearsal] platform=${report.platform} verdict=${report.verdict}`);
    for (const entry of report.checks) {
      console.log(`  ${entry.ok ? 'PASS' : 'FAIL'}  ${entry.id}`);
      console.log(`        ${entry.note}`);
    }
    console.log(`  live verdict: ${report.live.verdict} (source ${report.live.source})`);
    console.log(`  journal: ${report.live.journal.records} record(s), last ${report.live.journal.lastPhase}`);
    console.log(`  ${report.verdict}`);
  }
  process.exitCode = report.ok ? 0 : 1;
}
