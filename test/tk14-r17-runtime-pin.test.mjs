/**
 * TK-14 / R17 — the **runtime pin** and the **update guard** of OMP.
 *
 * The benchmark measures against one **binary**, not against a version
 * number: OMP replaces its own executable in the background when a newer
 * version is published, so the version alone cannot tell a run whether
 * the host it starts is the host the release was qualified against.
 *
 * These tests prove the properties the qualification depends on:
 *
 * - a runtime is identified by **version and digest together**, and both
 *   have to match the **same** entry of the registry;
 * - a version which is not listed is refused, and so is a binary whose
 *   digest belongs to another build;
 * - the observed but unqualified builds are never accepted by a lookup;
 * - no entry is a range or a wildcard;
 * - the update suppression of a run is OMP's own documented switch, and
 *   the harnesses really pass it to the child;
 * - the guard refuses an unqualified binary **before** the measurement.
 *
 * The tests are deterministic and offline. The guard checks are code
 * level; the one test which runs a binary uses the file it is given and
 * skips when the qualified copy does not exist on this machine.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  BENCHMARK_OMP_VERSION,
  OBSERVED_OMP_RUNTIMES,
  OMP_UPDATE_SUPPRESSION_YAML,
  QUALIFIED_OMP_RUNTIMES,
  QUALIFIED_OMP_VERSIONS,
  RUNTIME_PIN_CODES,
  isQualifiedRuntime,
  qualifiedRuntimeFor,
  qualifiedRuntimeForDigest,
  qualifiedRuntimeForVersion,
} from '../packages/mco-adapter-omp/src/tk14-runtime-pin.js';
import {
  APPROVED_OMP_VERSIONS,
  isApprovedOmpVersion,
} from '../packages/mco-adapter-omp/src/tk12-release-gate.js';
import {
  R15_QUALIFIED_OMP_RUNTIMES,
  R15_QUALIFIED_OMP_SHA256S,
} from '../scripts/tk14-r15-controlled-run.mjs';
import {
  REPOSITORY_ROOT,
  UPDATE_SUPPRESSION_CONFIG_FILE,
  resolveBenchmarkRuntime,
  verifyOmpRuntime,
  verifyUpdateSuppression,
  versionedRuntimePath,
} from '../scripts/tk14-r17-runtime-guard.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(SRC_DIR, '..');

/** The digest of `omp/18.22.0`, measured on the Windows laboratory host. */
const DIGEST_18220 = '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7';

test('the registry pins the runtime of the benchmark by version and digest', () => {
  const runtime = qualifiedRuntimeForVersion('18.22.0');
  assert.notEqual(runtime, null);
  assert.equal(runtime.sha256, DIGEST_18220);
  assert.equal(runtime.label, 'omp/18.22.0');
  assert.equal(BENCHMARK_OMP_VERSION, '18.22.0');
});

test('a runtime is accepted only when version and digest name the same entry', () => {
  const accepted = qualifiedRuntimeFor({ version: '18.22.0', sha256: DIGEST_18220 });
  assert.notEqual(accepted.runtime, null);
  assert.equal(accepted.code, null);

  // The right version with **another** build's digest: the binary was
  // replaced under a familiar version number.
  const swapped = qualifiedRuntimeFor({
    version: '18.22.0',
    sha256: '753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19',
  });
  assert.equal(swapped.runtime, null);
  assert.equal(swapped.code, RUNTIME_PIN_CODES.DIGEST_NOT_QUALIFIED);
});

test('the observed but unqualified build 18.21.0 is never accepted', () => {
  const observed = OBSERVED_OMP_RUNTIMES.find((runtime) => runtime.version === '18.21.0');
  assert.notEqual(observed, undefined);

  assert.equal(qualifiedRuntimeForVersion('18.21.0'), null);
  assert.equal(qualifiedRuntimeForDigest(observed.sha256), null);
  assert.equal(isQualifiedRuntime({ version: '18.21.0', sha256: observed.sha256 }), false);
  assert.equal(qualifiedRuntimeFor({ version: '18.21.0', sha256: observed.sha256 }).code,
    RUNTIME_PIN_CODES.VERSION_NOT_QUALIFIED);
});

test('an unknown version or a missing digest is refused with its own code', () => {
  assert.equal(qualifiedRuntimeFor({ version: '18.99.1', sha256: DIGEST_18220 }).code,
    RUNTIME_PIN_CODES.VERSION_NOT_QUALIFIED);
  assert.equal(qualifiedRuntimeFor({ version: null, sha256: DIGEST_18220 }).code,
    RUNTIME_PIN_CODES.VERSION_UNKNOWN);
  assert.equal(qualifiedRuntimeFor({ version: '18.22.0', sha256: null }).code,
    RUNTIME_PIN_CODES.DIGEST_NOT_QUALIFIED);
});

test('every qualified entry is an exact version and a full digest', () => {
  assert.deepEqual(QUALIFIED_OMP_VERSIONS, ['18.20.2', '18.20.3', '18.22.0']);
  for (const runtime of QUALIFIED_OMP_RUNTIMES) {
    assert.match(runtime.version, /^\d+\.\d+\.\d+$/);
    assert.match(runtime.sha256, /^[0-9a-f]{64}$/);
  }
  // No wildcard, no range, no duplicate digest.
  const digests = new Set(QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.sha256));
  assert.equal(digests.size, QUALIFIED_OMP_RUNTIMES.length);
});

test('the release gate approves exactly the versions of the registry', () => {
  assert.deepEqual(APPROVED_OMP_VERSIONS, QUALIFIED_OMP_VERSIONS);
  for (const version of QUALIFIED_OMP_VERSIONS) {
    assert.equal(isApprovedOmpVersion(version), true);
  }
  assert.equal(isApprovedOmpVersion('18.21.0'), false);
});

test('the live run accepts exactly the digests of the registry', () => {
  assert.deepEqual(
    R15_QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.sha256),
    QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.sha256),
  );
  assert.deepEqual(R15_QUALIFIED_OMP_SHA256S,
    QUALIFIED_OMP_RUNTIMES.map((runtime) => runtime.sha256));
});

test('the update suppression uses the documented keys only', () => {
  assert.equal(OMP_UPDATE_SUPPRESSION_YAML, 'update:\n  auto: false\nstartup:\n  checkUpdate: false\n');
});

test('the suppression file on disk carries exactly those two settings', async () => {
  const text = await readFile(UPDATE_SUPPRESSION_CONFIG_FILE, 'utf8');
  const settings = text.split(/\r?\n/)
    .filter((line) => /^\s{2}\w+:/.test(line))
    .map((line) => line.trim());
  assert.deepEqual(settings, ['auto: false', 'checkUpdate: false']);
  // It is OMP's own switch, not an invented variable.
  assert.doesNotMatch(text, /OMP_NO_UPDATE|PI_NO_UPDATE|DISABLE_UPDATE/);
});

test('every measurement harness passes the suppression to its child', async () => {
  // The harnesses which start an OMP child of their own. A harness which
  // forgot the suppression would let the host replace the binary it is
  // being measured with.
  const harnesses = [
    'scripts/real-model-pilot.mjs',
    'scripts/tk11-omp-native-pilot.mjs',
    'scripts/tk12-omp-host-integration.mjs',
    'scripts/tk12-omp-native-contracts.mjs',
    'scripts/tk12-omp-native-pilot.mjs',
    'scripts/tk12-omp-native-restore.mjs',
    'scripts/tk14-e3-11-budget-preflight.mjs',
    'scripts/tk14-e3-13-preflight.mjs',
    'scripts/tk14-r14-autonomous.mjs',
    'scripts/tk14-r15-controlled-run.mjs',
    'scripts/tk14-r15-native-provider.mjs',
    'scripts/tk14-r3-offline-acceptance.mjs',
    'scripts/tk14-r4-offline-acceptance.mjs',
    'scripts/tk14-r5-readiness-repro.mjs',
    'scripts/tk14-r6-tool-call-probe.mjs',
    'scripts/tk14-r8-controlled-comparability.mjs',
    'scripts/tk14-r8-native-multi-original.mjs',
  ];
  for (const harness of harnesses) {
    const text = await readFile(path.join(REPO, harness), 'utf8');
    assert.match(text, /PI_CONFIG_FILES/, `${harness} must pass the suppression`);
    assert.match(text, /tk14-r17-update-suppression\.yml/, `${harness} must name the suppression file`);
  }
});

test('no harness still passes the invented update variable', async () => {
  const harnesses = [
    'scripts/tk14-r14-autonomous.mjs',
    'scripts/tk14-r3-offline-acceptance.mjs',
    'scripts/tk14-r4-offline-acceptance.mjs',
    'scripts/tk14-r8-controlled-comparability.mjs',
    'scripts/tk14-r8-native-multi-original.mjs',
  ];
  for (const harness of harnesses) {
    const text = await readFile(path.join(REPO, harness), 'utf8');
    // The comment may name the old variable; an assignment must not.
    assert.doesNotMatch(text, /^\s*OMP_NO_UPDATE:/m);
  }
});

test('the versioned copy lives under the repository and is not source', async () => {
  const target = versionedRuntimePath(REPOSITORY_ROOT, '18.22.0');
  assert.equal(target, path.join(REPOSITORY_ROOT, '.runtime', 'omp', '18.22.0', 'omp.exe'));
  const ignored = await readFile(path.join(REPO, '.gitignore'), 'utf8');
  assert.match(ignored, /^\/\.runtime\/$/m);
});

test('the guard refuses a binary which does not report an OMP version', async () => {
  // A real executable which is not an OMP host: the guard has to refuse
  // it instead of reading a version out of an arbitrary output.
  const report = await verifyOmpRuntime(process.execPath);
  assert.equal(report.ok, false);
  assert.equal(report.version, null);
  assert.equal(report.code, RUNTIME_PIN_CODES.VERSION_UNKNOWN);
});

test('the guard reports a missing binary instead of guessing', async () => {
  const report = await verifyOmpRuntime(path.join(tmpdir(), 'mco-no-such-omp-binary'));
  assert.equal(report.ok, false);
  assert.equal(report.code, 'MCO_RUNTIME_GUARD_OMP_UNREADABLE');
});

test('the benchmark runtime is the verified versioned copy', async (t) => {
  const target = versionedRuntimePath(REPOSITORY_ROOT, '18.22.0');
  const report = await verifyOmpRuntime(target);
  if (report.ok !== true) {
    t.skip('the versioned copy of omp/18.22.0 is not present on this machine');
    return;
  }
  assert.equal(report.sha256, DIGEST_18220);
  assert.equal(report.version, '18.22.0');

  const resolved = await resolveBenchmarkRuntime({ root: REPOSITORY_ROOT });
  assert.equal(resolved.ok, true);
  assert.equal(resolved.path, target);
});

test('the qualified runtime reports the suppressed update settings', async (t) => {
  const target = versionedRuntimePath(REPOSITORY_ROOT, '18.22.0');
  const verified = await verifyOmpRuntime(target);
  if (verified.ok !== true) {
    t.skip('the versioned copy of omp/18.22.0 is not present on this machine');
    return;
  }
  const suppression = await verifyUpdateSuppression(target);
  assert.equal(suppression.updateAuto, 'false');
  assert.equal(suppression.checkUpdate, 'false');
  assert.equal(suppression.ok, true);
});

test('the guard command exits non-zero for an unqualified binary', () => {
  const guard = path.join(REPO, 'scripts', 'tk14-r17-runtime-guard.mjs');
  assert.throws(
    () => execFileSync(process.execPath, [guard, '--omp', path.join(tmpdir(), 'mco-absent-omp')],
      { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }),
    (error) => error.status === 1,
  );
});
