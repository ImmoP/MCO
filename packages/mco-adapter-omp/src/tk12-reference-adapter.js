/**
 * TK-12, source-only first vertical slice: OMP tool_result -> TK-09 core ->
 * TK-11 patch; explicit session-bound restore and purge paths.
 *
 * NOT a loadable production extension, not exposed by index.js. An OMP
 * integration must first prove its runtime hook, session, tool registration,
 * provenance and the full native C1-C11 contracts. No evidence, no mutation.
 *
 * The injected TK-11 gate is a TRUSTED HOST capability, NOT an authenticated
 * security attestation on its own. No caller-supplied `enabled:true` flag.
 * The caller must NEVER build that gate from untrusted model/user evidence.
 *
 * Bypass returns undefined, leaving OMP's original event unchanged. It does
 * not claim the original is free of secrets or its baseline trace is safe.
 *
 * **Three responsibilities, three owners.**
 *
 * | Responsibility | Owner | Module |
 * | --- | --- | --- |
 * | the trusted activation decision | the release gate | `tk12-release-gate.js` |
 * | the safe change of `content`/`details` | the TK-11 patch producer | `tk11-safe-mode.js` |
 * | persistence, compression, restore | this adapter | `tk12-reference-adapter.js` |
 *
 * The adapter therefore never asks the activation gate for a
 * transformation: the release gate has no `transform()` method, and a
 * product path which called one would silently never mutate.
 */
import {
  createCoreE2E,
  createCompressorRegistry,
  createCompressorSetA,
  formatStoreRef,
  validateStoreRef,
} from '@mco/core';
import { isOmpSafeModeGate, isOmpPatchableEvent, isOmpPatchProducer } from './tk11-safe-mode.js';
import { isOmpReleaseGate } from './tk12-release-gate.js';
import {
  DIAGNOSIS_BYPASS_CODES,
  DIAGNOSIS_MAX_TEXT_LENGTH,
  DIAGNOSIS_MIN_TEXT_LENGTH,
} from './tk14-compression-diagnosis.js';
import { createMcoV1Controller } from './tk14-mco-v1.js';

const RESTORE_TOOL = 'mco_restore_original';
/**
 * The two accepted shapes of a restoration reference.
 *
 * The **canonical** form is the bracketed one: the store's own
 * `formatStoreRef()` produces exactly this string, and it is the form the
 * compressed tool result carries. It stays the canonical form — nothing
 * else is ever written into a compressed output.
 *
 * The **bare** form is the same token without the outer square brackets.
 * It exists because a *model* transcribes the reference: the first live
 * A/B run (MiniMax M3, 15.11.2026) showed that the model handed the
 * reference to the restore tool **six times**, and every one of the six
 * calls dropped the brackets while keeping every other character
 * identical. The parser therefore accepts both shapes.
 *
 * **The shape is not authority.** Neither shape grants anything: the
 * session binding, the opaque authority and the TTL are checked by the
 * store seam (`core.restore`), which is the only place where they live.
 * The parser only decides whether the token is *well-formed*; a token of
 * the wrong shape is refused, and a well-formed token of the wrong
 * session is refused further down.
 */
const REF_RE = /^\[mco-ref:([0-9a-f]{64}):([A-Za-z0-9._-]{1,64}):([0-9]{1,12}):([A-Za-z0-9._-]{1,128}):([0-9a-f]{64})\]$/;
const SESSION_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const CALL_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/;
const MAX_REF_SIZE = 512;

/**
 * The punctuation a model appends to a reference when it quotes it in
 * prose. A reference is a **token**, not a sentence: a model which writes
 * "the original is [mco-ref:…]." adds the sentence's full stop to the
 * token. The live run of 15.11.2026 lost the brackets in six of six calls;
 * the trailing full stop is the same artefact in the next shape.
 */
const TRAILING_PUNCTUATION = new Set(['.', ',', ';', ':', '!', '?']);

/**
 * The quotes a model wraps a reference in. They are stripped **as a pair**:
 * a leading quote without its closing counterpart is not a quote, it is a
 * malformed token.
 */
const REFERENCE_QUOTES = new Set(['"', "'", '`', '“', '”', '‘', '’']);

/**
 * Normalises a reference a model transcribed, **without** relaxing a single
 * check on the token itself.
 *
 * The normalisation touches the **input** only. It removes what surrounds
 * the token — whitespace, a matching pair of quotes, one trailing sentence
 * punctuation — and it never touches a character **inside** the token: no
 * field is rewritten, no character is removed from the middle, and the hex
 * case is left alone. Everything the store cares about (the five fields,
 * the session binding, the authority, the TTL) is decided afterwards, by
 * the very same checks as before, against the very same store.
 *
 * @param {string} value the reference as it arrived
 * @returns {string} the canonical-shaped candidate, or `''` if the value
 *   cannot be one at all
 */
function normalizeReferenceInput(value) {
  let text = value.trim();
  // A matching pair of quotes around the whole token. Repeated, because a
  // model may nest them (``"…"``); the bound keeps the work finite.
  for (let round = 0; round < 3; round += 1) {
    if (text.length < 2) break;
    const first = text[0];
    const last = text[text.length - 1];
    if (!REFERENCE_QUOTES.has(first) || first !== last) break;
    text = text.slice(1, -1).trim();
  }
  // **One** trailing sentence punctuation, outside the brackets.
  if (text.length > 0 && TRAILING_PUNCTUATION.has(text[text.length - 1])) {
    text = text.slice(0, -1).trim();
  }
  // The token body: the bracketed form loses its brackets, the bare form
  // keeps its prefix. Both end up in the same canonical shape, so exactly
  // one set of checks runs below.
  const body = text.startsWith('[') && text.endsWith(']')
    ? text.slice(1, -1)
    : text;
  // **One** trailing sentence punctuation, inside the brackets.
  const head = body.length > 0 && TRAILING_PUNCTUATION.has(body[body.length - 1])
    ? body.slice(0, -1).trim()
    : body.trim();
  // A third transcription artefact, measured live: the model keeps every
  // field but drops the `mco-ref:` prefix (or replaces it with `mco://`).
  // The prefix is a label, not a field, so it is restored when the remainder
  // is the canonical five-field shape; the same checks then run on the
  // completed token, and any other difference still fails them.
  const inner = /^mco-ref:/.test(head)
    ? head
    : /^mco:\/\/[0-9a-f]{64}:/.test(head)
      ? `mco-ref:${head.slice('mco://'.length)}`
      : /^[0-9a-f]{64}:[A-Za-z0-9._-]+:[0-9]+:[A-Za-z0-9._-]+:[0-9a-f]{64}$/.test(head)
        ? `mco-ref:${head}`
        : head;
  return `[${inner}]`;
}
const MAX_TEXT_SIZE = 2 * 1024 * 1024;

/**
 * The registration receipt of the restore tool.
 *
 * The host integration registers the restore tool **before** the session
 * exists (OMP validates `--tools=<names>` while it builds the session
 * registry), and the adapter is created later, when the session starts. The
 * receipt is the single point where the two meet: it records that the
 * registration was *proven* — the host accepted the tool — and it is the
 * only thing which can open the adapter's mutation path. A failed
 * registration therefore prevents every mutation.
 */
const ISSUED_REGISTRATIONS = new WeakSet();

/**
 * Creates a registration receipt.
 *
 * @returns {object} the receipt: `confirm(definition)` records a proven
 *   registration, `confirmed` reports it
 */
export function createRestoreToolRegistration() {
  let definition = null;
  let confirmed = false;
  const receipt = Object.freeze({
    confirm(candidate) {
      if (confirmed) return false;
      if (candidate === null || typeof candidate !== 'object') return false;
      definition = candidate;
      confirmed = true;
      return true;
    },
    get confirmed() { return confirmed; },
    get definition() { return definition; },
  });
  ISSUED_REGISTRATIONS.add(receipt);
  return receipt;
}

/**
 * Builds the restore tool definition for the OMP host.
 *
 * **One definition, one registration.** The adapter's own registration path
 * and the host integration's factory path both build the tool here, so the
 * host can never see two different restore tools.
 *
 * The parameters are a minimal schema built with the host's own
 * omptype-compatible builder (`api.zod`). Without it the tool cannot be
 * expressed, and the caller must not register a half-defined tool.
 *
 * @param {object} api the OMP ExtensionAPI
 * @param {Function} execute the tool implementation
 * @returns {object|null} the definition, or `null` when the host API cannot
 *   express the tool
 */
export function createOmpRestoreToolDefinition(api, execute, options = {}) {
  if (typeof api?.registerTool !== 'function') return null;
  if (typeof api.zod?.object !== 'function' || typeof api.zod?.string !== 'function') return null;
  if (typeof execute !== 'function') return null;
  let parameters;
  try {
    parameters = options.v1 === true
      ? api.zod.object({
        reference: api.zod.string(),
        chunkId: api.zod.string().optional(),
        startLine: api.zod.number().optional(),
        endLine: api.zod.number().optional(),
        offset: api.zod.number().optional(),
        limit: api.zod.number().optional(),
      })
      : api.zod.object({ reference: api.zod.string() });
  } catch {
    // The host's schema builder refused. A half-defined tool is never
    // registered, and the exception never reaches the host.
    return null;
  }
  return Object.freeze({
    name: RESTORE_TOOL,
    label: 'MCO restore original',
    description: options.v1 === true
      ? 'Read the redacted original of a tool result in this session. Without a range the whole original is returned; with `chunkId`, `startLine`/`endLine` or `offset`/`limit` only that range.'
      : 'Read the redacted original of a compressed tool result in this session.',
    parameters,
    // New tool names otherwise default to OMP's discoverable load mode.
    // A ref cannot be actionable if restore is absent from the offered
    // catalogue, so this is an essential (always-advertised) tool.
    loadMode: 'essential',
    hidden: false,
    defaultInactive: false,
    deferrable: false,
    execute,
  });
}

function outcome(ok, code, text) {
  return Object.freeze({ ok, code, text });
}
const BLOCKED = '[mco-restore-error: unavailable or unauthorized]';
const purgeDenied = () => Object.freeze({ ok: false, code: 'MCO_OMP_PURGE_NOT_CONFIRMED' });

function ownData(obj, key) {
  if (obj === null || typeof obj !== 'object') return undefined;
  const d = Object.getOwnPropertyDescriptor(obj, key);
  return d && Object.hasOwn(d, 'value') ? d.value : undefined;
}

/** Do not guess a session from the working directory, tool ID or model input. */
function contextSession(ctx) {
  try {
    if (ctx?.agent?.kind !== 'main') return null;
    const sm = ctx?.sessionManager;
    if (typeof sm?.getSessionId !== 'function') return null;
    const id = sm.getSessionId();
    if (typeof id !== 'string' || !SESSION_RE.test(id)) return null;
    return id;
  } catch {
    return null;
  }
}

/**
 * Strict decoder for the TK-09 reference token. It is NOT authority by
 * itself. core.restore still checks the trusted store journal against the
 * reference's session and opaque authority.
 *
 * **Two shapes, one token.** The canonical shape is the bracketed one the
 * store produces; the bare shape is the same token without its outer
 * square brackets. The bare shape exists because a **model** transcribes
 * the reference: in the first live A/B run (MiniMax M3, 15.11.2026) the
 * model passed the reference to the restore tool six times and every one
 * of those calls dropped the brackets while keeping every other
 * character identical. The parser therefore normalises the bare shape
 * into the canonical one and then applies the **same** checks to both.
 *
 * **What the parser still refuses.** Nothing about the checks is
 * relaxed: the token must be complete (all five fields), the session
 * must be the caller's own session, and the token must round-trip
 * through the store's own `formatStoreRef()`. A truncated token, a
 * token with a manipulated field, a token of a foreign session and an
 * expired reference are refused exactly as before — the TTL and the
 * authority live in the store seam, and this function does not touch
 * them.
 *
 * @param {unknown} value the reference as it arrived
 * @param {string} sessionId the session the restore is bound to
 * @returns {Readonly<{ id: string, kind: string, sizeBytes: number, sessionId: string, authority: string }>|null}
 */
export function parseOmpStoreRef(value, sessionId) {
  try {
    if (typeof value !== 'string' || value.length > MAX_REF_SIZE
        || typeof sessionId !== 'string' || !SESSION_RE.test(sessionId)) return null;
    // The transcription artefacts are removed **before** any check runs, so
    // there is exactly one set of checks and one canonical string to compare
    // against. The normalisation changes the **input** only — the token the
    // store issued is never rewritten.
    const canonical = normalizeReferenceInput(value);
    const m = REF_RE.exec(canonical);
    if (!m) return null;
    const sizeBytes = Number(m[3]);
    const ref = validateStoreRef({
      id: m[1], kind: m[2], sizeBytes,
      sessionId: m[4], authority: m[5],
    }, { sessionId });
    if (ref === null || formatStoreRef(ref) !== canonical) return null;
    return ref;
  } catch {
    return null;
  }
}

/**
 * @param {object} options
 * @param {object} options.store Required real createRedactedStore apply instance.
 * @param {object} options.gate Required trusted TK-12 release gate, or a
 *   TK-11 content gate when `mode` is `'laboratory'`. The gate decides
 *   **whether** MCO may act; it never produces the patch.
 * @param {object} [options.patch] The TK-11 safe-patch producer. It
 *   validates and produces the safe change of `content` and `details`. The
 *   product path must supply it: without the safe-patch mechanism there is
 *   no mutation at all. In the laboratory mode it defaults to the TK-11
 *   gate, which is a producer as well.
 * @param {'product'|'laboratory'} [options.mode] `'product'` by default. The
 *   laboratory mode exists only for the disposable native fixture; it is not
 *   reachable from the production extension factory.
 * @param {object} [options.registry] Pinned TK-07 set A by default.
 * @param {object} [options.lifecycle] Optional durable-store lifecycle. When it
 *   is supplied, `open()` runs the store's recovery pass before the first
 *   write and `close()` releases the backend. A durable store that is never
 *   recovered would leave the deletions a crash interrupted unprocessed, and
 *   one that is never closed would keep the backend lock and the SQLite
 *   handle.
 * @param {object} [options.registration] The receipt of the restore tool's
 *   registration (see `createRestoreToolRegistration()`). When it is
 *   supplied, the adapter trusts **only** a proven registration; when it is
 *   absent, the adapter registers the tool itself.
 * @param {object} [options.diagnosis] An optional **diagnosis counter**
 *   (see `tk14-compression-diagnosis.js`). When it is supplied, the adapter
 *   counts **every** tool result it sees and **why** each one was not
 *   compressed. The counter receives **codes and lengths only** — never the
 *   payload, never a store reference. The adapter's behaviour is identical
 *   with and without it: the counter observes, it never decides.
 * @param {object} [options.v1] The **MCO-V1** feature flag. It is **off by
   default** (`{ enabled: false }`) and may only be switched on in the
   laboratory mode; the product path is bound to the release gate, whose
   trust basis does not exist. When it is on, the adapter replaces the
   compressed text with an **excerpt** of the stored original and offers a
   targeted restore. When it is off, the adapter behaves exactly as before.
 * @param {boolean} [options.v1.enabled]
 * @param {object} [options.v1.counters] The content-free counters of the V1
   path.
 *
 * This source module does not instantiate/register an OMP hook. The OMP
 * extension factory (`tk12-omp-extension.js`) binds the events, registers
 * the tool, and enforces the release gate.
 */
export function createOmpReferenceAdapter({
  store, gate, patch, registry, lifecycle, mode = 'product', registration, diagnosis, v1,
} = {}) {
  // Two gate shapes exist and they are NOT interchangeable:
  //
  // - the TK-11 content gate (laboratory): it verifies the C5/C6/C8 shape of
  //   caller-supplied session/wire strings. It proves content, not origin.
  // - the TK-12 release gate (product): it is bound to the live OMP process,
  //   session and runtime version. See `tk12-release-gate.js`.
  //
  // A product caller must use the release gate. The content gate is accepted
  // only when the caller explicitly declares the laboratory mode; there is no
  // ambient flag and no caller-supplied `enabled: true`.
  const releaseGate = isOmpReleaseGate(gate);
  const laboratoryGate = !releaseGate && isOmpSafeModeGate(gate);
  if (!releaseGate && !laboratoryGate) {
    throw new TypeError('TK-12 requires a trusted TK-11 or TK-12 release gate capability');
  }
  if (laboratoryGate && mode !== 'laboratory') {
    throw new TypeError(
      'the TK-11 content gate may only be used with mode:"laboratory"; the product path requires the TK-12 release gate',
    );
  }
  if (releaseGate && mode !== 'product') {
    throw new TypeError('the TK-12 release gate is the product gate and cannot be used in laboratory mode');
  }
  // The safe-patch mechanism is a separate, narrower capability. A
  // structural look-alike with a `transform()` method is not a mechanism:
  // the product path must not mutate through an unbranded producer.
  const patcher = patch ?? (laboratoryGate ? gate : null);
  if (!isOmpPatchProducer(patcher)) {
    throw new TypeError('TK-12 requires the TK-11 safe-patch mechanism');
  }
  if (registration !== undefined && !ISSUED_REGISTRATIONS.has(registration)) {
    throw new TypeError('TK-12 requires a registration receipt minted by createRestoreToolRegistration()');
  }
  if (typeof store?.purge !== 'function') {
    throw new TypeError('TK-12 requires a purgable redacted store');
  }
  // Bind the store operations before any caller can replace a public method.
  // The TK-09 capability table owns the real seam identity, so the core
  // receives the original store while the adapter uses the bound purge.
  const purge = store.purge.bind(store);
  /**
   * The release gate re-validates the live runtime and the current session
   * on every event. The laboratory gate has no process binding; its own
   * per-event validation stays in its `transform()`.
   */
  function gateAllows(sessionId) {
    if (!releaseGate) return true;
    try {
      const state = gate.check(sessionId);
      return state?.pass === true;
    } catch {
      return false;
    }
  }
  const core = createCoreE2E({
    store,
    registry: registry ?? createCompressorRegistry(createCompressorSetA()),
    policy: { mode: 'apply' },
  });
  /**
   * The MCO-V1 controller.
   *
   * It exists in every mode, but it is **active** only when the caller
   * switched it on *and* stated the laboratory. The release authority never
   * does; the product path keeps the compressed behaviour, byte for byte.
   */
  const v1Controller = createMcoV1Controller({
    core,
    // The laboratory flag is **separate** from the on/off flag: the caller
    // must state both — "I want V1" and "I am in the laboratory". The
    // extension sets the second one only for the laboratory authority; the
    // adapter's own laboratory mode counts as well.
    enabled: v1?.enabled === true && (mode === 'laboratory' || v1?.laboratory === true),
    ...(v1?.counters === undefined ? {} : { counters: v1.counters }),
    ...(v1?.selective === undefined ? {} : { selective: v1.selective }),
  });
  const endedSessions = new Set();
  // Every asynchronous compress/write is fenced per session. A session-end
  // purge waits for all writes which started before closure. Without this,
  // an in-flight write could commit AFTER purge and leave an orphaned original.
  const inFlight = new Map();
  function enterWrite(sessionId) {
    let finish;
    const completed = new Promise((resolve) => { finish = resolve; });
    const pending = inFlight.get(sessionId) ?? new Set();
    pending.add(completed);
    inFlight.set(sessionId, pending);
    return () => {
      pending.delete(completed);
      if (pending.size === 0) inFlight.delete(sessionId);
      finish();
    };
  }
  // Store operations which are running, independent of their session: a
  // restore or a purge must not outlive the backend release either. The
  // shutdown drains this set before the backend is released.
  const operations = new Set();
  /** Admits one store operation; returns `null` when the shutdown began. */
  function enterOperation() {
    if (!admitting) return null;
    let finish;
    const completed = new Promise((resolve) => { finish = resolve; });
    operations.add(completed);
    return () => {
      operations.delete(completed);
      finish();
    };
  }
  let disabled = false;
  /**
   * Whether the restore tool is registered **and proven**. With a receipt
   * (the host integration path) only a confirmed receipt counts; without
   * one the adapter registers the tool itself and records the proof here.
   */
  let toolRegistered = registration !== undefined && registration.confirmed === true;
  // With a durable lifecycle, recovery is a prerequisite for every
  // mutation. The explicit memory-lab mode (no lifecycle at all) keeps its
  // historical behaviour.
  //
  // A lifecycle which is *supplied* but incomplete is a configuration
  // error, never a silent fallback into the memory-lab mode: a missing
  // `purgeSession` would leave session deletions unperformed while the
  // adapter reports a clean purge.
  //
  // Only an **absent** lifecycle (the property was not passed at all) is the
  // memory-lab mode. An explicit `null` is a *supplied* value: it means the
  // caller meant to wire a durable store and the wiring went wrong. It must
  // fail closed like every other incomplete lifecycle instead of silently
  // degrading to the isolated in-memory mode.
  if (lifecycle === null) {
    throw new TypeError(
      'TK-12 requires a durable store lifecycle; only an absent lifecycle enables the memory-lab mode',
    );
  }
  const requiresRecovery = lifecycle !== undefined;
  if (requiresRecovery) {
    for (const method of ['open', 'purgeSession', 'close']) {
      if (typeof lifecycle[method] !== 'function') {
        throw new TypeError(
          `TK-12 requires a durable store lifecycle with ${method}()`,
        );
      }
    }
  }
  let recoveryState = requiresRecovery ? 'new' : 'not-required';
  let recoveryDurable = false;
  let lifecycleClose;
  // Admission lock: once the shutdown began, no new store operation may
  // start. `close()` closes it before it snapshots the in-flight set.
  let admitting = true;

  function recoveryReady() {
    return !requiresRecovery || recoveryState === 'open';
  }

  /**
   * All store operations which are still running: the per-session writes
   * and the session-independent operations (restore, purge).
   */
  function pendingOperations() {
    return [
      ...Array.from(inFlight.values()).flatMap((set) => Array.from(set)),
      ...Array.from(operations),
    ];
  }

  /**
   * The gate status must reflect the *actual* recovery and shutdown
   * state, not only the TK-11 attestation: a store which could not
   * recover, or one whose shutdown has begun, must not report an open
   * source gate.
   */
  function gateStatus() {
    try {
      if (disabled) return Object.freeze({ pass: false, code: 'MCO_OMP_LOCKED' });
      if (requiresRecovery && recoveryState !== 'open') {
        return Object.freeze({ pass: false, code: 'MCO_OMP_STORE_NOT_OPEN' });
      }
      if (!toolRegistered) return Object.freeze({ pass: false, code: 'MCO_OMP_RESTORE_NOT_REGISTERED' });
      const state = gate.status();
      if (state?.pass !== true) {
        return Object.freeze({ pass: false, code: 'MCO_OMP_ACTIVATION_GATE_BLOCKED' });
      }
      return Object.freeze({ pass: true, code: 'MCO_OMP_SOURCE_GATE_OPEN' });
    } catch {
      return Object.freeze({ pass: false, code: 'MCO_OMP_ACTIVATION_GATE_ERROR' });
    }
  }

  /**
   * Revokes the release gate. The TK-11 content gate has no revocation API;
   * its own `attest()` replacement semantics stay unchanged.
   */
  function revokeGate() {
    if (!releaseGate) return;
    try { gate.revoke(); } catch { /* fail-closed by gateStatus() */ }
  }

  /** Input contains no output text from a foreign agent or unknown OMP shape. */
  async function handleToolResult(event, ctx) {
    try {
      // The **observation** happens before every refusal: a result the
      // adapter did not compress is exactly the result the diagnosis has
      // to account for. The counter is optional; without it the adapter
      // behaves exactly as before.
      const observed = diagnosis?.observe({ tool: ownData(event, 'toolName') });
      if (gateStatus().pass !== true) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.GATE_BLOCKED);
        return undefined;
      }
      if (!recoveryReady()) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.STORE_NOT_READY);
        return undefined;
      }
      const sessionId = contextSession(ctx);
      if (sessionId === null) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.SESSION_UNBOUND);
        return undefined;
      }
      if (endedSessions.has(sessionId)) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.SESSION_ENDED);
        return undefined;
      }
      if (!gateAllows(sessionId)) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.GATE_BLOCKED);
        return undefined;
      }
      // MCO-V1 is **tool agnostic**: the largest tool results come from
      // `read` and `grep`, not only from `bash`. The compressed path keeps
      // its own restriction; the V1 path does not need one.
      if (!v1Controller.enabled && ownData(event, 'toolName') !== 'bash') {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.TOOL_NOT_ELIGIBLE);
        return undefined;
      }
      if (ownData(event, 'isError') !== false) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.RESULT_IS_ERROR);
        return undefined;
      }
      if (!CALL_RE.test(ownData(event, 'toolCallId') ?? '')) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.CALL_ID_INVALID);
        return undefined;
      }
      // Unknown or raw-leaking details cannot be patched. Refuse before
      // causing any OriginalStore write, not merely after compression.
      if (!isOmpPatchableEvent(event)) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.EVENT_NOT_PATCHABLE);
        return undefined;
      }
      const blocks = ownData(event, 'content');
      if (!Array.isArray(blocks) || blocks.length !== 1) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.CONTENT_NOT_SINGLE_TEXT);
        return undefined;
      }
      const block = blocks[0];
      if (ownData(block, 'type') !== 'text') {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.CONTENT_NOT_SINGLE_TEXT);
        return undefined;
      }
      const original = ownData(block, 'text');
      if (typeof original !== 'string') {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.CONTENT_NOT_SINGLE_TEXT);
        return undefined;
      }
      // The **length** of the payload (R7): the hook knows how big the
      // result was, and that number is what a lost transcript cannot
      // supply afterwards. The handle keeps the length with **this**
      // observation, even when two results are seen concurrently.
      diagnosis?.bytes(observed, original.length);
      if (original.length < DIAGNOSIS_MIN_TEXT_LENGTH) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.BELOW_MINIMUM_SIZE);
        return undefined;
      }
      if (original.length > DIAGNOSIS_MAX_TEXT_LENGTH) {
        diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.ABOVE_MAXIMUM_SIZE);
        return undefined;
      }
      // From here on the result is **eligible**: it is a bash result, it is
      // large enough, and it is bound to an admitted session.
      diagnosis?.eligible();
      // The V1 path: store the original, publish an **excerpt** of it, and
      // offer a stable reference to the whole. It never transforms the
      // text, so there is nothing to reverse and nothing to compare: the
      // excerpt is a copy of stored bytes.
      if (v1Controller.enabled) {
        const leaveV1Write = enterWrite(sessionId);
        const leaveV1Operation = enterOperation();
        if (leaveV1Operation === null) {
          leaveV1Write();
          return undefined;
        }
        try {
          const published = await v1Controller.publish({
            original,
            sessionId,
            toolInput: ownData(event, 'input'),
            toolName: ownData(event, 'toolName'),
            toolCallId: ownData(event, 'toolCallId'),
          });
          if (published?.status !== 'published' || typeof published.text !== 'string') {
            // The V1 path declined: the original stays the answer.
            diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
            return undefined;
          }
          if (endedSessions.has(sessionId) || gateStatus().pass !== true) {
            diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.PUBLISH_REFUSED);
            return undefined;
          }
          const v1Patch = patcher.transform(event, published.text);
          if (v1Patch === undefined) {
            diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.PUBLISH_REFUSED);
            return undefined;
          }
          diagnosis?.applied();
          diagnosis?.published();
          return v1Patch;
        } finally {
          leaveV1Operation();
          leaveV1Write();
        }
      }

      // The core's sole persistence gate confirms the redacted StoreRef
      // through an actual read-before-compress. It rejects unsafe secret-bearing
      // tool results, unsupported content and unverified result classes.
      // The write is an admitted store operation: after the shutdown has
      // begun, no new write may start.
      const leaveWrite = enterWrite(sessionId);
      const leaveOperation = enterOperation();
      if (leaveOperation === null) {
        leaveWrite();
        return undefined;
      }
      try {
        const result = await core.compress(original, {
          sessionId, kind: 'tool-result', toolHint: 'bash',
          toolName: 'bash', toolCallId: ownData(event, 'toolCallId'),
        });
        // The core was **asked**: from here on the answer is the core's,
        // and the diagnosis records which answer it gave.
        //
        // The **strategy** the core chose and its own refusal code (R7)
        // are names, never content: they say which compressor was
        // selected and why the core declined.
        diagnosis?.strategy(result.strategyId);
        diagnosis?.coreReason(result.reason);
        diagnosis?.attempted();
        if (result?.status !== 'compressed' || result.reversibility !== 'R'
            || !result.storeRef || typeof result.text !== 'string') {
          // The core declined. Its own code is the reason — the core's
          // diagnostics are content-free by construction.
          diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.CORE_BYPASS);
          return undefined;
        }
        // The core's persistence gate confirmed the write: the original is
        // in the store and readable under this session's reference.
        diagnosis?.storeWrite();

        // A second, explicit restore read is a safety defence before publishing
        // the session-bound reference. If it fails, the OMP hook is unchanged.
        //
        // The comparison is against the **redacted** original: the core's
        // redacted pipeline redacts before it compresses, so the store holds
        // the redacted form and the restore returns exactly that. Comparing
        // against the raw tool output would demand bytes that were
        // deliberately never stored — and would refuse every payload that
        // carried a secret, which is precisely the payload that must be
        // replaced.
        const checked = await core.restore(result.storeRef, sessionId);
        const expected = typeof result.redactedOriginal === 'string'
          ? result.redactedOriginal
          : original;
        if (checked.ok !== true || checked.text !== expected) {
          diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.PUBLISH_REFUSED);
          return undefined;
        }

        // Session end may run while an async write/read is outstanding: never
        // publish a reference after closure or while the gate was revoked.
        if (endedSessions.has(sessionId) || gateStatus().pass !== true) {
          diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.PUBLISH_REFUSED);
          return undefined;
        }
        // The **patch producer** (TK-11) builds the safe change of `content`
        // and `details`. The activation gate has no `transform()` method and
        // is never asked for one: the release gate decides *whether* MCO may
        // act, TK-11 decides *what* the safe event looks like.
        const patch = patcher.transform(event, result.text);
        if (patch === undefined) {
          diagnosis?.bypass(DIAGNOSIS_BYPASS_CODES.PUBLISH_REFUSED);
          return undefined;
        }
        // The agent **received** the compressed result: the compression was
        // applied, not merely produced.
        diagnosis?.applied();
        diagnosis?.published();
        return patch;
      } finally {
        leaveOperation();
        leaveWrite();
      }
    } catch {
      return undefined;
    }
  }

  async function restoreOriginal(reference, ctx, request = null) {
    // A restore call is counted **as soon as the agent asks for it**: the
    // question "did the agent use the compression?" is answered by the
    // call, not by its outcome. A refused restore is a **failure**, and it
    // is counted as one.
    diagnosis?.restoreCall();
    try {
      if (!recoveryReady()) {
        return outcome(false, 'MCO_OMP_RESTORE_DENIED', BLOCKED);
      }
      const sessionId = contextSession(ctx);
      if (!toolRegistered || disabled || sessionId === null
          || endedSessions.has(sessionId)) {
        return outcome(false, 'MCO_OMP_RESTORE_DENIED', BLOCKED);
      }
      if (!gateAllows(sessionId)) {
        return outcome(false, 'MCO_OMP_RESTORE_DENIED', BLOCKED);
      }
      // A restore is a store operation: it is admitted, and the shutdown
      // waits for it before the backend is released. A restore which is
      // refused because the shutdown began is denied, never half-done.
      const leave = enterOperation();
      if (leave === null) {
        return outcome(false, 'MCO_OMP_RESTORE_DENIED', BLOCKED);
      }
      try {
        const ref = parseOmpStoreRef(reference, sessionId);
        if (ref === null) return outcome(false, 'MCO_OMP_RESTORE_REF_INVALID', BLOCKED);
        const restored = await core.restore(ref, sessionId);
        // A concurrent session_end/purge must revoke an in-flight restore.
        if (endedSessions.has(sessionId) || disabled) {
          return outcome(false, 'MCO_OMP_RESTORE_DENIED', BLOCKED);
        }
        if (restored.ok !== true) {
          diagnosis?.restoreFailure();
          return outcome(false, 'MCO_OMP_RESTORE_UNAVAILABLE', restored.text ?? BLOCKED);
        }
        // The V1 path may serve a **range** of the original: a chunk, a line
        // range or a byte range. Without a range request the whole original
        // is returned, exactly as before.
        if (v1Controller.enabled && request !== null) {
          const sliced = await v1Controller.restoreSlice({ reference: ref, sessionId, request });
          if (sliced.ok !== true) {
            diagnosis?.restoreFailure();
            return outcome(false, sliced.code, BLOCKED);
          }
          diagnosis?.restoreSuccess();
          return outcome(true, 'MCO_OMP_RESTORE_OK', sliced.text);
        }
        diagnosis?.restoreSuccess();
        return outcome(true, 'MCO_OMP_RESTORE_OK', restored.text);
      } finally {
        leave();
      }
    } catch {
      return outcome(false, 'MCO_OMP_RESTORE_FAILED', BLOCKED);
    }
  }

  /**
   * Register the restore tool before a tool_result may publish a StoreRef.
   *
   * The definition comes from the shared builder, so this path and the
   * host integration's factory path register the *same* tool. If the
   * registration throws, the adapter stays in Bypass: a failed
   * registration prevents every mutation.
   */
  function registerRestoreTool(api) {
    // With a receipt, the host integration owns the registration: the
    // adapter must never register a second tool with the same name. It
    // reports the proven state instead.
    if (registration !== undefined) return registration.confirmed === true;
    if (toolRegistered) return true;
    const definition = createOmpRestoreToolDefinition(api, async (
      _toolCallId, args, _signal, _onUpdate, ctx,
    ) => {
      const request = v1Controller.enabled
        ? {
          ...(ownData(args, 'chunkId') === undefined ? {} : { chunkId: ownData(args, 'chunkId') }),
          ...(ownData(args, 'startLine') === undefined ? {} : { startLine: ownData(args, 'startLine') }),
          ...(ownData(args, 'endLine') === undefined ? {} : { endLine: ownData(args, 'endLine') }),
          ...(ownData(args, 'offset') === undefined ? {} : { offset: ownData(args, 'offset') }),
          ...(ownData(args, 'limit') === undefined ? {} : { limit: ownData(args, 'limit') }),
        }
        : null;
      const read = await restoreOriginal(ownData(args, 'reference'), ctx, request);
      return {
        content: [{ type: 'text', text: read.text }],
        isError: !read.ok,
      };
    }, { v1: v1Controller.enabled });
    if (definition === null) return false;
    try {
      api.registerTool(definition);
    } catch {
      return false;
    }
    toolRegistered = true;
    registration?.confirm(definition);
    return true;
  }

  /**
   * Opens the durable store: runs the recovery pass that a crash left
   * unfinished.
   *
   * Fail-closed: when the lifecycle reports a failure, the adapter stays in
   * Bypass and every write is refused. A store whose journal could not be
   * reconciled must not accept new references — the pending deletions it
   * could not confirm would be silently forgotten (spec §5.8).
   *
   * An `open()` after the shutdown has begun never re-activates the
   * backend: it reports the store as closed. This holds in the
   * memory-lab mode as well — there is no backend to release, but a
   * closed store must not report itself as open.
   *
   * @returns {Promise<{ ok: boolean, code?: string }>}
   */
  async function open() {
    if (!admitting) {
      // The shutdown has begun. A second activation would resurrect a
      // store the caller already closed. This holds in the memory-lab mode
      // as well: an `open()` after a `close()` may never report success,
      // otherwise the caller would treat a closed store as an open one.
      recoveryState = 'closed';
      return Object.freeze({ ok: false, code: 'MCO_OMP_STORE_CLOSED' });
    }
    if (!requiresRecovery) {
      // No durable lifecycle wired: there is nothing to recover. The adapter
      // stays usable, which is what the in-memory lab setup expects.
      recoveryState = 'not-required';
      return Object.freeze({ ok: true, code: 'MCO_OMP_STORE_OPENED' });
    }
    if (recoveryState === 'open') {
      return Object.freeze({ ok: true, code: 'MCO_OMP_STORE_OPENED', durable: recoveryDurable === true });
    }
    if (recoveryState === 'failed') {
      // A failed recovery is permanent; it is never retried behind the
      // caller's back.
      disabled = true;
      return Object.freeze({ ok: false, code: 'MCO_OMP_STORE_RECOVERY_FAILED' });
    }
    recoveryState = 'opening';
    let answer;
    try {
      answer = await lifecycle.open();
    } catch {
      recoveryState = 'failed';
      disabled = true;
      return Object.freeze({ ok: false, code: 'MCO_OMP_STORE_RECOVERY_FAILED' });
    }
    if (answer?.ok !== true) {
      recoveryState = 'failed';
      disabled = true;
      return Object.freeze({ ok: false, code: answer?.code ?? 'MCO_OMP_STORE_RECOVERY_FAILED' });
    }
    if (!admitting) {
      // The shutdown began while the recovery pass was running. The
      // backend is being released; the store does not become operable.
      recoveryState = 'closed';
      return Object.freeze({ ok: false, code: 'MCO_OMP_STORE_CLOSED' });
    }
    recoveryState = 'open';
    recoveryDurable = answer?.durable === true;
    return Object.freeze({
      ok: true,
      code: answer.code ?? 'MCO_OMP_STORE_OPENED',
      durable: recoveryDurable,
      retried: [...(answer.retried ?? [])],
      stillPending: [...(answer.stillPending ?? [])],
      orphans: [...(answer.orphans ?? [])],
    });
  }

  /**
   * Releases the durable backend.
   *
   * Idempotent, and it never claims more than it did: a backend that could
   * not be released is reported as not released rather than as a clean
   * shutdown.
   *
   * The admission is closed before the in-flight set is snapshotted, so no
   * new store operation can start; the operations which were already
   * running are awaited before the backend is released.
   */
  async function close() {
    if (!requiresRecovery) {
      // The memory-lab mode has no backend and no lifecycle: there is
      // nothing to release, and its historical semantics stay unchanged.
      // The admission still closes, so a later `open()` cannot resurrect a
      // store the caller already closed. The release gate is revoked here
      // as well: a closed adapter must never mutate again.
      admitting = false;
      disabled = true;
      revokeGate();
      return Object.freeze({ ok: true, code: 'MCO_OMP_STORE_CLOSED' });
    }
    // Close admission immediately. The lifecycle waits for its in-flight
    // store operation before releasing the backend.
    admitting = false;
    disabled = true;
    revokeGate();
    recoveryState = 'closing';
    lifecycleClose ??= (async () => {
      // Wait for operations which entered before close admission was closed.
      await Promise.all(pendingOperations());
      let answer;
      try {
        answer = await lifecycle.close();
      } catch {
        recoveryState = 'failed';
        disabled = true;
        revokeGate();
        return Object.freeze({ ok: false, code: 'MCO_OMP_STORE_CLOSE_FAILED' });
      }
      if (answer?.ok !== true) {
        recoveryState = 'failed';
        disabled = true;
        revokeGate();
        return Object.freeze({ ok: false, code: answer?.code ?? 'MCO_OMP_STORE_CLOSE_FAILED' });
      }
      recoveryState = 'closed';
      return Object.freeze({ ok: true, code: 'MCO_OMP_STORE_CLOSED' });
    })();
    return lifecycleClose;
  }

  /**
   * Session lifecycle is fail-closed. Reject new writes while purging.
   * Purge failure cannot be advertised as success or re-enable mutation.
   *
   * The purge is an admitted store operation: the shutdown waits for it
   * before the backend is released. A purge which is refused because the
   * shutdown already began is reported as not confirmed — never as a
   * deletion which did not happen.
   */
  async function purgeSession(ctx) {
    if (!recoveryReady()) {
      return purgeDenied();
    }
    const sessionId = contextSession(ctx);
    if (sessionId === null) {
      // A lifecycle callback that cannot identify its session must never
      // silently proceed as though cleanup succeeded. Lock all new writes.
      disabled = true;
      revokeGate();
      return purgeDenied();
    }
    const leave = enterOperation();
    if (leave === null) {
      // The shutdown has begun: no new purge may start.
      return purgeDenied();
    }
    endedSessions.add(sessionId);
    try {
      // Close admission before taking the in-flight snapshot. JS handlers
      // enter the set synchronously before their first await; future calls
      // observe endedSessions and cannot enter.
      const pending = Array.from(inFlight.get(sessionId) ?? []);
      await Promise.all(pending);
      // The durable lifecycle, when wired, is the single purge path: it
      // applies the seam's own fail-closed result (a failed deletion is
      // `pending`, never a confirmed deletion). Without a lifecycle the
      // store's own purge is used unchanged.
      const answer = requiresRecovery
        ? await lifecycle.purgeSession(sessionId)
        : await purge({ sessionId });
      if (answer?.ok === true) return Object.freeze({ ok: true, code: 'MCO_OMP_SESSION_PURGED' });
      disabled = true;
      revokeGate();
      return purgeDenied();
    } catch {
      disabled = true;
      revokeGate();
      return purgeDenied();
    }
    finally {
      leave();
    }
  }

  return Object.freeze({
    gateStatus,
    registerRestoreTool,
    handleToolResult,
    restoreOriginal,
    purgeSession,
    open,
    close,
    /** Whether the restore tool is registered and proven. */
    toolRegistered: () => toolRegistered,
    stats: () => core.stats(),
    /**
     * The MCO-V1 seam.
     *
     * `capturePrompt` records the intention of the current agent run; the
     * host delivers it once per run through `before_agent_start`. The
     * counters are content-free.
     */
    v1: Object.freeze({
      enabled: v1Controller.enabled,
      capturePrompt: (value) => v1Controller.capturePrompt(value),
      counters: v1Controller.counters,
    }),
  });
}

export const OMP_RESTORE_TOOL_NAME = RESTORE_TOOL;
