/**
 * TK-12: fail-closed production gate for the OMP extension.
 *
 * **The product gate is closed by construction.** There is no environment
 * variable, config key, caller-supplied `enabled: true`, or evidence object
 * which can open it. Only a capability minted by a *branded issuer* — and
 * bound to the live OMP process, session, runtime version and platform — can
 * open it.
 *
 * Why a separate module instead of extending `tk11-safe-mode.js`:
 *
 * - TK-11's `verifyOmpSafeModeEvidence()` verifies **content** (C5/C6/C8) of
 *   caller-supplied session/wire strings. It cannot prove where those strings
 *   came from.
 * - The laboratory fixture needs the content verifier. The product path must
 *   never accept the same caller-controlled input.
 *
 * The two paths therefore meet only at the adapter seam: the adapter requires
 * a gate which satisfies `isOmpReleaseGate()`. The laboratory fixture keeps
 * using the TK-11 content gate; the production factory uses this module.
 *
 * ## Release contract
 *
 * A capability opens the gate only when every field matches the live runtime:
 *
 * | Field        | Producer (in-process OMP)        | Consumer (adapter)          |
 * | ------------ | -------------------------------- | --------------------------- |
 * | `processId`  | `process.pid` of the OMP host    | same process                |
 * | `sessionId`  | `ctx.sessionManager.getSessionId()` | the current tool-result ctx |
 * | `ompVersion` | host-reported, pinned exact      | the pinned release version  |
 * | `platform`   | `process.platform`               | the host platform           |
 * | `arch`       | `process.arch`                   | the host architecture       |
 * | `nonce`      | minted per extension instance    | bound to this instance      |
 *
 * Any change to the OMP version, the process, the session, the platform or
 * the architecture revokes the gate. Missing, tampered or malformed evidence
 * is rejected; it is never reinterpreted as a pass.
 *
 * ## The two authorities
 *
 * A capability carries the **authority** which minted it. The two authorities
 * are technically different objects with different reach:
 *
 * - `release` — the external release process. Its issuer needs the external
 *   release approval (a signed attestation over the reviewed OMP build).
 *   **That trust basis does not exist in this repository**, so the release
 *   issuer refuses to issue and the production activation stays `BLOCKED`.
 * - `laboratory` — the explicitly isolated offline laboratory. Its issuer
 *   only issues inside a marked laboratory environment. A laboratory
 *   capability opens a laboratory gate; it never opens a release gate.
 *
 * The gate is created for exactly one authority. A capability of the other
 * authority is refused (`MCO_OMP_RELEASE_AUTHORITY_MISMATCH`), so a
 * laboratory run can never be mistaken for a release run.
 *
 * ## The version proof
 *
 * `process.versions.omp` is **absent** in OMP 18.20.2 (the host runs on Bun).
 * The running process therefore cannot prove its own version, and a gate
 * which *assumed* the pinned version would be a self-assertion. The release
 * authority demands a live version marker and refuses without one
 * (`MCO_OMP_RELEASE_RUNTIME_UNPROVEN`) — that refusal is the honest state of
 * the world while the binary trust basis is missing. The laboratory authority
 * records its own `laboratory-assertion` instead, and a live marker which
 * contradicts the pinned version revokes it in both cases.
 *
 * **What this module does NOT prove.** A capability minted in-process by the
 * extension itself still proves only that *this* OMP process and *this*
 * session reached the extension's admission checks. It does not attest that
 * the binary is the reviewed OMP build, and it cannot replace the independent
 * native C1-C11 acceptance for the pinned platform. Production activation
 * additionally requires the external release approval; until that exists this
 * gate's capability is issued only by the explicitly isolated laboratory
 * issuer below.
 */

import { randomBytes } from 'node:crypto';
import { realpathSync, statSync } from 'node:fs';
import path, { isAbsolute } from 'node:path';

import { defaultOriginalStoreDirectory } from '@mco/core';
import { QUALIFIED_OMP_VERSIONS } from './tk14-runtime-pin.js';

const RELEASE_POLICY_VERSION = 'mco-tk12-release-gate:v1';

/**
 * The exact OMP runtimes this gate accepts. Every entry is an explicitly
 * qualified build: no range, no `18.20.x` wildcard. A capability for any
 * other version is refused.
 *
 * The list is the **version column** of the runtime registry
 * (`./tk14-runtime-pin.js`), which names every qualified build by its
 * version **and** its SHA-256 digest. The gate checks the version; the
 * benchmark gates check the digest. Both read the same registry, so a
 * version can never be approved here and unknown there.
 */
export const APPROVED_OMP_VERSIONS = QUALIFIED_OMP_VERSIONS;

/** Whether an OMP version is explicitly approved. */
export function isApprovedOmpVersion(version) {
  return APPROVED_OMP_VERSIONS.includes(version);
}

/**
 * The default pinned OMP runtime. It remains 18.20.2; a separately
 * qualified runtime is accepted only when it is named explicitly.
 */
export const APPROVED_OMP_VERSION = '18.20.2';

/**
 * The platforms which may open the gate. Native evidence for Linux and
 * macOS is still `NOT_EXECUTED`, so those platforms are listed as
 * *reserved* but not approvable: an unknown platform is always refused.
 */
export const APPROVED_PLATFORMS = Object.freeze(['win32']);

/**
 * The authorities which may mint a capability. They are not interchangeable:
 * a gate accepts exactly one of them.
 */
export const TK12_RELEASE_AUTHORITY = Object.freeze({
  RELEASE: 'release',
  LABORATORY: 'laboratory',
});

/**
 * The marker which turns the offline laboratory on. It is an explicit,
 * greppable string, not a boolean: a host which does not set it has no
 * laboratory issuer at all.
 */
export const LABORATORY_ALLOW_MARKER = 'isolated-local-lab-only';

/** The environment variable which carries the laboratory marker. */
export const LABORATORY_ALLOW_VARIABLE = 'MCO_TK12_LAB_ALLOW';

/** The environment variable which carries the isolated laboratory home. */
export const LABORATORY_HOME_VARIABLE = 'PI_CODING_AGENT_DIR';

/** Stable, content-free failure codes. */
export const TK12_RELEASE_GATE_CODES = Object.freeze({
  UNVERIFIED: 'MCO_OMP_RELEASE_UNVERIFIED',
  POLICY_VERSION_MISMATCH: 'MCO_OMP_RELEASE_POLICY_MISMATCH',
  RUNTIME_VERSION_MISMATCH: 'MCO_OMP_RELEASE_RUNTIME_MISMATCH',
  RUNTIME_UNPROVEN: 'MCO_OMP_RELEASE_RUNTIME_UNPROVEN',
  PLATFORM_UNSUPPORTED: 'MCO_OMP_RELEASE_PLATFORM_UNSUPPORTED',
  PROCESS_MISMATCH: 'MCO_OMP_RELEASE_PROCESS_MISMATCH',
  SESSION_MISMATCH: 'MCO_OMP_RELEASE_SESSION_MISMATCH',
  CAPABILITY_INVALID: 'MCO_OMP_RELEASE_CAPABILITY_INVALID',
  CAPABILITY_REUSED: 'MCO_OMP_RELEASE_CAPABILITY_REUSED',
  INSTANCE_MISMATCH: 'MCO_OMP_RELEASE_INSTANCE_MISMATCH',
  AUTHORITY_MISMATCH: 'MCO_OMP_RELEASE_AUTHORITY_MISMATCH',
  REVOKED: 'MCO_OMP_RELEASE_REVOKED',
  APPROVAL_UNAVAILABLE: 'MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE',
  LAB_NOT_ISOLATED: 'MCO_OMP_LAB_NOT_ISOLATED',
  LAB_STORE_NOT_ISOLATED: 'MCO_OMP_LAB_STORE_NOT_ISOLATED',
  LAB_STORE_IS_PRODUCTIVE: 'MCO_OMP_LAB_STORE_IS_PRODUCTIVE',
  INIT_CLOSED: 'MCO_OMP_INIT_CLOSED',
  LAB_STORE_REQUIRED: 'MCO_OMP_LAB_STORE_REQUIRED',
  SESSION_ALREADY_INITIALIZED: 'MCO_OMP_SESSION_ALREADY_INITIALIZED',
});

/**
 * The live version proof of the running OMP process.
 *
 * `reported` is the version the host itself reports — `null` when the host
 * exposes none. `proven` is true only when the host reports **exactly** an
 * expected version. A process which reports nothing proves nothing: it is
 * never read as "the approved version".
 *
 * @param {string|string[]} [expectedOmpVersions] the exact expected version(s)
 * @returns {{ proven: boolean, reported: string|null }}
 */
export function ompRuntimeVersionProof(expectedOmpVersions = APPROVED_OMP_VERSION) {
  const expected = Array.isArray(expectedOmpVersions)
    ? expectedOmpVersions
    : [expectedOmpVersions];
  const live = liveOmpRuntimeIdentity();
  return Object.freeze({
    proven: live.ompVersion !== null && expected.includes(live.ompVersion),
    reported: live.ompVersion,
  });
}

const ISSUED_CAPABILITIES = new WeakSet();
const ISSUED_GATES = new WeakSet();
const ISSUED_ISSUERS = new WeakSet();
/**
 * The consumed nonces. A nonce is spent when a capability with it is
 * admitted: a capability is single-use, in this process and in every other
 * gate of this process.
 */
const CONSUMED_NONCES = new Set();

/**
 * The trust basis of the external release approval.
 *
 * It is `null`: the signed release attestation and the digest of the
 * reviewed OMP build do not exist in this repository. While it is `null` no
 * release approval can be verified, the release issuer refuses to issue and
 * the production activation stays `BLOCKED`. The release process supplies the
 * trust basis; it never gets a bypass around this constant.
 */
const RELEASE_TRUST_BASIS = null;

function status(pass, code) {
  return Object.freeze({ pass, code, error_class: null });
}

function ownData(object, key) {
  if (object === null || typeof object !== 'object') return undefined;
  const descriptor = Object.getOwnPropertyDescriptor(object, key);
  return descriptor && Object.hasOwn(descriptor, 'value') ? descriptor.value : undefined;
}

function validSessionId(value) {
  return typeof value === 'string'
    && value.length > 0
    && value.length <= 128
    && /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(value);
}

function validNonce(value) {
  return typeof value === 'string'
    && /^[0-9a-f]{32,64}$/.test(value);
}

function validAuthority(value) {
  return value === TK12_RELEASE_AUTHORITY.RELEASE
    || value === TK12_RELEASE_AUTHORITY.LABORATORY;
}

/**
 * The live runtime identity of the **current** OMP process. This is the
 * consumer side of the binding: it is derived from the running process, not
 * from evidence supplied by a caller.
 *
 * `process.versions.omp` is the host's own build marker. It is **absent** in
 * OMP 18.20.2 (the host runs on Bun) and in a plain Node process; that
 * absence is reported as `null` — never guessed from the harness version.
 */
export function liveOmpRuntimeIdentity() {
  return Object.freeze({
    processId: process.pid,
    platform: process.platform,
    arch: process.arch,
    ompVersion: ownData(process.versions, 'omp') ?? null,
  });
}

/**
 * Whether the process runs inside the explicitly isolated offline
 * laboratory.
 *
 * **The check is not configurable.** There is no `env`, `marker` or
 * variable-name parameter: a caller which could hand in its own
 * environment object could fabricate a laboratory without a laboratory.
 * The environment is read from `process.env` — the environment of the
 * **running** OMP process — and only through the two fixed variables
 * below.
 *
 * **The check verifies, it does not assume.** The marker alone proves
 * nothing: a process may set it and still point its home at the
 * productive user directories. The isolated home therefore has to be
 * an existing directory, and it must differ from the platform's
 * per-user originals directory. A home which does not exist yet is
 * created by the harness *before* the extension is installed, so the
 * check reads a real directory instead of a name.
 *
 * @returns {boolean} whether the running process is inside the laboratory
 */
export function laboratoryEnvironment() {
  const env = process.env;
  const allowed = env[LABORATORY_ALLOW_VARIABLE];
  const home = env[LABORATORY_HOME_VARIABLE];
  if (allowed !== LABORATORY_ALLOW_MARKER) return false;
  if (typeof home !== 'string' || home.length === 0) return false;
  if (!isAbsolute(home)) return false;
  // The isolated home must exist: an environment variable which merely
  // *names* a directory is not an isolation.
  try {
    if (!statSync(home).isDirectory()) return false;
  } catch {
    return false;
  }
  // The productive per-user store must not be reachable as the laboratory
  // home: that is the user data, not a laboratory.
  try {
    const userStore = defaultOriginalStoreDirectory();
    // The comparison is canonical: a junction or a symbolic link onto the
    // productive store is the productive store.
    if (sameDirectory(home, userStore)) return false;
  } catch {
    // The platform path could not be determined: the isolation stays
    // unproven, so the laboratory refuses.
    return false;
  }
  return true;
}

/**
 * The **canonical** form of a directory path.
 *
 * `path.resolve()` normalises `.` and `..`, but it does **not** resolve a
 * Windows junction or a symbolic link: two different spellings of one
 * directory stay different strings. A laboratory store which is reached
 * through a junction would therefore pass a purely textual comparison
 * against the productive store while really *being* the productive store.
 *
 * `realpathSync` resolves the link itself — but only for a path which
 * **exists**. The productive per-user store does not exist until the
 * first original is written, so a plain `realpathSync` would leave it
 * unresolvable and the comparison against it would silently fail.
 *
 * The canonical form therefore resolves the **deepest existing
 * ancestor** and appends the rest of the path. The links inside the
 * existing part are resolved; the not-yet-created part is appended
 * verbatim. Two spellings of one directory still produce one canonical
 * name, and a directory which does not exist yet still gets a stable
 * one.
 *
 * @param {unknown} directory the candidate directory
 * @returns {string|null} the canonical path, or `null` when it cannot be
 *   resolved at all
 */
export function canonicalDirectoryPath(directory) {
  if (typeof directory !== 'string' || directory.length === 0) return null;
  if (!isAbsolute(directory)) return null;
  const resolved = path.resolve(directory);
  try {
    return path.resolve(realpathSync.native(resolved));
  } catch {
    // The path itself does not exist: resolve the deepest existing
    // ancestor and append the remainder.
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
/**
 * Whether the platform's filesystem treats paths **case-insensitively**.
 *
 * Windows and macOS do by default; Linux does not. The comparison below
 * has to know, because a path comparison which is case-sensitive on
 * Windows is a comparison which can be made to lie.
 *
 * @param {string} [platform] the platform to decide for, default the live one
 * @returns {boolean}
 */
export function isCaseInsensitivePlatform(platform = process.platform) {
  return platform === 'win32' || platform === 'darwin';
}

/**
 * The **comparison key** of a canonical path.
 *
 * On a case-insensitive filesystem `C:\Users\X\AppData` and
 * `c:\users\x\appdata` are **one** directory with two spellings. A
 * case-sensitive comparison would call them different, and a store
 * isolation proof which calls them different is a proof which can be
 * defeated by changing the case of the declared path.
 *
 * The key is only used for the **comparison**; the canonical path itself
 * keeps its original spelling, so it stays a usable path.
 *
 * @param {string} canonical
 * @param {string} [platform]
 * @returns {string}
 */
function comparisonKey(canonical, platform = process.platform) {
  return isCaseInsensitivePlatform(platform) ? canonical.toLowerCase() : canonical;
}

/**
 * Whether two directory paths denote the **same** directory.
 *
 * The comparison is made on the canonical forms, so a junction or a
 * symbolic link cannot smuggle the productive store past the check. When
 * one of the two paths cannot be resolved the answer is `false`: an
 * unresolvable path is never a proven match.
 *
 * On a case-insensitive filesystem the comparison is case-folded. That
 * matters for a path which does **not exist yet**: its canonical form
 * keeps the caller's spelling of the not-yet-created tail, so
 * `...\originals\sub` and `...\ORIGINALS\SUB` would otherwise be two
 * different strings for one directory — and the productive store, which
 * does not exist until the first original is written, is exactly such a
 * path.
 *
 * @param {unknown} left the first path
 * @param {unknown} right the second path
 * @param {string} [platform] the platform to decide the folding for
 * @returns {boolean}
 */
export function sameDirectory(left, right, platform = process.platform) {
  const a = canonicalDirectoryPath(left);
  const b = canonicalDirectoryPath(right);
  if (a === null || b === null) return false;
  return comparisonKey(a, platform) === comparisonKey(b, platform);
}

/**
 * Validates an **isolated laboratory store** directory.
 *
 * A laboratory capability must never reach the productive per-user
 * store: the laboratory has to write into a directory of its own. The
 * validation is a comparison against the platform's per-user originals
 * directory — the very directory the production default would open —
 * and against the laboratory home, so a laboratory home can never
 * masquerade as the store.
 *
 * The comparison is made on the **canonical** paths. A Windows junction
 * or a symbolic link gives one directory two names; a purely textual
 * comparison would accept the junction while the store behind it is the
 * productive one. The canonical form resolves the link, so the junction
 * is refused like the direct path.
 *
 * The check is deliberately *path based* and not content based: it must
 * hold before the first byte is written. The canonical directory is
 * returned, because the caller has to open **that** directory — the
 * declared path and the opened store must not be two independent things.
 *
 * @param {unknown} directory the candidate store directory
 * @returns {{ ok: boolean, code?: string, directory?: string }}
 */
export function validateIsolatedLaboratoryStore(directory) {
  if (typeof directory !== 'string' || directory.length === 0) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED });
  }
  if (!isAbsolute(directory)) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED });
  }
  // The directory has to exist: an unresolvable path cannot be proven to
  // be isolated from anything.
  const canonical = canonicalDirectoryPath(directory);
  if (canonical === null) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED });
  }
  let userStore = null;
  try {
    userStore = defaultOriginalStoreDirectory();
  } catch {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED });
  }
  if (sameDirectory(canonical, userStore)) {
    // The productive standard store — directly or through a junction or a
    // symbolic link. A laboratory capability must never open it.
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.LAB_STORE_IS_PRODUCTIVE });
  }
  const home = process.env[LABORATORY_HOME_VARIABLE];
  if (typeof home === 'string' && home.length > 0 && isAbsolute(home)) {
    if (sameDirectory(canonical, home)) {
      // The laboratory home itself is not a store: it holds the agent's
      // own session files, not the originals.
      return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.LAB_STORE_NOT_ISOLATED });
    }
  }
  return Object.freeze({ ok: true, directory: canonical });
}

/**
 * Mints one capability for one extension instance.
 *
 * Only a branded issuer may call this: the function is module-private, and
 * the issuers below are the only paths to a capability. A structural copy of
 * a capability is not a capability.
 */
function mintCapability(authority, versionProof, options = {}) {
  const live = liveOmpRuntimeIdentity();
  const sessionId = options.sessionId;
  const nonce = options.nonce ?? randomBytes(16).toString('hex');
  const ompVersion = options.ompVersion ?? APPROVED_OMP_VERSION;
  const platform = options.platform ?? live.platform;
  const arch = options.arch ?? live.arch;
  const processId = options.processId ?? live.processId;
  if (!validSessionId(sessionId)) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID });
  }
  if (!validNonce(nonce)) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID });
  }
  if (typeof ompVersion !== 'string' || ompVersion.length === 0) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH });
  }
  if (typeof platform !== 'string' || typeof arch !== 'string'
      || typeof processId !== 'number' || !Number.isInteger(processId)) {
    return Object.freeze({ ok: false, code: TK12_RELEASE_GATE_CODES.PROCESS_MISMATCH });
  }
  const capability = Object.freeze({
    policyVersion: RELEASE_POLICY_VERSION,
    authority,
    versionProof,
    sessionId,
    nonce,
    ompVersion,
    platform,
    arch,
    processId,
  });
  ISSUED_CAPABILITIES.add(capability);
  return Object.freeze({ ok: true, capability });
}

/**
 * The **release** issuer. It needs the external release approval, whose
 * trust basis does not exist in this repository. Every mint attempt is
 * therefore refused with `MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE`, and the
 * production activation stays `BLOCKED`.
 *
 * The release process replaces the trust basis; it does not get a bypass.
 *
 * @param {object} [options]
 * @param {unknown} [options.approval] the external release approval
 */
export function createOmpReleaseIssuer({ approval = null } = {}) {
  const trusted = RELEASE_TRUST_BASIS !== null && approval !== null;
  const issuer = Object.freeze({
    authority: TK12_RELEASE_AUTHORITY.RELEASE,
    mint(options = {}) {
      if (!trusted) {
        return Object.freeze({
          ok: false, code: TK12_RELEASE_GATE_CODES.APPROVAL_UNAVAILABLE,
        });
      }
      return mintCapability(TK12_RELEASE_AUTHORITY.RELEASE, 'release-signature', options);
    },
  });
  ISSUED_ISSUERS.add(issuer);
  return issuer;
}

/**
 * The **laboratory** issuer. It only issues inside the explicitly isolated
 * offline laboratory: the marker and the isolated home must both be present
 * **in the running process's own environment**, and the check happens here —
 * inside the trust boundary — so a caller cannot bypass it.
 *
 * **The issuer takes no options.** There is no `env`, `marker` or
 * variable-name parameter: every such parameter would be a way to
 * fabricate a laboratory out of a plain object. The issuer reads
 * `process.env` and nothing else.
 *
 * A laboratory capability opens a laboratory gate and nothing else.
 */
export function createOmpLaboratoryIssuer() {
  const issuer = Object.freeze({
    authority: TK12_RELEASE_AUTHORITY.LABORATORY,
    mint(mintOptions = {}) {
      if (!laboratoryEnvironment()) {
        return Object.freeze({
          ok: false, code: TK12_RELEASE_GATE_CODES.LAB_NOT_ISOLATED,
        });
      }
      return mintCapability(
        TK12_RELEASE_AUTHORITY.LABORATORY, 'laboratory-assertion', mintOptions,
      );
    },
  });
  ISSUED_ISSUERS.add(issuer);
  return issuer;
}

/** Whether a value is an issuer minted by this module. */
export function isOmpReleaseIssuer(value) {
  return value !== null && typeof value === 'object' && ISSUED_ISSUERS.has(value);
}

/** Whether a value is a capability minted by this module. */
export function isOmpReleaseGateCapability(value) {
  return value !== null && typeof value === 'object' && ISSUED_CAPABILITIES.has(value);
}

/**
 * Creates the product gate. It starts closed and can only be opened by a
 * capability of the gate's own authority which matches the live runtime and
 * the expected session.
 *
 * @param {object} [options]
 * @param {string} [options.expectedOmpVersion] the pinned OMP version
 * @param {string} [options.expectedSessionId] the session the gate serves
 * @param {'release'|'laboratory'} [options.authority] the accepted authority
 */
export function createOmpReleaseGate({
  expectedOmpVersion = APPROVED_OMP_VERSIONS,
  expectedSessionId = null,
  authority = TK12_RELEASE_AUTHORITY.RELEASE,
} = {}) {
  const expectedVersions = Array.isArray(expectedOmpVersion)
    ? expectedOmpVersion
    : [expectedOmpVersion];
  if (expectedVersions.length === 0
      || expectedVersions.some((version) => typeof version !== 'string' || version.length === 0)) {
    throw new TypeError('the release gate requires an expected OMP version');
  }
  if (!validAuthority(authority)) {
    throw new TypeError('the release gate requires a known authority');
  }
  let state = status(false, TK12_RELEASE_GATE_CODES.UNVERIFIED);
  let boundSessionId = expectedSessionId;
  /**
   * The instance nonce of this gate. It is adopted from the first admitted
   * capability: a later capability with a different nonce belongs to a
   * different extension instance and is refused.
   */
  let instanceNonce = null;
  /** A revoked gate never opens again — not by a second `admit()`. */
  let revoked = false;

  function revoke(code = TK12_RELEASE_GATE_CODES.REVOKED) {
    revoked = true;
    state = status(false, code);
    return state;
  }

  /**
   * The live version proof.
   *
   * **A contradicting live marker refuses, for every authority.** When the
   * host reports a version at all, that version is the truth about the
   * running process: a marker of `18.99.1` under a pinned `18.20.2` means
   * the process is *not* the reviewed runtime. The laboratory assertion is
   * a record of the laboratory's own claim — it can never overrule a live
   * contradiction.
   *
   * Only a **missing** marker (the host reports no version at all) leaves
   * the laboratory its recorded assertion: the release authority refuses
   * such an unproven process.
   *
   * @returns {{ holds: boolean, code?: string }}
   */
  function versionProofHolds(capability) {
    const proof = ompRuntimeVersionProof(expectedVersions);
    if (proof.proven) return { holds: true };
    if (proof.reported !== null) {
      // The host reports a version and it is not the pinned one. This is a
      // mismatch, not an absence of proof.
      return { holds: false, code: TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH };
    }
    if (authority === TK12_RELEASE_AUTHORITY.RELEASE) {
      return { holds: false, code: TK12_RELEASE_GATE_CODES.RUNTIME_UNPROVEN };
    }
    // No live marker at all: the isolated laboratory keeps its own
    // documented assertion.
    if (ownData(capability, 'versionProof') !== 'laboratory-assertion') {
      return { holds: false, code: TK12_RELEASE_GATE_CODES.RUNTIME_UNPROVEN };
    }
    return { holds: true };
  }

  const gate = Object.freeze({
    status: () => state,

    /** The authority this gate accepts. */
    get authority() {
      return authority;
    },

    /**
     * Opens the gate for one session. The capability must match the live
     * process, platform, architecture and OMP version exactly, must carry
     * this gate's authority, and must be unused.
     *
     * A second, incompatible capability never silently replaces the first:
     * it revokes the gate. A revoked gate stays revoked.
     */
    admit(capability, sessionId = boundSessionId) {
      if (revoked) return state;
      if (!isOmpReleaseGateCapability(capability)) {
        return revoke(TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
      }
      if (ownData(capability, 'policyVersion') !== RELEASE_POLICY_VERSION) {
        return revoke(TK12_RELEASE_GATE_CODES.POLICY_VERSION_MISMATCH);
      }
      if (ownData(capability, 'authority') !== authority) {
        return revoke(TK12_RELEASE_GATE_CODES.AUTHORITY_MISMATCH);
      }
      const capabilityVersion = ownData(capability, 'ompVersion');
      // The capability's version must be one of the explicitly qualified
      // versions. The live process must additionally *report* one of them
      // when the host exposes a marker: a capability minted for a different
      // binary must not open the gate in the current process.
      if (!expectedVersions.includes(capabilityVersion)) {
        return revoke(TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
      }
      const proof = versionProofHolds(capability);
      if (proof.holds !== true) {
        return revoke(proof.code ?? TK12_RELEASE_GATE_CODES.RUNTIME_UNPROVEN);
      }
      if (!APPROVED_PLATFORMS.includes(ownData(capability, 'platform'))) {
        return revoke(TK12_RELEASE_GATE_CODES.PLATFORM_UNSUPPORTED);
      }
      const live = liveOmpRuntimeIdentity();
      if (ownData(capability, 'processId') !== live.processId
          || ownData(capability, 'platform') !== live.platform
          || ownData(capability, 'arch') !== live.arch) {
        return revoke(TK12_RELEASE_GATE_CODES.PROCESS_MISMATCH);
      }
      const capabilitySession = ownData(capability, 'sessionId');
      if (!validSessionId(capabilitySession)) {
        return revoke(TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
      }
      if (sessionId !== null && !validSessionId(sessionId)) {
        return revoke(TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
      }
      if (sessionId !== null && capabilitySession !== sessionId) {
        return revoke(TK12_RELEASE_GATE_CODES.SESSION_MISMATCH);
      }
      if (boundSessionId !== null && boundSessionId !== capabilitySession) {
        return revoke(TK12_RELEASE_GATE_CODES.SESSION_MISMATCH);
      }
      const nonce = ownData(capability, 'nonce');
      if (!validNonce(nonce)) {
        return revoke(TK12_RELEASE_GATE_CODES.CAPABILITY_INVALID);
      }
      // A capability is single-use: its nonce is spent the moment it opens
      // a gate, in this process and in every other gate of this process.
      if (CONSUMED_NONCES.has(nonce)) {
        return revoke(TK12_RELEASE_GATE_CODES.CAPABILITY_REUSED);
      }
      // Instance binding: the first admitted capability defines this gate's
      // instance. A capability of another instance does not fit.
      if (instanceNonce !== null && instanceNonce !== nonce) {
        return revoke(TK12_RELEASE_GATE_CODES.INSTANCE_MISMATCH);
      }
      instanceNonce = nonce;
      CONSUMED_NONCES.add(nonce);
      boundSessionId = capabilitySession;
      state = status(true, 'MCO_OMP_RELEASE_GATE_OPEN');
      return state;
    },

    /**
     * The per-event admission check. It re-validates the live runtime and
     * the current session on **every** tool result: a changed version, a
     * changed session or a revoked gate closes the mutation path before the
     * store is touched.
     */
    check(sessionId) {
      if (!state.pass) return state;
      const live = liveOmpRuntimeIdentity();
      const proof = ompRuntimeVersionProof(expectedVersions);
      if (proof.reported !== null && !proof.proven) {
        return revoke(TK12_RELEASE_GATE_CODES.RUNTIME_VERSION_MISMATCH);
      }
      if (!proof.proven && authority === TK12_RELEASE_AUTHORITY.RELEASE) {
        // The running process cannot prove its version any more.
        return revoke(TK12_RELEASE_GATE_CODES.RUNTIME_UNPROVEN);
      }
      if (!APPROVED_PLATFORMS.includes(live.platform)) {
        return revoke(TK12_RELEASE_GATE_CODES.PLATFORM_UNSUPPORTED);
      }
      if (!validSessionId(sessionId) || sessionId !== boundSessionId) {
        return revoke(TK12_RELEASE_GATE_CODES.SESSION_MISMATCH);
      }
      return state;
    },

    revoke,
  });
  ISSUED_GATES.add(gate);
  return gate;
}

/** Whether a value is a gate minted by this module. */
export function isOmpReleaseGate(value) {
  return value !== null && typeof value === 'object' && ISSUED_GATES.has(value);
}

export const TK12_RELEASE_POLICY_VERSION = RELEASE_POLICY_VERSION;
