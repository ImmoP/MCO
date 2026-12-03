/**
 * TK-13 — LAB-ONLY native Pi 0.85.1 extension loader.
 *
 * This file is **not** an adapter. It is a thin, lab-only wrapper that loads
 * the **real** `packages/mco-adapter-pi` extension inside a real Pi process
 * and points its durable store at an **isolated** directory.
 *
 * Why a wrapper at all: Pi loads an extension file with
 * `pi --extension <file>` and calls the default export with the
 * `ExtensionAPI` only — there is no way to pass options through the CLI.
 * The adapter's own `storeDirectory` option is therefore unreachable from the
 * command line, and without it the adapter would fall back to
 * `defaultOriginalStoreDirectory()` — the **user's** store. The harness must
 * never write there, so the wrapper supplies the option explicitly.
 *
 * The wrapper adds no behaviour of its own:
 *
 * - it registers the real extension via the real default export,
 * - it pins the store backend to `files` so the on-disk layout is
 *   deterministic for the byte-identity check,
 * - it writes **content-free** observations (codes, counts, booleans) to a
 *   JSONL file inside the isolated agent directory, and
 * - it captures the store's state **before** `session_shutdown` purges it.
 *
 * No payload, no secret, no session text and no path ever reaches an
 * observation file.
 */
import type { ExtensionAPI } from '@earendil-works/pi-coding-agent';

import mcoPiExtension, {
  createPiDurableStore,
} from '../packages/mco-adapter-pi/src/index.js';

import { appendFile, mkdir, readdir, readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';

/** The observation file inside the isolated agent directory. */
const OBSERVATION_FILE = 'tk13-pi-observations.jsonl';

/** The lab marker. The extension refuses to do anything without it. */
const LAB_ALLOW = 'isolated-local-lab-only';

/** The store directory of this run. It is never a user store. */
const STORE_DIRECTORY = 'MCO_TK13_PI_STORE_DIR';

/**
 * Whether the laboratory is allowed to run.
 *
 * The marker is an explicit, per-run acknowledgement. Without it the wrapper
 * registers nothing and the adapter stays inert.
 */
function laboratoryAllowed(): boolean {
  return process.env.MCO_TK13_PI_ALLOW === LAB_ALLOW;
}
/**
 * Reads one property without assuming the object's shape.
 *
 * The prototype chain is walked as well: Pi's `ExtensionContext` is a class
 * instance, so `sessionManager` is an inherited member and an own-property
 * lookup would silently miss it.
 */
function ownData(object: unknown, key: string): unknown {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  if (descriptor !== undefined && Object.hasOwn(descriptor, 'value')) {
    return descriptor.value;
  }
  const prototype = Object.getPrototypeOf(object) as object | null;
  if (prototype === null || prototype === object) return undefined;
  return ownData(prototype, key);
}

/**
 * The names of the tools Pi's own catalogue knows.
 *
 * The catalogue is the only accepted proof that a tool was registered, so
 * it is read from the host and never from the adapter's own claim.
 */
function catalogueToolNames(pi: ExtensionAPI): string[] | null {
  if (typeof pi.getAllTools !== 'function') return null;
  let tools: unknown;
  try {
    tools = pi.getAllTools();
  } catch {
    return null;
  }
  if (!Array.isArray(tools)) return null;
  const names: string[] = [];
  for (const tool of tools) {
    const name = ownData(tool, 'name');
    if (typeof name === 'string') names.push(name);
  }
  return names;
}

/** The session id the host's context names, or `null`. */
function contextSessionId(ctx: unknown): string | null {
  const manager = ownData(ctx, 'sessionManager');
  const getter = ownData(manager, 'getSessionId');
  if (typeof getter !== 'function') return null;
  try {
    const id = (getter as () => unknown).call(manager);
    return typeof id === 'string' ? id : null;
  } catch {
    return null;
  }
}

/** The isolated store directory, or `null` when it was not configured. */
function storeDirectory(): string | null {
  const value = process.env[STORE_DIRECTORY];
  if (typeof value !== 'string' || value.length === 0) return null;
  return value;
}

/**
 * Appends one content-free observation.
 *
 * Every record carries codes, counts and booleans only. A payload, a secret
 * or a session text never reaches this file.
 */
async function observe(record: Record<string, unknown>): Promise<void> {
  const directory = process.env.PI_CODING_AGENT_DIR;
  if (typeof directory !== 'string' || directory.length === 0) return;
  try {
    await mkdir(directory, { recursive: true });
    await appendFile(
      path.join(directory, OBSERVATION_FILE),
      JSON.stringify(record) + '\n',
      'utf8',
    );
  } catch {
    // A missing observation blocks exactly the checks that need it.
  }
}

/**
 * The file the store's persisted bytes are copied into.
 *
 * The adapter purges the session from the store at `session_shutdown`, so
 * the originals are only observable **before** the shutdown. The bytes are
 * therefore copied out while the session is still alive, and the harness
 * reads them from this file.
 */
const STORE_SNAPSHOT_FILE = 'tk13-pi-store-snapshot.json';

/**
 * The file the published reference token is written to.
 */
const STORE_REFERENCE_FILE = 'tk13-pi-store-reference.json';

/**
 * Copies the store's persisted originals into the snapshot file.
 *
 * The copy is byte-exact: the bytes are the base64-decoded envelope
 * content, so the harness compares the restore against what the store
 * actually wrote.
 */
async function snapshotStore(directory: string): Promise<number> {
  const texts = await storedOriginalTexts(directory);
  const agentDirectory = process.env.PI_CODING_AGENT_DIR;
  if (typeof agentDirectory !== 'string' || agentDirectory.length === 0) return 0;
  try {
    await writeFile(
      path.join(agentDirectory, STORE_SNAPSHOT_FILE),
      JSON.stringify({ texts }),
      'utf8',
    );
  } catch {
    // A missing snapshot blocks exactly the checks that need it.
  }
  return texts.length;
}

/**
 * Records the reference token the adapter published.
 *
 * The token is written next to the stored bytes, because a crash between the
 * store write and the next provider request leaves the token nowhere else:
 * it never reached the wire and the session file was not yet flushed.
 *
 * @param {string} reference the canonical store-reference token
 */
async function recordReference(reference: string): Promise<void> {
  const agentDirectory = process.env.PI_CODING_AGENT_DIR;
  if (typeof agentDirectory !== 'string' || agentDirectory.length === 0) return;
  const file = path.join(agentDirectory, STORE_REFERENCE_FILE);
  try {
    await writeFile(file, JSON.stringify({ reference }), 'utf8');
  } catch {
    // A missing reference blocks exactly the checks that need it.
  }
}

/**
 * The bytes the store actually persisted, decoded from the file backend's
 * envelope.
 *
 * The restore integrity check compares against the bytes **on disk**, not
 * against a re-derivation of what those bytes should be: a re-derivation can
 * only agree with itself and would pass even when the store wrote something
 * else. Reading the envelope closes that gap.
 *
 * The journal entry is skipped: it is a store-internal record, not an
 * original.
 */
async function storedOriginalTexts(directory: string): Promise<string[]> {
  const texts: string[] = [];
  let names: string[] = [];
  try {
    names = await readdir(directory);
  } catch {
    return texts;
  }
  for (const name of names) {
    if (!name.endsWith('.json')) continue;
    try {
      const envelope = JSON.parse(await readFile(path.join(directory, name), 'utf8'));
      if (typeof envelope?.content !== 'string') continue;
      const decoded = Buffer.from(envelope.content, 'base64').toString('utf8');
      // The journal envelope decodes to a journal record, not to text.
      if (!decoded.includes('"refs"')) texts.push(decoded);
    } catch {
      // A corrupt envelope is not an original: the check reports the
      // mismatch, it does not repair it.
    }
  }
  return texts;
}

export default function tk13PiExtensionLoader(pi: ExtensionAPI): unknown {
  if (!laboratoryAllowed()) return undefined;

  const directory = storeDirectory();
  if (directory === null) {
    void observe({ ev: 'store', ok: false, code: 'MCO_TK13_PI_STORE_DIR_MISSING' });
    return undefined;
  }

  // The real adapter, with the isolated store and a pinned file backend.
  // The laboratory store must be provably distinct from the productive
  // per-user store; the adapter refuses a case variant or link alias.
  const report = mcoPiExtension(pi, {
    storeDirectory: directory,
    isolatedStore: true,
    createStore: () => createPiDurableStore({
      directory,
      preference: 'files',
      isolated: true,
    }),
  });

  // The adapter's own report is the authority on the admission state. It is
  // read **after** the adapter has run its `session_start` handler, which is
  // where the admission decision happens.
  pi.on('session_start', async (_event, ctx) => {
    await observe({
      ev: 'session_start',
      ok: true,
      registered: report.registered,
      admitted: report.admitted,
      opened: report.opened,
      sessionId: report.sessionId,
      agentKind: report.agentKind,
      code: report.code,
      toolNames: catalogueToolNames(pi),
      ctxSessionId: contextSessionId(ctx),
    });
    return undefined;
  });

  // A crash after the store write, but before the host's next request.
  //
  // The kill happens **inside** the Pi process, right after the adapter has
  // written the original. That is the only point at which the store is
  // guaranteed to hold the original and the shutdown callback is guaranteed
  // not to have run: a kill issued from the harness would arrive too late,
  // after Pi had already shut the session down and the adapter had purged
  // the store.
  pi.on('tool_result', async (event) => {
    const content = ownData(event, 'content');
    const first = Array.isArray(content) && content.length > 0 ? content[0] : null;
    const text = ownData(first, 'text');
    // The store's bytes are captured **while the session is alive**: the
    // adapter purges the store at `session_shutdown`, so a later read would
    // find nothing.
    const storedCount = await snapshotStore(directory);
    // The reference token the adapter published is recorded next to the
    // stored bytes. The harness needs it to drive the restore after a
    // crash, and the crash happens before the token ever reaches the wire.
    if (typeof text === 'string') {
      const reference = /\[mco-ref:[^\]\r\n]+\]/.exec(text)?.[0] ?? null;
      if (reference !== null) await recordReference(reference);
    }
    await observe({
      ev: 'tool_result',
      ok: true,
      toolName: ownData(event, 'toolName') ?? null,
      toolCallId: ownData(event, 'toolCallId') ?? null,
      contentBlocks: Array.isArray(content) ? content.length : null,
      firstBlockType: ownData(first, 'type') ?? null,
      firstBlockLength: typeof text === 'string' ? text.length : null,
      isError: ownData(event, 'isError') ?? null,
      admitted: report.admitted,
      storedOriginalCount: storedCount,
    });
    if (process.env.MCO_TK13_PI_CRASH_AFTER_STORE === '1' && storedCount > 0) {
      await observe({ ev: 'crash', ok: true, code: 'MCO_TK13_PI_CRASH_AFTER_STORE' });
      // An abrupt termination: no shutdown callback, no purge, no release.
      process.kill(process.pid, 'SIGKILL');
    }
    return undefined;
  });

  pi.on('session_shutdown', async () => {
    const texts = await storedOriginalTexts(directory);
    await observe({
      ev: 'session_shutdown',
      ok: true,
      purged: report.purged,
      released: report.released,
      code: report.code,
      storedOriginalCount: texts.length,
      storedOriginalByteLengths: texts.map((text) => Buffer.byteLength(text, 'utf8')),
      storedOriginalHasMarker: texts.some((text) => text.includes('[mco-log-summary:v1')),
    });
    return undefined;
  });

  return report;
}
