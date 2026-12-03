/**
 * TK-12 — native OMP 18.20.2/18.20.3 host-integration probe.
 *
 * This fixture loads the **production** extension factory
 * (`packages/mco-adapter-omp/src/tk12-omp-extension.js`) into a real OMP
 * process. It is the native harness for the host integration, not a copy of
 * the extension: the production module performs the tool registration, the
 * `tool_result` handling, the store open/purge/close and the
 * main/subagent admission.
 *
 * The fixture supplies three things and nothing else:
 *
 * 1. the **laboratory approval** — the isolated laboratory authority, not a
 *    release approval. It can only open a laboratory gate, and only inside
 *    the marked laboratory environment;
 * 2. the **isolated store** — a temporary directory of this run, never a
 *    user store. The store path is an explicit dependency, not a global;
 * 3. the **observations** — content-free facts about what the production
 *    module did: the host's tool catalogue, the store's recovery answer, the
 *    purge answer and the backend release.
 *
 * It writes **content-free** observations only: booleans, counts and static
 * codes. No prompt, no tool schema, no session text, no path and no
 * credential is ever written.
 *
 * It refuses to do anything unless the isolated laboratory marker, an
 * isolated agent home and a known mode are present.
 */
import {
  installOmpExtension,
} from '../packages/mco-adapter-omp/src/tk12-omp-extension.js';
import {
  createOmpLaboratoryApproval,
} from '../packages/mco-adapter-omp/src/tk12-laboratory-authority.js';
import {
  createDurableStore,
} from '../packages/mco-adapter-omp/src/tk12-durable-store.js';
import { appendFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

const LAB_ALLOW = 'isolated-local-lab-only';
const MODES = ['bypass', 'product'];
const LIFECYCLE_FILE = 'tk12-hi-lifecycle.jsonl';
const SESSION_FILE = 'tk12-hi-session.json';
const RESTORE_TOOL = 'mco_restore_original';

/**
 * The OMP runtime version the runner proved before it started this host.
 * It is an explicit environment value, not a guess from the fixture.
 */
function ompVersion(): string | null {
  const value = process.env.MCO_TK12_HI_OMP_VERSION;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

interface OmpHost {
  on(event: string, handler: (event: unknown, ctx: unknown) => unknown): void;
  registerTool(tool: unknown): void;
  zod: { object(shape: Record<string, unknown>): unknown; string(): unknown };
  getAllTools?: () => unknown;
}

interface ExtensionContextLike {
  sessionManager?: { getSessionId(): unknown };
  agent?: { kind?: unknown };
}

interface ObservedToolResult {
  content?: Array<{ type?: unknown; text?: unknown }>;
}

function agentDirectory(): string | null {
  const value = process.env.PI_CODING_AGENT_DIR;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function mode(): string | null {
  const value = process.env.MCO_TK12_HI_MODE;
  return typeof value === 'string' && MODES.includes(value) ? value : null;
}

/** The isolated store of this run. It is never a user store. */
function storeDirectory(): string | null {
  const value = process.env.MCO_TK12_HI_STORE_DIR;
  return typeof value === 'string' && value.length > 0 ? value : null;
}

function laboratoryAllowed(): boolean {
  return process.env.MCO_TK12_LAB_ALLOW === LAB_ALLOW
    && agentDirectory() !== null
    && mode() !== null;
}

function sessionIdOf(ctx: unknown): string | null {
  const context = ctx as ExtensionContextLike | undefined;
  const manager = context === undefined ? undefined : context.sessionManager;
  if (manager === undefined || typeof manager.getSessionId !== 'function') return null;
  const id = manager.getSessionId();
  return typeof id === 'string' ? id : null;
}

async function appendObservation(file: string, record: unknown): Promise<void> {
  const dir = agentDirectory();
  if (dir === null) return;
  await appendFile(path.join(dir, file), JSON.stringify(record) + '\n', 'utf8');
}

/**
 * Whether the host's own tool catalogue contains the restore tool.
 *
 * `getAllTools()` is an *action* method: OMP refuses it while the extension
 * is being loaded, so it is only called from a session event.
 */
function hostKnowsRestoreTool(omp: OmpHost): boolean | null {
  if (typeof omp.getAllTools !== 'function') return null;
  try {
    const tools = omp.getAllTools();
    if (!Array.isArray(tools)) return null;
    return tools.some((tool) => {
      const record = tool as { name?: unknown };
      return record.name === RESTORE_TOOL;
    });
  } catch {
    return null;
  }
}

export default async function tk12HostIntegrationProbe(omp: OmpHost): Promise<void> {
  if (!laboratoryAllowed()) return;
  const directory = agentDirectory() as string;
  const activeMode = mode() as string;
  const store = storeDirectory();
  if (store === null) {
    await appendObservation(LIFECYCLE_FILE, {
      ev: 'setup', ok: false, code: 'MCO_HI_STORE_DIR_MISSING',
    });
    return;
  }

  // The approval is minted by the **laboratory** authority for the session
  // which the host reports. It is bound to this process, this runtime and
  // this session; it cannot be replayed in another process or another
  // session, and it never opens a release gate.
  const approval = activeMode === 'product'
    ? createOmpLaboratoryApproval({ ompVersion: ompVersion() ?? undefined })
    : null;

  // The observing proxy: it forwards everything to the real host API and
  // only records what the production module's own handlers returned. The
  // extension itself is untouched.
  let mutationSeen = false;
  let mutationLength = 0;
  const observing = new Proxy(omp, {
    get(target, property, receiver) {
      if (property === 'on') {
        return (event: string, handler: (event: unknown, ctx: unknown) => unknown) => {
          const wrapped = async (payload: unknown, ctx: unknown): Promise<unknown> => {
            const result = await handler(payload, ctx);
            if (event === 'tool_result') {
              const produced = result as ObservedToolResult | undefined;
              const blocks = produced === undefined ? undefined : produced.content;
              const text = blocks !== undefined && Array.isArray(blocks)
                && blocks.length === 1 && typeof blocks[0].text === 'string'
                ? blocks[0].text : null;
              if (text !== null) {
                mutationSeen = true;
                mutationLength = text.length;
              }
            }
            return result;
          };
          target.on(event, wrapped);
        };
      }
      return Reflect.get(target, property, receiver);
    },
  });

  const installed = installOmpExtension(
    observing as unknown as Record<string, unknown>,
    approval,
    {
      // The isolated store of this run, named **and** validated: the
      // laboratory authority must never fall back to the platform's
      // per-user default.
      //
      // The factory receives the **canonical** directory the extension
      // validated. It does not choose a directory of its own — the
      // declared path and the opened store are one thing.
      storeDirectory: store,
      createStore: (directory: string) =>
        createDurableStore({ directory, preference: 'files' }),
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
      hostKnowsRestoreTool: hostKnowsRestoreTool(omp),
    });
    return undefined;
  });

  omp.on('session_shutdown', async (_event: unknown, ctx: unknown) => {
    // OMP dispatches `session_shutdown` as a notification: it does not wait
    // for the handlers. The extension's own settlement is awaited here, so
    // the observation carries the purge and release answers and not a
    // snapshot from before they happened.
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
      mutated: mutationSeen,
      mutatedLength: mutationLength,
    });
    return undefined;
  });
}
