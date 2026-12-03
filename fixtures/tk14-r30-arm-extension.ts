/**
 * TK-14/R30 — the **laboratory arm extension** of the four-arm study.
 *
 * **What it is.** One extension file, three arm states, no copies of the
 * product:
 *
 * | `MCO_TK30_ARM` | what is installed |
 * |---|---|
 * | `C` | the **production** factory, laboratory authority, MCO-V1 **on** |
 * | `D` | the **production** factory, laboratory authority, MCO-V1 **off** |
 * | `A` | nothing — the arm runs without any MCO module |
 *
 * Arm **B** does not load this file at all: its extension is context-mode's
 * own `plugins/claude-code/omp/index.js` of the frozen commit.
 *
 * **Why one file for C and D.** The R29/R24 harnesses already install the
 * production factory into the real host; the difference between the two MCO
 * arms is **one option**. Two files would make the difference a second
 * source of truth, and the study would no longer be able to say that C and D
 * differ only by the flag.
 *
 * **What it never writes.** The report carries codes, counts and booleans.
 * No payload, no prompt, no secret, no store reference and no session text
 * ever reaches the file.
 *
 * **Boundaries.** The extension is admitted only with the laboratory marker,
 * an isolated agent home and an isolated store directory. It can never open
 * a release gate: the authority it mints is the laboratory authority, and
 * the release trust basis does not exist.
 */

import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

import {
  installOmpExtension,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import { createDurableStore } from '../packages/mco-adapter-omp/src/tk12-durable-store.js';
import { createOmpLaboratoryApproval } from '../packages/mco-adapter-omp/src/tk12-laboratory-authority.js';
import {
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
  DENSE_LINE_SUMMARY_MARKER,
  LOG_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
  V1_FRAME_MARKER,
} from '../packages/mco-core/src/index.js';

/** The laboratory marker. Without it this file registers nothing. */
const LAB_ALLOW = 'isolated-local-lab-only';

/** The arms this file can install. */
const ARMS = ['A', 'C', 'D'];

/** The observation file inside the isolated agent directory. */
const LIFECYCLE_FILE = 'tk14-r30-arm-lifecycle.jsonl';

/** The session record of the run. */
const SESSION_FILE = 'tk14-r30-arm-session.json';

/** The summary markers the safe patch admits — the product's set plus V1. */
const SUMMARY_MARKERS = [
  LOG_SUMMARY_MARKER,
  DENSE_LINE_SUMMARY_MARKER,
  SEARCH_SUMMARY_MARKER,
  TABULAR_SUMMARY_MARKER,
];

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
  registerTool?(tool: unknown): void;
}

interface ContextLike {
  agent?: { kind?: string };
  sessionManager?: { getSessionId?: () => string };
}

function env(name: string): string | null {
  const value = process.env[name];
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function armOf(): string | null {
  const value = env('MCO_TK30_ARM');
  return value !== null && ARMS.includes(value) ? value : null;
}

function laboratoryAllowed(): boolean {
  return process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && env('PI_CODING_AGENT_DIR') !== null
    && env('MCO_TK30_STORE_DIR') !== null
    && armOf() !== null;
}

function sessionIdOf(ctx: unknown): string | null {
  const manager = (ctx as ContextLike | undefined)?.sessionManager;
  if (typeof manager?.getSessionId !== 'function') return null;
  const id = manager.getSessionId();
  return typeof id === 'string' ? id : null;
}

async function observe(record: unknown): Promise<void> {
  const directory = env('PI_CODING_AGENT_DIR');
  if (directory === null) return;
  await appendFile(path.join(directory, LIFECYCLE_FILE), JSON.stringify(record) + '\n', 'utf8')
    .catch(() => undefined);
}

export default async function tk14R30Arm(omp: OmpHost): Promise<void> {
  if (!laboratoryAllowed()) return;
  const arm = armOf() as string;
  const directory = env('PI_CODING_AGENT_DIR') as string;
  const store = env('MCO_TK30_STORE_DIR') as string;

  // Arm **A** is the untreated baseline and loads **no** MCO code. This file
  // is not passed to the host for arm A; the guard is the second lock, so a
  // mis-wired run cannot silently turn A into a treated arm.
  if (arm === 'A') {
    await observe({ ev: 'arm', arm, installed: false, reason: 'baseline' });
    return;
  }

  const v1 = arm === 'C';
  const approval = createOmpLaboratoryApproval({ ompVersion: env('MCO_TK30_OMP_VERSION') ?? undefined });
  const installed = installOmpExtension(omp as unknown as Record<string, unknown>, approval, {
    storeDirectory: store,
    createStore: (target: string) => createDurableStore({ directory: target, preference: 'files' }),
    // The **one** option that separates C from D.
    ...(v1 ? { v1: { enabled: true } } : {}),
    // The **admitted** summary set: the product's four markers, plus the V1
    // frame in arm C only. A frame the safe patch does not know is refused,
    // so the marker is an **admission**, not a decoration.
    patchSummaries: v1 ? [...SUMMARY_MARKERS, V1_FRAME_MARKER] : [...SUMMARY_MARKERS],
    // The laboratory keeps the session's data: the arm report is read after
    // the session ended, and a purge would remove the evidence of the arm.
    retainSessionData: true,
    // The **legacy pipeline** of the R24/R27 harness and of the R29 offline
    // comparison: set A and set B together. Arms C and D share it, so the
    // **only** difference between them is the V1 flag above.
    registry: createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]),
  });
  omp.on('session_start', async (_event: unknown, ctx: unknown) => {
    const sessionId = sessionIdOf(ctx);
    const agentKind = (ctx as ContextLike | undefined)?.agent?.kind ?? null;
    await writeFile(
      path.join(directory, SESSION_FILE),
      JSON.stringify({ arm, sessionId, agentKind }),
      { encoding: 'utf8', flag: 'w' },
    ).catch(() => undefined);
    await observe({
      ev: 'session-start',
      ok: true,
      code: installed.code,
      admitted: installed.admitted,
      registered: installed.registered,
      opened: installed.opened,
      authority: installed.authority,
      v1Active: installed.v1,
      agentKind: agentKind === null ? null : String(agentKind),
    });
    return undefined;
  });

  omp.on('session_shutdown', async () => {
    await installed.settled;
    await observe({
      ev: 'shutdown',
      arm,
      ok: true,
      code: installed.code,
      admitted: installed.admitted,
      purged: installed.purged,
      released: installed.released,
      purgeCode: installed.purgeCode,
      closeCode: installed.closeCode,
      v1Active: installed.v1,
      diagnosis: installed.diagnosis,
    });
    return undefined;
  });
}
