/**
 * TK-14 / R17 — the **pinned OMP runtimes** and the **update guard**.
 *
 * ## Why a runtime is pinned by digest
 *
 * A benchmark measures against one **binary**, not against a version
 * number. OMP replaces its own executable in the background as soon as a
 * newer version is published: the update writes a new `omp.exe`, rotates
 * the previous file into a `.bak` and leaves a new version behind. The
 * installed version is therefore a *moving target* — the host which
 * produced the evidence of yesterday is not necessarily the host which
 * runs today. A run which silently measured a different binary than the
 * one the release was qualified against is not comparable, and it is not
 * even obvious that it happened.
 *
 * This module is therefore the single place which names a qualified
 * runtime by **version and SHA-256 digest**. A binary is accepted only
 * when both facts match the **same** entry of the list.
 *
 * **Nothing here is a range.** Every entry is one measured build. A
 * version which is not listed is refused, and a binary whose digest does
 * not match its version is refused as well. Builds which were observed
 * but never qualified live in {@link OBSERVED_OMP_RUNTIMES} and are
 * never accepted by any lookup.
 *
 * ## Why the update is disabled
 *
 * OMP documents two configuration keys which control its own update
 * (`omp config list`):
 *
 * - `update.auto` — "Install omp updates in the background on startup;
 *   the next launch runs the new version";
 * - `startup.checkUpdate` — "Check for omp updates on startup".
 *
 * Both are switched off in the **isolated agent home** of a measurement
 * (see {@link OMP_UPDATE_SUPPRESSION_YAML}), so a run neither asks the
 * update service for a newer version nor lets the host replace its own
 * binary. No undocumented switch is invented: the keys and their effect
 * are OMP's own, and the global configuration of the machine is never
 * read by an isolated run and never written by MCO.
 *
 * @module @mco/adapter-omp/tk14-runtime-pin
 */

/**
 * The **qualified runtimes**. Every entry is one measured build: the
 * version the binary reports and the SHA-256 digest of its bytes.
 *
 * - `18.20.2` — the first laboratory runtime; its digest was measured
 *   from the update backup which the automatic update of the 18.21.0
 *   release left behind.
 * - `18.20.3` — the runtime of the R15 measurement; the digest is the
 *   pin of the R15 release.
 * - `18.22.0` — the runtime qualified by TK-14/R17 on Windows; its
 *   digest is confirmed twice, by the measurement itself and by the
 *   update log of OMP ("Patched and verified sha256:3987213b…").
 */
export const QUALIFIED_OMP_RUNTIMES = Object.freeze([
  Object.freeze({
    version: '18.20.2',
    sha256: '6dbb8ac30106f163fcb61d818e6756799a816cb58d63fc3e11a0d7af56abfb90',
    label: 'omp/18.20.2',
  }),
  Object.freeze({
    version: '18.20.3',
    sha256: '753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19',
    label: 'omp/18.20.3',
  }),
  Object.freeze({
    version: '18.22.0',
    sha256: '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7',
    label: 'omp/18.22.0',
  }),
]);

/**
 * The **observed but not qualified** builds. They are listed so that the
 * refusal of a build is a documented fact and not an accident: no
 * lookup in this module ever returns one of them.
 */
export const OBSERVED_OMP_RUNTIMES = Object.freeze([
  Object.freeze({
    version: '18.21.0',
    sha256: '2880d63e3d23156516b0200fd96a48fac9423cbd9959449efec79279a67ec314',
    label: 'omp/18.21.0',
    reason: 'the release of the R15 measurement was taken against 18.20.3; 18.21.0 was never qualified',
  }),
]);

/**
 * The **versions** of the qualified runtimes, in the order of the
 * registry. The list is exact: no range, no wildcard, no prefix.
 */
export const QUALIFIED_OMP_VERSIONS = Object.freeze(
  QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.version),
);

/**
 * The **runtime of the current benchmark**. It is the newest qualified
 * build; the versioned local copy of it is the runtime a measurement
 * runs against.
 */
export const BENCHMARK_OMP_VERSION = '18.22.0';

/**
 * The **configuration** which keeps OMP from replacing its own binary
 * during a measurement. It is written into the isolated agent home of
 * the run and uses OMP's own documented keys.
 */
export const OMP_UPDATE_SUPPRESSION_YAML = Object.freeze(
  'update:\n  auto: false\nstartup:\n  checkUpdate: false\n',
);

/** Stable, content-free failure codes of the runtime pin. */
export const RUNTIME_PIN_CODES = Object.freeze({
  VERSION_UNKNOWN: 'MCO_RUNTIME_VERSION_UNKNOWN',
  VERSION_NOT_QUALIFIED: 'MCO_RUNTIME_VERSION_NOT_QUALIFIED',
  DIGEST_NOT_QUALIFIED: 'MCO_RUNTIME_DIGEST_NOT_QUALIFIED',
});

/**
 * The qualified entry of a **version**.
 *
 * @param {string} version the version the binary reports
 * @returns {object|null} the entry, or `null` when the version is not
 *   qualified
 */
export function qualifiedRuntimeForVersion(version) {
  if (typeof version !== 'string') return null;
  return QUALIFIED_OMP_RUNTIMES.find((runtime) => runtime.version === version) ?? null;
}

/**
 * The qualified entry of a **digest**.
 *
 * @param {string} sha256 the digest of the binary
 * @returns {object|null} the entry, or `null` when the digest is not
 *   qualified
 */
export function qualifiedRuntimeForDigest(sha256) {
  if (typeof sha256 !== 'string') return null;
  const normalized = sha256.trim().toLowerCase();
  return QUALIFIED_OMP_RUNTIMES.find((runtime) => runtime.sha256 === normalized) ?? null;
}

/**
 * The qualified entry of a **binary**, identified by its version and its
 * digest.
 *
 * Both facts have to match the **same** entry. A version which is
 * qualified but whose digest belongs to another build is refused — that
 * is exactly the case of a binary which was replaced under a familiar
 * version number.
 *
 * @param {object} identity
 * @param {string|null} identity.version the version the binary reports
 * @param {string|null} identity.sha256 the digest of the binary
 * @returns {{ runtime: object|null, code: string|null }}
 */
export function qualifiedRuntimeFor({ version = null, sha256 = null } = {}) {
  if (typeof version !== 'string' || version.length === 0) {
    return { runtime: null, code: RUNTIME_PIN_CODES.VERSION_UNKNOWN };
  }
  const byVersion = qualifiedRuntimeForVersion(version);
  if (byVersion === null) {
    return { runtime: null, code: RUNTIME_PIN_CODES.VERSION_NOT_QUALIFIED };
  }
  if (typeof sha256 !== 'string' || sha256.length === 0) {
    return { runtime: null, code: RUNTIME_PIN_CODES.DIGEST_NOT_QUALIFIED };
  }
  if (byVersion.sha256 !== sha256.trim().toLowerCase()) {
    return { runtime: null, code: RUNTIME_PIN_CODES.DIGEST_NOT_QUALIFIED };
  }
  return { runtime: byVersion, code: null };
}

/**
 * Whether a binary is a **qualified runtime**.
 *
 * @param {object} identity the version and the digest of the binary
 * @returns {boolean} true when the binary is qualified
 */
export function isQualifiedRuntime(identity) {
  return qualifiedRuntimeFor(identity).runtime !== null;
}
