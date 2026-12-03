/**
 * TK-14/R29 — the MCO-V1 native acceptance extension.
 *
 * **What it is.** The **production** extension factory, loaded into the real
 * OMP host, with the MCO-V1 feature flag switched on and the laboratory
 * authority's isolated store.
 *
 * **What it proves.** That the V1 path works in the real host and not only
 * in the unit tests:
 *
 * - the tool result the agent receives carries the **excerpt** and the
 *   reference to the complete original;
 * - the excerpt contains the **asked-for** line;
 * - the restore with a **range** delivers the slice, the restore **without**
 *   a range delivers the whole original.
 *
 * **Boundaries.** No provider, no credential, no user store. The only
 * endpoint is the loopback mock of the runner. The laboratory authority
 * cannot open a release gate, and the release gate's trust basis does not
 * exist — this file can therefore never be a production extension.
 */

import { writeFile, appendFile } from 'node:fs/promises';
import path from 'node:path';

import {
  installOmpExtension,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import { createDurableStore } from '../packages/mco-adapter-omp/src/tk12-durable-store.js';
import { createOmpLaboratoryApproval } from '../packages/mco-adapter-omp/src/tk12-laboratory-authority.js';

const LAB_ALLOW = 'isolated-local-lab-only';
const MODES = ['bypass', 'product'];
const LIFECYCLE_FILE = 'tk14-r29-v1-lifecycle.jsonl';
const SESSION_FILE = 'tk14-r29-v1-session.json';
const RESTORE_TOOL = 'mco_restore_original';

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
}

interface ExtensionContextLike {
  agent?: { kind?: string };
  sessionManager?: { getSessionId?: () => string };
}

function ompVersion(): string | null {
  return process.env.MCO_R29_V1_OMP_VERSION ?? null;
}

function agentDirectory(): string | null {
  const dir = process.env.PI_CODING_AGENT_DIR;
  return typeof dir === 'string' && dir.length > 0 ? dir : null;
}

function mode(): string | null {
  const value = process.env.MCO_TK12_HI_MODE;
  return typeof value === 'string' && MODES.includes(value) ? value : null;
}

function storeDirectory(): string | null {
  const dir = process.env.MCO_TK12_HI_STORE_DIR;
  return typeof dir === 'string' && dir.length > 0 ? dir : null;
}

function laboratoryAllowed(): boolean {
  return process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && typeof process.env.PI_CODING_AGENT_DIR === 'string';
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

export default async function tk14R29V1Native(omp: OmpHost): Promise<void> {
  if (!laboratoryAllowed()) return;
  const directory = agentDirectory() as string;
  const store = storeDirectory();
  if (store === null) {
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'setup', ok: false, code: 'MCO_R29_V1_STORE_DIR_MISSING',
    });
    return;
  }

  const approval = createOmpLaboratoryApproval({ ompVersion: ompVersion() ?? undefined });

  const installed = installOmpExtension(
    omp as unknown as Record<string, unknown>,
    approval,
    {
      storeDirectory: store,
      createStore: (directory: string) =>
        createDurableStore({ directory, preference: 'files' }),
      // The MCO-V1 feature flag. It is on **here**, in the laboratory, and
      // nowhere else.
      v1: { enabled: true },
      // The V1 frame is a candidate of its own; the safe patch admits it.
      patchSummaries: ['[mco-v1 '],
    },
  );

  omp.on('session_start', async (_event: unknown, ctx: unknown) => {
    const sessionId = sessionIdOf(ctx);
    const kind = (ctx as ExtensionContextLike | undefined)?.agent?.kind ?? null;
    await writeFile(
      path.join(directory, SESSION_FILE),
      JSON.stringify({ sessionId, agentKind: kind }),
      { encoding: 'utf8', flag: 'w' },
    );
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'session-start',
      ok: true,
      code: installed.code,
      agentKind: kind === null ? null : String(kind),
      registered: installed.registered,
      admitted: installed.admitted,
      opened: installed.opened,
      authority: installed.authority,
    });
    return undefined;
  });

  omp.on('session_shutdown', async (_event: unknown, ctx: unknown) => {
    await installed.settled;
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'shutdown',
      ok: true,
      code: installed.code,
      agentKind: (ctx as ExtensionContextLike | undefined)?.agent?.kind === 'main'
        ? 'main'
        : 'other',
      admitted: installed.admitted,
      purged: installed.purged,
      released: installed.released,
      purgeCode: installed.purgeCode,
      closeCode: installed.closeCode,
    });
    return undefined;
  });
}
