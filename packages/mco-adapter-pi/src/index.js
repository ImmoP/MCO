/**
 * `@mco/adapter-pi` — the native Pi 0.85.1 extension.
 *
 * The adapter owns **host** concerns only: it maps Pi's `tool_result` event
 * onto the adapter-neutral `@mco/core` dispatcher/store seam, and it exposes
 * the session-bound restore tool. It contains no compression logic, no
 * compressor registry and no store implementation of its own.
 *
 * Fail-closed is the default: unless a durable store is wired, the restore
 * tool registration is *proven* and the current Pi session is identified,
 * every `tool_result` event is passed through unchanged (`undefined`).
 */
import {
  createCompressorRegistry,
  createCompressorSetA,
  createCoreE2E,
  createBackendSelector,
  createRedactedStore,
  createTk03BackendAdapter,
  defaultOriginalStoreDirectory,
  formatStoreRef,
  sameDirectory,
  validateStoreRef,
  validateIsolatedStoreDirectory,
} from '@mco/core';

/** The restore tool's name. It is registered exactly once per extension. */
export const PI_RESTORE_TOOL_NAME = 'mco_restore_original';

/** The refusal every denied restore answers with. It carries no values. */
export const PI_RESTORE_REFUSAL = '[mco-restore-error: unavailable or unauthorized]';

const REF_RE = /^\[mco-ref:([0-9a-f]{64}):([A-Za-z0-9._-]{1,64}):([0-9]{1,12}):([A-Za-z0-9._-]{1,128}):([0-9a-f]{64})\]$/;
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CALL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_REF_SIZE = 512;
const MAX_TEXT_SIZE = 2 * 1024 * 1024;

/**
 * The tools whose text output MCO is allowed to shorten.
 *
 * Pi's `bash` and `powershell` tools are the only shell tools; every other
 * tool (read, grep, edit, ...) keeps its output untouched.
 */
const ELIGIBLE_TOOLS = new Set(['bash', 'powershell']);

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor !== undefined && Object.hasOwn(descriptor, 'value')
    ? descriptor.value
    : undefined;
}

function outcome(ok, code, text) {
  return Object.freeze({ ok, code, text });
}

/**
 * The Pi session identity of one event.
 *
 * Pi's `ExtensionContext` has no `ctx.agent`, so the session is identified
 * from `ctx.sessionManager` only. `getSessionId()` is the session's own
 * identity; `getHeader().id` is the persisted header identity. They must
 * agree — a mismatch means the context does not describe one coherent
 * session, and the adapter refuses it instead of guessing.
 *
 * @returns {string|null} the session id, or `null` when it is not provable
 */
export function piSessionId(ctx) {
  try {
    const manager = ctx?.sessionManager;
    if (manager === null || typeof manager !== 'object') return null;
    const id = typeof manager.getSessionId === 'function'
      ? manager.getSessionId()
      : undefined;
    if (typeof id !== 'string' || !SESSION_RE.test(id)) return null;

    // The persisted header is a second, independent statement about the
    // session. It is optional (an ephemeral session has no header), but
    // when it exists it must name the same session.
    if (typeof manager.getHeader === 'function') {
      const header = manager.getHeader();
      if (header !== null && header !== undefined) {
        if (typeof header !== 'object') return null;
        const headerId = ownData(header, 'id');
        if (typeof headerId !== 'string' || headerId !== id) return null;
        const parentSession = ownData(header, 'parentSession');
        // A session with a parent is a fork/clone. Its own store namespace
        // is its own id, so it stays isolated — but a *child* session which
        // was created for a subagent is not admitted: Pi does not mark that
        // case in the header, so the conservative rule below applies.
        if (parentSession !== undefined && parentSession !== null
            && typeof parentSession !== 'string') return null;
      }
    }
    return id;
  } catch {
    return null;
  }
}

/**
 * Whether the current Pi session belongs to a main agent.
 *
 * Pi exposes no agent kind. The adapter therefore uses the **conservative**
 * rule documented for the V1 adapter: a session is admitted only when its
 * branch carries no subagent marker. Pi's own subagent example spawns a
 * *separate* `pi` process, so the child session has its own session id and
 * its own store namespace; the session header's `parentSession` marks a
 * forked/child session and is therefore refused here.
 *
 * A session which cannot be classified is treated as a subagent: the
 * adapter never mutates a result whose ownership it cannot prove.
 *
 * @returns {{ kind: 'main'|'sub'|'unknown' }} the classification
 */
export function piAgentKind(ctx) {
  try {
    const manager = ctx?.sessionManager;
    if (manager === null || typeof manager !== 'object') {
      return Object.freeze({ kind: 'unknown' });
    }
    if (typeof manager.getSessionId !== 'function') {
      return Object.freeze({ kind: 'unknown' });
    }
    const id = manager.getSessionId();
    if (typeof id !== 'string' || !SESSION_RE.test(id)) {
      return Object.freeze({ kind: 'unknown' });
    }
    if (typeof manager.getHeader === 'function') {
      const header = manager.getHeader();
      if (header !== null && header !== undefined) {
        if (typeof header !== 'object') return Object.freeze({ kind: 'unknown' });
        const headerId = ownData(header, 'id');
        if (headerId !== id) return Object.freeze({ kind: 'unknown' });
        const parentSession = ownData(header, 'parentSession');
        if (typeof parentSession === 'string' && parentSession.length > 0) {
          return Object.freeze({ kind: 'sub' });
        }
      }
    }
    // A branch without a parent session header is the root session. Pi
    // does not expose an agent kind, so the root session is the only
    // session the adapter admits.
    return Object.freeze({ kind: 'main' });
  } catch {
    return Object.freeze({ kind: 'unknown' });
  }
}

/**
 * The TypeBox-compatible parameter schema of the restore tool.
 *
 * Pi 0.85.1 accepts a plain JSON-schema object: its validator falls back to
 * JSON-schema coercion whenever the schema carries no TypeBox kind symbol.
 * A plain object therefore keeps the package dependency-free while staying
 * inside Pi's `TSchema` expectations.
 */
export const PI_RESTORE_PARAMETERS = Object.freeze({
  type: 'object',
  properties: Object.freeze({
    reference: Object.freeze({
      type: 'string',
      description: 'The mco-ref token published in the compressed tool result.',
    }),
  }),
  required: Object.freeze(['reference']),
  additionalProperties: false,
});

/**
 * Builds the restore tool definition.
 *
 * @param {object} api the Pi `ExtensionAPI`
 * @param {Function} execute the tool implementation
 * @returns {object|null} the definition, or `null` when the host API cannot
 *   express the tool
 */
export function createPiRestoreToolDefinition(api, execute) {
  if (api === null || typeof api !== 'object') return null;
  if (typeof api.registerTool !== 'function') return null;
  if (typeof execute !== 'function') return null;
  return Object.freeze({
    name: PI_RESTORE_TOOL_NAME,
    label: 'MCO restore original',
    description: 'Read the redacted original of a compressed tool result in this session.',
    parameters: PI_RESTORE_PARAMETERS,
    execute,
  });
}

/**
 * Strict decoder for the canonical core store reference.
 *
 * The token is not authority by itself: the core's restore path validates
 * the reference against the trusted store journal and the current session.
 *
 * @returns {object|null} the validated reference, or `null`
 */
export function parsePiStoreRef(value, sessionId) {
  try {
    if (typeof value !== 'string' || value.length > MAX_REF_SIZE) return null;
    if (typeof sessionId !== 'string' || !SESSION_RE.test(sessionId)) return null;
    const match = REF_RE.exec(value);
    if (match === null) return null;
    const sizeBytes = Number(match[3]);
    const ref = validateStoreRef({
      id: match[1],
      kind: match[2],
      sizeBytes,
      sessionId: match[4],
      authority: match[5],
    }, { sessionId });
    if (ref === null || formatStoreRef(ref) !== value) return null;
    return ref;
  } catch {
    return null;
  }
}
/**
 * Opens the durable store used by the extension.
 *
 * The store is built from the core's own backend selection and the core's
 * redacted store — the adapter adds no storage logic of its own.
 *
 * @param {object} [options]
 * @param {string} [options.directory] where the store lives
 * @param {'auto'|'files'|'node-sqlite'} [options.preference]
 * @returns {Promise<{ store: object, close: () => Promise<boolean>, directory: string }>}
 */
export async function createPiDurableStore(options = {}) {
  const requested = options.directory ?? defaultOriginalStoreDirectory();
  const isolated = options.isolated === true;
  let directory = requested;
  if (isolated) {
    const validated = validateIsolatedStoreDirectory(requested, {
      laboratoryHome: options.laboratoryHome,
    });
    if (validated.ok !== true) {
      throw new Error(validated.code ?? 'MCO_STORE_NOT_ISOLATED');
    }
    directory = validated.directory;
  }
  const selectBackend = createBackendSelector({
    directory,
    preference: options.preference ?? 'auto',
  });
  const legacy = await selectBackend();
  const backend = createTk03BackendAdapter(legacy, { supportsExplicitId: true });
  const store = createRedactedStore({ backend, mode: 'apply' });
  let closing;
  return Object.freeze({
    store,
    directory,
    async close() {
      closing ??= (async () => {
        try {
          return (await backend.close()) !== false;
        } catch {
          return false;
        }
      })();
      return closing;
    },
  });
}

/**
 * Creates the Pi adapter.
 *
 * The adapter is deliberately explicit about its dependencies: the caller
 * supplies the store and the registration proof. A missing dependency is a
 * **bypass**, never a fallback to an in-memory or otherwise weaker store.
 *
 * @param {object} options
 * @param {object} options.store a core redacted store (apply mode)
 * @param {boolean} [options.registrationProven] whether Pi's catalogue
 *   confirms the restore tool
 * @param {object} [options.registry] the core compressor registry
 * @param {string} [options.boundSessionId] the session the adapter owns
 */
export function createPiAdapter({
  store, registrationProven = false, registry, boundSessionId = null,
} = {}) {
  if (store === null || typeof store !== 'object'
      || typeof store.put !== 'function' || typeof store.get !== 'function'
      || typeof store.purge !== 'function' || typeof store.start !== 'function') {
    throw new TypeError('the Pi adapter requires a core redacted store');
  }
  const core = createCoreE2E({
    store,
    registry: registry ?? createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
  });

  let proven = registrationProven === true;
  let opened = false;
  let closed = false;
  const endedSessions = new Set();

  function sessionOf(ctx) {
    const id = piSessionId(ctx);
    if (id === null) return null;
    if (piAgentKind(ctx).kind !== 'main') return null;
    if (endedSessions.has(id)) return null;
    if (boundSessionId !== null && id !== boundSessionId) return null;
    return id;
  }

  /**
   * Whether the adapter may mutate a tool result.
   *
   * Every condition is a hard requirement: an explicit durable store, a
   * proven restore-tool registration, an opened store and a provable main
   * session. Anything else is a bypass.
   */
  function admission(sessionId) {
    if (closed || !opened) return false;
    if (!proven) return false;
    if (sessionId === null) return false;
    return true;
  }

  async function handleToolResult(event, ctx) {
    try {
      const sessionId = sessionOf(ctx);
      if (!admission(sessionId)) return undefined;

      const toolName = ownData(event, 'toolName');
      if (!ELIGIBLE_TOOLS.has(toolName)) return undefined;
      if (ownData(event, 'isError') !== false) return undefined;
      const toolCallId = ownData(event, 'toolCallId');
      if (typeof toolCallId !== 'string' || !CALL_RE.test(toolCallId)) return undefined;

      const content = ownData(event, 'content');
      if (!Array.isArray(content) || content.length !== 1) return undefined;
      const block = content[0];
      if (block === null || typeof block !== 'object') return undefined;
      if (ownData(block, 'type') !== 'text') return undefined;
      const original = ownData(block, 'text');
      if (typeof original !== 'string'
          || original.length < 1024 || original.length > MAX_TEXT_SIZE) return undefined;
      // Pi's `details` is host-owned. No safe treatment for a non-null
      // value has been proven for any eligible tool type, so the result
      // stays untouched rather than risking a second, unredacted copy.
      const details = ownData(event, 'details');
      if (details !== undefined && details !== null) return undefined;

      // The core redacts first, persists the **redacted** original and only
      // then publishes the reference. A failure anywhere in that chain is a
      // bypass: the raw tool output stays exactly as Pi produced it.
      const result = await core.compress(original, {
        sessionId,
        kind: 'tool-result',
        toolHint: toolName,
        toolName,
        toolCallId,
      });
      if (result?.status !== 'compressed' || result.reversibility !== 'R') return undefined;
      if (typeof result.storeRef !== 'object' || result.storeRef === null) return undefined;
      if (typeof result.text !== 'string' || result.text.length === 0) return undefined;

      // A second, explicit read proves the stored bytes are readable under
      // the same session-bound reference before the reference is published.
      const checked = await core.restore(result.storeRef, sessionId);
      const expected = typeof result.redactedOriginal === 'string'
        ? result.redactedOriginal
        : original;
      if (checked.ok !== true || checked.text !== expected) return undefined;

      // The patch is a **partial** result: only `content` is replaced. The
      // host keeps `details` and `usage` as they were, so an absent or
      // `null` `details` and an absent `usage` stay absent.
      return Object.freeze({ content: Object.freeze([Object.freeze({
        type: 'text',
        text: result.text,
      })]) });
    } catch {
      return undefined;
    }
  }

  async function restoreOriginal(reference, ctx) {
    try {
      const sessionId = sessionOf(ctx);
      if (!admission(sessionId)) {
        return outcome(false, 'MCO_PI_RESTORE_DENIED', PI_RESTORE_REFUSAL);
      }
      const ref = parsePiStoreRef(reference, sessionId);
      if (ref === null) {
        return outcome(false, 'MCO_PI_RESTORE_REF_INVALID', PI_RESTORE_REFUSAL);
      }
      const restored = await core.restore(ref, sessionId);
      if (restored.ok !== true) {
        return outcome(false, 'MCO_PI_RESTORE_UNAVAILABLE', PI_RESTORE_REFUSAL);
      }
      return outcome(true, 'MCO_PI_RESTORE_OK', restored.text);
    } catch {
      return outcome(false, 'MCO_PI_RESTORE_FAILED', PI_RESTORE_REFUSAL);
    }
  }

  return Object.freeze({
    handleToolResult,
    restoreOriginal,
    /** Marks the restore tool as proven by Pi's own catalogue. */
    proveRegistration() {
      proven = true;
    },
    get registrationProven() { return proven; },
    get opened() { return opened; },
    async open() {
      if (closed) return outcome(false, 'MCO_PI_STORE_CLOSED', '');
      if (opened) return outcome(true, 'MCO_PI_STORE_OPENED', '');
      let answer;
      try {
        answer = await store.start();
      } catch {
        return outcome(false, 'MCO_PI_STORE_RECOVERY_FAILED', '');
      }
      if (answer?.ok !== true) {
        return outcome(false, 'MCO_PI_STORE_RECOVERY_FAILED', '');
      }
      opened = true;
      return outcome(true, 'MCO_PI_STORE_OPENED', '');
    },
    async purgeSession(ctx) {
      const sessionId = piSessionId(ctx);
      if (sessionId === null || (boundSessionId !== null && sessionId !== boundSessionId)) {
        return outcome(false, 'MCO_PI_PURGE_NOT_CONFIRMED', '');
      }
      endedSessions.add(sessionId);
      try {
        const answer = await store.purge({ sessionId });
        if (answer?.ok !== true) {
          return outcome(false, 'MCO_PI_PURGE_NOT_CONFIRMED', '');
        }
        return outcome(true, 'MCO_PI_SESSION_PURGED', '');
      } catch {
        return outcome(false, 'MCO_PI_PURGE_NOT_CONFIRMED', '');
      }
    },
    async close() {
      closed = true;
      opened = false;
      return outcome(true, 'MCO_PI_STORE_CLOSED', '');
    },
    stats: () => core.stats(),
  });
}

/**
 * The Pi extension factory.
 *
 * The factory registers the restore tool exactly once and installs the
 * `tool_result` / `session_start` / `session_shutdown` handlers. The
 * default store is the durable per-user store; a caller may inject another
 * one (tests use an isolated directory).
 *
 * @param {object} [options]
 * @param {() => Promise<object>} [options.createStore] the store factory;
 *   it takes precedence over `storeDirectory`
 * @param {string} [options.storeDirectory] the store directory; the
 *   platform default is used when it is absent
 * @param {'auto'|'files'|'node-sqlite'} [options.storePreference] the
 *   backend preference the core's selector shall apply
 * @param {boolean} [options.isolatedStore] whether the named store must be
 *   proven distinct from the productive per-user store
 * @param {string} [options.laboratoryHome] the isolated laboratory home
 */
export default function mcoPiExtension(api, options = {}) {
  const report = {
    registered: false,
    admitted: false,
    opened: false,
    purged: false,
    released: false,
    sessionId: null,
    agentKind: null,
    code: null,
  };

  if (api === null || typeof api !== 'object'
      || typeof api.on !== 'function' || typeof api.registerTool !== 'function') {
    report.code = 'MCO_PI_EXTENSION_API_UNSUPPORTED';
    return Object.freeze({ ...report });
  }

  const state = {
    adapter: null,
    handle: null,
    sessionId: null,
    definition: null,
    registrationProven: false,
  };
  /**
   * The lifecycle barrier. The claim happens synchronously, before the
   * first await, so a concurrent start cannot open a second store and a
   * shutdown cannot be overtaken by a late initialization.
   */
  let lifecycleState = 'idle';
  let initializing = null;
  let shutdownRun = null;
  const shutdown = Promise.withResolvers();

  /** Releases a store handle whose adapter was never created or admitted. */
  async function releaseHandle(handle) {
    if (handle === null || typeof handle?.close !== 'function') return true;
    try {
      return (await handle.close()) !== false;
    } catch {
      return false;
    }
  }
  const createStore = typeof options.createStore === 'function'
    ? options.createStore
    : () => createPiDurableStore({
      directory: options.storeDirectory,
      preference: options.storePreference,
      isolated: options.isolatedStore === true,
      laboratoryHome: options.laboratoryHome,
    });

  /**
   * Whether Pi's own catalogue confirms the restore tool.
   *
   * The catalogue is the only accepted proof: a missing or unreadable
   * catalogue leaves the registration unproven, and an unproven
   * registration never opens the mutation path.
   */
  function hostKnowsTool() {
    if (typeof api.getAllTools !== 'function') return false;
    let tools;
    try {
      tools = api.getAllTools.call(api);
    } catch {
      return false;
    }
    if (!Array.isArray(tools)) return false;
    return tools.some((tool) => ownData(tool, 'name') === PI_RESTORE_TOOL_NAME);
  }

  const definition = createPiRestoreToolDefinition(api, async (
    _toolCallId, params, _signal, _onUpdate, ctx,
  ) => {
    const adapter = state.adapter;
    if (adapter === null) {
      return {
        content: [{ type: 'text', text: PI_RESTORE_REFUSAL }],
        isError: true,
      };
    }
    const read = await adapter.restoreOriginal(ownData(params, 'reference'), ctx);
    return {
      content: [{ type: 'text', text: read.text }],
      isError: !read.ok,
    };
  });
  if (definition !== null) {
    try {
      api.registerTool(definition);
      state.definition = definition;
      report.registered = true;
    } catch {
      report.code = 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED';
    }
  } else {
    report.code = 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED';
  }

  api.on('session_start', async (_event, ctx) => {
    if (lifecycleState === 'closing' || lifecycleState === 'closed') {
      report.code = 'MCO_PI_INIT_CLOSED';
      return undefined;
    }
    if (lifecycleState === 'initializing' || lifecycleState === 'open') {
      report.code = 'MCO_PI_SESSION_ALREADY_INITIALIZED';
      return undefined;
    }
    lifecycleState = 'initializing';
    const run = initializeSession(ctx);
    initializing = run;
    try {
      await run;
    } finally {
      if (initializing === run) initializing = null;
    }
    return undefined;
  });

  async function initializeSession(ctx) {
    let handle = null;
    try {
      const sessionId = piSessionId(ctx);
      const agentKind = piAgentKind(ctx).kind;
      report.sessionId = sessionId;
      report.agentKind = agentKind;
      if (sessionId === null) {
        report.code = 'MCO_PI_SESSION_ID_UNAVAILABLE';
        return;
      }
      if (agentKind !== 'main') {
        report.code = 'MCO_PI_SUBAGENT_NOT_ADMITTED';
        return;
      }
      if (state.definition === null || hostKnowsTool() !== true) {
        report.code = 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED';
        return;
      }
      try {
        handle = await createStore();
      } catch {
        report.code = 'MCO_PI_STORE_BACKEND_UNAVAILABLE';
        return;
      }
      if (lifecycleState !== 'initializing') {
        report.code = 'MCO_PI_INIT_CLOSED';
        await releaseHandle(handle);
        return;
      }
      if (handle === null || handle.store === null || handle.store === undefined) {
        report.code = 'MCO_PI_STORE_BACKEND_UNAVAILABLE';
        await releaseHandle(handle);
        return;
      }
      if (options.isolatedStore === true) {
        const validated = validateIsolatedStoreDirectory(options.storeDirectory, {
          laboratoryHome: options.laboratoryHome,
        });
        if (validated.ok !== true || typeof handle.directory !== 'string'
            || !sameDirectory(handle.directory, validated.directory)) {
          report.code = 'MCO_PI_STORE_NOT_ISOLATED';
          await releaseHandle(handle);
          return;
        }
      }
      let adapter;
      try {
        adapter = createPiAdapter({ store: handle.store, boundSessionId: sessionId });
      } catch {
        report.code = 'MCO_PI_STORE_BACKEND_UNAVAILABLE';
        await releaseHandle(handle);
        return;
      }
      const opened = await adapter.open();
      if (opened.ok !== true) {
        report.code = opened.code ?? 'MCO_PI_STORE_RECOVERY_FAILED';
        await adapter.close().catch(() => undefined);
        await releaseHandle(handle);
        return;
      }
      if (lifecycleState !== 'initializing') {
        report.code = 'MCO_PI_INIT_CLOSED';
        await adapter.close().catch(() => undefined);
        await releaseHandle(handle);
        return;
      }
      // The registration proof is the last gate before any mutation.
      if (hostKnowsTool() !== true) {
        report.code = 'MCO_PI_RESTORE_TOOL_NOT_REGISTERED';
        await adapter.close().catch(() => undefined);
        await releaseHandle(handle);
        return;
      }
      adapter.proveRegistration();
      state.adapter = adapter;
      state.handle = handle;
      state.sessionId = sessionId;
      state.registrationProven = true;
      report.admitted = true;
      report.opened = true;
      lifecycleState = 'open';
    } catch {
      report.code = 'MCO_PI_SESSION_INIT_FAILED';
      if (handle !== null && state.handle !== handle) {
        await releaseHandle(handle);
      }
    }
  }

  api.on('tool_result', async (event, ctx) => {
    try {
      const adapter = state.adapter;
      if (adapter === null) return undefined;
      return await adapter.handleToolResult(event, ctx);
    } catch {
      return undefined;
    }
  });

  api.on('session_shutdown', async (_event, ctx) => {
    if (lifecycleState === 'closing') {
      const running = shutdownRun;
      if (running !== null) await running.catch(() => undefined);
      return undefined;
    }
    if (lifecycleState === 'closed') return undefined;
    lifecycleState = 'closing';
    const run = (async () => {
      try {
        const pending = initializing;
        if (pending !== null) await pending.catch(() => undefined);
        const adapter = state.adapter;
        if (adapter !== null) {
          const purged = await adapter.purgeSession(ctx);
          report.purged = purged.ok === true;
          const closed = await adapter.close();
          report.released = closed.ok === true;
        }
        const handle = state.handle;
        if (handle !== null) {
          report.released = (await releaseHandle(handle)) && report.released;
        }
        state.adapter = null;
        state.handle = null;
        state.sessionId = null;
      } finally {
        lifecycleState = 'closed';
        shutdown.resolve();
      }
    })();
    shutdownRun = run;
    await run.catch(() => undefined);
    return undefined;
  });

  return Object.freeze({
    get registered() { return report.registered; },
    get admitted() { return report.admitted; },
    get opened() { return report.opened; },
    get purged() { return report.purged; },
    get released() { return report.released; },
    get sessionId() { return report.sessionId; },
    get agentKind() { return report.agentKind; },
    get code() { return report.code; },
    /** The adapter of the admitted session, for tests and diagnostics. */
    get adapter() { return state.adapter; },
    /** Resolves when the shutdown teardown finished. */
    get settled() { return shutdown.promise; },
  });
}

