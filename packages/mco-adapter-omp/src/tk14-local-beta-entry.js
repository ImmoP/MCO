/**
 * TK-14/R35 — the **local beta entry point** of MCO-V1.
 *
 * ## What this file is
 *
 * The extension OMP loads for an explicitly activated local beta. It is a
 * **sibling** of the R33 laboratory entry point, not a variant of it:
 *
 * | | `tk14-v1-beta-entry.js` (R33) | this file (R35) |
 * |---|---|---|
 * | authority | TK-12 `laboratory` | `local-beta` |
 * | activation | `v1.enabled` + laboratory marker + isolated home | `v1.enabled` + `v1.mode:"local-beta"` |
 * | store | validated isolated laboratory store | validated **beta root** |
 * | factory | frozen `installOmpExtension` | **not used** |
 *
 * ## Why it does not call the frozen factory
 *
 * The frozen factory (`installOmpExtension`) accepts exactly two authorities
 * and derives `v1Enabled` from `authority === laboratory`. It is bound by the
 * frozen R30/R31/A5 digests, so it cannot learn a third authority — a single
 * appended byte makes `scripts/tk14-r31-a5-protocol.mjs` throw at import
 * (measured, both directions; see the R35 report).
 *
 * This file therefore *composes the same parts* the frozen factory composes —
 * `createCoreE2E`, `createMcoV1Controller`, `createOmpSafePatchProducer`,
 * `createOmpRestoreToolDefinition`, `createDurableStoreLifecycle` — and binds
 * them to a beta gate. Every one of those modules is imported read-only. No
 * frozen byte is written.
 *
 * ## What it deliberately does not do
 *
 * - It never sets `RELEASE_TRUST_BASIS`; that constant stays `null` and this
 *   module does not import the release issuer at all.
 * - It never opens a TK-12 gate and never mints a TK-12 capability.
 * - It never writes to the productive per-user store: the beta root is
 *   validated on the canonical path before the first byte, and the store is
 *   opened on **that** canonical path.
 *
 * ## Failure behaviour
 *
 * Every failure answers "unchanged", which leaves the host's own tool result
 * byte-identical. A beta that cannot store, cannot select or cannot patch
 * publishes nothing.
 *
 * The **task aggregation** (R45/R47) is the one mode where a refusal is a
 * decision of its own: when aggregation is enabled and no safe aggregate can
 * be published, the V1 excerpt path is **not** consulted and the original
 * passes through byte-identical. A worse answer than the original is the one
 * outcome the task must not produce.
 *
 * @module @mco/adapter-omp/tk14-local-beta-entry
 */

import { readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';

import { loadConfig, validatePolicy } from '@mco/config';
import {
  LOG_SUMMARY_MARKER,
  V1_FRAME_MARKER,
  createCompressorRegistry,
  createCoreE2E,
  createLogBuildStrategy,
} from '@mco/core';

import {
  LOCAL_BETA_AUTHORITY,
  LOCAL_BETA_CODES,
  betaDirectoryExists,
  createLocalBetaApproval,
  createLocalBetaGate,
  defaultLocalBetaStoreDirectory,
  prepareLocalBetaStore,
  sameBetaDirectory,
  validateLocalBetaStore,
} from './tk12-local-beta-authority.js';
import { createDurableStore, createDurableStoreLifecycle } from './tk12-durable-store.js';
import {
  createOmpRestoreToolDefinition,
  createRestoreToolRegistration,
  parseOmpStoreRef,
} from './tk12-reference-adapter.js';
import { createOmpSafePatchProducer } from './tk11-safe-mode.js';
import {
  isSuccessfulNativeNodeSpecResult,
  resolveTestLogPolicy,
} from './test-log-compression.js';
export {
  isSuccessfulNativeNodeSpecResult,
  resolveTestLogPolicy,
} from './test-log-compression.js';
import { createMcoV1Controller } from './tk14-mco-v1.js';
import { MCO_SELECTIVE_MIN_BYTES } from './tk14-selective-compression.js';
import {
  AGGREGATE_MARKER,
  AGGREGATE_CODES,
  buildTaskAggregate,
} from './tk14-task-aggregate.js';
import { takeAggregateDiagnostic } from './tk14-aggregate-diagnostic.js';
import { takeMeasurementSnapshot } from './tk14-measurement-snapshot.js';
import {
  armV1RuntimeSwitch,
  deactivateV1RuntimeSwitch,
  setV1RuntimeEnabled,
  v1RuntimeEnabled,
} from './tk14-v1-runtime-switch.js';

/** The schema of the marker file which identifies a directory as a beta store. */
export const LOCAL_BETA_STORE_MARKER = '.mco-local-beta-store.json';

/** The schema of that marker. */
export const LOCAL_BETA_STORE_MARKER_SCHEMA = 'mco-local-beta-store/v1';

/** The stable codes of the local beta entry point. */
export const LOCAL_BETA_ENTRY_CODES = Object.freeze({
  DISABLED: 'MCO_LOCAL_BETA_DISABLED',
  MODE_MISMATCH: 'MCO_LOCAL_BETA_MODE_MISMATCH',
  STORE_NOT_ISOLATED: LOCAL_BETA_CODES.STORE_NOT_ISOLATED,
  STORE_IS_PRODUCTIVE: LOCAL_BETA_CODES.STORE_IS_PRODUCTIVE,
  STORE_UNDER_PRODUCTIVE: LOCAL_BETA_CODES.STORE_UNDER_PRODUCTIVE,
  STORE_REQUIRED: LOCAL_BETA_CODES.STORE_REQUIRED,
  SESSION_UNBOUND: 'MCO_LOCAL_BETA_SESSION_UNBOUND',
  SUBAGENT: 'MCO_LOCAL_BETA_SUBAGENT',
  SESSION_TAKEN: 'MCO_LOCAL_BETA_SESSION_TAKEN',
  GATE_REFUSED: 'MCO_LOCAL_BETA_GATE_REFUSED',
  STORE_UNAVAILABLE: 'MCO_LOCAL_BETA_STORE_UNAVAILABLE',
  TOOL_NOT_REGISTERED: 'MCO_LOCAL_BETA_RESTORE_TOOL_NOT_REGISTERED',
  STORE_UNDER_PRODUCTIVE_DELETE: LOCAL_BETA_CODES.STORE_UNDER_PRODUCTIVE,
});

const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CALL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

/**
 * Reads the configuration and decides whether the **local beta** may run.
 *
 * The decision is deliberately boring, and it is *not* the R33 decision:
 *
 * - `v1.enabled === true` is required;
 * - `v1.mode === 'local-beta'` is required;
 * - the laboratory is **not** consulted, and no laboratory variable is read.
 *
 * @param {object} [options]
 * @param {object} [options.policy] an already validated policy
 * @returns {Promise<{ active: boolean, code: string|null, policy: object, mode: string }>}
 */
export async function resolveLocalBetaConfiguration({ policy } = {}) {
  const resolved = policy === undefined ? await loadConfig() : validatePolicy(policy);
  const mode = resolved?.v1?.mode ?? 'laboratory';
  if (resolved?.v1?.enabled !== true) {
    return { active: false, code: LOCAL_BETA_ENTRY_CODES.DISABLED, policy: resolved, mode };
  }
  if (mode !== 'local-beta') {
    // An activated V1 in laboratory mode is the R33 path. Refusing here keeps
    // the two paths from silently substituting for one another.
    return { active: false, code: LOCAL_BETA_ENTRY_CODES.MODE_MISMATCH, policy: resolved, mode };
  }
  return { active: true, code: null, policy: resolved, mode };
}

/**
 * The beta store directory of this configuration, before validation.
 *
 * `null` in the configuration means "the platform beta root", which is
 * derived from the productive store's parent and never equals it.
 *
 * @param {object} policy
 * @param {string} [explicit]
 * @returns {string}
 */
export function resolveLocalBetaStoreDirectory(policy, explicit) {
  if (typeof explicit === 'string' && explicit.length > 0) return explicit;
  const configured = policy?.v1?.betaStoreDir;
  if (typeof configured === 'string' && configured.length > 0) return configured;
  return defaultLocalBetaStoreDirectory();
}

/**
 * The **selective window** of this configuration.
 *
 * It is a size in bytes: below it a tool result is passed through
 * unchanged. The product's window is the default, and a configuration may
 * state a **smaller** one to measure a different threshold — it may never
 * state a larger one, because that would widen the product's window from
 * the laboratory.
 *
 * @param {object} policy
 * @returns {{ minBytes: number }}
 */
export function resolveSelectivePolicy(policy) {
  const product = MCO_SELECTIVE_MIN_BYTES;
  const configured = policy?.v1?.selective?.minBytes;
  if (!Number.isSafeInteger(configured) || configured < 0) return { minBytes: product };
  return { minBytes: Math.min(configured, product) };
}

/**
 * Whether the **derived aggregate** (R45) may replace a table result.
 *
 * The switch is the configuration's, and it is off unless the user wrote it.
 * It does not widen anything by itself: the gate still refuses every prompt
 * it cannot read unambiguously, and every table whose rows do not align.
 *
 * @param {object} policy a validated policy
 * @returns {{ enabled: boolean }}
 */
export function resolveAggregatePolicy(policy) {
  return { enabled: policy?.v1?.aggregate?.enabled === true };
}


/**
 * Writes the marker which identifies a directory as a beta store.
 *
 * The marker is what makes deletion safe: `removeLocalBetaStore()` refuses a
 * directory without it. Canonical-path validation already refuses the
 * productive store, and this is the second, independent guard — it survives a
 * path-resolution mistake that the first guard could not see, because it is a
 * property of the directory's *content*, not of its name.
 *
 * @param {string} directory the validated canonical directory
 * @returns {void}
 */
export function markLocalBetaStore(directory) {
  writeFileSync(path.join(directory, LOCAL_BETA_STORE_MARKER), JSON.stringify({
    schema: LOCAL_BETA_STORE_MARKER_SCHEMA,
    authority: LOCAL_BETA_AUTHORITY,
    createdAt: new Date().toISOString(),
  }, null, 2) + '\n', { encoding: 'utf8', flag: 'w', mode: 0o600 });
}

function outcome(ok, code, text) {
  return Object.freeze({ ok, code, text });
}

function contextSession(ctx) {
  try {
    if (ctx?.agent?.kind !== 'main') return null;
    const manager = ctx?.sessionManager;
    if (typeof manager?.getSessionId !== 'function') return null;
    const id = manager.getSessionId();
    if (typeof id !== 'string' || !SESSION_RE.test(id)) return null;
    return id;
  } catch {
    return null;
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

const BLOCKED = '[mco-restore-error: unavailable or unauthorized]';

/**
 * Installs the MCO-V1 **local beta** as an OMP extension.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {object} [options]
 * @param {object} [options.policy] an already validated policy (tests)
 * @param {string} [options.storeDirectory] override the configured beta root
 * @param {number} [options.maxBytes] the store ceiling, in stored bytes
 * @param {() => Promise<object>} [options.createStore] the store factory
 * @param {(value: boolean) => void} [options.onSwitch] observes switch flips
 * @returns {Promise<object>} the beta report
 */
export async function installLocalBeta(api, options = {}) {
  const decision = await resolveLocalBetaConfiguration({ policy: options.policy });
  if (decision.active !== true) {
    return inertBeta(decision.code, decision.mode);
  }
  if (typeof api?.on !== 'function' || typeof api?.registerTool !== 'function') {
    return inertBeta('MCO_LOCAL_BETA_EXTENSION_API_UNSUPPORTED', decision.mode);
  }

  const declared = resolveLocalBetaStoreDirectory(decision.policy, options.storeDirectory);
  const prepared = prepareLocalBetaStore(declared);
  if (prepared.ok !== true) {
    // The store is refused **before** the first byte: an invalid beta root is
    // a configuration error, not a runtime fallback.
    return inertBeta(prepared.code ?? LOCAL_BETA_ENTRY_CODES.STORE_NOT_ISOLATED, decision.mode);
  }
  const storeDirectory = prepared.directory;
  markLocalBetaStore(storeDirectory);

  // The **Messfenster** is opt-in: without a path there is no snapshot, no
  // file and no behaviour change. The path names a **measurement
  // artefact**, not a store: it belongs to whoever measures, and it must
  // live outside the beta store, or the purge would take it with it.
  const measurementSnapshotPath = typeof options.measurementSnapshotPath === 'string'
    && options.measurementSnapshotPath.length > 0
    ? options.measurementSnapshotPath
    : null;

  // The **Diagnose-Artefakt** is opt-in, like the snapshot: without a path
  // there is no file and no behaviour change. It carries the aggregate
  // counters and the bypass reasons — **codes only**, never content — and it
  // is written **before** the purge, so the evidence survives the cleanup.
  const aggregateDiagnosticPath = typeof options.aggregateDiagnosticPath === 'string'
    && options.aggregateDiagnosticPath.length > 0
    ? options.aggregateDiagnosticPath
    : null;

  const gate = createLocalBetaGate({ storeDirectory });
  const approval = createLocalBetaApproval({ storeDirectory });
  const registration = createRestoreToolRegistration();
  const patcher = createOmpSafePatchProducer({
    // Each summary candidate has its own marker; the safe patch accepts only
    // markers this local-beta path explicitly enables.
    supportedSummaries: [V1_FRAME_MARKER, AGGREGATE_MARKER, LOG_SUMMARY_MARKER],
  });
  const aggregatePolicy = resolveAggregatePolicy(decision.policy);
  const selectivePolicy = resolveSelectivePolicy(decision.policy);
  const testLogPolicy = resolveTestLogPolicy(decision.policy);
  // The aggregate's counters are content-free names, like the V1 counters:
  // how often the gate was asked, how often it answered, and why it declined.
  const aggregateCounters = { observed: 0, aggregated: 0, bypassed: 0, reasons: {} };
  const countAggregate = (code) => {
    aggregateCounters.reasons[code] = (aggregateCounters.reasons[code] ?? 0) + 1;
  };

  const report = {
    installed: true,
    admitted: false,
    opened: false,
    purged: false,
    released: false,
    sessionId: null,
    agentKind: null,
    storeDirectory,
    code: null,
    purgeCode: null,
    closeCode: null,
    snapshotCode: null,
    snapshotEntries: 0,
    snapshotBytes: 0,
    diagnosticCode: null,
    diagnosticBytes: 0,
  };

  /** The runtime of the admitted session. */
  const runtime = {
    store: null,
    handle: null,
    lifecycle: null,
    core: null,
    v1: null,
    sessionId: null,
    ended: false,
  };
  let lifecycleState = 'idle';
  const shutdown = Promise.withResolvers();
  let shutdownRun = null;

  const createStore = typeof options.createStore === 'function'
    ? options.createStore
    : (directory) => createDurableStore({
      directory,
      preference: 'files',
      ...(Number.isInteger(options.maxBytes) ? { maxBytes: options.maxBytes } : {}),
    });

  // The switch is armed **only** here, so an experiment that never installs a
  // beta keeps the switch in its unarmed default.
  armV1RuntimeSwitch();
  setV1RuntimeEnabled(true);

  const executeRestore = async (_toolCallId, args, _signal, _onUpdate, ctx) => {
    const read = await restoreOriginal(ownData(args, 'reference'), ctx, runtime.v1?.enabled === true
      ? {
        ...(ownData(args, 'chunkId') === undefined ? {} : { chunkId: ownData(args, 'chunkId') }),
        ...(ownData(args, 'startLine') === undefined ? {} : { startLine: ownData(args, 'startLine') }),
        ...(ownData(args, 'endLine') === undefined ? {} : { endLine: ownData(args, 'endLine') }),
        ...(ownData(args, 'offset') === undefined ? {} : { offset: ownData(args, 'offset') }),
        ...(ownData(args, 'limit') === undefined ? {} : { limit: ownData(args, 'limit') }),
      }
      : null);
    return { content: [{ type: 'text', text: read.text }], isError: !read.ok };
  };

  // The restore tool is registered at **factory** time: OMP validates
  // `--tools=<name>` while it builds the session registry, before any session
  // event is dispatched.
  const definition = createOmpRestoreToolDefinition(api, executeRestore, { v1: true });
  if (definition === null) {
    report.code = LOCAL_BETA_ENTRY_CODES.TOOL_NOT_REGISTERED;
  } else {
    try {
      api.registerTool(definition);
    } catch {
      report.code = LOCAL_BETA_ENTRY_CODES.TOOL_NOT_REGISTERED;
    }
  }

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
    return tools.some((tool) => ownData(tool, 'name') === 'mco_restore_original');
  }

  api.on('session_start', async (_event, ctx) => {
    if (lifecycleState === 'closing' || lifecycleState === 'closed') {
      report.code = 'MCO_LOCAL_BETA_INIT_CLOSED';
      return undefined;
    }
    if (lifecycleState === 'initializing' || lifecycleState === 'open') {
      report.code = report.code ?? LOCAL_BETA_ENTRY_CODES.SESSION_TAKEN;
      return undefined;
    }
    lifecycleState = 'initializing';
    await initializeSession(ctx);
    return undefined;
  });

  async function initializeSession(ctx) {
    try {
      const sessionId = sessionIdOf(ctx);
      const agentKind = agentKindOf(ctx);
      report.sessionId = sessionId;
      report.agentKind = agentKind;
      if (sessionId === null) {
        report.code = LOCAL_BETA_ENTRY_CODES.SESSION_UNBOUND;
        lifecycleState = 'idle';
        return;
      }
      // A subagent never owns the main session's store.
      if (agentKind !== 'main') {
        report.code = LOCAL_BETA_ENTRY_CODES.SUBAGENT;
        lifecycleState = 'idle';
        return;
      }
      if (report.code === LOCAL_BETA_ENTRY_CODES.TOOL_NOT_REGISTERED) {
        lifecycleState = 'idle';
        return;
      }
      if (hostKnowsTool() !== true) {
        report.code = LOCAL_BETA_ENTRY_CODES.TOOL_NOT_REGISTERED;
        lifecycleState = 'idle';
        return;
      }
      registration.confirm(definition);
      report.registered = true;

      const minted = approval.mint(sessionId);
      if (minted.ok !== true) {
        report.code = minted.code ?? LOCAL_BETA_ENTRY_CODES.GATE_REFUSED;
        lifecycleState = 'idle';
        return;
      }
      const admitted = gate.admit(minted.capability, sessionId);
      if (admitted.pass !== true) {
        report.code = admitted.code ?? LOCAL_BETA_ENTRY_CODES.GATE_REFUSED;
        lifecycleState = 'idle';
        return;
      }

      let handle = null;
      try {
        handle = await createStore(storeDirectory);
      } catch {
        report.code = LOCAL_BETA_ENTRY_CODES.STORE_UNAVAILABLE;
        lifecycleState = 'idle';
        return;
      }
      if (handle === null || typeof handle?.store?.purge !== 'function') {
        await releaseHandle(handle);
        report.code = LOCAL_BETA_ENTRY_CODES.STORE_UNAVAILABLE;
        lifecycleState = 'idle';
        return;
      }
      // The declared store and the opened store must be **one** thing.
      if (!sameBetaDirectory(handle.directory, storeDirectory)) {
        await releaseHandle(handle);
        report.code = LOCAL_BETA_CODES.STORE_NOT_ISOLATED;
        lifecycleState = 'idle';
        return;
      }
      if (lifecycleState !== 'initializing') {
        await releaseHandle(handle);
        report.code = 'MCO_LOCAL_BETA_INIT_CLOSED';
        return;
      }

      const lifecycle = createDurableStoreLifecycle({ store: handle.store, handle });
      runtime.handle = handle;
      runtime.lifecycle = lifecycle;
      runtime.store = handle.store;
      runtime.core = testLogPolicy.enabled
        ? createCoreE2E({
          store: handle.store,
          registry: createCompressorRegistry([createLogBuildStrategy()]),
          policy: {
            mode: 'apply',
            compressorIds: ['log'],
            allowedReversibility: ['reversible-lossy'],
          },
        })
        : createCoreE2E({ store: handle.store, policy: { mode: 'apply' } });
      runtime.v1 = createMcoV1Controller({
        core: runtime.core,
        enabled: true,
        counters: options.counters,
        selection: options.selection,
        // Das **selektive Fenster** kommt aus der Konfiguration. Es ist ein
        // Größenfenster wie `compress.minBytes`: unterhalb davon geht das
        // Ergebnis unverändert an den Agenten. Fehlt es, gilt das
        // Produktfenster.
        selective: selectivePolicy,
      });
      runtime.sessionId = sessionId;

      const opened = await lifecycle.open();
      report.opened = opened.ok === true;
      if (opened.ok !== true) {
        report.code = opened.code ?? 'MCO_LOCAL_BETA_STORE_RECOVERY_FAILED';
        await adapterClose();
        lifecycleState = 'idle';
        return;
      }
      if (lifecycleState !== 'initializing') {
        await adapterClose();
        report.code = 'MCO_LOCAL_BETA_INIT_CLOSED';
        return;
      }
      report.admitted = true;
      lifecycleState = 'open';
    } catch {
      // An asynchronous initialization failure must never escape into the
      // host: an unhandled rejection there can abort the session.
      report.code = 'MCO_LOCAL_BETA_SESSION_INIT_FAILED';
      if (lifecycleState === 'initializing') lifecycleState = 'idle';
    }
  }

  api.on('before_agent_start', async (event) => {
    const v1 = runtime.v1;
    if (v1 === null || report.admitted !== true) return undefined;
    try {
      v1.capturePrompt(ownData(event, 'prompt'));
    } catch {
      // The intention is an optimisation: without it the selection falls back
      // to the salience rule alone.
    }
    return undefined;
  });

  // The interception itself. `tool_result` is the one event the beta acts on;
  // `handleToolResult` consults the runtime switch on **every** event, so
  // switching the beta off is effective before the next result.
  api.on('tool_result', async (event, ctx) => handleToolResult(event, ctx));

  async function handleToolResult(event, ctx) {
    // The **switch** is consulted per event, before anything else: turning the
    // beta off makes this handler answer `undefined`, which is OMP's native
    // pass-through.
    if (!v1RuntimeEnabled()) return undefined;
    try {
      const v1 = runtime.v1;
      if (v1 === null || v1.enabled !== true || report.admitted !== true) return undefined;
      if (runtime.ended) return undefined;
      const sessionId = contextSession(ctx);
      if (sessionId === null || sessionId !== runtime.sessionId) return undefined;
      if (gate.check(sessionId).pass !== true) return undefined;
      if (ownData(event, 'isError') !== false) return undefined;
      if (!CALL_RE.test(ownData(event, 'toolCallId') ?? '')) return undefined;
      const blocks = ownData(event, 'content');
      if (!Array.isArray(blocks) || blocks.length !== 1) return undefined;
      const block = blocks[0];
      if (ownData(block, 'type') !== 'text') return undefined;
      const original = ownData(block, 'text');
      if (typeof original !== 'string') return undefined;

      // Phase 6 — one opt-in format-aware path. Once enabled for Bash, this
      // gate owns the decision: every non-success, ambiguity and unknown
      // format passes through instead of falling into a generic excerpt.
      if (testLogPolicy.enabled && ownData(event, 'toolName') === 'bash') {
        if (!isSuccessfulNativeNodeSpecResult(event, v1.prompt, original)) return undefined;
        const compressed = await runtime.core.compress(original, {
          sessionId,
          kind: 'tool-result',
          toolHint: 'bash',
          toolName: 'bash',
          toolCallId: ownData(event, 'toolCallId'),
        });
        if (compressed?.status !== 'compressed' || compressed.strategyId !== 'log'
            || compressed.reversibility !== 'R' || typeof compressed.text !== 'string') return undefined;
        const candidate = `${compressed.text}${compressed.text.endsWith('\n') ? '' : '\n'}`
          + '[mco-process-exit:v1 code=0 source=details.trace.status]\n';
        if (Buffer.byteLength(candidate, 'utf8') >= Buffer.byteLength(original, 'utf8')) return undefined;
        if (runtime.ended || gate.status().pass !== true) return undefined;
        return patcher.transform(event, candidate);
      }

      // R45 — the **task-aware aggregate**.
      //
      // This runs **before** the V1 path and, when it publishes, replaces it:
      // the aggregate is a *derived* answer to the prompt, not an excerpt of
      // the table. It carries no reference, so it costs no restore turn, and
      // it writes nothing to the store.
      //
      // The prompt is the **only** source of task intent. Without it the gate
      // has no task and declines — it never invents one.
      //
      // **The bypass is a decision, not a detour.** When aggregation is on and
      // no safe aggregate can be published, the V1 excerpt path is **not**
      // consulted: a V1 frame would carry a reference to a stored original
      // the aggregate path deliberately avoided writing, and it would answer a
      // *different* question (an excerpt) than the task asked (two numbers).
      // A worse answer than the original is the one outcome the task must not
      // produce, so the original passes through byte-identical instead.
      if (aggregatePolicy.enabled) {
        aggregateCounters.observed += 1;
        const aggregate = buildTaskAggregate({
          prompt: v1.prompt,
          text: original,
          minBytes: selectivePolicy.minBytes,
        });
        if (aggregate.status === 'aggregate') {
          if (!runtime.ended && gate.status().pass === true) {
            const patch = patcher.transform(event, aggregate.text);
            if (patch !== undefined) {
              aggregateCounters.aggregated += 1;
              return patch;
            }
          }
          // The host's own shape refused the candidate. The original stays;
          // the reason is named so the refusal is not silent.
          aggregateCounters.bypassed += 1;
          countAggregate(AGGREGATE_CODES.BYPASS_UNSAFE_TEXT);
        } else {
          aggregateCounters.bypassed += 1;
          countAggregate(aggregate.code);
        }
        // The original stays the answer: `undefined` is OMP's native
        // pass-through, so the host's own tool result is byte-identical.
        return undefined;
      }

      const published = await v1.publish({
        original,
        sessionId,
        toolInput: ownData(event, 'input'),
        toolName: ownData(event, 'toolName'),
        toolCallId: ownData(event, 'toolCallId'),
      });
      if (published?.status !== 'published' || typeof published.text !== 'string') {
        // The V1 path declined: the original stays the answer.
        return undefined;
      }
      if (runtime.ended || gate.status().pass !== true) return undefined;
      const patch = patcher.transform(event, published.text);
      if (patch === undefined) return undefined;
      return patch;
    } catch {
      // Every failure leaves the host's own tool result byte-identical.
      return undefined;
    }
  }

  async function restoreOriginal(reference, ctx, request = null) {
    try {
      const v1 = runtime.v1;
      if (v1 === null || runtime.ended || report.admitted !== true) {
        return outcome(false, 'MCO_LOCAL_BETA_RESTORE_DENIED', BLOCKED);
      }
      const sessionId = contextSession(ctx);
      if (sessionId === null || sessionId !== runtime.sessionId) {
        return outcome(false, 'MCO_LOCAL_BETA_RESTORE_DENIED', BLOCKED);
      }
      if (gate.check(sessionId).pass !== true) {
        return outcome(false, 'MCO_LOCAL_BETA_RESTORE_DENIED', BLOCKED);
      }
      const ref = parseOmpStoreRef(reference, sessionId);
      if (ref === null) {
        return outcome(false, 'MCO_LOCAL_BETA_RESTORE_REF_INVALID', BLOCKED);
      }
      const restored = await runtime.core.restore(ref, sessionId);
      if (runtime.ended) {
        return outcome(false, 'MCO_LOCAL_BETA_RESTORE_DENIED', BLOCKED);
      }
      if (restored.ok !== true) {
        return outcome(false, 'MCO_LOCAL_BETA_RESTORE_UNAVAILABLE', restored.text ?? BLOCKED);
      }
      if (request !== null) {
        const sliced = await v1.restoreSlice({ reference: ref, sessionId, request });
        if (sliced.ok !== true) return outcome(false, sliced.code, BLOCKED);
        return outcome(true, 'MCO_LOCAL_BETA_RESTORE_OK', sliced.text);
      }
      return outcome(true, 'MCO_LOCAL_BETA_RESTORE_OK', restored.text);
    } catch {
      return outcome(false, 'MCO_LOCAL_BETA_RESTORE_FAILED', BLOCKED);
    }
  }

  async function adapterClose() {
    const lifecycle = runtime.lifecycle;
    if (lifecycle === null) return false;
    try {
      const closed = await lifecycle.close();
      report.released = closed.ok === true;
      report.closeCode = closed.code ?? null;
      return closed.ok === true;
    } catch {
      report.released = false;
      report.closeCode = 'MCO_LOCAL_BETA_CLOSE_FAILED';
      return false;
    }
  }

  api.on('session_shutdown', async (_event, ctx) => {
    if (lifecycleState === 'closing') {
      report.purgeCode = report.purgeCode ?? 'MCO_LOCAL_BETA_ALREADY_CLOSING';
      const running = shutdownRun;
      if (running !== null) await running.catch(() => undefined);
      return undefined;
    }
    if (lifecycleState === 'closed') {
      report.purgeCode = report.purgeCode ?? 'MCO_LOCAL_BETA_ALREADY_CLOSING';
      return undefined;
    }
    lifecycleState = 'closing';
    const run = (async () => {
      try {
        const v1 = runtime.v1;
        const lifecycle = runtime.lifecycle;
        if (v1 === null || lifecycle === null) {
          report.purgeCode = report.purgeCode ?? 'MCO_LOCAL_BETA_NO_STORE_OPEN';
          return undefined;
        }
        runtime.ended = true;
        // The **Messfenster**: the snapshot copies this session's originals
        // **before** the purge removes them. The purge stays — the store is
        // empty afterwards, as it must be — but the evidence of the
        // session's lifetime survives it, so a reader can measure the
        // round trip instead of finding nothing.
        const snapshot = await takeMeasurementSnapshot({
          snapshotPath: measurementSnapshotPath,
          store: runtime.store ?? null,
          sessionId: runtime.sessionId,
        });
        report.snapshotCode = snapshot.code;
        report.snapshotEntries = snapshot.entries;
        report.snapshotBytes = snapshot.bytes;
        // The **Diagnose-Artefakt**: the aggregate counters and the bypass
        // reasons, as codes. It is written **before** the purge, for the same
        // reason as the snapshot: the purge is correct and it stays, but it
        // takes the in-memory counters with it, and a reader must still be
        // able to see how often the aggregate fired and why it did not.
        const diagnostic = await takeAggregateDiagnostic({
          diagnosticPath: aggregateDiagnosticPath,
          sessionId: runtime.sessionId,
          aggregate: {
            observed: aggregateCounters.observed,
            aggregated: aggregateCounters.aggregated,
            bypassed: aggregateCounters.bypassed,
            reasons: { ...aggregateCounters.reasons },
          },
          v1: runtime.v1?.counters?.snapshot?.() ?? null,
        });
        report.diagnosticCode = diagnostic.code;
        report.diagnosticBytes = diagnostic.bytes;
        try {
          // The session to purge is the one this beta **admitted**, never one
          // read from the shutdown event. The event's context is the host's
          // claim; `runtime.sessionId` is the session whose data this store
          // actually holds. Purging on the host's claim would let a mismatched
          // event delete another session's originals, or report a clean purge
          // while this session's data stayed behind.
          const purged = await lifecycle.purgeSession(runtime.sessionId);
          report.purged = purged.ok === true;
          report.purgeCode = purged.code ?? null;
        } catch {
          report.purged = false;
          report.purgeCode = 'MCO_LOCAL_BETA_PURGE_FAILED';
        }
        await adapterClose();
        return undefined;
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
    installed: true,
    authority: LOCAL_BETA_AUTHORITY,
    storeDirectory,
    get v1() { return report.admitted; },
    get admitted() { return report.admitted; },
    get opened() { return report.opened; },
    get registered() { return report.registered === true; },
    get purged() { return report.purged; },
    get released() { return report.released; },
    get code() { return report.code; },
    get purgeCode() { return report.purgeCode; },
    get closeCode() { return report.closeCode; },
    /** The outcome of the measurement snapshot — a code, never a payload. */
    get snapshotCode() { return report.snapshotCode; },
    /** How many originals the snapshot holds. */
    get snapshotEntries() { return report.snapshotEntries; },
    /** How many bytes the snapshot holds. */
    get snapshotBytes() { return report.snapshotBytes; },
    /** The outcome of the diagnostic artefact — a code, never a payload. */
    get diagnosticCode() { return report.diagnosticCode; },
    /** How many bytes the diagnostic artefact holds. */
    get diagnosticBytes() { return report.diagnosticBytes; },
    get sessionId() { return report.sessionId; },
    get betaCode() { return null; },
    get settled() { return shutdown.promise; },
    /** The content-free counters of the V1 path. */
    get counters() { return runtime.v1 === null ? null : runtime.v1.counters.snapshot(); },
    /**
     * The content-free counters of the derived aggregate (R45). Absent when
     * the gate was never enabled, so "not measured" never reads as "zero".
     */
    get aggregateCounters() {
      return aggregatePolicy.enabled
        ? {
          observed: aggregateCounters.observed,
          aggregated: aggregateCounters.aggregated,
          bypassed: aggregateCounters.bypassed,
          reasons: { ...aggregateCounters.reasons },
        }
        : null;
    },
    /** The host's `tool_result` handler, for tests and harnesses. */
    toolResult: handleToolResult,
    restore: restoreOriginal,
    /**
     * The runtime switch. Effective before the next `tool_result`, in both
     * directions, without restarting OMP.
     *
     * @param {boolean} value
     * @returns {boolean} the state now in force
     */
    setV1Enabled(value) {
      const applied = setV1RuntimeEnabled(value);
      if (typeof options.onSwitch === 'function') options.onSwitch(applied);
      return applied;
    },
    /**
     * Releases the beta's process-global claim.
     *
     * It does **not** delete the beta store: a user who switches the beta off
     * mid-session keeps the originals of that session restorable until the
     * session ends. Deletion is `removeLocalBetaStore()`, an explicit act.
     *
     * @returns {void}
     */
    dispose() {
      deactivateV1RuntimeSwitch();
    },
  });
}

function inertBeta(code, mode) {
  return Object.freeze({
    installed: false,
    authority: LOCAL_BETA_AUTHORITY,
    storeDirectory: null,
    v1: false,
    admitted: false,
    opened: false,
    registered: false,
    purged: false,
    released: false,
    betaCode: code,
    code,
    mode,
    sessionId: null,
    counters: null,
    /** An inert beta has nothing to settle: the promise is already resolved. */
    get settled() { return Promise.resolve(); },
    setV1Enabled() {
      // A beta that was never installed has nothing to switch.
      return false;
    },
    dispose() {},
    async toolResult() { return undefined; },
    async restore() {
      return outcome(false, 'MCO_LOCAL_BETA_RESTORE_DENIED', BLOCKED);
    },
  });
}

async function releaseHandle(handle) {
  if (handle === null || typeof handle.close !== 'function') return;
  try {
    await handle.close();
  } catch {
    // The backend stays as it is; the failure is reported by the lifecycle.
  }
}

/**
 * Deletes the **beta store** and nothing else.
 *
 * Four independent refusals, in this order:
 *
 * 1. the path is not absolute or cannot be resolved;
 * 2. the path is the productive per-user store, by any spelling, junction or
 *    symbolic link;
 * 3. the path is **inside** the productive store;
 * 4. the directory does not carry the beta marker file.
 *
 * The marker is the decisive one for deletion: canonical comparison protects
 * the *name*, the marker protects the *content*. A directory that was not
 * created by this beta is never removed, even when its path looks right.
 *
 * @param {string} directory the beta store directory
 * @param {object} [options]
 * @param {(target: string) => void} [options.remove] the remover (tests)
 * @returns {{ ok: boolean, code?: string }}
 */
export function removeLocalBetaStore(directory, { remove = defaultRemove } = {}) {
  const validated = validateLocalBetaStore(directory);
  if (validated.ok !== true) {
    return Object.freeze({ ok: false, code: validated.code });
  }
  const canonical = validated.directory;
  if (!betaDirectoryExists(canonical)) {
    // Nothing to delete: an absent beta store is already the desired state.
    return Object.freeze({ ok: true, code: 'MCO_LOCAL_BETA_STORE_ABSENT' });
  }
  let marker;
  try {
    marker = JSON.parse(readMarker(canonical));
  } catch {
    return Object.freeze({ ok: false, code: 'MCO_LOCAL_BETA_MARKER_MISSING' });
  }
  if (marker?.schema !== LOCAL_BETA_STORE_MARKER_SCHEMA
      || marker?.authority !== LOCAL_BETA_AUTHORITY) {
    return Object.freeze({ ok: false, code: 'MCO_LOCAL_BETA_MARKER_INVALID' });
  }
  try {
    remove(canonical);
  } catch {
    return Object.freeze({ ok: false, code: 'MCO_LOCAL_BETA_REMOVE_FAILED' });
  }
  return Object.freeze({ ok: true, code: 'MCO_LOCAL_BETA_STORE_REMOVED' });
}

function readMarker(directory) {
  return readFileSync(path.join(directory, LOCAL_BETA_STORE_MARKER), 'utf8');
}

function defaultRemove(directory) {
  rmSync(directory, { recursive: true, force: true });
}

export { LOCAL_BETA_AUTHORITY };
