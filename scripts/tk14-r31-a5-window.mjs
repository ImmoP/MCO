#!/usr/bin/env node
/**
 * TK-14 / R31-A5 — das **gemeinsame Fenster** von Offline- und Live-Lauf.
 *
 * ## Warum ein Modul
 *
 * Der Offline-Lauf und der Live-Lauf dürfen sich **nur** im Draht
 * unterscheiden: dort endet der eine im Loopback-Mock, der andere in einem
 * Relais zur gepinnten Providerroute. Alles andere — der Transport, der
 * Ledger, die Reihenfolge des Fensters, das Journal — ist **dieselbe**
 * Implementierung. Ein zweites Fenster wäre ein zweiter Test.
 *
 * ## Was instrumentiert wird — und warum genau dort
 *
 * | Grenze | Wrapper | Ereignis |
 * |---|---|---|
 * | Permit | `reserve` | `reserve` |
 * | Socket | `fetchImpl` **vor** dem Aufruf | `dispatch` (mit dem SHA-256 des Körpers) |
 * | Antwort-Header | `fetchImpl` nach dem Aufruf | `headers` |
 * | **Body-Übergabe** | `response.text()` | `body` |
 * | Abrechnung | `settle` / `amendMeasurement` | `settle-enter`, `settle-exit` |
 *
 * Der `dispatch`-Eintrag steht **vor** `fetch`: ein Request, der den Prozess
 * dazwischen verlässt, hat einen Permit und **keinen** Dispatch. Genau diese
 * Grenze unterscheidet „niemals gesendet" von „gesendet und verloren".
 *
 * Der `body`-Eintrag ist die Grenze, die A5 verlangt. `headers` sagt, dass die
 * Route geantwortet hat; `body` sagt, dass der **Transport** die Antwort hat.
 * Ein Request, den `close()` abrechnet, während sein Body noch auf der Leitung
 * liegt, ist **in flight** — und genau das ist der Zustand, den der
 * R31-Defekt falsch abrechnete. Den Attempt des Transports zu protokollieren
 * statt der Body-Übergabe würde „beantwortet" für einen Body melden, den
 * niemand gelesen hat.
 *
 * Jede Abrechnungszeile trägt den SHA-256 des Körpers **ihres** Requests. Die
 * Zuordnung entsteht aus dem Attempt des Transports (Index → Körper), nicht
 * aus der Reihenfolge der Dateien: eine Reihenfolge ist kein Beleg.
 *
 * ## Das Fenster, deterministisch
 *
 * 1. Zwei Requests werden gestartet; beide melden `dispatch`.
 * 2. Der Lauf wartet auf das **beobachtbare** Ereignis „zwei Dispatchs", nie
 *    auf eine geratene Dauer.
 * 3. `close()` beginnt — beide Requests sind dispatcht und unbeantwortet.
 * 4. Die Antwort des **ersten** Requests wird **erst nach** dem Return von
 *    `close()` freigegeben. Sie muss als Messung nachgetragen werden (E3).
 * 5. Die Antwort des **zweiten** kommt nie an. Sein Permit bleibt ohne
 *    Messung und trägt eine R25-Klasse (E7).
 *
 * Schritt 4 ist keine Wettlaufbedingung: die Freigabe liegt **nach** dem
 * `await close()` im selben Programmablauf. Der Test kann das Fenster nicht
 * verfehlen, und er kann es nicht herbeiführen, ohne dass die Beobachtung
 * stimmt.
 *
 * @module scripts/tk14-r31-a5-window
 */

import { createHash } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import path from 'node:path';

import { createBenchmarkTransport } from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';

/** Die Usage des Offline-Mocks. */
const MOCK_USAGE = Object.freeze({
  prompt_tokens: 7000, completion_tokens: 200, total_tokens: 7200,
});

/**
 * Öffnet ein **Journal** und gibt ihm eine monotone Uhr.
 *
 * @param {object} [options]
 * @param {number} [options.t0] die Basis
 * @returns {object} das Journal
 */
export function createJournal({ t0 = Date.now() } = {}) {
  const lines = [];
  return {
    t0,
    lines,
    /** The current instant, on the journal's clock. */
    at() {
      return Date.now() - t0;
    },
    /** Appends one line. */
    add(event, fields = {}) {
      const line = { event, ms: Date.now() - t0, ...fields };
      lines.push(line);
      return line;
    },
    /** The lines of one event. */
    of(event) {
      return lines.filter((line) => line.event === event);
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
 * Der **Ledger-Wrapper**: jede Abrechnung ist sichtbar, jede Änderung wird
 * mitgeschrieben, und ein Permit, der bereits eine Usage trug, wird als
 * **doppelt abgerechnet** markiert.
 *
 * Der Wrapper ändert **nichts** am Verhalten des Ledgers: er reicht jeden
 * Aufruf durch und schreibt nur.
 *
 * @param {object} options
 * @param {object} options.ledger der echte Ledger
 * @param {object} options.journal das Journal
 * @param {string} options.ledgerPath das Verzeichnis des Ledgers
 * @param {object[]} options.amendments die Liste der Änderungen
 * @param {(index: number) => string|null} [options.shaOf]
 *   der Körper des Requests, der diesen Permit hält
 * @returns {object} der Ledger, den der Transport sieht
 */
export function instrumentLedger({
  ledger, journal, ledgerPath, amendments, shaOf = () => null,
}) {
  return {
    get arm() { return ledger.arm; },
    reserve: async (purpose) => {
      const permit = await ledger.reserve(purpose);
      journal.add('reserve', {
        index: permit.index, ok: permit.ok === true, code: permit.code ?? null,
      });
      return permit;
    },
    settle: async (index, outcome) => {
      journal.add('settle-enter', {
        index, sha256: shaOf(index), change: 'lifecycle', outcome: outcome?.outcome ?? null,
      });
      const changed = await ledger.settle(index, outcome);
      journal.add('settle-exit', {
        index, sha256: shaOf(index), change: 'lifecycle', outcome: outcome?.outcome ?? null,
      });
      return changed;
    },
    amendMeasurement: async (index, measurement) => {
      const before = (await permitsOnDisk(ledgerPath))
        .find((permit) => permit.index === index) ?? null;
      journal.add('settle-enter', {
        index, sha256: shaOf(index), change: 'measurement', outcome: 'amend',
      });
      const changed = await ledger.amendMeasurement(index, measurement);
      journal.add('settle-exit', {
        index, sha256: shaOf(index), change: 'measurement', outcome: 'amend',
      });
      // The fact E5 checks: a permit which already carried a usage may never
      // be amended again. `hadUsage` is read **before** the amendment, so it
      // cannot be confused with its result.
      amendments.push({
        index,
        hadUsage: before?.usage !== undefined && before?.usage !== null,
        written: changed === true,
      });
      return changed;
    },
    report: (...args) => ledger.report(...args),
  };
}

/**
 * The **echo of the route**, as far as it can be read from an answer body.
 *
 * The A5 judgement has to be able to tell *"the route reported a usage"* from
 * *"the route answered something which carried zeros"*. Without this record a
 * zero-usage run is unauditable: the report says the total was 0 and nothing
 * else.
 *
 * @param {string} text the answer body
 * @returns {object} the echo — model id, whether a usage block existed, and its values
 */
function routeEcho(text) {
  try {
    const body = JSON.parse(text);
    const usage = body !== null && typeof body === 'object' ? body.usage : undefined;
    return {
      model: typeof body?.model === 'string' ? body.model : null,
      id: typeof body?.id === 'string' ? body.id : null,
      hasChoices: Array.isArray(body?.choices) && body.choices.length > 0,
      hasUsage: usage !== null && typeof usage === 'object',
      promptTokens: typeof usage?.prompt_tokens === 'number' ? usage.prompt_tokens : null,
      completionTokens: typeof usage?.completion_tokens === 'number' ? usage.completion_tokens : null,
      totalTokens: typeof usage?.total_tokens === 'number' ? usage.total_tokens : null,
      errorCode: typeof body?.error?.code === 'string' ? body.error.code : null,
    };
  } catch {
    return { model: null, id: null, hasChoices: false, hasUsage: false,
      promptTokens: null, completionTokens: null, totalTokens: null, errorCode: null };
  }
}

/**
 * The **fetch-Wrapper**: er schreibt den Dispatch **vor** dem Socket, die
 * Header, sobald sie da sind, die **Body-Übergabe**, sobald der Transport
 * den Körper liest — und den **Echo der Route**, damit ein Nullwert
 * nachprüfbar bleibt.
 *
 * @param {object} options
 * @param {typeof fetch} options.fetchImpl der echte fetch
 * @param {object} options.journal das Journal
 * @returns {typeof fetch} der fetch, den der Transport sieht
 */
export function instrumentFetch({ fetchImpl, journal }) {
  return async (url, init = {}) => {
    const body = typeof init.body === 'string' ? init.body : '';
    const sha256 = createHash('sha256').update(body, 'utf8').digest('hex');
    // The **model the wire carries**, read from the body which is about to
    // leave. A run which asks for a model the plan does not name is a
    // different experiment, and the journal is where that becomes visible.
    let wireModel = null;
    try { wireModel = typeof JSON.parse(body)?.model === 'string' ? JSON.parse(body).model : null; } catch { wireModel = null; }
    journal.add('dispatch', { sha256, url: String(url), wireModel });
    const response = await fetchImpl(url, init);
    journal.add('headers', { sha256, status: response.status });
    // The **body hand-off**: this is the instant the transport holds the
    // answer. Everything before it is a request still in flight.
    const readText = response.text.bind(response);
    Object.defineProperty(response, 'text', {
      configurable: true,
      value: async () => {
        const text = await readText();
        journal.add('body', {
          sha256,
          status: response.status,
          bytes: Buffer.byteLength(text, 'utf8'),
          // The route's own account of the answer. It is an **observation**,
          // never a verdict: `hasUsage: true` with a zero total is a route
          // which said zero, and the report has to be able to say that.
          echo: routeEcho(text),
        });
        return text;
      },
    });
    return response;
  };
}

/**
 * Führt **das Fenster** aus.
 *
 * Der Aufrufer liefert Ledger, Route und fetch; ob dahinter ein Mock oder ein
 * Provider steht, ändert an diesem Ablauf **nichts**.
 *
 * @param {object} options
 * @param {object} options.ledger der geöffnete Ledger
 * @param {string} options.ledgerPath sein Verzeichnis
 * @param {string} options.route die Route des Transports
 * @param {typeof fetch} options.fetchImpl der fetch (roh oder Relais)
 * @param {() => Promise<void>} options.releaseFirst gibt die Antwort des ersten Requests frei
 * @param {() => Promise<void>} [options.stopSecond]
 *   beendet den zweiten Draht, nachdem `close()` zurückgekehrt ist
 * @returns {Promise<object>} Journal, Attempts, Amendments, Grenzen
 */
export async function runWindow({
  ledger, ledgerPath, route, fetchImpl, releaseFirst, stopSecond, wireModelId = null,
}) {
  const journal = createJournal();
  const amendments = [];
  /** index → body SHA-256, learned from the transport's own attempts. */
  const shaByIndex = new Map();
  const instrumented = instrumentLedger({
    ledger,
    journal,
    ledgerPath,
    amendments,
    shaOf: (index) => shaByIndex.get(index) ?? null,
  });
  const owned = createBenchmarkTransport({
    ledger: instrumented,
    route,
    modelId: 'm',
    providerName: 'p',
    // The **wire model**. The plan pins one
    // (`manifest/minimax/MiniMax-M3-subscription`); a body which names `m` is
    // not a request for the pinned model. The first A5 live run measured
    // exactly that: two 81-byte bodies carrying `"model":"m"` came back with a
    // usage block of zeros, and its report could not say whether the route had
    // refused the model or the measurement had failed. The caller passes the
    // id the plan names; the transport puts it on the wire.
    ...(wireModelId === null || wireModelId === undefined ? {} : { wireModelId }),
    fetchImpl: instrumentFetch({ fetchImpl, journal }),
    onAttempt: (attempt) => { shaByIndex.set(attempt.index, attempt.bodySha256); },
  });

  const controller = new AbortController();
  // The two requests carry **different** prompts. That is not cosmetic: the
  // journal keys a request by the SHA-256 of its body, and two identical
  // bodies would collapse into one key — the attribution (E4) would then
  // compare a set of size one with two permits. Two distinct prompts are two
  // distinct requests, which is what they are.
  const consume = async (prompt, callOptions) => {
    for await (const _event of owned.transport(
      { id: 'm', api: 'mco-r15-benchmark' },
      { systemPrompt: 's', messages: [{ role: 'user', content: prompt }] },
      callOptions,
    )) {
      // The transport is the subject, not its events.
    }
  };
  const readers = [
    consume('request one', {}),
    consume('request two', { signal: controller.signal }),
  ];

  // Wait on the **observable** dispatch, never on a guessed duration.
  const deadline = Date.now() + 20_000;
  while (journal.of('dispatch').length < 2) {
    if (Date.now() > deadline) throw new Error('MCO_R31_A5_NO_WINDOW: fewer than two dispatches');
    await new Promise((resolve) => setTimeout(resolve, 2));
  }
  // Both sockets are open and neither body has reached the transport: that is
  // the window, and it is observed, not assumed.
  const consumedShas = new Set(journal.of('body').map((line) => line.sha256));
  const openAtDisposal = [...new Set(journal.of('dispatch').map((line) => line.sha256))]
    .filter((sha) => !consumedShas.has(sha));

  const disposalAt = journal.at();
  journal.add('close-enter', { cause: 'engineered', open: openAtDisposal.length });
  const closeEnterAt = journal.at();
  await owned.close();
  const closeReturnAt = journal.at();
  journal.add('close-return', { cause: 'engineered' });

  // The **order** is the proof: the release happens after the return.
  await releaseFirst();
  await Promise.allSettled([readers[0]]);
  await new Promise((resolve) => setTimeout(resolve, 80));

  controller.abort();
  await stopSecond?.();
  await Promise.allSettled([readers[1]]);
  await new Promise((resolve) => setTimeout(resolve, 80));

  return {
    journal,
    amendments,
    attempts: owned.state.attempts.map((attempt) => ({
      index: attempt.index,
      sha256: attempt.bodySha256,
      outcome: attempt.outcome,
      status: attempt.status,
      usageReported: attempt.usageReported,
      reservedAt: attempt.reservedAt,
      dispatchedAt: attempt.dispatchedAt,
      settledAt: attempt.settledAt,
    })),
    // The transport's **own** view of the disposal instant — the cross-check
    // to the journal. The journal is written by this harness; this snapshot
    // is written by the transport, and the two must agree.
    transportDisposedAt: owned.state.disposedAt,
    transportOpenAtDisposal: owned.state.openAtDisposal,
    disposalAt,
    closeEnterAt,
    closeReturnAt,
  };
}

/**
 * Der **Loopback-Mock** für den Offline-Lauf: Header sofort, Body erst auf
 * Freigabe.
 *
 * Kein Provider, kein Schlüssel, kein Hoststart. Der Mock sieht jeden Request
 * und gibt ihn erst frei, wenn der Test es sagt — damit ist die Antwort eine
 * **beobachtbare** Grenze, keine geratene Dauer.
 *
 * @returns {Promise<object>}
 */
export async function startMock() {
  const sockets = new Set();
  const seen = [];
  const pending = new Map();
  let closed = false;
  const server = createServer((request, response) => {
    sockets.add(response.socket ?? request.socket);
    const chunks = [];
    request.on('data', (chunk) => chunks.push(chunk));
    request.on('end', () => {
      const body = Buffer.concat(chunks).toString('utf8');
      const index = seen.length;
      seen.push({
        index,
        at: Date.now(),
        sha256: createHash('sha256').update(body, 'utf8').digest('hex'),
      });
      response.writeHead(200, { 'content-type': 'application/json' });
      response.flushHeaders();
      pending.set(index, () => {
        if (closed !== true) {
          response.end(JSON.stringify({
            id: `chatcmpl-a5-${index}`,
            object: 'chat.completion',
            created: 0,
            model: 'm',
            choices: [{
              index: 0,
              message: { role: 'assistant', content: 'the answer' },
              finish_reason: 'stop',
            }],
            usage: MOCK_USAGE,
          }));
        }
      });
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    seen,
    route: `http://127.0.0.1:${server.address().port}/v1`,
    /** Answers the request with this index, now. */
    answer(index) {
      const answer = pending.get(index);
      if (answer === undefined) throw new TypeError(`MCO_R31_A5_NO_SUCH_REQUEST: ${index}`);
      pending.delete(index);
      answer();
    },
    /** Destroys every socket: the withheld answers never exist. */
    async close() {
      if (closed === true) return;
      closed = true;
      pending.clear();
      for (const socket of sockets) socket?.destroy();
      sockets.clear();
      await new Promise((resolve) => server.close(resolve));
    },
  };
}
