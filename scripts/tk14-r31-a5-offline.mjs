#!/usr/bin/env node
/**
 * TK-14 / R31-A5 — die **deterministische Offline-Reproduktion** des Fensters.
 *
 * ## Was hier läuft — und was nicht
 *
 * Ein Loopback-Mock (`127.0.0.1`), **kein** Provider, **kein** Schlüssel,
 * **kein** Hoststart. Transport, Ledger, Fenster und Urteil sind die **echten**
 * Module; nur der Draht endet im Mock. Damit ist das Fenster reproduzierbar,
 * bevor irgendetwas die Maschine verlässt.
 *
 * ## Was der Offline-Lauf belegt — und was nicht
 *
 * Er belegt die **Urteilsregel**: dass {@link evaluateA5} ein Fenster mit
 * zwei laufenden Requests, einer späten Messung und einem unbekannten Rest
 * als `PASS` erkennt — und dass dieselbe Regel ein Fenster ohne
 * In-flight-Beobachtung **nicht** als `PASS` durchlässt (der Negativfall ist
 * in `test/tk14-r31-a5.test.mjs` gepinnt). Er belegt **nicht**, dass ein
 * echter Provider das Fenster erzeugt; das ist der Live-Lauf.
 *
 * @module scripts/tk14-r31-a5-offline
 */

import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import { consumptionOf, stateOf } from './tk14-r25-consumption.mjs';
import {
  A5_ARM,
  A5_BUDGET,
  A5_REPORT_SCHEMA,
  A5_WIRE_MODEL,
  a5Paths,
  evaluateA5,
  implementationDigest,
  planDigest,
} from './tk14-r31-a5-protocol.mjs';
import { permitsOnDisk, runWindow, startMock } from './tk14-r31-a5-window.mjs';

/**
 * Führt das Fenster offline aus.
 *
 * @param {object} [options]
 * @param {string} [options.root] das Wurzelverzeichnis; ohne Angabe ein Tempdir
 * @returns {Promise<object>} der Bericht mit Urteil
 */
export async function runOffline({ root } = {}) {
  const parent = root === undefined
    ? await mkdtemp(path.join(tmpdir(), 'mco-r31-a5-offline-'))
    : path.resolve(root);
  const ownsParent = root === undefined;
  const paths = a5Paths({ root: path.join(parent, 'study') });
  await mkdir(paths.ledger, { recursive: true });
  await mkdir(paths.results, { recursive: true });

  const mock = await startMock();
  const ledger = new PersistentEgressBudget({
    ledgerPath: paths.ledger,
    maxRequests: A5_BUDGET.providerRequests,
    e3Approval: 'tk14-r31-a5-offline',
    humanE3Approved: true,
    label: 'mco-r31-a5-offline',
    arm: A5_ARM,
    armLimits: { [A5_ARM]: A5_BUDGET.deliberate },
    experimentId: 'tk14-r31-a5-offline',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) throw new Error(`the ledger did not open: ${opened.code}`);

  let window;
  try {
    window = await runWindow({
      ledger,
      ledgerPath: paths.ledger,
      route: mock.route,
      fetchImpl: fetch,
      // The same model id the live run sends. The offline run measures the
      // window, but it must not measure a request the plan would never make:
      // a mock which answers any id would hide a mismatch the route rejects.
      wireModelId: A5_WIRE_MODEL,
      releaseFirst: async () => {
        // The mock **has** the answer already (headers were sent); the body is
        // withheld until now. Waiting on `seen` would be a guess — the mock
        // records synchronously when the body arrived.
        mock.answer(0);
      },
      stopSecond: async () => mock.close(),
    });
  } finally {
    await mock.close().catch(() => undefined);
  }

  const permits = (await permitsOnDisk(paths.ledger)).map((permit) => ({
    ...permit,
    class: stateOf(permit).state,
    tokens: permit.usage?.reportedTotalTokens ?? null,
  }));
  const consumption = consumptionOf(permits.map((permit) => ({
    ...permit,
    spent: permit.outcome !== 'refused',
  })));
  const body = {
    schema: A5_REPORT_SCHEMA,
    source: 'offline',
    at: new Date().toISOString(),
    plan: {
      version: 'mco-r31-a5-disposal-v1',
      digest: planDigest(),
      implementationDigest: implementationDigest(),
    },
    run: {
      hostsSpawned: 0,
      providerRequests: 0,
      requestsToMock: mock.seen.length,
      retry: { enabled: false, maxRetries: 0, modelFallback: false },
    },
    disposal: {
      at: window.disposalAt,
      cause: 'engineered',
      // The transport's own snapshot of the disposal instant, next to the
      // harness's journal. The two are written by different components and
      // have to agree — an agreement produced by a single writer proves
      // nothing.
      transportAt: window.transportDisposedAt,
      openAtDisposal: window.transportOpenAtDisposal,
    },
    close: { enterAt: window.closeEnterAt, returnAt: window.closeReturnAt },
    journal: window.journal.lines,
    attempts: window.attempts,
    permits,
    amendments: window.amendments,
    consumption,
  };
  const verdict = evaluateA5(body);
  const report = { ...body, verdict };
  await writeFile(
    path.join(paths.results, 'offline-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );
  if (ownsParent) await rm(parent, { recursive: true, force: true });
  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isMain) {
  const result = await runOffline();
  process.stdout.write(`${JSON.stringify(result, null, 2)}\n`);
  process.exitCode = result.verdict.verdict === 'PASS' ? 0 : 2;
}
