/**
 * TK-11: the Windows-native pilot is inert until explicitly invoked.
 * Unit checks are NOT evidence of native OMP compatibility.
 */
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { nativeTk11Pilot } from '../../../scripts/tk11-omp-native-pilot.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const script = path.resolve(here, '../../../scripts/tk11-omp-native-pilot.mjs');
const hook = path.resolve(here, '../../../fixtures/tk11-omp-native-probe.ts');

test('TK-11 native pilot: no implicit launch without explicit absolute OMP binary', async () => {
  const result = await nativeTk11Pilot();
  assert.equal(result.pass, false);
  assert.equal(result.code, 'OMP_EXE_REQUIRED');
  assert.equal(result.error_class, null);
});

test('TK-11 native pilot: CLI fails closed without OMP argument and echoes no payload', () => {
  const child = spawnSync(process.execPath, [script], { encoding: 'utf8', timeout: 10000 });
  assert.equal(child.status, 1);
  assert.equal(child.stdout.trim(), 'TK-11 OMP NATIVE BLOCKED: USAGE');
  assert.equal(child.stderr.includes('sk-'), false);
});

test('TK-11 native pilot: lab hook requires an explicit isolated-environment opt-in', async () => {
  // A .ts fixture within test/ is automatically counted as one passing
  // no-assertions test on Node 24, breaking verify's aggregate/per-file
  // equality (750 discovered vs 749 explicitly enumerated on fe6791442).
  // Keep the executable OMP hook in the top-level NON-test fixtures directory.
  assert.equal(path.relative(path.resolve(here, '../../..'), hook),
    path.join('fixtures', 'tk11-omp-native-probe.ts'));
  const source = await readFile(hook, 'utf8');
  assert.match(source, /MCO_TK11_PROBE_ALLOW/);
  assert.match(source, /synthetic-local-only/);
  assert.match(source, /PI_CODING_AGENT_DIR/);
  assert.match(source, /MCO_TK11_PROBE_MODE/);
  assert.match(source, /prepareOmpSafePatch/);
  assert.doesNotMatch(source, /createOmpSafeModeGate\s*\(\s*\)\.attest/);
});

test('TK-11 native pilot: only local model and loopback are configured by the runner', async () => {
  const source = await readFile(script, 'utf8');
  assert.match(source, /server\.listen\(0, '127\.0\.0\.1'/);
  assert.match(source, /--model=mco-tk11\/fixture/);
  assert.match(source, /--no-extensions/);
  assert.match(source, /--extension=/);
  assert.match(source, /--tools=bash/);
  assert.match(source, /auth: none/);
  // The child environment is built by the runner's own helper, and the
  // per-user locations are **replaced** by the isolated tree of the run —
  // the runner never inherits them.
  assert.match(source, /isolatedRunEnvironment/);
  assert.doesNotMatch(source, /'LOCALAPPDATA'/);
  assert.doesNotMatch(source, /'XDG_DATA_HOME'/);
  assert.doesNotMatch(source, /fetch\s*\(/);
});
