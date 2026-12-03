/**
 * TK-14/R31 — die **Messkette** des Canary, für **alle vier** Arme dieselbe.
 *
 * ## Warum diese Datei existiert
 *
 * Das R30-Protokoll nennt in seinem Kopf ein `tk14-r30-measurement-extension.ts`,
 * das den MCO-eigenen Transport mit dem persistenten Ledger in **jedem** Arm
 * lädt. Diese Datei existiert **nicht**. Der R31-Befund ist damit eindeutig:
 * von den vier Armen des R30 trägt **keiner** eine Messkette — weder die
 * Laborerweiterung (sie registriert ein Werkzeug und einen Hook, aber keinen
 * Provider) noch der context-mode-Klon. Ein Live-Lauf nach dem R30-Protokoll
 * würde Providerrequests spenden, die **kein** Ledger sieht, und jedes
 * Abnahmekriterium wäre unentscheidbar.
 *
 * Diese Datei ist die **fehlende Hälfte**, und sie ist bewusst von der
 * Behandlung getrennt:
 *
 * | Hälfte | Datei | Wirkung |
 * |---|---|---|
 * | **Messkette** | diese Datei | registriert `mco-r15` und nimmt jeden Permit vor dem Socket |
 * | **Behandlung** | `tk14-r30-arm-extension.ts` bzw. der context-mode-Klon | komprimiert das Werkzeugergebnis bzw. ersetzt es |
 *
 * Beide werden über **denselben** Ladevorgang geladen (`--extension`). Die
 * Behandlung ist damit die **einzige** Differenz zwischen den Armen, und die
 * Messkette ist in allen vieren zeichengleich.
 *
 * ## Was sie **nicht** tut
 *
 * - Sie öffnet keinen Socket außer an die übergebene Route, und die Route muss
 *   auf der Allowlist stehen oder Loopback sein.
 * - Sie liest keinen Schlüssel aus einer Datei; der Schlüssel kommt aus der
 *   Umgebung und wird nie geschrieben.
 * - Sie schreibt **Zählungen, Digests und Usage** — nie einen Prompt und nie
 *   ein Werkzeugschema.
 *
 * Ohne die Laborfreigabe, ohne Ledger-Verzeichnis und ohne Route registriert
 * sie **nichts**.
 *
 * @module fixtures/tk14-r31-measurement-extension
 */

import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  R15_API_NAME,
  createBenchmarkTransport,
} from '../packages/mco-adapter-omp/src/tk15-benchmark-transport.js';
import { PersistentEgressBudget } from '../scripts/tk14-egress-budget.mjs';

/** Die Laborfreigabe. Ohne sie lädt diese Datei nichts. */
const LAB_ALLOW = 'isolated-local-lab-only';

/** Die Datei mit den Versuchen des Transports. */
const ATTEMPTS_FILE = 'tk15-transport-attempts.json';

/** Die Datei mit dem Bericht des Transports. */
const REPORT_FILE = 'tk15-transport-report.json';

/** Der Name des MCO-eigenen Providers. */
export const PROVIDER_NAME = 'mco-r15';

/** Die Kennung des registrierten Modells. */
export const MODEL_ID = 'mco-r15-model';

/**
 * Zerlegt die Arm-Grenzen der Umgebung: `A=16,B=16,…`.
 *
 * Ein Paar ohne positiven Integer wird **verworfen**; ein Arm ohne Grenze
 * bekommt keinen Permit, statt eine unbegrenzte zu erhalten.
 *
 * @param {string|undefined} value
 * @returns {Record<string, number>}
 */
function parseArmLimits(value) {
  /** @type {Record<string, number>} */
  const limits = {};
  if (typeof value !== 'string' || value.length === 0) return limits;
  for (const pair of value.split(',')) {
    const separator = pair.indexOf('=');
    if (separator === -1) continue;
    const arm = pair.slice(0, separator).trim();
    const limit = Number.parseInt(pair.slice(separator + 1).trim(), 10);
    if (arm.length === 0 || !Number.isInteger(limit) || limit <= 0) continue;
    limits[arm] = limit;
  }
  return limits;
}

/**
 * Zerlegt die erlaubten Routen der Umgebung.
 *
 * @param {string|undefined} value
 * @returns {string[]}
 */
function parseRoutes(value) {
  if (typeof value !== 'string' || value.length === 0) return [];
  return value
    .split(/[,\n]/)
    .map((entry) => entry.trim())
    .filter((entry) => entry.length > 0);
}

/**
 * Die Erweiterungsfabrik.
 *
 * @param {object} omp die Erweiterungs-API des Hosts
 * @returns {Promise<void>} nichts
 */
export default async function tk14R31Measurement(omp) {
  const agentDirectory = process.env.PI_CODING_AGENT_DIR ?? '';
  const ledgerDirectory = process.env.MCO_TK15_LEDGER_DIR ?? '';
  const route = process.env.MCO_TK15_ROUTE ?? '';

  const allowed = process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && agentDirectory.length > 0
    && ledgerDirectory.length > 0
    && route.length > 0
    && typeof omp?.registerProvider === 'function'
    && typeof omp?.on === 'function';
  // No laboratory authority, no ledger, no route: the chain installs nothing at
  // all. An extension which registered a provider "just in case" would hide the
  // fact that the run was not ready.
  if (allowed !== true) return undefined;

  const modelId = process.env.MCO_TK15_MODEL_ID ?? MODEL_ID;
  // The model **on the wire** is a separate decision from the model the host
  // registers, and it must not default to the internal id.
  //
  // The A5 live run proved what the default costs: its transport sent the
  // registered id (`m`), the route answered with a usage block of zeros, and
  // the ledger recorded `reportedTotalTokens: 0` as a **confirmed
  // measurement**. The id which is proven against the pinned route in every
  // executed experiment of `artifacts/` is
  // `minimax/MiniMax-M3-subscription`.
  //
  // A run which names no wire model therefore **does not install**: a chain
  // which guesses the id would spend a 64-request budget to produce zeros
  // nobody can interpret. The runner sets the variable; the chain never
  // invents it.
  const wireModelId = process.env.MCO_TK15_WIRE_MODEL_ID ?? '';
  if (wireModelId.length === 0) return undefined;
  const limit = Number.parseInt(process.env.MCO_TK15_MAX_REQUESTS ?? '0', 10);
  const reasoning = process.env.MCO_TK15_REASONING === '1';

  /**
   * Schreibt einen Bericht in das Agenten-Heim.
   *
   * @param {string} file
   * @param {unknown} value
   * @returns {Promise<void>}
   */
  const write = async (file, value) => {
    await writeFile(path.join(agentDirectory, file), JSON.stringify(value, null, 2), 'utf8')
      .catch(() => undefined);
  };

  const ledger = new PersistentEgressBudget({
    ledgerPath: ledgerDirectory,
    maxRequests: Number.isInteger(limit) && limit > 0 ? limit : 1,
    e3Approval: process.env.MCO_TK15_E3_APPROVAL ?? null,
    humanE3Approved: process.env.MCO_TK15_HUMAN_APPROVED === '1',
    label: 'mco-r31-canary',
    arm: process.env.MCO_TK15_ARM ?? null,
    armLimits: parseArmLimits(process.env.MCO_TK15_ARM_LIMITS),
    experimentId: process.env.MCO_TK15_EXPERIMENT_ID ?? null,
  });

  const owned = createBenchmarkTransport({
    ledger,
    route,
    modelId,
    providerName: PROVIDER_NAME,
    apiKey: process.env.MCO_TK15_API_KEY ?? null,
    allowedRoutes: parseRoutes(process.env.MCO_TK15_ALLOWED_ROUTES),
    wireModelId,
  });

  omp.registerProvider(PROVIDER_NAME, {
    api: R15_API_NAME,
    baseUrl: route,
    apiKey: 'mco-r15',
    models: [{
      id: modelId,
      name: 'MCO R31 Canary Model',
      api: R15_API_NAME,
      provider: PROVIDER_NAME,
      baseUrl: route,
      reasoning,
      input: ['text'],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: 32768,
      maxTokens: 4096,
    }],
    // Both entry points of the host: the streaming branch calls
    // `streamSimple`, the non-streaming branch calls `stream`.
    stream: owned.nonStreamingTransport,
    streamSimple: owned.transport,
  });

  /**
   * The **report** of the session.
   *
   * It is written **after** the transport drained, so every permit this
   * session took has reached the ledger. The report answers the two questions
   * the canary's A4/A5 criteria ask — and it answers them with **observations
   * of this session**, never with a claim:
   *
   * - `openAtDisposal`: the requests which held a permit when `close()` began,
   *   with their dispatch and answer state **at that instant**;
   * - `disposedAt`: the instant `close()` began, or `null` when no disposal
   *   was observed at all.
   *
   * @returns {Promise<object>} the report
   */
  const reportBody = () => ({
    provider: PROVIDER_NAME,
    api: R15_API_NAME,
    model: modelId,
    wireModelId,
    route,
    settlement: {
      // The **observable** facts of the disposal. `disposedAt === null` means
      // no session end was seen: that is not the same as "no request was
      // open", and the report says so by naming the absence.
      disposedAt: owned.state.disposedAt,
      openAtDisposal: owned.state.openAtDisposal,
      // Kept for the earlier readers of this file: the number of requests
      // which were dispatched and whose measurement is in hand **by the end
      // of the session**. It is not, and never was, "answered during the
      // disposal" — the snapshot above is that answer.
      answeredDuringDisposal: owned.state.attempts
        .filter((attempt) => attempt.dispatched === true
          && attempt.usageReported !== null).length,
      abandoned: owned.state.abandoned.length,
    },
    transport: {
      attempts: owned.state.attempts.length,
      granted: owned.state.granted,
      refused: owned.state.refused,
      dispatched: owned.state.dispatched,
      byPurpose: owned.state.attempts.reduce((counts, attempt) => {
        counts[attempt.purpose] = (counts[attempt.purpose] ?? 0) + 1;
        return counts;
      }, /** @type {Record<string, number>} */ ({})),
      compactions: owned.state.attempts.filter((attempt) => attempt.compaction).length,
      totalBytes: owned.state.attempts.reduce((sum, attempt) => sum + attempt.bytes, 0),
      withoutUsage: owned.state.attempts
        .filter((attempt) => attempt.usageReported === null).length,
    },
  });

  /**
   * The **asynchronous** report: it drains the transport first, then writes.
   *
   * @returns {Promise<void>}
   */
  const report = async () => {
    await owned.close();
    await write(ATTEMPTS_FILE, owned.state.attempts);
    await write(REPORT_FILE, reportBody());
  };

  omp.on('session_shutdown', async () => {
    await report();
  });

  /**
   * The **synchronous** exit snapshot.
   *
   * Two facts decide this function, and both were measured:
   *
   * 1. An `exit` handler cannot await. A promise started there never resolves:
   *    the event loop is torn down after the handlers return. `void report()`
   *    in an `exit` handler therefore wrote **nothing** — the fallback this
   *    file claimed to have did not exist.
   * 2. A permit can be read and rewritten synchronously. That is enough to
   *    leave the ledger **honest** about a request whose dispatch state is
   *    unknown.
   *
   * **The sweep does not claim what it cannot know.** A permit which is still
   * `reserved` was granted a few instructions before the socket was opened; a
   * process which ends in that window may or may not have dispatched it.
   * Writing `dispatched: false` there asserted "the provider never saw it" —
   * and the R25 class `not-dispatched` then counted it as an exact zero,
   * which is the one thing an unknown must never become. The sweep therefore
   * closes the **lifecycle** (`aborted`) and leaves `dispatched` **absent**:
   * R25 reads that as `unknown-state`, the arm is excluded from the paired
   * set, and S2 fires. Conservative, and it costs a run rather than an
   * unknown-turned-zero.
   *
   * The sweep touches **only** permits of this arm which are still
   * `reserved`. A record the transport settled is never rewritten.
   *
   * @returns {number} how many permits the sweep closed
   */
  const sweepAtExit = () => {
    let swept = 0;
    try {
      const directory = path.join(ledgerDirectory, 'permits');
      for (const name of readdirSync(directory)) {
        if (!name.endsWith('.json')) continue;
        const file = path.join(directory, name);
        let record;
        try { record = JSON.parse(readFileSync(file, 'utf8')); } catch { continue; }
        if (record?.outcome !== 'reserved') continue;
        if (typeof record.dispatched === 'boolean') continue;
        if (process.env.MCO_TK15_ARM !== undefined && record.arm !== process.env.MCO_TK15_ARM) continue;
        writeFileSync(file, `${JSON.stringify({
          ...record,
          outcome: 'aborted',
          // `dispatched` stays **absent**: the request may have left the
          // machine. Absence is the honest record; `false` would be a guess.
          settledAt: new Date().toISOString(),
        }, null, 2)}\n`, 'utf8');
        swept += 1;
      }
    } catch {
      // A sweep which cannot write leaves the ledger exactly as it was. It
      // never invents a record and never throws out of the host's exit path.
    }
    return swept;
  };

  // The **exit** fallback. Only synchronous work can happen here, so the
  // report is written synchronously from the state the transport already
  // holds — and it is written **before** the sweep, so it describes the
  // session and not the sweep's repair of it.
  process.on('exit', () => {
    try {
      writeFileSync(
        path.join(agentDirectory, REPORT_FILE),
        `${JSON.stringify({
          ...reportBody(),
          exitFallback: true,
          // The transport's drain has **not** run here: a permit which is
          // still `reserved` is unknown, not settled.
          drained: false,
        }, null, 2)}\n`,
        'utf8',
      );
    } catch {
      // No report is better than a throw out of the host's exit path.
    }
    sweepAtExit();
  });

  // The **abort** fallback for a process which is terminated by a signal:
  // `exit` does not run there either.
  for (const signal of /** @type {const} */ (['SIGINT', 'SIGTERM'])) {
    process.once(signal, () => {
      sweepAtExit();
      process.exit(process.exitCode ?? 0);
    });
  }

  return undefined;
}
