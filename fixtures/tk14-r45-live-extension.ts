/**
 * TK-14/R45 — the **extension fixture** of the R45 live test.
 *
 * ## What it is
 *
 * The R45 live test runs against **OMP's own MiniMax provider**. This file
 * therefore does **not** register a provider, does not build a transport and
 * does not name a route, a model or a key: the model side is the host's own
 * business. What is left is the **local beta binding** — the part that must
 * be proven in the real host:
 *
 * - `installLocalBeta()` from `packages/mco-adapter-omp/src/tk14-local-beta-entry.js`
 *   is called unchanged, with the store directory the runner created;
 * - the durable store is the product's own `createDurableStore()` from
 *   `packages/mco-adapter-omp/src/tk12-durable-store.js`;
 * - the lifecycle is written as JSONL into `PI_CODING_AGENT_DIR`.
 *
 * ## What it never does
 *
 * - it never registers a provider of its own — the host's native MiniMax
 *   provider serves the model side;
 * - it never builds a benchmark transport and never imports one;
 * - it never names a key, a provider, a model or a route in the lifecycle —
 *   the record carries **counts and codes** only;
 * - no `RELEASE_TRUST_BASIS`, and no import of it.
 *
 * The environment carries **paths**, not switches:
 *
 * - `PI_CODING_AGENT_DIR` — the isolated agent home (OMP's own variable);
 * - `MCO_R45_BETA_STORE_DIR` — the beta root the runner created;
 * - `MCO_R45_MEASUREMENT_SNAPSHOT` — optional: the measurement snapshot;
 * - `MCO_R45_AGGREGATE_DIAGNOSTIC` — optional: where the aggregate counters
 *   and the bypass reasons are written **before** the purge.
 *
 * @module fixtures/tk14-r45-live-extension
 */

import { appendFile } from 'node:fs/promises';
import path from 'node:path';

import { installLocalBeta } from '../packages/mco-adapter-omp/src/tk14-local-beta-entry.js';
import { createDurableStore } from '../packages/mco-adapter-omp/src/tk12-durable-store.js';

/** The JSONL lifecycle of the beta binding. */
const LIFECYCLE_FILE = 'tk14-r45-beta-lifecycle.jsonl';

/** The minimal host surface this fixture uses. */
interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

/**
 * The **report** of the beta entry point, as far as this file reads it.
 *
 * `installLocalBeta` is JavaScript: the compiler cannot infer the shape. The
 * shape is therefore pinned **once** here, at exactly this boundary.
 */
interface BetaHandle {
  installed: boolean;
  admitted: boolean;
  registered: boolean;
  authority: string;
  code: string | null;
  storeDirectory: string | null;
  opened: boolean;
  purged: boolean;
  released: boolean;
  purgeCode: string | null;
  closeCode: string | null;
  counters: unknown;
  v1: boolean;
  settled: Promise<unknown>;
  dispose(): void;
}

/**
 * The isolated agent home, or `null` if the host did not isolate anything.
 *
 * @returns {string|null}
 */
function agentDirectory(): string | null {
  const dir = process.env.PI_CODING_AGENT_DIR;
  return typeof dir === 'string' && dir.length > 0 ? dir : null;
}

/**
 * The beta root the runner created.
 *
 * @returns {string|null}
 */
function betaStoreDirectory(): string | null {
  const dir = process.env.MCO_R45_BETA_STORE_DIR;
  return typeof dir === 'string' && dir.length > 0 ? dir : null;
}

/**
 * Appends one observation to the lifecycle.
 *
 * @param {string} file
 * @param {unknown} record
 * @returns {Promise<void>}
 */
async function appendObservation(file: string, record: unknown): Promise<void> {
  const directory = agentDirectory();
  if (directory === null) return;
  await appendFile(path.join(directory, file), `${JSON.stringify(record)}\n`, 'utf8');
}

export default async function tk14R45LiveExtension(omp: OmpHost): Promise<void> {
  const directory = agentDirectory();
  if (directory === null) return;
  if (typeof omp?.on !== 'function') return;

  const store = betaStoreDirectory();
  if (store === null) {
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'installed', ok: false, code: 'MCO_R45_BETA_STORE_DIR_MISSING',
    });
    return;
  }

  // The ceiling is a **store** property, never a V1 switch. It exists so a
  // run can prove the limit in the real host.
  const maxBytes = Number.parseInt(process.env.MCO_R45_STORE_MAX_BYTES ?? '', 10);

  // The **Messfenster**: the path of the measurement snapshot. The
  // environment carries **paths**, not switches — the snapshot is opt-in
  // through its own path, and without it the beta behaves exactly as
  // before.
  const snapshotPath = typeof process.env.MCO_R45_MEASUREMENT_SNAPSHOT === 'string'
    && process.env.MCO_R45_MEASUREMENT_SNAPSHOT.length > 0
    ? process.env.MCO_R45_MEASUREMENT_SNAPSHOT
    : undefined;

  // The **aggregate diagnostic**: written before the purge, so the counters
  // and the bypass reasons survive the cleanup. Opt-in through its own
  // path, like the snapshot — and it must live outside the beta store.
  const diagnosticPath = typeof process.env.MCO_R45_AGGREGATE_DIAGNOSTIC === 'string'
    && process.env.MCO_R45_AGGREGATE_DIAGNOSTIC.length > 0
    ? process.env.MCO_R45_AGGREGATE_DIAGNOSTIC
    : undefined;

  // The documented activation: `installLocalBeta` reads `config.jsonc`
  // itself. This fixture passes **no** V1 flag and no laboratory marker.
  const beta = await installLocalBeta(omp as unknown as Record<string, unknown>, {
    storeDirectory: store,
    ...(snapshotPath !== undefined ? { measurementSnapshotPath: snapshotPath } : {}),
    ...(diagnosticPath !== undefined ? { aggregateDiagnosticPath: diagnosticPath } : {}),
    createStore: (directory: string) => createDurableStore({
      directory,
      preference: 'files',
      ...(Number.isInteger(maxBytes) ? { maxBytes } : {}),
    }),
  }) as BetaHandle;

  await appendObservation(LIFECYCLE_FILE, {
    ev: 'installed',
    ok: beta.installed === true,
    authority: beta.authority,
    code: beta.code,
    // The exact store the beta opened: the runner checks it against the one
    // it created, and against the productive store it must never be.
    storeDirectory: beta.storeDirectory,
  });

  omp.on('session_start', async () => {
    if (beta.installed === true) {
      await appendObservation(LIFECYCLE_FILE, {
        ev: 'session-start',
        ok: true,
        registered: beta.registered,
        admitted: beta.admitted,
        opened: beta.opened,
        v1: beta.v1,
      });
      return undefined;
    }
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'session-start', ok: false, code: beta.code, installed: false,
    });
    return undefined;
  });

  omp.on('session_shutdown', async () => {
    if (beta.installed !== true) return undefined;
    await beta.settled.catch(() => undefined);
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'shutdown',
      ok: true,
      counters: beta.counters,
      purged: beta.purged,
      released: beta.released,
      purgeCode: beta.purgeCode,
      closeCode: beta.closeCode,
    });
    beta.dispose();
    return undefined;
  });
}
