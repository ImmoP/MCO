#!/usr/bin/env node
/**
 * TK-14 / R31 — die **deterministischen** Sonden des Disposal-Fensters.
 *
 * ## Warum diese Sonden existieren
 *
 * Die S2-1-Tests messen **Zeitfenster**: ein Mock antwortet nach einer festen
 * Verzögerung, und der Test schläft 60 ms, bevor er disposed. Unter Last
 * verschiebt sich das Fenster, und derselbe Test fällt — mit einem anderen
 * Befund als dem, den er prüfen wollte. Ein Test, der unter Last ein anderes
 * Ergebnis liefert, ist kein Beweis; er ist ein **Hinweis**.
 *
 * Diese Sonden ersetzen die Zeit durch **Instrumentierung**: der Ledger
 * dieses Prozesses ist eine Hülle um den echten Ledger, die jeden Aufruf
 * protokolliert und an genau einer Stelle blockiert, bis die Sonde den
 * kritischen Punkt erreicht hat. Damit ist die Reihenfolge **bestimmt** und
 * nicht **gewürfelt**.
 *
 * ## Was gemessen wird
 *
 * | Sonde | Frage |
 * |---|---|
 * | `close-returns-with-open-permit` | Kehrt `close()` zurück, während ein Permit noch `reserved` ist? |
 * | `answered-request-stays-abandoned` | Bleibt ein **beantworteter** Request `abandoned`, obwohl seine Usage im Permit steht? |
 *
 * Beide Sonden laufen gegen einen **Loopback-Mock**: kein Providerrequest,
 * kein Schlüssel, kein Budget. Jede Sonde räumt ihr temporäres Verzeichnis auf.
 *
 * @module scripts/tk14-r31-disposal-probe
 */

import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { createBenchmarkTransport } from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';

const USAGE = Object.freeze({ prompt_tokens: 7000, completion_tokens: 200, total_tokens: 7200 });

/**
 * Ein Loopback-Mock, dessen **Header** und **Body** getrennt verzögert werden.
 *
 * Die Trennung ist der Punkt: `fetch()` löst mit den Headern auf, die Usage
 * kommt mit dem Body. Ein Host, der zwischen beiden disposed, sieht einen
 * laufenden Request ohne Messung.
 *
 * @param {object} [options]
 * @param {number} [options.headerDelayMs] Verzögerung bis zum Header
 * @param {number} [options.bodyDelayMs] zusätzliche Verzögerung bis zum Body
 * @returns {Promise<object>} der Mock
 */
export async function startRoute({ headerDelayMs = 0, bodyDelayMs = 0 } = {}) {
  const timers = new Set();
  const sockets = new Set();
  const later = (fn, ms) => {
    const timer = setTimeout(() => { timers.delete(timer); fn(); }, ms);
    timer.unref?.();
    timers.add(timer);
    return timer;
  };
  const seen = [];
  const server = createServer((request, response) => {
    sockets.add(response.socket ?? request.socket);
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      seen.push(Buffer.concat(chunks).toString('utf8'));
      later(() => {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.flushHeaders();
        later(() => {
          response.end(JSON.stringify({
            id: 'chatcmpl-r31',
            object: 'chat.completion',
            created: 0,
            model: 'm',
            choices: [{ index: 0, message: { role: 'assistant', content: 'the answer' }, finish_reason: 'stop' }],
            usage: USAGE,
          }));
        }, bodyDelayMs);
      }, headerDelayMs);
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    seen,
    route: `http://127.0.0.1:${server.address().port}/v1`,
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
 * Die Permits eines Ledgers, in Indexreihenfolge.
 *
 * @param {string} directory
 * @returns {Promise<object[]>}
 */
export async function permitsOnDisk(directory) {
  const files = await readdir(path.join(directory, 'permits')).catch(() => []);
  return Promise.all(files.sort().map(async (file) => (
    JSON.parse(await readFile(path.join(directory, 'permits', file), 'utf8'))
  )));
}

/**
 * Öffnet einen Ledger für die Sonde.
 *
 * @param {string} directory
 * @returns {Promise<PersistentEgressBudget>}
 */
async function openLedger(directory) {
  const ledger = new PersistentEgressBudget({
    ledgerPath: directory,
    maxRequests: 8,
    e3Approval: 'tk14-r31-offline-probe',
    humanE3Approved: true,
    label: 'r31-probe',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) throw new Error(`the probe ledger did not open: ${opened.code}`);
  return ledger;
}

/**
 * **Sonde 1** — kehrt `close()` zurück, während ein Permit noch `reserved` ist?
 *
 * Die Sonde blockiert den `settle`-Aufruf des **Transports** an der Grenze
 * zum Ledger, bis `close()` zurückgekehrt ist. Das ist genau der Zustand
 * „eine Abrechnung ist in flight, während die Sitzung disposed": ein echter
 * Host erzeugt ihn, wenn Antwort und Disposal im selben Tick liegen.
 *
 * @returns {Promise<object>} der Befund
 */
export async function probeCloseReturnsWithOpenPermit() {
  const route = await startRoute({ bodyDelayMs: 20 });
  const parent = await mkdtemp(path.join(tmpdir(), 'r31-probe-open-'));
  try {
    const real = await openLedger(path.join(parent, 'ledger'));
    let release;
    const gate = new Promise((resolve) => { release = resolve; });
    let settleEntered = false;
    let settleCalls = 0;
    const ledger = {
      arm: real.arm,
      reserve: (...args) => real.reserve(...args),
      amendMeasurement: (...args) => real.amendMeasurement(...args),
      report: (...args) => real.report(...args),
      // The **only** artificial delay: the transport's own settlement is held
      // at the ledger boundary, exactly where a slow disk would hold it. The
      // gate is released by the timer below, never by the probe's own order,
      // so the probe cannot deadlock against the property it measures.
      settle: async (...args) => {
        settleCalls += 1;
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
        { id: 'm', api: 'mco-r15-benchmark' },
        { systemPrompt: 's', messages: [{ role: 'user', content: 'q' }] },
        {},
      )) { /* the host reads */ }
    })();
    const deadline = Date.now() + 5_000;
    while (settleEntered !== true && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    // The writer is now inside the ledger boundary. `close()` must **join**
    // it, not return around it: the permit may not stay `reserved` behind a
    // session which already ended.
    const releaseTimer = setTimeout(() => { release(); }, 250);
    const closeStartedAt = Date.now();
    await owned.close({ graceMs: 0 });
    const closeReturnedAfterMs = Date.now() - closeStartedAt;
    clearTimeout(releaseTimer);
    const atClose = await permitsOnDisk(path.join(parent, 'ledger'));
    release();
    await reader.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 100));
    const afterExit = await permitsOnDisk(path.join(parent, 'ledger'));
    const openPermitAtCloseReturn = atClose.some((permit) => permit.outcome === 'reserved');
    return {
      probe: 'close-returns-with-open-permit',
      settleEntered,
      settleCalls,
      closeReturnedAfterMs,
      atCloseReturn: atClose.map((permit) => ({ index: permit.index, outcome: permit.outcome })),
      afterExit: afterExit.map((permit) => ({
        index: permit.index,
        outcome: permit.outcome,
        reportedTotalTokens: permit.usage?.reportedTotalTokens ?? null,
      })),
      openPermitAtCloseReturn,
      note: openPermitAtCloseReturn === true
        ? 'close() returned while a settlement was in flight and the permit was still reserved'
        : 'close() joined the settlement which was in flight: no permit was open when it returned',
    };
  } finally {
    await rm(parent, { recursive: true, force: true }).catch(() => undefined);
    await route.close();
  }
}

/**
 * **Sonde 2** — bleibt ein beantworteter Request `abandoned`?
 *
 * Der Header kommt **nach** dem Disposal. Der Permit wird damit ohne Status
 * und ohne Usage abgerechnet. Danach trifft die Antwort ein: die Usage wird
 * korrekt in den Permit geschrieben, aber die **Hochstufung** auf `ok`
 * entscheidet der Ledger anhand des **gespeicherten** Status — und der ist
 * `null`. Der Request bleibt `abandoned`, obwohl der Provider geantwortet und
 * abgerechnet hat.
 *
 * @returns {Promise<object>} der Befund
 */
export async function probeAnsweredRequestStaysAbandoned() {
  const route = await startRoute({ headerDelayMs: 250, bodyDelayMs: 0 });
  const parent = await mkdtemp(path.join(tmpdir(), 'r31-probe-promote-'));
  try {
    const ledger = await openLedger(path.join(parent, 'ledger'));
    const owned = createBenchmarkTransport({
      ledger, route: route.route, modelId: 'm', providerName: 'p',
    });
    const reader = (async () => {
      for await (const _event of owned.transport(
        { id: 'm', api: 'mco-r15-benchmark' },
        { systemPrompt: 's', messages: [{ role: 'user', content: 'q' }] },
        {},
      )) { /* the host reads */ }
    })();
    await new Promise((resolve) => setTimeout(resolve, 60));
    await owned.close({ graceMs: 0 });
    await reader.catch(() => undefined);
    await new Promise((resolve) => setTimeout(resolve, 700));
    const permits = await permitsOnDisk(path.join(parent, 'ledger'));
    const [permit] = permits;
    return {
      probe: 'answered-request-stays-abandoned',
      permits: permits.length,
      outcome: permit?.outcome ?? null,
      status: permit?.status ?? null,
      reportedTotalTokens: permit?.usage?.reportedTotalTokens ?? null,
      lostMeasurement: permit?.usage === undefined || permit?.usage === null,
      stopRuleFires: permit?.outcome === 'abandoned',
      note: permit?.outcome === 'ok'
        ? 'the answered request is `ok` with its measurement: the promotion read the status the answer carried'
        : 'the request was answered and its usage was recorded, but the permit still reads abandoned',
    };
  } finally {
    await rm(parent, { recursive: true, force: true }).catch(() => undefined);
    await route.close();
  }
}

/**
 * Läuft **beide** Sonden und entscheidet die Vorbedingung.
 *
 * @returns {Promise<object>}
 */
export async function runDisposalProbes() {
  const openPermit = await probeCloseReturnsWithOpenPermit();
  const promotion = await probeAnsweredRequestStaysAbandoned();
  const problems = [];
  if (openPermit.openPermitAtCloseReturn === true) {
    problems.push('close() returned while a permit was still `reserved`');
  }
  if (promotion.outcome !== 'ok') {
    problems.push(`an answered request still reads \`${promotion.outcome}\` after its usage arrived`);
  }
  return {
    schema: 'mco-r31-disposal-probe/v1',
    at: new Date().toISOString(),
    providerRequests: 0,
    probes: [openPermit, promotion],
    problems,
    verdict: problems.length === 0 ? 'DISPOSAL_ACCOUNTING_PROVEN' : 'DISPOSAL_ACCOUNTING_DEFECTIVE',
  };
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isMain) {
  const result = await runDisposalProbes();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.verdict === 'DISPOSAL_ACCOUNTING_PROVEN' ? 0 : 2;
}
