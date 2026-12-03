/**
 * TK-14/R35 — the **LOCAL_BETA authority**.
 *
 * ## Why a separate authority and not a third branch of TK-12
 *
 * R34 proved, by measurement, that a non-laboratory activation cannot be
 * threaded through the frozen TK-12 factory: `tk12-omp-extension.js`,
 * `tk12-reference-adapter.js` and `tk14-mco-v1.js` are bound by the frozen
 * R30/R31/A5 implementation digests, and `A5_REFERENCE` sits *inside* the
 * plan it hashes. A single appended newline makes
 * `scripts/tk14-r31-a5-protocol.mjs` throw `MCO_R31_A5_REFERENCE_DRIFT` at
 * import time, which is exactly what "the historical artefacts stay
 * unchanged" forbids.
 *
 * So the beta does **not** widen TK-12. It is a sibling authority with its own
 * gate, its own store and its own admission rule. The frozen factory is not
 * imported, not patched and not re-implemented; the beta reuses the *modules*
 * the frozen path also uses (the V1 controller, the core, the selection
 * façade, the safe-patch producer) without touching a byte of them.
 *
 * ## What makes this authority different from the laboratory
 *
 * | | laboratory (R33) | local beta (R35) |
 * |---|---|---|
 * | marker | `MCO_TK12_LAB_ALLOW` required | **none** |
 * | home | isolated `PI_CODING_AGENT_DIR` required | **none** |
 * | store | isolated laboratory store | **own beta root**, never the productive one |
 * | default | off | **off** |
 *
 * The beta is not "the laboratory without the marker". It is a *narrower*
 * path: the laboratory may open a TK-12 gate; the beta opens a beta gate and
 * nothing else, and a beta gate is refused by every TK-12 gate and vice
 * versa. The two brands live in different module-private `WeakSet`s.
 *
 * ## The one invariant the beta must not break
 *
 * `RELEASE_TRUST_BASIS` stays `null` and the productive per-user store
 * (`AppData/Local/mco/originals`) is **never** written. The beta root is
 * validated against the productive store on the **canonical** path before the
 * first byte is written, so a junction, a symbolic link or a differently
 * spelled path cannot smuggle the productive store in.
 *
 * @module @mco/adapter-omp/tk12-local-beta-authority
 */

import { mkdirSync, realpathSync, statSync } from 'node:fs';
import path, { isAbsolute } from 'node:path';

import { defaultOriginalStoreDirectory } from '@mco/core';

/**
 * The authority string of the local beta. It is **not** a TK-12 authority: a
 * TK-12 approval carrying it is refused as `MCO_OMP_RELEASE_APPROVAL_INVALID`,
 * and a beta gate refuses every TK-12 capability.
 */
export const LOCAL_BETA_AUTHORITY = 'local-beta';

/** The policy a beta approval is bound to. */
export const LOCAL_BETA_APPROVAL_POLICY = 'mco-r35-local-beta';

/**
 * The default directory name of the beta root, under the same per-user parent
 * as the productive store. It is deliberately **not** `originals`: a beta
 * store and the productive store must not be confusable by path alone.
 */
export const LOCAL_BETA_STORE_SUFFIX = Object.freeze(['mco', 'local-beta', 'originals']);

/** Stable, content-free failure codes of the beta authority. */
export const LOCAL_BETA_CODES = Object.freeze({
  DISABLED: 'MCO_LOCAL_BETA_DISABLED',
  APPROVAL_INVALID: 'MCO_LOCAL_BETA_APPROVAL_INVALID',
  STORE_REQUIRED: 'MCO_LOCAL_BETA_STORE_REQUIRED',
  STORE_NOT_ISOLATED: 'MCO_LOCAL_BETA_STORE_NOT_ISOLATED',
  STORE_IS_PRODUCTIVE: 'MCO_LOCAL_BETA_STORE_IS_PRODUCTIVE',
  STORE_UNDER_PRODUCTIVE: 'MCO_LOCAL_BETA_STORE_UNDER_PRODUCTIVE',
  STORE_RELEASED: 'MCO_LOCAL_BETA_STORE_RELEASED',
  CAPABILITY_INVALID: 'MCO_LOCAL_BETA_CAPABILITY_INVALID',
  CAPABILITY_REUSED: 'MCO_LOCAL_BETA_CAPABILITY_REUSED',
  SESSION_MISMATCH: 'MCO_LOCAL_BETA_SESSION_MISMATCH',
  RUNTIME_MISMATCH: 'MCO_LOCAL_BETA_RUNTIME_MISMATCH',
  PLATFORM_UNSUPPORTED: 'MCO_LOCAL_BETA_PLATFORM_UNSUPPORTED',
  PROCESS_MISMATCH: 'MCO_LOCAL_BETA_PROCESS_MISMATCH',
  REVOKED: 'MCO_LOCAL_BETA_REVOKED',
  RELEASE_TRUST_BASIS_PRESENT: 'MCO_LOCAL_BETA_TRUST_BASIS_MUST_STAY_NULL',
});

/**
 * The capabilities and gates **this module** minted. A structural look-alike
 * is not a beta capability, exactly as in `tk12-release-gate.js`.
 */
const ISSUED_BETA_CAPABILITIES = new WeakSet();
const ISSUED_BETA_GATES = new WeakSet();
/** The nonces already spent. A beta capability is single-use. */
const CONSUMED_BETA_NONCES = new Set();

let nonceCounter = 0;

/**
 * The canonical form of a path, resolving the deepest existing ancestor.
 *
 * This mirrors `tk12-release-gate.canonicalDirectoryPath`, and it is
 * deliberately duplicated instead of imported: the release gate is *not* part
 * of any frozen digest today, but importing it from a new module would tie the
 * beta's fate to a file whose only job is the release gate. The algorithm is
 * eight lines; the coupling is not worth it.
 *
 * @param {unknown} directory
 * @returns {string|null}
 */
export function canonicalBetaPath(directory) {
  if (typeof directory !== 'string' || directory.length === 0) return null;
  if (!isAbsolute(directory)) return null;
  const resolved = path.resolve(directory);
  try {
    return path.resolve(realpathSync.native(resolved));
  } catch {
    const tail = [];
    let current = resolved;
    for (;;) {
      const parent = path.dirname(current);
      if (parent === current) return null;
      tail.unshift(path.basename(current));
      current = parent;
      try {
        const real = path.resolve(realpathSync.native(current));
        return path.resolve(real, ...tail);
      } catch {
        // The ancestor does not exist either: go one level up.
      }
    }
  }
}

/** Whether the platform folds case in path comparisons. */
function foldsCase(platform = process.platform) {
  return platform === 'win32' || platform === 'darwin';
}

function comparisonKey(canonical, platform = process.platform) {
  return foldsCase(platform) ? canonical.toLowerCase() : canonical;
}

/**
 * Whether two paths denote the same directory, canonically.
 *
 * @param {unknown} left
 * @param {unknown} right
 * @param {string} [platform]
 * @returns {boolean}
 */
export function sameBetaDirectory(left, right, platform = process.platform) {
  const a = canonicalBetaPath(left);
  const b = canonicalBetaPath(right);
  if (a === null || b === null) return false;
  return comparisonKey(a, platform) === comparisonKey(b, platform);
}

/**
 * The **default beta root** of a platform: the per-user parent of the
 * productive store, with `local-beta/originals` instead of `originals`.
 *
 * Deriving it from the productive directory is deliberate. The two roots then
 * live under one parent, so "the beta store is elsewhere" is a single fact a
 * reader can check, and a platform rule (XDG, `Library/Application Support`,
 * `LOCALAPPDATA`) never has to be repeated here.
 *
 * @param {object} [options]
 * @param {string} [options.platform]
 * @param {Record<string, string|undefined>} [options.env]
 * @param {string|null} [options.home]
 * @returns {string}
 */
export function defaultLocalBetaStoreDirectory({
  platform = process.platform,
  env = process.env,
  home = null,
} = {}) {
  const productive = defaultOriginalStoreDirectory({ platform, env, home });
  // The productive path ends in `mco/originals` on every platform. Splicing
  // its last two segments keeps one rule for all three layouts.
  const flavour = platform === 'win32' ? path.win32 : path.posix;
  const parent = flavour.dirname(productive);
  const grandparent = flavour.dirname(parent);
  return flavour.join(grandparent, ...LOCAL_BETA_STORE_SUFFIX);
}

/**
 * Validates the beta store directory.
 *
 * Three refusals, and each is a different fact:
 *
 * 1. the path is not absolute, or cannot be resolved at all;
 * 2. the path **is** the productive store (directly, by another spelling, or
 *    through a junction / symbolic link);
 * 3. the path is **inside** the productive store, which would put beta
 *    originals into the productive tree and make a later `rm -r` of the beta
 *    root a partial deletion of user data.
 *
 * The returned `directory` is the **canonical** form, and the caller must open
 * *that* directory: the declared path and the opened store must not be two
 * independent things.
 *
 * @param {unknown} directory
 * @returns {{ ok: boolean, code?: string, directory?: string }}
 */
export function validateLocalBetaStore(directory) {
  if (typeof directory !== 'string' || directory.length === 0) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_REQUIRED });
  }
  if (!isAbsolute(directory)) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_NOT_ISOLATED });
  }
  const canonical = canonicalBetaPath(directory);
  if (canonical === null) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_NOT_ISOLATED });
  }
  let productive = null;
  let productiveCanonical = null;
  try {
    productive = defaultOriginalStoreDirectory();
    productiveCanonical = canonicalBetaPath(productive);
  } catch {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_NOT_ISOLATED });
  }
  if (productiveCanonical === null) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_NOT_ISOLATED });
  }
  if (comparisonKey(canonical) === comparisonKey(productiveCanonical)) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_IS_PRODUCTIVE });
  }
  // Containment, on the canonical forms, with the platform's own separator.
  // `C:\…\originals2` must not count as "inside `C:\…\originals`": the
  // comparison appends the separator instead of testing a bare prefix.
  const boundary = comparisonKey(productiveCanonical.endsWith(path.sep)
    ? productiveCanonical
    : productiveCanonical + path.sep);
  if (comparisonKey(canonical).startsWith(boundary)) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_UNDER_PRODUCTIVE });
  }
  return Object.freeze({ ok: true, directory: canonical });
}

/**
 * Whether a directory exists and is a directory.
 *
 * @param {string} directory
 * @returns {boolean}
 */
export function betaDirectoryExists(directory) {
  try {
    return statSync(directory).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Prepares the beta store root: validates it, creates it when it is absent, and
 * validates the **created** form again.
 *
 * The second validation is not ceremonial. Creating a directory can change
 * what a path resolves to (a parent may be a junction that only now becomes
 * traversable), so the guarantee "this is not the productive store" has to
 * hold for the directory that exists, not for the name that was proposed.
 *
 * @param {string} directory
 * @param {object} [options]
 * @param {(directory: string) => void} [options.create]
 * @returns {{ ok: boolean, code?: string, directory?: string }}
 */
export function prepareLocalBetaStore(directory, { create = createBetaDirectory } = {}) {
  const first = validateLocalBetaStore(directory);
  if (first.ok !== true) return first;
  if (!betaDirectoryExists(first.directory)) {
    try {
      create(first.directory);
    } catch {
      return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_NOT_ISOLATED });
    }
  }
  if (!betaDirectoryExists(first.directory)) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.STORE_NOT_ISOLATED });
  }
  return validateLocalBetaStore(first.directory);
}

function createBetaDirectory(directory) {
  mkdirSync(directory, { recursive: true, mode: 0o700 });
}

function validSessionId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 128
    && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

function validNonce(value) {
  return typeof value === 'string' && /^[0-9a-f]{32,64}$/.test(value);
}

/**
 * Forgets every spent nonce and the counter. Test-only.
 *
 * The spent set exists so a capability cannot be admitted twice **in one
 * process**, which is the whole point of a nonce. A test which mints many
 * capabilities would grow it without bound, so a test may drop the set between
 * cases; production code never calls this.
 */
export function resetLocalBetaNonces() {
  CONSUMED_BETA_NONCES.clear();
  nonceCounter = 0;
}

/**
 * Mints one beta capability for one session and one store directory.
 *
 * The capability is bound to:
 *
 * - the **session**, so a beta in another session cannot use it;
 * - the **store directory** (canonical), so a capability cannot be replayed
 *   against a different store;
 * - the **live process** (pid, platform, arch), so it cannot be replayed in
 *   another process;
 * - a **single-use nonce**, so it cannot be admitted twice.
 *
 * It carries **no** OMP version assertion: the authority makes no claim about
 * the reviewed build. That claim belongs to the release gate, whose trust
 * basis is `null`. A beta capability says exactly one thing: *this process
 * opened this beta store for this session*.
 *
 * @param {object} options
 * @param {string} options.sessionId
 * @param {string} options.storeDirectory the **validated canonical** directory
 * @returns {{ ok: boolean, capability?: object, code?: string }}
 */
export function mintLocalBetaCapability({ sessionId, storeDirectory } = {}) {
  if (!validSessionId(sessionId)) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.CAPABILITY_INVALID });
  }
  const canonical = canonicalBetaPath(storeDirectory);
  if (canonical === null) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.CAPABILITY_INVALID });
  }
  nonceCounter += 1;
  const nonce = [
    process.pid.toString(16).padStart(8, '0'),
    Date.now().toString(16).padStart(12, '0'),
    nonceCounter.toString(16).padStart(4, '0'),
    randomSuffix(),
  ].join('').slice(0, 64);
  if (!validNonce(nonce)) {
    return Object.freeze({ ok: false, code: LOCAL_BETA_CODES.CAPABILITY_INVALID });
  }
  const capability = Object.freeze({
    policy: LOCAL_BETA_APPROVAL_POLICY,
    authority: LOCAL_BETA_AUTHORITY,
    sessionId,
    storeDirectory: canonical,
    nonce,
    processId: process.pid,
    platform: process.platform,
    arch: process.arch,
  });
  ISSUED_BETA_CAPABILITIES.add(capability);
  return Object.freeze({ ok: true, capability });
}

function randomSuffix() {
  let text = '';
  for (let index = 0; index < 4; index += 1) {
    text += Math.floor(Math.random() * 0x10000).toString(16).padStart(4, '0');
  }
  return text;
}

/** Whether a value is a beta capability minted by this module. */
export function isLocalBetaCapability(value) {
  return value !== null && typeof value === 'object' && ISSUED_BETA_CAPABILITIES.has(value);
}

/** Whether a value is a beta gate minted by this module. */
export function isLocalBetaGate(value) {
  return value !== null && typeof value === 'object' && ISSUED_BETA_GATES.has(value);
}

/**
 * The beta approval the entry point hands to the beta installer.
 *
 * The shape mirrors the TK-12 approval — `policy`, `authority`, `mint` — so a
 * reader recognises it, and it is **refused** by `installOmpExtension`
 * (`MCO_OMP_RELEASE_APPROVAL_INVALID`), because `local-beta` is not a TK-12
 * authority. That refusal is the proof that the beta cannot reach the frozen
 * factory.
 *
 * @param {object} options
 * @param {string} options.storeDirectory the validated canonical directory
 * @returns {object}
 */
export function createLocalBetaApproval({ storeDirectory } = {}) {
  const canonical = canonicalBetaPath(storeDirectory);
  return Object.freeze({
    policy: LOCAL_BETA_APPROVAL_POLICY,
    authority: LOCAL_BETA_AUTHORITY,
    storeDirectory: canonical,
    mint(sessionId) {
      return mintLocalBetaCapability({ sessionId, storeDirectory: canonical });
    },
  });
}

/**
 * Creates a **beta gate**: the per-session admission check of the beta path.
 *
 * It has the same three answers the adapter path needs — `status()`,
 * `admit()`, `check()` — and no `transform()`: the safe patch is a separate,
 * narrower mechanism (TK-11), exactly as on the product path.
 *
 * @param {object} [options]
 * @param {string} [options.storeDirectory] the validated canonical directory
 * @returns {object}
 */
export function createLocalBetaGate({ storeDirectory } = {}) {
  const canonical = canonicalBetaPath(storeDirectory);
  let state = Object.freeze({ pass: false, code: LOCAL_BETA_CODES.APPROVAL_INVALID });
  let boundSessionId = null;
  let instanceNonce = null;
  let revoked = false;

  function revoke(code = LOCAL_BETA_CODES.REVOKED) {
    revoked = true;
    state = Object.freeze({ pass: false, code });
    return state;
  }

  const gate = Object.freeze({
    authority: LOCAL_BETA_AUTHORITY,
    status: () => state,
    /**
     * Opens the gate for one session and one store.
     *
     * A beta capability is accepted only when it was minted **here**, for
     * **this** store, **this** session and **this** process, and when its
     * nonce was never spent.
     */
    admit(capability, sessionId = boundSessionId) {
      if (revoked) return state;
      if (!isLocalBetaCapability(capability)) {
        return revoke(LOCAL_BETA_CODES.CAPABILITY_INVALID);
      }
      if (capability.authority !== LOCAL_BETA_AUTHORITY
          || capability.policy !== LOCAL_BETA_APPROVAL_POLICY) {
        return revoke(LOCAL_BETA_CODES.APPROVAL_INVALID);
      }
      if (canonical === null
          || comparisonKey(capability.storeDirectory) !== comparisonKey(canonical)) {
        return revoke(LOCAL_BETA_CODES.STORE_NOT_ISOLATED);
      }
      if (capability.platform !== process.platform || capability.arch !== process.arch
          || capability.processId !== process.pid) {
        return revoke(LOCAL_BETA_CODES.PROCESS_MISMATCH);
      }
      if (!validSessionId(capability.sessionId)) {
        return revoke(LOCAL_BETA_CODES.CAPABILITY_INVALID);
      }
      if (sessionId !== null && capability.sessionId !== sessionId) {
        return revoke(LOCAL_BETA_CODES.SESSION_MISMATCH);
      }
      if (boundSessionId !== null && boundSessionId !== capability.sessionId) {
        return revoke(LOCAL_BETA_CODES.SESSION_MISMATCH);
      }
      const nonce = capability.nonce;
      if (!validNonce(nonce)) {
        return revoke(LOCAL_BETA_CODES.CAPABILITY_INVALID);
      }
      if (CONSUMED_BETA_NONCES.has(nonce)) {
        return revoke(LOCAL_BETA_CODES.CAPABILITY_REUSED);
      }
      if (instanceNonce !== null && instanceNonce !== nonce) {
        return revoke(LOCAL_BETA_CODES.CAPABILITY_INVALID);
      }
      instanceNonce = nonce;
      CONSUMED_BETA_NONCES.add(nonce);
      boundSessionId = capability.sessionId;
      state = Object.freeze({ pass: true, code: 'MCO_LOCAL_BETA_GATE_OPEN' });
      return state;
    },
    /**
     * The per-event check.
     *
     * Re-validates the session on **every** tool result: a result from another
     * session revokes the gate before the store is touched. The process
     * identity cannot change within one process, so it is not re-read here —
     * and a check which compared a value with itself would be no check at all.
     */
    check(sessionId) {
      if (!state.pass) return state;
      if (!validSessionId(sessionId) || sessionId !== boundSessionId) {
        return revoke(LOCAL_BETA_CODES.SESSION_MISMATCH);
      }
      return state;
    },
    revoke,
  });
  ISSUED_BETA_GATES.add(gate);
  return gate;
}
