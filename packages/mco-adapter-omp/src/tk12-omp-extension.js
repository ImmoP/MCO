/**
 * TK-12: the real OMP extension factory.
 *
 * This module is the **source** extension OMP loads. It is not a bundle and
 * it is not exported from `@mco/adapter-omp`: the single-file artifact needs
 * the E5 approval (`typescript`/`esbuild`) which has not been granted.
 *
 * ## What it binds
 *
 * - `registerTool` for `mco_restore_original` (omptype schema via `api.zod`),
 *   **once**, at factory time.
 * - `tool_result` → TK-09 core → TK-11 patch, with the persistent store
 *   opened **before** the first write.
 * - `session_shutdown` → purge + backend release, as a **best-effort** step.
 * - `ctx.agent.kind === 'main'` as the admission rule for both mutation and
 *   restore; subagents never touch the main session's store.
 *
 * ## Production activation is locked
 *
 * The extension never opens the gate by itself. It requires an **approval**
 * which only a branded issuer can produce:
 *
 * - the **release** issuer needs the external release approval, whose trust
 *   basis does not exist in this repository — it refuses to issue, so the
 *   production activation stays `BLOCKED`;
 * - the **laboratory** issuer only issues inside the explicitly isolated
 *   offline laboratory, and its capabilities open laboratory gates only.
 *
 * The approval is intentionally *not* an environment variable, a config key,
 * a caller-supplied `enabled: true` or an attestable evidence object. Those
 * are all forgeable inside the OMP process and would turn the release gate
 * into a self-assertion. This module therefore exports **no minting
 * function**: the capability comes from the issuer, not from here.
 *
 * ## One tool, one registration
 *
 * The restore tool is registered at factory time — OMP validates
 * `--tools=<names>` while it builds the session registry, which happens
 * before the session events are dispatched, and a tool registered later is
 * not selectable by name. The definition comes from the adapter module's
 * shared builder, and the adapter learns about the registration through a
 * **receipt**: it trusts a registration only when the host accepted the
 * tool. A failed or unproven registration prevents every mutation.
 *
 * ## The store is a dependency, not a global
 *
 * The durable store is created by an injected `createStore` factory. The
 * production default is the platform's per-user originals directory; the
 * isolated laboratory injects its own temporary store. Nothing in this
 * module reaches into a user store on its own.
 *
 * ## Lifecycle reality
 *
 * OMP documents `session_shutdown` as a notification-only teardown with a
 * two-second budget, and it is not delivered on forced closes, OS signals,
 * print/SDK/RPC/ACP disposal or subagent disposal. The extension therefore
 * never relies on the callback for correctness:
 *
 * - the durable store's recovery pass runs on the next `open()` and sweeps
 *   pending deletions and orphaned content;
 * - a session purge which cannot be confirmed stays a durable obligation;
 * - an abrupt process end leaves the store recoverable, and the next
 *   process continues from it.
 */

import {
  createOmpReferenceAdapter,
  createOmpRestoreToolDefinition,
  createRestoreToolRegistration,
} from './tk12-reference-adapter.js';
import { createOmpSafePatchProducer } from './tk11-safe-mode.js';
import {
  createDurableStore,
  createDurableStoreLifecycle,
} from './tk12-durable-store.js';
import {
  APPROVED_OMP_VERSIONS,
  TK12_RELEASE_AUTHORITY,
  TK12_RELEASE_GATE_CODES,
  createOmpReleaseGate,
  sameDirectory,
  validateIsolatedLaboratoryStore,
} from './tk12-release-gate.js';
import { defaultOriginalStoreDirectory, V1_FRAME_MARKER } from '@mco/core';
import { createDiagnosisCounter } from './tk14-compression-diagnosis.js';

/** The policy an approval is bound to. */
export const OMP_APPROVAL_POLICY = 'mco-tk12-host-integration';

/** The restore tool's name. It is registered exactly once. */
const RESTORE_TOOL = 'mco_restore_original';

/** The refusal the restore tool answers with before a session is admitted. */
const REFUSAL = '[mco-restore-error: unavailable or unauthorized]';

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/**
 * Reads and **binds** the approval.
 *
 * An approval is not a self-assertion: its policy, its pinned version and
 * its authority are checked here, and the gate checks the capability
 * against the live runtime. An approval with an unknown policy, a wrong
 * version, an unknown authority or an ambiguous shape is refused.
 *
 * @param {unknown} value the approval
 * @returns {{ approval?: object, error?: string }}
 */
function readApproval(value) {
  if (value === null || typeof value !== 'object') {
    return { error: 'MCO_OMP_RELEASE_NOT_APPROVED' };
  }
  const policy = ownData(value, 'policy');
  const ompVersion = ownData(value, 'ompVersion');
  const authority = ownData(value, 'authority');
  const capability = ownData(value, 'capability');
  const mint = ownData(value, 'mint');
  if (policy !== OMP_APPROVAL_POLICY) {
    return { error: 'MCO_OMP_RELEASE_APPROVAL_INVALID' };
  }
  if (!APPROVED_OMP_VERSIONS.includes(ompVersion)) {
    return { error: 'MCO_OMP_RELEASE_APPROVAL_INVALID' };
  }
  if (authority !== TK12_RELEASE_AUTHORITY.RELEASE
      && authority !== TK12_RELEASE_AUTHORITY.LABORATORY) {
    return { error: 'MCO_OMP_RELEASE_APPROVAL_INVALID' };
  }
  const hasCapability = capability !== undefined && capability !== null;
  const hasMint = typeof mint === 'function';
  // Exactly one shape: a pre-minted capability or a session-binding factory.
  if (hasCapability === hasMint) {
    return { error: 'MCO_OMP_RELEASE_APPROVAL_INVALID' };
  }
  return {
    approval: { policy, ompVersion, authority, capability, mint },
  };
}

/**
 * The OMP extension factory. OMP calls it once per session with the
 * `ExtensionAPI`; child sessions (subagents) rebind the same factory.
 *
 * @param {object} api the OMP ExtensionAPI
 */
export default function tk12OmpExtension(api) {
  return installOmpExtension(api);
}

/**
 * Installs the extension with an explicit approval. The native harness uses
 * this entry point so the *production* factory — not a laboratory copy — is
 * exercised against OMP.
 *
 * The approval carries the authority which produced it: a capability of the
 * `release` authority needs the external release approval, a capability of
 * the `laboratory` authority only exists inside the isolated laboratory.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {object} [approval] the bound approval
 * @param {object} [options]
 * @param {() => Promise<object>} [options.createStore] the durable store
 *   factory. It must resolve to `{ store, backend?, close? }`. The default is
 *   the platform's per-user originals directory with the file backend.
 * @param {string} [options.storeDirectory] the isolated store directory a
 *   laboratory capability must use.
 * @param {object} [options.registry] the compressor registry the adapter
 *   may use. The **default** is the product's own set (`createCompressorSetA`),
 *   and it is not changed here: a registry is a product decision, and the
 *   release authority is the one which makes it. The isolated laboratory may
 *   name a wider registry explicitly — the pilot measures the compression on
 *   the input it was built for, and it says which set it used.
 * @param {boolean} [options.retainSessionData] whether a **laboratory**
 *   capability keeps the session's data after the session ended. The release
 *   authority keeps the purge whatever the caller asks for.
 */
export function installOmpExtension(api, approval = null, options = {}) {
  const report = {
    registered: false,
    admitted: false,
    opened: false,
    purged: false,
    released: false,
    purgeCode: null,
    closeCode: null,
    sessionId: null,
    agentKind: null,
    authority: null,
    code: null,
  };

  if (typeof api?.on !== 'function' || typeof api?.registerTool !== 'function') {
    report.code = 'MCO_OMP_EXTENSION_API_UNSUPPORTED';
    return Object.freeze(report);
  }

  const bound = readApproval(approval);
  if (bound.error !== undefined) {
    // No approval: the extension loads and registers its tool, but every
    // mutation stays in bypass. This is the default production state.
    report.code = bound.error;
  }
  const active = bound.approval ?? null;
  if (active !== null) report.authority = active.authority;

  const gate = active === null ? null : createOmpReleaseGate({
    expectedOmpVersion: APPROVED_OMP_VERSIONS,
    authority: active.authority,
  });
  // The MCO-V1 feature flag.
  //
  // It is **off by default**, and it runs only in the **laboratory**: the
  // release authority never sets it. Its trust basis does not exist, and a
  // prototype must not be reachable from a path which is one approval away
  // from being live.
  //
  // When it is on, the V1 marker joins the admitted summaries: the safe
  // patch refuses a candidate whose marker it does not know.
  const v1Enabled = options.v1?.enabled === true
    && active?.authority === TK12_RELEASE_AUTHORITY.LABORATORY;
  // TK-11 produces the safe change of `content` and `details`. The release
  // gate decides whether MCO may act; it has no `transform()` method and is
  // never asked for one.
  const patchSummaries = v1Enabled
    ? [...(Array.isArray(options.patchSummaries) ? options.patchSummaries : []), V1_FRAME_MARKER]
    : options.patchSummaries;
  const patch = createOmpSafePatchProducer({ supportedSummaries: patchSummaries });
  const registration = createRestoreToolRegistration();
  // The **diagnosis counter** of this session. It counts the compression
  // path — how many tool results were seen, how many were eligible, how
  // many were compressed, and why the others were not. The counter sees
  // **codes and lengths only**: no payload, no store reference. It is
  // always present, so a run can always say what the compression path
  // did — even when it did nothing.
  const diagnosis = createDiagnosisCounter();
  const state = {
    adapter: null,
    sessionId: null,
    admitted: false,
    definition: null,
  };

  /**
   * The lifecycle state machine.
   *
   * The states are the *only* source of truth about whether an
   * initialization may still start:
   *
   * | state        | meaning                                             |
   * | ------------ | --------------------------------------------------- |
   * | `idle`       | no initialization has been started yet                |
   * | `initializing` | an initialization is running                      |
   * | `open`       | the store is open and admitted                       |
   * | `closing`    | the shutdown began: no new initialization is allowed  |
   * | `closed`     | the shutdown finished                                |
   *
   * The transition `* -> closing` is the **barrier** between the
   * initialization and the shutdown: it happens synchronously inside the
   * shutdown handler, before the first `await`. An initialization which
   * starts afterwards is refused, and an initialization which was already
   * running is awaited by the shutdown, so it can release what it
   * obtained.
   */
  let lifecycleState = 'idle';
  /**
   * The barrier of the running initialization. The shutdown awaits it
   * before it reports its answers: an initialization which is still
   * running when the shutdown begins is *finished* under the shutdown's
   * supervision — its resources are released, and the store is never
   * opened behind the shutdown's back.
   */
  let initializing = null;

  /**
   * The shutdown settlement.
   *
   * OMP documents `session_shutdown` as a notification-only teardown: the
   * host may dispatch the handlers without awaiting them. A harness which
   * wants the purge and release answers must therefore be able to wait for
   * them — this promise resolves when the shutdown handler finished, with
   * whatever it did.
   *
   * **The settlement covers the whole barrier.** It resolves only after
   * the running initialization was finished *and* the purge and the
   * release were attempted. A **second** `session_shutdown` which arrives
   * while the first one is still running does not resolve it: it waits
   * for the first one. Otherwise `settled` would answer while the store
   * was still open — a harness which trusts the settlement would read a
   * half-finished teardown as a finished one.
   */
  const shutdown = Promise.withResolvers();
  /**
   * The promise of the **running** shutdown. A concurrent shutdown waits
   * for it instead of resolving the settlement on its own.
   */
  let shutdownRun = null;

  /**
   * The store factory and the isolated laboratory store.
   *
   * The **laboratory** authority must not reach the productive per-user
   * store: a laboratory run writes into a directory of its own. The
   * extension therefore demands an **explicit, validated** isolated store
   * from a laboratory approval:
   *
   * - `options.storeDirectory` names the isolated directory, and
   * - `options.createStore` is the factory which opens it.
   *
   * Both are required, and the directory is validated against the
   * productive per-user store *before* the first byte is written. The
   * platform default is never used for a laboratory capability.
   *
   * **The declaration and the opened store are one thing.** A directory
   * name alone proves nothing: a factory which ignores the declared path
   * and opens the productive default store would satisfy every textual
   * check. The extension therefore
   *
   *   1. validates the declared directory and keeps its **canonical** form
   *      (a Windows junction or a symbolic link is resolved, so one
   *      directory has exactly one name), and
   *   2. hands **that canonical path** to the factory, and
   *   3. checks the directory the returned handle really opened against
   *      the canonical declaration.
   *
   * A handle which opened a different directory — the productive store,
   * for example — is refused and released again. The isolated store and
   * the declared path can no longer drift apart.
   *
   * The **release** authority keeps the platform default, because the
   * productive per-user store is exactly where it belongs.
   */
  const storeFactory = typeof options.createStore === 'function'
    ? options.createStore
    : null;
  const laboratoryAuthority = active?.authority === TK12_RELEASE_AUTHORITY.LABORATORY;
  /**
   * The validation of the laboratory store. It runs once, at install
   * time: an invalid isolated store is a configuration error which
   * keeps the extension in bypass from the very first event.
   */
  const laboratoryStore = laboratoryAuthority
    ? validateIsolatedLaboratoryStore(options.storeDirectory)
    : Object.freeze({ ok: true });
  /**
   * The directory the store must really open: the canonical form of the
   * validated declaration. It is `null` for the release authority, which
   * legitimately uses the platform default.
   */
  const expectedStoreDirectory = laboratoryAuthority
    ? (laboratoryStore.ok === true ? laboratoryStore.directory : null)
    : null;

  /**
   * The directory an **injected** factory is expected to open.
   *
   * A factory is trusted with the **declaration**, not with the outcome:
   * the extension hands it one canonical directory and then checks that
   * the handle it returns really names that directory. Without that check
   * an injected factory is free to open **any** directory — the productive
   * per-user store included — while the extension reports success.
   *
   * For the **laboratory** authority the expected directory is the
   * validated isolated one. For the **release** authority it is the
   * platform's per-user originals directory: the release authority
   * legitimately uses the platform default, so a factory which opens
   * anything else opened something the release gate never approved.
   *
   * The check is applied **only** when a factory was injected. The
   * extension's own default store opens the platform default by
   * construction, so verifying it against itself would prove nothing.
   */
  const injectedFactory = typeof options.createStore === 'function';
  const expectedDirectoryForFactory = laboratoryAuthority
    ? expectedStoreDirectory
    : (injectedFactory ? defaultOriginalStoreDirectory() : null);

  /**
   * The factory which opens the store. For a laboratory capability it
   * receives the canonical directory and nothing else: the factory can
   * no longer choose a directory of its own.
   *
   * The laboratory authority demands an **injected** factory — the
   * extension never picks a store on its own for a laboratory
   * capability. The demand is checked in the initialization, before the
   * store is opened.
   */
  const createStore = laboratoryAuthority
    ? (expectedStoreDirectory === null
      ? null
      : (directory) => storeFactory(directory))
    : (storeFactory ?? (() => createDurableStore({ preference: 'files' })));

  /**
   * The **laboratory retention**.
   *
   * The production lifecycle purges the session's data when the session
   * ends. The laboratory is the one place where the data outlives the
   * session, because a laboratory run has to be able to inspect it
   * afterwards — the restore proof of the pilot reads the store after
   * the agent's session ended.
   *
   * The retention is honoured for the **laboratory authority only**. The
   * release authority keeps the purge, whatever a caller asks for: the
   * productive store is never the laboratory's playground.
   */
  const retainSessionData = laboratoryAuthority === true && options.retainSessionData === true;

  /**
   * The restore tool must be registered at **factory** time, not in
   * `session_start`: OMP validates `--tools=<names>` while it builds the
   * session registry, which happens before the session events are
   * dispatched. A tool registered later is not selectable by name.
   *
   * Registration itself does not open the store and does not admit any
   * mutation: the gate stays closed until an approved `session_start`, and
   * the adapter trusts the registration only once it is proven.
   */
  const definition = createOmpRestoreToolDefinition(api, async (
    _toolCallId, args, _signal, _onUpdate, ctx,
  ) => {
    const adapter = state.adapter;
    if (adapter === null) {
      return { content: [{ type: 'text', text: REFUSAL }], isError: true };
    }
    // The range request is passed through only when V1 is active; without
    // it the tool restores the whole original, exactly as before.
    const request = adapter.v1.enabled
      ? {
        ...(ownData(args, 'chunkId') === undefined ? {} : { chunkId: ownData(args, 'chunkId') }),
        ...(ownData(args, 'startLine') === undefined ? {} : { startLine: ownData(args, 'startLine') }),
        ...(ownData(args, 'endLine') === undefined ? {} : { endLine: ownData(args, 'endLine') }),
        ...(ownData(args, 'offset') === undefined ? {} : { offset: ownData(args, 'offset') }),
        ...(ownData(args, 'limit') === undefined ? {} : { limit: ownData(args, 'limit') }),
      }
      : null;
    const read = await adapter.restoreOriginal(ownData(args, 'reference'), ctx, request);
    return {
      content: [{ type: 'text', text: read.text }],
      isError: !read.ok,
    };
  }, { v1: v1Enabled });
  if (definition === null) {
    report.code = 'MCO_OMP_RESTORE_TOOL_NOT_REGISTERED';
  } else {
    try {
      api.registerTool(definition);
      state.definition = definition;
    } catch {
      report.code = 'MCO_OMP_RESTORE_TOOL_NOT_REGISTERED';
    }
  }

  /**
   * Whether the host's **own catalogue** confirms the restore tool.
   *
   * The answer is a strict three-way decision, and **every** "unknown"
   * is a refusal:
   *
   * - `true` — the host's catalogue contains the restore tool under its
   *   registered name. This is the only accepted proof.
   * - `false` — the catalogue exists and does not contain the tool, or it
   *   could not be read at all.
   *
   * There is deliberately **no** `null` case. A missing `getAllTools()`, a
   * throwing `getAllTools()` and a catalogue which is not an array are
   * all the same fact: the registration is **unproven**. An unproven
   * registration never opens the mutation path — the acceptance of
   * `registerTool` alone is not a proof that the host knows the tool, and
   * OMP 18.20.2 *does* expose a catalogue, so a missing catalogue is a
   * broken host, not a host without a catalogue.
   */
  function hostKnowsTool() {
    const getAllTools = api?.getAllTools;
    if (typeof getAllTools !== 'function') return false;
    let tools;
    try {
      tools = getAllTools.call(api);
    } catch {
      return false;
    }
    if (!Array.isArray(tools)) return false;
    return tools.some((tool) => ownData(tool, 'name') === RESTORE_TOOL);
  }

  api.on('session_start', async (_event, ctx) => {
    // The barrier. The claim happens **synchronously**, before the first
    // await, so a shutdown which arrives later either sees a running
    // initialization (`initializing`) or a finished one. An
    // initialization which is started after the shutdown is refused
    // outright.
    if (lifecycleState === 'closing' || lifecycleState === 'closed') {
      report.code = TK12_RELEASE_GATE_CODES.INIT_CLOSED;
      return undefined;
    }
    if (lifecycleState === 'initializing' || lifecycleState === 'open') {
      // A second session in the same process cannot take over the gate.
      report.code = report.code ?? TK12_RELEASE_GATE_CODES.SESSION_ALREADY_INITIALIZED;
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

  /**
   * The initialization of one session.
   *
   * Every `await` in here is a point at which the shutdown may begin.
   * The rule is the same at each of them: **the shutdown wins**. A
   * resource which was obtained after the shutdown began is released
   * immediately and the store is never opened.
   */
  async function initializeSession(ctx) {
    try {
      const sessionId = sessionIdOf(ctx);
      const agentKind = agentKindOf(ctx);
      report.sessionId = sessionId;
      report.agentKind = agentKind;
      if (sessionId === null) {
        report.code = 'MCO_OMP_SESSION_ID_UNAVAILABLE';
        return;
      }
      // Subagents never own the main session's store and never publish a
      // reference into it.
      if (agentKind !== 'main') {
        report.code = 'MCO_OMP_SUBAGENT_NOT_ADMITTED';
        return;
      }
      if (active === null || gate === null) {
        report.code = report.code ?? 'MCO_OMP_RELEASE_NOT_APPROVED';
        return;
      }
      // The laboratory authority needs an **explicit, validated isolated
      // store**. The platform default — the productive per-user store —
      // is never used for a laboratory capability.
      if (laboratoryAuthority && (storeFactory === null || laboratoryStore.ok !== true)) {
        report.code = laboratoryStore.ok === true
          ? TK12_RELEASE_GATE_CODES.LAB_STORE_REQUIRED
          : laboratoryStore.code;
        return;
      }
      // The registration must be **proven** before anything is mutated.
      // The host's own catalogue is the only accepted proof: a missing or
      // unreadable catalogue leaves the registration unproven.
      if (state.definition === null) {
        report.code = 'MCO_OMP_RESTORE_TOOL_NOT_REGISTERED';
        return;
      }
      if (hostKnowsTool() !== true) {
        report.code = 'MCO_OMP_RESTORE_TOOL_NOT_REGISTERED';
        return;
      }
      registration.confirm(state.definition);
      report.registered = true;

      const capability = await capabilityFor(active, sessionId);
      if (capability === null) {
        report.code = report.code ?? 'MCO_OMP_RELEASE_NOT_APPROVED';
        return;
      }
      // The shutdown may have begun while the capability was minted.
      if (lifecycleState !== 'initializing') {
        report.code = TK12_RELEASE_GATE_CODES.INIT_CLOSED;
        return;
      }
      const admitted = gate.admit(capability, sessionId);
      if (admitted.pass !== true) {
        report.code = admitted.code;
        return;
      }
      state.sessionId = sessionId;
      state.admitted = true;

      // The durable store. A backend which cannot be opened leaves the
      // extension in bypass and releases whatever it already created.
      //
      // The factory receives the **canonical** validated directory: it
      // cannot choose a directory of its own. The directory the handle
      // really opened is checked afterwards — a factory which ignored the
      // argument and opened the productive store is refused here.
      let handle = null;
      try {
        handle = expectedDirectoryForFactory === null
          ? await createStore()
          : await createStore(expectedDirectoryForFactory);
      } catch {
        report.code = 'MCO_OMP_STORE_BACKEND_UNAVAILABLE';
        return;
      }
      // The shutdown began while the backend was being created: the
      // backend is released again and the store is never opened.
      if (lifecycleState !== 'initializing') {
        await releaseHandle(handle);
        state.admitted = false;
        report.code = TK12_RELEASE_GATE_CODES.INIT_CLOSED;
        return;
      }
      if (handle === null || typeof handle?.store?.purge !== 'function') {
        await releaseHandle(handle);
        report.code = 'MCO_OMP_STORE_BACKEND_UNAVAILABLE';
        return;
      }
      // The declared store and the opened store must be **one** thing.
      // A handle which names no directory cannot prove an isolation, and
      // a handle which names a different one opened something else.
      //
      // The check applies to an **injected** factory as well: the
      // extension's own default store opens the platform default by
      // construction, so verifying it against itself would prove nothing
      // — but a factory which was injected has to name the directory it
      // was supposed to open.
      if (expectedDirectoryForFactory !== null
        && !sameDirectory(handle.directory, expectedDirectoryForFactory)) {
        await releaseHandle(handle);
        state.admitted = false;
        report.opened = false;
        report.code = TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED;
        return;
      }
      let adapter;
      try {
        const lifecycle = createDurableStoreLifecycle({ store: handle.store, handle });
        adapter = createOmpReferenceAdapter({
          store: handle.store, gate, patch, lifecycle, mode: 'product', registration,
          // The compressor set is the caller's, when the caller named one.
          // Without it the adapter uses the product's own set.
          ...(options.registry === undefined ? {} : { registry: options.registry }),
          // The diagnosis counter observes the compression path. It never
          // decides anything: the adapter behaves identically with and
          // without it.
          diagnosis,
          // The MCO-V1 feature flag. It is off by default, and the
          // laboratory is a separate switch: the release authority never
          // sets it, so the product path is unchanged.
          v1: { enabled: v1Enabled, laboratory: v1Enabled },
        });
      } catch {
        // The wiring is broken: the backend must not stay open behind an
        // adapter which does not exist.
        await releaseHandle(handle);
        state.admitted = false;
        report.code = 'MCO_OMP_STORE_BACKEND_UNAVAILABLE';
        return;
      }
      state.adapter = adapter;
      const opened = await adapter.open();
      report.opened = opened.ok === true;
      report.admitted = opened.ok === true;
      if (opened.ok !== true) {
        report.code = opened.code ?? 'MCO_OMP_STORE_RECOVERY_FAILED';
        // A store which could not recover must not keep its backend open.
        await adapter.close().catch(() => undefined);
        state.adapter = null;
        state.admitted = false;
        return;
      }
      // The shutdown began while the recovery pass was running: the store
      // is released again instead of staying open behind the shutdown.
      if (lifecycleState !== 'initializing') {
        await adapter.close().catch(() => undefined);
        state.adapter = null;
        state.admitted = false;
        report.opened = false;
        report.code = TK12_RELEASE_GATE_CODES.INIT_CLOSED;
        return;
      }
      lifecycleState = 'open';
    } catch {
      // An asynchronous initialization failure must never escape into the
      // OMP host: an unhandled rejection there can abort the session.
      report.code = 'MCO_OMP_SESSION_INIT_FAILED';
    }
  }

  // The task intention of the current agent run.
  //
  // The host delivers `before_agent_start` once per run, before the first
  // provider request of that run, and it carries the user's prompt. The
  // adapter keeps it until the next run replaces it. The handler never
  // changes the prompt: it only reads it.
  //
  // The handler is registered **only** when V1 is active: without it the
  // extension registers the same handlers as before, and the host sees the
  // same extension it saw yesterday.
  if (v1Enabled) {
    api.on('before_agent_start', async (event) => {
      try {
        const adapter = state.adapter;
        if (adapter === null || !state.admitted) return undefined;
        adapter.v1.capturePrompt(ownData(event, 'prompt'));
      } catch {
        // The intention is an optimisation: without it the selection falls
        // back to the salience rule alone.
      }
      return undefined;
    });
  }

  api.on('tool_result', async (event, ctx) => {
    try {
      const adapter = state.adapter;
      if (adapter === null || !state.admitted) return undefined;
      return await adapter.handleToolResult(event, ctx);
    } catch {
      return undefined;
    }
  });

  api.on('session_shutdown', async (_event, ctx) => {
    // The barrier closes **synchronously**, before the first `await`: from
    // this line on, no new initialization may start and every running
    // initialization observes the closed barrier at its next checkpoint.
    if (lifecycleState === 'closing') {
      // A **second** shutdown arrived while the first one is still
      // running. It must not resolve the settlement: the teardown is not
      // finished yet, and the store may still be open. The second
      // shutdown waits for the first one and reports the same answers.
      report.purgeCode = report.purgeCode ?? 'MCO_OMP_ALREADY_CLOSING';
      const running = shutdownRun;
      if (running !== null) await running.catch(() => undefined);
      return undefined;
    }
    if (lifecycleState === 'closed') {
      // The teardown is finished. The settlement is already resolved.
      report.purgeCode = report.purgeCode ?? 'MCO_OMP_ALREADY_CLOSING';
      return undefined;
    }
    lifecycleState = 'closing';
    const run = (async () => {
      try {
        // A running initialization is **finished under the shutdown's
        // supervision** before anything else happens. The initialization
        // releases whatever it obtained on its way out; the store is never
        // opened behind the shutdown's back, and the shutdown's own answers
        // describe what really happened.
        const pending = initializing;
        if (pending !== null) {
          await pending.catch(() => undefined);
        }
        const adapter = state.adapter;
        if (adapter === null) {
          // Nothing was opened: there is nothing to purge and nothing to
          // release. The code says so instead of claiming a clean shutdown.
          report.purgeCode = report.purgeCode ?? 'MCO_OMP_NO_STORE_OPEN';
          return undefined;
        }
        // Best effort: OMP does not guarantee this callback. The durable
        // store's recovery pass is the compensating mechanism after an
        // abrupt end.
        if (retainSessionData === true) {
          // The **laboratory** keeps the session's data. The production
          // lifecycle purges it — the original of a finished session is
          // not retrievable, and that is the product's promise. The
          // laboratory has to be able to look at what a run stored
          // *after* the session ended: the restore proof of the pilot
          // needs exactly that. The option is honoured for the
          // laboratory authority only; the release authority keeps the
          // purge whatever the caller asks for.
          report.purged = false;
          report.purgeCode = 'MCO_OMP_SESSION_DATA_RETAINED';
        } else {
          try {
            const purged = await adapter.purgeSession(ctx);
            report.purged = purged.ok === true;
            report.purgeCode = purged.code ?? null;
          } catch {
            report.purged = false;
            report.purgeCode = 'MCO_OMP_PURGE_FAILED';
          }
        }
        try {
          const closed = await adapter.close();
          report.released = closed.ok === true;
          report.closeCode = closed.code ?? null;
        } catch {
          report.released = false;
          report.closeCode = 'MCO_OMP_CLOSE_FAILED';
        }
        return undefined;
      } finally {
        // The barrier is fully processed: the initialization was finished,
        // the purge and the release were attempted. Only now does the
        // settlement answer.
        lifecycleState = 'closed';
        shutdown.resolve();
      }
    })();
    // The promise is published **synchronously**, so a second shutdown
    // which arrives in the same tick finds it and waits for it.
    shutdownRun = run;
    await run.catch(() => undefined);
    return undefined;
  });

  // The report is a live view: the session handlers fill it after the
  // factory returned, so it is exposed through a getter object instead of a
  // frozen snapshot.
  return Object.freeze({
    get registered() { return report.registered; },
    get admitted() { return report.admitted; },
    get opened() { return report.opened; },
    get purged() { return report.purged; },
    get released() { return report.released; },
    get purgeCode() { return report.purgeCode; },
    get closeCode() { return report.closeCode; },
    get sessionId() { return report.sessionId; },
    /** Whether MCO-V1 is active in this session. */
    get v1() { return v1Enabled; },
    get agentKind() { return report.agentKind; },
    get authority() { return report.authority; },
    get code() { return report.code; },
    /**
     * Resolves when the shutdown handler finished. A harness which needs
     * the purge and release answers waits for it: OMP dispatches
     * `session_shutdown` as a notification and does not await the handlers.
     */
    get settled() { return shutdown.promise; },
    /**
     * The **diagnosis counters** of the compression path. The caller
     * receives the **codes and the counts** — never a payload and never a
     * store reference.
     */
    get diagnosis() { return diagnosis.raw(); },
  });
}

/**
 * The capability for one session. The approval either carries it or mints
 * it; a minting failure is reported, never reinterpreted as an approval.
 */
async function capabilityFor(approval, sessionId) {
  if (approval.capability !== undefined && approval.capability !== null) {
    return approval.capability;
  }
  let minted;
  try {
    minted = await approval.mint(sessionId);
  } catch {
    return null;
  }
  if (minted === null || minted === undefined) return null;
  if (minted.ok === true && minted.capability !== undefined) return minted.capability;
  return null;
}

/** Releases a store handle whose adapter was never created. */
async function releaseHandle(handle) {
  if (handle === null || typeof handle.close !== 'function') return;
  try {
    await handle.close();
  } catch {
    // The backend stays as it is; the failure is reported by the lifecycle.
  }
}

function sessionIdOf(ctx) {
  try {
    const manager = ctx?.sessionManager;
    if (typeof manager?.getSessionId !== 'function') return null;
    const id = manager.getSessionId();
    return typeof id === 'string' && id.length > 0 ? id : null;
  } catch {
    return null;
  }
}

function agentKindOf(ctx) {
  try {
    const kind = ctx?.agent?.kind;
    return typeof kind === 'string' ? kind : null;
  } catch {
    return null;
  }
}
