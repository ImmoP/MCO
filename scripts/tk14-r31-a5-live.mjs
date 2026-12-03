#!/usr/bin/env node
/**
 * TK-14 / R31-A5 — der **Live-Mikrotest**: zwei echte Providerrequests, ein
 * Disposal, ein Urteil.
 *
 * ## Warum kein Host
 *
 * Der Host wurde **gemessen** (Bericht §3): er lässt sich nicht
 * deterministisch in zwei parallele Providerrequests steuern — ein
 * `task`-Turn mit zwei Subagenten erzeugte **einen** Request, und ein
 * Hostlauf würde das Budget von vier Requests mit Rauschen verbrauchen, ohne
 * das Fenster herzustellen. Der Mikrotest spricht deshalb **direkt** mit der
 * gepinnten Providerroute, durch **denselben** Transport, **denselben**
 * Ledger und **dasselbe** Fenster wie der Offline-Lauf.
 *
 * Was damit **nicht** belegt ist: dass der Host seine Session zur richtigen
 * Zeit disposed. Das bleibt die Aussage des R31-Canary (A4). Die Aussage
 * dieses Tests ist enger und ehrlicher: **ein Request, der beim `close()` des
 * Transports auf der Leitung steht, wird abgerechnet, und seine späte Messung
 * geht nicht verloren.**
 *
 * ## Der Draht: ein Loopback-Relais, der den Body zurückhält
 *
 * `127.0.0.1` → Relais → `http://100.64.0.10:2100/v1/chat/completions`.
 *
 * Der Transport sieht `127.0.0.1` und spricht **ausschließlich** mit dem
 * Relais; das Relais spricht mit **genau einer** Adresse, die im Plan steht.
 * Es hält die Antwort-Bodies beider Requests zurück, gibt den ersten **nach**
 * dem Return von `close()` frei und den zweiten **nie**.
 *
 * **Der Relais zählt selbst.** Er ist die Gegenprobe zum Ledger: was er
 * gesehen hat, ist die Zahl, mit der der Ledger übereinstimmen muss.
 *
 * ## Die Freigabe
 *
 * Ohne `--e3-release <token>` **und** `--i-have-e3-approval` startet dieser
 * Lauf **keinen** Socket. Der Token wird **nicht** protokolliert und **nicht**
 * gespeichert; nur sein SHA-256 steht im Bericht — wie im Ledger.
 *
 * ## Die Herkunft des Schlüssels
 *
 * Der Schlüssel kommt aus `MANIFEST_API_KEY` in die Umgebung **dieses**
 * Prozesses. Er wird nie in eine Datei geschrieben, nie protokolliert und nie
 * in den Bericht übernommen.
 *
 * @module scripts/tk14-r31-a5-live
 */

import { createHash } from 'node:crypto';
import { createServer } from 'node:http';
import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import { consumptionOf, stateOf } from './tk14-r25-consumption.mjs';
import {
  A5_ARM,
  A5_BUDGET,
  A5_WIRE_MODEL,
  A5_REPORT_SCHEMA,
  A5_RUN_CODES,
  a5Paths,
  checkBudgetConsistency,
  checkPathSeparation,
  evaluateA5,
  implementationDigest,
  planDigest,
} from './tk14-r31-a5-protocol.mjs';
import { permitsOnDisk, runWindow } from './tk14-r31-a5-window.mjs';
import { R31_MODEL, R31_RUNTIME } from './tk14-r31-protocol.mjs';
import { verifyOmpRuntime } from './tk14-r17-runtime-guard.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** Der Name der Umgebungsvariablen, die den Schlüssel trägt — nie ihr Wert. */
export const A5_KEY_VARIABLE = 'MANIFEST_API_KEY';

/** Die gepinnte Zielroute des Relais. */
export const A5_UPSTREAM = R31_MODEL.route;

/** Die **eine** Adresse, mit der das Relais sprechen darf. */
const UPSTREAM_HOST = '100.64.0.10';

/** Der Pfad, unter dem das Relais die Route des Transports bedient. */
const RELAY_BASE_PATH = '/v1';

/**
 * Das **Relais**: nimmt den Request auf `127.0.0.1` an, leitet ihn an **genau
 * eine** Adresse weiter und hält die Antwort-Bodies zurück.
 *
 * Jeder Request wird **einmal** weitergereicht — ein `fetch`, ein Versuch,
 * keine Schleife, kein Retry. Der Relais folgt **keinem** Redirect: ein
 * Redirect wäre ein zweiter Request.
 *
 * `release(index)` ist **erst** möglich, wenn die Antwort des Providers da
 * ist. Vorher antwortet es mit `false` — ein Lauf, der zu früh freigibt, würde
 * das Relais testen und nicht den Provider.
 *
 * @param {object} options
 * @param {string} [options.upstream] die Zielroute
 * @param {string} options.apiKey der Schlüssel, nur im Kopf des Requests
 * @returns {Promise<object>} das Relais
 */
export async function startRelay({ upstream = A5_UPSTREAM, apiKey, allowLoopbackUpstream = false }) {
  const target = new URL(upstream);
  // The pin is the whole point: the relay speaks to **one** host. The single
  // exception is a loopback upstream, and only when the caller asks for it —
  // that is the rehearsal seam, and it stays inside the machine.
  const loopbackUpstream = allowLoopbackUpstream === true
    && ['127.0.0.1', 'localhost', '[::1]'].includes(target.hostname);
  if (loopbackUpstream !== true && target.hostname !== UPSTREAM_HOST) {
    throw new TypeError(`${A5_RUN_CODES.NON_LOOPBACK}: the relay may only speak to ${UPSTREAM_HOST}`);
  }
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    throw new TypeError(`${A5_RUN_CODES.NO_KEY}: the relay needs ${A5_KEY_VARIABLE}`);
  }
  const seen = [];
  const sockets = new Set();
  /** index → the withheld body, once the provider answered. */
  const pending = new Map();
  /** index → the body text, once the provider answered. */
  const withheld = new Map();
  let open = 0;
  let peakOpen = 0;
  let closed = false;

  const server = createServer((request, response) => {
    sockets.add(response.socket ?? request.socket);
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', async () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const index = seen.length;
      const suffix = request.url.slice(RELAY_BASE_PATH.length) || '';
      const forwarded = new URL(`${target.pathname}${suffix}`, target).toString();
      open += 1;
      peakOpen = Math.max(peakOpen, open);
      seen.push({
        index,
        at: Date.now(),
        sha256: createHash('sha256').update(body, 'utf8').digest('hex'),
        url: forwarded,
      });
      try {
        const upstreamResponse = await fetch(forwarded, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${apiKey}`,
          },
          body,
          redirect: 'manual',
        });
        if (upstreamResponse.status < 200 || upstreamResponse.status >= 300) {
          // A failed upstream is **not** withheld: the transport must record
          // the status it got, and the ledger must show the failure.
          const text = await upstreamResponse.text();
          open -= 1;
          response.writeHead(upstreamResponse.status, { 'content-type': 'application/json' });
          response.end(text);
          return;
        }
        const text = await upstreamResponse.text();
        response.writeHead(upstreamResponse.status, {
          'content-type': upstreamResponse.headers.get('content-type') ?? 'application/json',
        });
        response.flushHeaders();
        // The **body is withheld**: the answer exists on this machine and is
        // handed to the transport only when the run says so.
        withheld.set(index, text);
        pending.set(index, () => {
          open -= 1;
          if (closed !== true) response.end(text);
        });
      } catch (error) {
        open -= 1;
        response.writeHead(502, { 'content-type': 'application/json' });
        response.end(JSON.stringify({ error: { message: error?.message ?? String(error) } }));
      }
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  const port = server.address().port;
  return {
    seen,
    get open() { return open; },
    get peakOpen() { return peakOpen; },
    /** Whether the provider answered this request and its body is withheld. */
    has(index) {
      return pending.has(index);
    },
    /** The withheld body of one request, for the report (never the prompt). */
    withheldBody(index) {
      return withheld.get(index) ?? null;
    },
    localRoute: `http://127.0.0.1:${port}${RELAY_BASE_PATH}`,
    /**
     * Hands the withheld body of this request to the transport.
     *
     * @param {number} index
     * @returns {boolean} whether the body existed
     */
    release(index) {
      const answer = pending.get(index);
      if (answer === undefined) return false;
      pending.delete(index);
      answer();
      return true;
    },
    /** Drops every withheld body and every socket: those answers never exist. */
    async drop() {
      closed = true;
      pending.clear();
      for (const socket of sockets) socket?.destroy();
      sockets.clear();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}

/**
 * Die **Vorbedingungen**, bevor ein Socket entsteht. Jede ist ein Nein.
 *
 * @param {object} options
 * @returns {object} die Entscheidung
 */
export function checkLivePreconditions({
  root, e3Release, acknowledged, apiKey, runtime,
} = {}) {
  const problems = [];
  if (typeof e3Release !== 'string' || e3Release.length === 0) {
    problems.push({ code: A5_RUN_CODES.NO_RELEASE, note: 'no E3 release token: no provider request' });
  }
  if (acknowledged !== true) {
    problems.push({
      code: A5_RUN_CODES.NO_RELEASE,
      note: 'the operator did not acknowledge the E3 approval (`--i-have-e3-approval`)',
    });
  }
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    problems.push({ code: A5_RUN_CODES.NO_KEY, note: `the route needs ${A5_KEY_VARIABLE}` });
  }
  if (runtime?.ok !== true || runtime.sha256 !== R31_RUNTIME.sha256
    || runtime.version !== R31_RUNTIME.version) {
    problems.push({ code: A5_RUN_CODES.NO_ROUTE, note: 'the runtime on disk is not the pinned one' });
  }
  const paths = typeof root === 'string' && root.length > 0 ? a5Paths({ root }) : null;
  if (paths === null) {
    problems.push({
      code: A5_RUN_CODES.INSIDE_REPOSITORY,
      note: 'a study root outside the repository is required',
    });
  } else {
    for (const problem of checkPathSeparation(paths).problems) {
      problems.push({ code: A5_RUN_CODES.OVERLAP, note: problem });
    }
  }
  for (const problem of checkBudgetConsistency().problems) {
    problems.push({ code: A5_RUN_CODES.NO_BUDGET, note: problem });
  }
  return { ok: problems.length === 0, problems, paths };
}

/**
 * Der Bericht eines Laufs, der **nicht** gestartet ist.
 *
 * Er trägt dieselbe Form wie ein gelaufener Bericht und das Urteil
 * `NOT_READY`, damit ein Preflight ihn ohne Sonderfall liest.
 *
 * @param {object[]} problems
 * @returns {object}
 */
function notReady(problems) {
  return {
    schema: A5_REPORT_SCHEMA,
    source: 'live',
    at: new Date().toISOString(),
    plan: {
      version: 'mco-r31-a5-disposal-v1',
      digest: planDigest(),
      implementationDigest: implementationDigest(),
    },
    providerRequests: 0,
    verdict: {
      schema: 'mco-r31-a5-verdict/v1',
      verdict: 'NOT_READY',
      windowObserved: false,
      accounting: false,
      facts: {},
      problems: problems.map((problem) => problem.code),
      reasons: problems.map((problem) => problem.note),
      rule: 'NOT_READY when the run could not start. The run is not repeated.',
    },
  };
}

/**
 * Führt den Live-Mikrotest aus.
 *
 * @param {object} options
 * @param {string} options.root das Studien-Wurzelverzeichnis außerhalb des Repositorys
 * @param {string} options.e3Release der Freigabetoken (nie protokolliert)
 * @param {boolean} options.acknowledged die ausdrückliche Bestätigung
 * @param {string|null} [options.apiKey] der Schlüssel aus der Umgebung
 * @param {string} [options.ompExe] die gepinnte Runtime
 * @returns {Promise<object>} der Bericht
 */
export async function runLive({
  root, e3Release, acknowledged,
  apiKey = process.env[A5_KEY_VARIABLE] ?? null,
  ompExe = path.join(REPO, R31_RUNTIME.relativePath),
  rehearsal = null,
} = {}) {
  const rehearsalKey = rehearsal?.apiKey ?? 'rehearsal-not-a-key';
  const runtime = await verifyOmpRuntime(ompExe).catch(() => ({ ok: false }));
  const preconditions = checkLivePreconditions({
    root,
    e3Release,
    acknowledged,
    apiKey: rehearsal === null ? apiKey : rehearsalKey,
    runtime,
  });
  if (preconditions.ok !== true) return notReady(preconditions.problems);

  const paths = preconditions.paths;
  await mkdir(paths.results, { recursive: true });

  const ledger = new PersistentEgressBudget({
    ledgerPath: paths.ledger,
    maxRequests: A5_BUDGET.providerRequests,
    e3Approval: e3Release,
    humanE3Approved: true,
    label: 'mco-r31-a5-live',
    arm: A5_ARM,
    armLimits: { [A5_ARM]: A5_BUDGET.deliberate },
    experimentId: 'mco-r31-a5-live',
  });
  const opened = await ledger.open();
  if (opened.ok !== true) {
    return notReady([{ code: opened.code, note: `the ledger did not open: ${opened.code}` }]);
  }
  const spent = (await ledger.report()).requests;
  if (spent !== 0) {
    return notReady([{
      code: A5_RUN_CODES.ALREADY_SPENT,
      note: `the ledger already holds ${spent} permit(s): a second run is a different run`,
    }]);
  }

  const relay = rehearsal === null
    ? await startRelay({ apiKey })
    : await startRelay({
      upstream: rehearsal.upstream,
      apiKey: rehearsalKey,
      allowLoopbackUpstream: true,
    });
  let window;
  try {
    window = await runWindow({
      ledger,
      ledgerPath: paths.ledger,
      route: relay.localRoute,
      fetchImpl: fetch,
      // The **model on the wire**. The first A5 live run sent `"model":"m"`:
      // an id the route does not serve. Its answer carried a usage block of
      // zeros, which the verdict read as a confirmed measurement of 0 tokens —
      // a zero that was never measured. The id below is the one every executed
      // experiment on this route reported (`A5_WIRE_MODEL`); the report names
      // both it and the plan constant so the difference is visible, not
      // silent.
      wireModelId: A5_WIRE_MODEL,
      releaseFirst: async () => {
        // The release is only possible once the **provider** answered: before
        // that the relay has no body, and a run which released early would be
        // measuring the relay instead of the provider.
        const deadline = Date.now() + 180_000;
        while (relay.has(0) !== true) {
          if (Date.now() > deadline) {
            throw new Error(`${A5_RUN_CODES.NO_WINDOW}: the provider never answered request 0`);
          }
          await new Promise((resolve) => setTimeout(resolve, 5));
        }
        relay.release(0);
      },
      stopSecond: async () => relay.drop(),
    });
  } finally {
    await relay.drop().catch(() => undefined);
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
  // The **echo of the route** for every request, keyed by the body digest the
  // journal already carries. A report which says "the total was 0" without
  // saying what the route answered is unauditable: the reader cannot tell a
  // route which reported zeros from a measurement which failed.
  const echoes = new Map(window.journal.lines
    .filter((line) => line.event === 'body' && line.echo !== undefined)
    .map((line) => [line.sha256, line.echo]));
  const usageAudit = permits.map((permit) => {
    const echo = echoes.get(permit.bodySha256 ?? permit.sha256 ?? '') ?? null;
    const usage = permit.usage ?? null;
    return {
      index: permit.index,
      class: permit.class,
      // The body digest is the link between a permit and this route's answer.
      bodySha256: permit.bodySha256 ?? permit.sha256 ?? null,
      reportedTotalTokens: usage?.reportedTotalTokens ?? null,
      // The three readings which must never be confused:
      routeAnsweredModel: echo?.model ?? null,
      routeHasUsageBlock: echo?.hasUsage ?? null,
      routeTotalTokens: echo?.totalTokens ?? null,
      // An all-zero usage is a **reported zero**, not an absence. It is
      // flagged here so no reader mistakes it for a measurement of real
      // consumption; the verdict refuses to count it as the late answer.
      zeroUsage: usage !== null && usage !== undefined
        && usage.inputTokens === 0 && usage.outputTokens === 0
        && usage.reportedTotalTokens === 0,
    };
  });
  const body = {
    schema: A5_REPORT_SCHEMA,
    source: rehearsal === null ? 'live' : 'rehearsal',
    at: new Date().toISOString(),
    plan: {
      version: 'mco-r31-a5-disposal-v1',
      digest: planDigest(),
      implementationDigest: implementationDigest(),
      runtime: { version: runtime.version, sha256: runtime.sha256 },
      upstream: rehearsal === null ? A5_UPSTREAM : rehearsal.upstream,
      // The model the run **asks for**, next to the one the plan pins. They
      // are the same value; the report carries both so a reader does not have
      // to trust the code path.
      wireModel: A5_WIRE_MODEL,
      // The plan's own constant. It is **unproven** against this route and is
      // reported next to the id which travels, so a reader can see that the
      // two differ — a silent substitution would be a measurement defect of
      // its own.
      plannedWireModel: R31_MODEL.wireModelId,
      approvalSha256: rehearsal === null
        ? createHash('sha256').update(e3Release, 'utf8').digest('hex')
        : null,
    },
    run: {
      hostsSpawned: 0,
      providerRequests: relay.seen.length,
      peakParallel: relay.peakOpen,
      retry: { enabled: false, maxRetries: 0, modelFallback: false },
    },
    disposal: {
      at: window.disposalAt,
      cause: 'engineered',
      // The transport's own snapshot of the disposal instant. It is written by
      // a different component than the journal above, and the two must agree.
      transportAt: window.transportDisposedAt,
      openAtDisposal: window.transportOpenAtDisposal,
    },
    close: { enterAt: window.closeEnterAt, returnAt: window.closeReturnAt },
    journal: window.journal.lines,
    attempts: window.attempts,
    permits,
    amendments: window.amendments,
    consumption,
    usageAudit,
  };
  const verdict = evaluateA5(body);
  const report = { ...body, verdict };
  await writeFile(
    path.join(paths.results, 'live-report.json'),
    `${JSON.stringify(report, null, 2)}\n`,
    'utf8',
  );
  return report;
}

/**
 * Die Kommandozeile. Sie verlangt **beides**: den Token und die ausdrückliche
 * Bestätigung. Ohne sie startet der Lauf keinen Socket.
 *
 * @param {string[]} argv
 * @returns {Promise<object>} der Bericht
 */
export async function runCli(argv = process.argv.slice(2)) {
  const { values } = parseArgs({
    args: argv,
    options: {
      root: { type: 'string' },
      'e3-release': { type: 'string' },
      'i-have-e3-approval': { type: 'boolean', default: false },
      'omp-exe': { type: 'string' },
      json: { type: 'boolean', default: false },
    },
    allowPositionals: false,
  });
  const report = await runLive({
    root: values.root,
    e3Release: values['e3-release'],
    acknowledged: values['i-have-e3-approval'] === true,
    ompExe: values['omp-exe'],
  });
  process.stdout.write(values.json === true
    ? `${JSON.stringify(report, null, 2)}\n`
    : `mco-r31-a5-live: ${report.verdict.verdict} — providerRequests ${report.providerRequests ?? 0}\n`);
  return report;
}

const isMain = process.argv[1] && path.resolve(process.argv[1]) === import.meta.filename;
if (isMain) {
  const report = await runCli();
  process.exitCode = report.verdict.verdict === 'PASS' ? 0 : 2;
}
