/**
 * TK-12 — LAB-ONLY native OMP 18.20.0 contract probe (C1–C11).
 *
 * **NEVER install, bundle or ship this file.** It is the disposable half of
 * the explicitly marked temporary offline laboratory described in
 * `docs/development/tk12-omp-native-contracts.md`.
 *
 * Two things make it a laboratory and not a product:
 *
 * 1. It opens the TK-11 gate with a **synthetic** attestation. A real
 *    attestation cannot exist when the first tool result arrives: the session
 *    JSONL is written *after* the `tool_result` hook, so the evidence the
 *    gate needs does not exist yet at that moment. The synthetic strings are
 *    shaped like the observed OMP payloads and carry no observed content.
 *    They decide only whether MCO may patch a tool result at all.
 *    **They are never used as contract evidence.** Every C1–C11 verdict in
 *    `scripts/tk12-omp-native-contracts.mjs` comes from the observed host
 *    events and the captured HTTP bodies, never from this file.
 * 2. It writes **content-free** observations only: a SHA-256 correlation id
 *    per provider request, boolean host-registry facts, the content-free
 *    lifecycle codes and the content-free compression bypass counters. No
 *    prompt, no tool schema, no session text, no path and no credential is
 *    ever written.
 *
 * The probe refuses to do anything at all unless the laboratory marker, an
 * isolated agent home and a known mode are present.
 *
 * Modes (`MCO_TK12_NC_MODE`):
 *
 * - `bypass`  — observes only. No gate, no store, no tool registration and
 *                no `tool_result` handler that changes anything. The request
 *                OMP sends must stay byte-identical to a run without MCO.
 * - `mutate`   — memory-backed store (the historical lab mode), the real
 *                TK-09 core compressor and the session-bound restore tool.
 * - `durable`  — the same behaviour over the **persistent** file-backed
 *                store with its lifecycle: recovery on open, a confirmed
 *                purge on session end and a deterministic backend release.
 */
import {
  STORE_MODES, createMemoryBackend, createRedactedStore,
} from '../packages/mco-core/src/index.js';
import { createOmpSafeModeGate } from '../packages/mco-adapter-omp/src/tk11-safe-mode.js';
import { createOmpReferenceAdapter } from '../packages/mco-adapter-omp/src/tk12-reference-adapter.js';
import {
  createDurableStore, createDurableStoreLifecycle,
} from '../packages/mco-adapter-omp/src/tk12-durable-store.js';
import { appendFile, writeFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import path from 'node:path';

const LAB_ALLOW = 'isolated-local-lab-only';
const MODES = ['bypass', 'mutate', 'durable'];
const CALL_ID = 'call_mco_stable_0001';
const RESTORE_TOOL = 'mco_restore_original';
const TRACE_MARKER = '[mco-redacted-truncated]';
const SUMMARY_PREFIX = '[mco-log-summary:v1';

const CORRELATION_FILE = 'tk12-nc-provider-correlation.jsonl';
const HOST_FILE = 'tk12-nc-host-observations.jsonl';
const LIFECYCLE_FILE = 'tk12-nc-lifecycle.jsonl';
const SESSION_FILE = 'tk12-nc-session.json';

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
  registerTool(tool: {
    name: string;
    label: string;
    description: string;
    parameters: unknown;
    loadMode: string;
    hidden: boolean;
    defaultInactive: boolean;
    deferrable: boolean;
    execute: (
      toolCallId: unknown, args: unknown, signal: unknown, onUpdate: unknown, ctx: unknown,
    ) => unknown;
  }): void;
  zod: { object(shape: Record<string, unknown>): unknown; string(): unknown };
  getAllTools?: () => unknown;
  getActiveTools?: () => unknown;
}

interface SessionManagerLike {
  getSessionId(): unknown;
}

interface ExtensionContextLike {
  sessionManager?: SessionManagerLike;
  agent?: { kind?: unknown };
}

interface ReferenceAdapter {
  registerRestoreTool(api: unknown): boolean;
  handleToolResult(event: unknown, ctx: unknown): Promise<unknown>;
  purgeSession(ctx: unknown): Promise<{ ok: boolean; code?: string }>;
  open(): Promise<{ ok: boolean; code?: string }>;
  close(): Promise<{ ok: boolean; code?: string }>;
  stats(): { compression?: { bypasses?: Record<string, number>; total?: number } };
}

function agentDirectory(): string | null {
  const value = process.env.PI_CODING_AGENT_DIR;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function mode(): string | null {
  const value = process.env.MCO_TK12_NC_MODE;
  return typeof value === 'string' && MODES.includes(value) ? value : null;
}

/** The laboratory is only allowed inside an explicitly marked offline run. */
function laboratoryAllowed(): boolean {
  return process.env.MCO_TK12_NC_ALLOW === LAB_ALLOW
    && agentDirectory() !== null
    && mode() !== null;
}

/**
 * The catalogue-detected secret the TK-11 gate's attestation is checked
 * against. The gate requires the shape `sk-…`; the value never appears in
 * any observed content.
 */
function detectedSecret(): string {
  const value = process.env.MCO_TK12_NC_DETECTED_SECRET;
  return typeof value === 'string' && value.length > 0
    ? value
    : 'sk-0000000000000000000000000000000';
}

function sessionIdOf(ctx: unknown): string | null {
  const context = ctx as ExtensionContextLike | undefined;
  const manager = context?.sessionManager;
  if (!manager || typeof manager.getSessionId !== 'function') return null;
  const id = manager.getSessionId();
  return typeof id === 'string' ? id : null;
}

async function appendObservation(file: string, record: unknown): Promise<void> {
  const dir = agentDirectory();
  if (dir === null) return;
  await appendFile(path.join(dir, file), JSON.stringify(record) + '\n', 'utf8');
}

/**
 * The synthetic TK-11 attestation. It is shaped exactly like the observed OMP
 * payloads so that the gate's *shape* checks pass; it carries no observed
 * value and no credential. It exists only to unlock the mutation path.
 */
function laboratoryAttestation() {
  const summary = SUMMARY_PREFIX + ' lines=1 kept=0 omitted=1]';
  const session = JSON.stringify({
    type: 'message',
    message: {
      role: 'toolResult',
      toolCallId: CALL_ID,
      toolName: 'bash',
      content: [{ type: 'text', text: summary }],
      details: {
        wallTimeNoticeEmitted: false,
        timeoutSeconds: 30,
        wallTimeMs: 10,
        trace: { mco: TRACE_MARKER, redacted: true, truncated: true },
      },
    },
  });
  const mutated = JSON.stringify({
    model: 'local-mock',
    messages: [{ role: 'tool', content: summary }],
  });
  const baseline = JSON.stringify({ model: 'local-mock', messages: [] });
  return {
    sessionJsonl: session,
    mutatedWireBody: mutated,
    baselineWireBody: baseline,
    bypassWireBody: baseline,
    toolCallId: CALL_ID,
    sentinel: detectedSecret(),
  };
}

function toolNameOf(entry: unknown): string | null {
  if (entry === null || typeof entry !== 'object') return null;
  const record = entry as {
    name?: unknown;
    function?: { name?: unknown };
    definition?: { name?: unknown };
  };
  if (typeof record.name === 'string') return record.name;
  if (typeof record.function?.name === 'string') return record.function.name;
  if (typeof record.definition?.name === 'string') return record.definition.name;
  return null;
}

export default async function tk12NativeContractsLab(omp: OmpHost): Promise<void> {
  if (!laboratoryAllowed()) return;
  const directory = agentDirectory() as string;
  const activeMode = mode() as string;

  // The gate exists in every mode: in the bypass arm it stays closed, so no
  // tool result is ever rewritten there.
  const gate = createOmpSafeModeGate();
  let adapter: ReferenceAdapter | null = null;
  let hasLifecycle = false;

  if (activeMode !== 'bypass') {
    const status = gate.attest(laboratoryAttestation());
    if (!status.pass) {
      await appendObservation(LIFECYCLE_FILE, { ev: 'gate', ok: false, code: status.code });
      return;
    }
  }

  if (activeMode === 'mutate') {
    const store = createRedactedStore({
      backend: createMemoryBackend(),
      mode: STORE_MODES.APPLY,
    });
    adapter = createOmpReferenceAdapter({ store, gate, mode: 'laboratory' }) as ReferenceAdapter;
  } else if (activeMode === 'durable') {
    const storeDirectory = process.env.MCO_TK12_NC_STORE_DIR;
    if (typeof storeDirectory !== 'string' || storeDirectory.length === 0) {
      await appendObservation(LIFECYCLE_FILE, { ev: 'store', ok: false, code: 'MCO_NC_STORE_DIR_MISSING' });
      return;
    }
    // The file backend is explicit: `node:sqlite` is NOT assumed to work in
    // OMP's Bun runtime, and no unproven fallback is taken.
    const handle = await createDurableStore({ directory: storeDirectory, preference: 'files' });
    const lifecycle = createDurableStoreLifecycle({ store: handle.store, handle });
    adapter = createOmpReferenceAdapter({
      store: handle.store, gate, lifecycle, mode: 'laboratory',
    }) as ReferenceAdapter;
    hasLifecycle = true;
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'backend', ok: true, code: handle.backend,
    });
  }

  if (adapter !== null) {
    if (!adapter.registerRestoreTool(omp)) {
      await appendObservation(LIFECYCLE_FILE, {
        ev: 'register', ok: false, code: 'MCO_NC_RESTORE_TOOL_NOT_REGISTERED',
      });
      return;
    }
    await appendObservation(LIFECYCLE_FILE, { ev: 'register', ok: true, code: RESTORE_TOOL });
    if (hasLifecycle) {
      const opened = await adapter.open();
      await appendObservation(LIFECYCLE_FILE, {
        ev: 'open', ok: opened.ok === true, code: opened.code ?? null,
        durable: opened.durable === true,
        retried: Array.isArray(opened.retried) ? opened.retried.length : 0,
        stillPending: Array.isArray(opened.stillPending) ? opened.stillPending.length : 0,
        orphans: Array.isArray(opened.orphans) ? opened.orphans.length : 0,
      });
      if (opened.ok !== true) return;
    }
  }

  let providerSeq = 0;
  let providerQueue: Promise<void> = Promise.resolve();

  omp.on('session_start', async (_event: unknown, ctx: unknown) => {
    await writeFile(
      path.join(directory, SESSION_FILE),
      JSON.stringify({
        sessionId: sessionIdOf(ctx),
        agentKind: (ctx as ExtensionContextLike | undefined)?.agent?.kind ?? null,
      }),
      { encoding: 'utf8', flag: 'w' },
    );
    return undefined;
  });

  omp.on('before_provider_request', async (event: unknown, ctx: unknown) => {
    // Correlation id only: the SHA-256 of the exact payload OMP serializes to
    // the wire. It carries no prompt, no tool, no schema and no session
    // content. OMP also issues auxiliary provider calls (routing-hint
    // summarisation) to the same endpoint; those never reach this hook, so
    // only the bodies observed here may decide a contract verdict.
    try {
      const payload = (event as { payload?: unknown } | undefined)?.payload;
      const digest = createHash('sha256').update(JSON.stringify(payload)).digest('hex');
      providerQueue = providerQueue.then(async () => {
        providerSeq += 1;
        await appendObservation(CORRELATION_FILE, { seq: providerSeq, payloadDigest: digest });
      });
      await providerQueue;
    } catch {
      // A missing correlation id only blocks the request selection.
    }
    try {
      const payload = (event as { payload?: unknown } | undefined)?.payload;
      const body = payload as { tools?: unknown } | undefined;
      const tools = Array.isArray(body?.tools) ? body.tools : null;
      const registered = typeof omp.getAllTools === 'function' ? omp.getAllTools() : null;
      const active = typeof omp.getActiveTools === 'function' ? omp.getActiveTools() : null;
      const context = ctx as { model?: { api?: unknown; supportsTools?: unknown } } | undefined;
      await appendObservation(HOST_FILE, {
        seq: providerSeq,
        registeredKnown: Array.isArray(registered),
        activeKnown: Array.isArray(active),
        registered: Array.isArray(registered)
          && registered.some((entry: unknown) => toolNameOf(entry) === RESTORE_TOOL),
        active: Array.isArray(active)
          && active.some((entry: unknown) => toolNameOf(entry) === RESTORE_TOOL),
        payloadToolsKnown: tools !== null,
        payloadRestoreListed: tools !== null
          && tools.some((entry: unknown) => toolNameOf(entry) === RESTORE_TOOL),
        modelApiOpenAI: context?.model?.api === 'openai-completions',
        modelSupportsTools: context?.model?.supportsTools === true,
      });
    } catch {
      // A missing host observation blocks only the diagnostic classification.
    }
    return undefined;
  });

  omp.on('tool_result', async (event: unknown, ctx: unknown) => {
    if (adapter === null) return undefined;
    const patch = await adapter.handleToolResult(event, ctx);
    // The compression bypass counters are content-free diagnostic codes: they
    // name the reason a payload was left untouched, never a value.
    const stats = adapter.stats();
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'patch',
      ok: patch !== undefined,
      code: patch === undefined ? 'MCO_NC_NO_PATCH' : null,
      bypasses: stats?.compression?.bypasses ?? null,
      bypassTotal: stats?.compression?.total ?? null,
    });
    return patch;
  });

  omp.on('session_shutdown', async (_event: unknown, ctx: unknown) => {
    if (adapter === null || !hasLifecycle) return undefined;
    const id = sessionIdOf(ctx);
    if (id === null) {
      await appendObservation(LIFECYCLE_FILE, { ev: 'purge', ok: false, code: 'MCO_NC_SESSION_UNKNOWN' });
    } else {
      const purged = await adapter.purgeSession(ctx);
      await appendObservation(LIFECYCLE_FILE, {
        ev: 'purge', ok: purged.ok === true, code: purged.code ?? null,
      });
    }
    const closed = await adapter.close();
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'close', ok: closed.ok === true, code: closed.code ?? null,
    });
    return undefined;
  });
}
