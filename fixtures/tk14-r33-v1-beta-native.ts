/**
 * TK-14/R33 — the native fixture of the MCO-V1 local beta.
 *
 * **What it proves.** That the *documented* activation path works in the real
 * OMP host: the beta is switched on by `config.jsonc` (or `MCO_V1_ENABLED`),
 * not by a test-only parameter. The fixture reads no bespoke environment
 * variable for the V1 flag; it only names the isolated laboratory — which is
 * what a real beta run requires anyway — and then calls the same entry point
 * a user's installation would call.
 *
 * **Boundary.** The only endpoint is the loopback mock of the runner. The
 * laboratory authority opens laboratory gates only; the release gate's trust
 * basis does not exist and this fixture can never open it.
 */

import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import { installV1Beta } from '../packages/mco-adapter-omp/src/tk14-v1-beta-entry.js';
import { createDurableStore } from '../packages/mco-adapter-omp/src/tk12-durable-store.js';

const LIFECYCLE_FILE = 'tk14-r33-v1-lifecycle.jsonl';
const SESSION_FILE = 'tk14-r33-v1-session.json';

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

function storeDirectory(): string | null {
  const dir = process.env.MCO_TK12_HI_STORE_DIR;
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

export default async function tk14R33V1Beta(omp: OmpHost): Promise<void> {
  const directory = agentDirectory();
  if (directory === null) return;
  const store = storeDirectory();
  if (store === null) {
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'setup', ok: false, code: 'MCO_R33_V1_STORE_DIR_MISSING',
    });
    return;
  }

  // The documented activation: `installV1Beta` reads `config.jsonc` (and
  // `MCO_V1_ENABLED`) itself. The fixture passes **no** V1 flag.
  // An optional ceiling, so a run can prove that the store limit is enforced
  // in the real host. It is a **store** property, never a V1 switch.
  const maxBytes = Number.parseInt(process.env.MCO_R34_STORE_MAX_BYTES ?? '', 10);
  const beta = await installV1Beta(omp as unknown as Record<string, unknown>, {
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
    v1: beta.v1,
    betaCode: beta.betaCode,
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
        registered: beta.extension.registered,
        admitted: beta.extension.admitted,
        opened: beta.extension.opened,
        authority: beta.extension.authority,
        v1: beta.v1,
      });
      return undefined;
    }
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'session-start', ok: false, code: beta.betaCode, installed: false,
    });
    return undefined;
  });

  omp.on('session_shutdown', async () => {
    if (beta.installed !== true) return undefined;
    await beta.settled;
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'shutdown',
      ok: true,
      code: beta.code,
      admitted: beta.extension.admitted,
      purged: beta.extension.purged,
      released: beta.extension.released,
      purgeCode: beta.extension.purgeCode,
      closeCode: beta.extension.closeCode,
    });
    return undefined;
  });
}
