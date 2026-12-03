/**
 * TK-12: source-level constraints for the native host-integration runner.
 *
 * The native proof is the real OMP 18.20.2 run; these tests pin the runner's
 * fail-closed behaviour, the isolation rules it must not break and the
 * evidence it must actually collect.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  EXPECTED_OMP_VERSION,
  EXPECTED_OMP_VERSIONS,
  HOST_DIAGNOSTIC_CODES,
  runHostIntegration,
} from '../../../scripts/tk12-omp-host-integration.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const runner = path.join(root, 'scripts/tk12-omp-host-integration.mjs');
const fixture = path.join(root, 'fixtures/tk12-omp-host-integration-probe.ts');
const extension = path.join(root, 'packages/mco-adapter-omp/src/tk12-omp-extension.js');

test('the runner refuses to launch without an explicit absolute OMP path', async () => {
  const result = await runHostIntegration({});
  assert.equal(result.overall, 'BLOCKED');
  assert.equal(result.code, HOST_DIAGNOSTIC_CODES.OMP_EXE_REQUIRED);
  assert.equal(result.checks.length, 0);
});

test('the runner refuses a relative OMP path', async () => {
  const result = await runHostIntegration({ ompExe: 'omp.exe' });
  assert.equal(result.overall, 'BLOCKED');
  assert.equal(result.code, HOST_DIAGNOSTIC_CODES.OMP_EXE_REQUIRED);
});

test('the expected OMP runtimes are pinned exactly', () => {
  assert.equal(EXPECTED_OMP_VERSION, '18.20.2');
  assert.deepEqual(EXPECTED_OMP_VERSIONS, ['18.20.2', '18.20.3', '18.22.0']);
});

test('the runner accepts no version range or wildcard', async () => {
  const runnerText = await readFile(runner, 'utf8');
  assert.match(runnerText, /EXPECTED_OMP_VERSIONS\.includes\(ompVersion\)/);
  assert.doesNotMatch(runnerText, /18\.20\.x/);
});

test('the native fixture loads the production extension module, not a copy', async () => {
  const source = await readFile(fixture, 'utf8');
  assert.match(source, /packages\/mco-adapter-omp\/src\/tk12-omp-extension\.js/);
  assert.doesNotMatch(source, /createOmpReferenceAdapter/);
});

test('the production extension is source-only and exports no package entry', async () => {
  const source = await readFile(extension, 'utf8');
  assert.match(source, /export default function tk12OmpExtension/);
  assert.match(source, /installOmpExtension/);
  const index = await readFile(path.join(root, 'packages/mco-adapter-omp/src/index.js'), 'utf8');
  assert.match(index, /export \{\};/);
  assert.doesNotMatch(index, /tk12-omp-extension/);
});

test('the runner keeps the host environment free of credentials', async () => {
  const source = await readFile(runner, 'utf8');
  assert.doesNotMatch(source, /OPENAI_API_KEY/);
  assert.doesNotMatch(source, /ANTHROPIC_API_KEY/);
  assert.match(source, /127\.0\.0\.1/);
  assert.match(source, /auth: none/);
});

test('the runner reports a missing OMP version as blocked, never as pass', async () => {
  const result = await runHostIntegration({
    ompExe: path.join(root, 'does-not-exist-omp'),
  });
  assert.equal(result.overall, 'BLOCKED');
  assert.equal(result.code, HOST_DIAGNOSTIC_CODES.OMP_VERSION_MISSING);
});

test('the fixture uses the laboratory authority, never a release approval', async () => {
  const source = await readFile(fixture, 'utf8');
  assert.match(source, /tk12-laboratory-authority\.js/);
  assert.match(source, /createOmpLaboratoryApproval/);
  assert.doesNotMatch(source, /mintOmpReleaseApproval/);
});

test('the fixture injects the isolated store and never the platform default', async () => {
  const source = await readFile(fixture, 'utf8');
  assert.match(source, /MCO_TK12_HI_STORE_DIR/);
  assert.match(source, /createStore/);
  // The platform's per-user originals directory must not appear anywhere.
  assert.doesNotMatch(source, /originals/);
  assert.doesNotMatch(source, /defaultOriginalStoreDirectory/);
});

test('the runner isolates the per-user locations of the OMP child', async () => {
  const source = await readFile(runner, 'utf8');
  // The per-user variables are **replaced**, not inherited: the child
  // cannot reach a user store even by accident — on Windows, on Linux and
  // on macOS.
  assert.match(source, /isolatedRunEnvironment/);
  assert.doesNotMatch(source, /'LOCALAPPDATA'/);
  assert.doesNotMatch(source, /'XDG_DATA_HOME'/);
  assert.doesNotMatch(source, /process\.env\.LOCALAPPDATA/);
});

test('the runner proves the host events, not the mock answers', async () => {
  const source = await readFile(runner, 'utf8');
  for (const id of [
    'host.restore-tool-registered',
    'host.tool-result-mutated',
    'host.session-secret-free',
    'host.restore-executed',
    'host.restore-integrity',
    'host.store-written',
    'host.store-recovered',
    'host.purge-confirmed',
    'host.backend-released',
  ]) {
    assert.match(source, new RegExp(id.replace(/\./g, '\\.')), `missing check ${id}`);
  }
  // The persisted session entry and the store directory decide the verdict,
  // not the captured request alone.
  assert.match(source, /findPersistedToolResult/);
  assert.match(source, /storedOriginalTexts/);
  assert.match(source, /sessionSecretLocations/);
});

test('the runner proves the store isolation by the real content, not by a lock file', async () => {
  const source = await readFile(runner, 'utf8');
  // The user store is prepared before the run and compared byte for byte
  // afterwards.
  assert.match(source, /host\.store-isolation/);
  assert.match(source, /snapshotDirectory/);
  assert.match(source, /snapshotsMatch/);
  // The live observation: the store is watched while the children run, so
  // a store which was opened and released again is still visible.
  assert.match(source, /host\.store-isolation-live/);
  assert.match(source, /watchDirectory/);
  // The sentinel file makes a change in the user store visible.
  assert.match(source, /USER_STORE_SENTINEL/);
});

test('the fixture names the isolated store so the laboratory can validate it', async () => {
  const source = await readFile(fixture, 'utf8');
  // The laboratory authority demands an explicit, validated store.
  assert.match(source, /storeDirectory: store/);
  assert.match(source, /createStore/);
});
