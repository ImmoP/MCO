/**
 * TK-14/R35 — the native fixture of the **local beta**.
 *
 * **What it proves.** That the documented activation path of a local beta works
 * in the real OMP host with **no laboratory variable at all**: `config.jsonc`
 * switches the beta on, the beta writes into its own root, a large `read`
 * result becomes an excerpt, and the original is restorable.
 *
 * **What it does not do.** It does not name the productive store, it does not
 * set `MCO_TK12_LAB_ALLOW`, and it does not reach a provider: the only
 * endpoint is the runner's loopback mock.
 *
 * The fixture reads two things from its environment, and both are *paths*, not
 * switches:
 *
 * - `PI_CODING_AGENT_DIR` — the isolated agent home (OMP's own variable);
 * - `MCO_R35_BETA_STORE_DIR` — the beta root the runner created.
 *
 * It passes **no** V1 flag: the beta is activated by the configuration, which
 * is the documented user path.
 */

import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { installLocalBeta } from '../packages/mco-adapter-omp/src/tk14-local-beta-entry.js';
import { createDurableStore } from '../packages/mco-adapter-omp/src/tk12-durable-store.js';

const LIFECYCLE_FILE = 'tk14-r35-local-beta-lifecycle.jsonl';
const SESSION_FILE = 'tk14-r35-local-beta-session.json';

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

interface ExtensionContextLike {
  agent?: { kind?: string };
  sessionManager?: { getSessionId?: () => string };
}

function agentDirectory(): string | null {
  const dir = process.env.PI_CODING_AGENT_DIR;
  return typeof dir === 'string' && dir.length > 0 ? dir : null;
}

function betaStoreDirectory(): string | null {
  const dir = process.env.MCO_R35_BETA_STORE_DIR;
  return typeof dir === 'string' && dir.length > 0 ? dir : null;
}

function sessionIdOf(ctx: unknown): string | null {
  const manager = (ctx as ExtensionContextLike | undefined)?.sessionManager;
  if (typeof manager?.getSessionId !== 'function') return null;
  const id = manager.getSessionId();
  return typeof id === 'string' ? id : null;
}

async function appendObservation(file: string, record: unknown): Promise<void> {
  const directory = agentDirectory();
  if (directory === null) return;
  await appendFile(path.join(directory, file), JSON.stringify(record) + '\n', 'utf8');
}

export default async function tk14R35LocalBeta(omp: OmpHost): Promise<void> {
  const directory = agentDirectory();
  if (directory === null) return;
  const store = betaStoreDirectory();
  if (store === null) {
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'setup', ok: false, code: 'MCO_R35_BETA_STORE_DIR_MISSING',
    });
    return;
  }

  // The ceiling is a **store** property, never a V1 switch. It exists so a run
  // can prove the limit in the real host.
  const maxBytes = Number.parseInt(process.env.MCO_R35_STORE_MAX_BYTES ?? '', 10);

  // The documented activation: `installLocalBeta` reads `config.jsonc` itself.
  // The fixture passes **no** V1 flag and no laboratory marker.
  const beta = await installLocalBeta(omp as unknown as Record<string, unknown>, {
    storeDirectory: store,
    createStore: (directory: string) => createDurableStore({
      directory,
      preference: 'files',
      ...(Number.isInteger(maxBytes) ? { maxBytes } : {}),
    }),
  });

  await appendObservation(LIFECYCLE_FILE, {
    ev: 'installed',
    ok: true,
    installed: beta.installed,
    authority: beta.authority,
    code: beta.code,
    // The exact store the beta opened: the runner checks it against the one
    // it created, and against the productive store it must never be.
    storeDirectory: beta.storeDirectory,
  });

  omp.on('session_start', async (_event: unknown, ctx: unknown) => {
    const sessionId = sessionIdOf(ctx);
    const kind = (ctx as ExtensionContextLike | undefined)?.agent?.kind ?? null;
    await writeFile(
      path.join(directory, SESSION_FILE),
      JSON.stringify({ sessionId, agentKind: kind }),
      { encoding: 'utf8', flag: 'w' },
    );
    if (beta.installed === true) {
      await appendObservation(LIFECYCLE_FILE, {
        ev: 'session-start',
        ok: true,
        code: beta.code,
        authority: beta.authority,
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
    await beta.settled;
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'shutdown',
      ok: true,
      admitted: beta.admitted,
      purged: beta.purged,
      released: beta.released,
      purgeCode: beta.purgeCode,
      closeCode: beta.closeCode,
      counters: beta.counters,
    });
    beta.dispose();
    return undefined;
  });
}
