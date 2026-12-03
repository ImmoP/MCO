import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R23_CHECKS,
  R23_SCHEMA,
  createSourceManifest,
  runNativeQualification,
} from '../scripts/tk14-r23-native-qualification.mjs';

test('R23 source manifest pins the commit and package lock digest', async () => {
  const manifest = await createSourceManifest();
  assert.match(manifest.commit, /^[0-9a-f]{40}$/);
  assert.deepEqual(manifest.lockfiles.map((entry) => entry.path), ['package-lock.json']);
  assert.match(manifest.lockfiles[0].sha256, /^[0-9a-f]{64}$/);
});

test('R23 native qualification reports every required category and isolated path', async () => {
  const report = await runNativeQualification();
  assert.equal(report.schema, R23_SCHEMA);
  assert.deepEqual(report.checks.map((check) => check.id), R23_CHECKS);
  assert.equal(report.releaseTrustBasis, null);
  assert.equal(report.host.platform, process.platform);
  assert.equal(report.runtimes.node.version, process.version);
  for (const [name, candidate] of Object.entries(report.paths)) {
    if (name === 'root') continue;
    const relative = path.relative(report.paths.root, candidate);
    assert.equal(relative.startsWith('..') || path.isAbsolute(relative), false, `${candidate} escaped the sandbox`);
  }
  assert.equal(report.preflight.overall, 'BLOCKED');
  assert.ok(report.preflight.at <= report.at, 'the preflight ran after the qualification');
  assert.deepEqual(report.preflight.checks.map((check) => check.id), [
    'host-runtime-identified', 'egress-loopback-only', 'release-authority-unchanged',
  ]);
  const omp = report.checks.find((check) => check.id === 'omp-hooks-and-provider-transport');
  assert.equal(omp.status, 'BLOCKED');
  assert.equal(report.overall, 'BLOCKED');
});

test('R23 manifest-only command can create a local Git bundle without changing GitHub', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r23-bundle-test-'));
  try {
    const bundle = path.join(root, 'mco.bundle');
    const { spawn } = await import('node:child_process');
    const result = await new Promise((resolve) => {
      const child = spawn(process.execPath, [
        'scripts/tk14-r23-native-qualification.mjs', '--manifest-only', '--bundle', bundle,
      ], { cwd: path.resolve('.'), stdio: ['ignore', 'pipe', 'pipe'] });
      let output = '';
      child.stdout.on('data', (chunk) => { output += chunk.toString('utf8'); });
      child.on('close', (code) => resolve({ code, output }));
    });
    const report = JSON.parse(result.output);
    assert.match(report.bundle.sha256, /^[0-9a-f]{64}$/);
    assert.equal(report.bundle.commit, report.source.commit);
    assert.equal(report.bundle.includesUncommittedChanges, false);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('R23 refuses an OMP binary whose digest is not the qualified digest', async () => {
  const qualified = await import('../packages/mco-adapter-omp/src/tk14-runtime-pin.js');
  const runtime = qualified.QUALIFIED_OMP_RUNTIMES.find((entry) => entry.version === '18.22.0');
  assert.notEqual(runtime, undefined);
  assert.equal(qualified.qualifiedRuntimeFor({ version: '18.22.0', sha256: runtime.sha256 }).runtime.label, 'omp/18.22.0');
  const forged = qualified.qualifiedRuntimeFor({ version: '18.22.0', sha256: '0'.repeat(64) });
  assert.equal(forged.runtime, null);
  assert.equal(forged.code, 'MCO_RUNTIME_DIGEST_NOT_QUALIFIED');
});
