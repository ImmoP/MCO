/**
 * TK-07 fixture and benchmark integrity.
 *
 * The fixture corpus is frozen: every file's bytes are pinned in
 * `fixtures/tk07/manifest.json`, and the manifest records the input and expected
 * SHA-256. That makes two failures impossible to hide:
 *
 * - a fixture edited without regenerating its golden, and
 * - a golden regenerated with an implementation that no longer matches the one
 *   the gate was written for.
 *
 * The benchmark test runs the real script with `--json` and asserts the shape of
 * the report: every fixture present, every byte count equal to the measured
 * output, bypasses retained, and **no** token figure invented when no tokenizer
 * is available.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile, writeFile, mkdtemp, rm } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import nodePath from 'node:path';

const repoRoot = fileURLToPath(new URL('../../..', import.meta.url));
const fixtureRoot = nodePath.join(repoRoot, 'fixtures', 'tk07');

const sha256 = (buffer) => createHash('sha256').update(buffer).digest('hex');

test('fixtures: the manifest pins every file and its expected output', async () => {
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  assert.equal(manifest.fixtureSetVersion, 'tk07-setA-v1');
  assert.ok(manifest.fixtures.length >= 20, 'the ticket asks for 20–50 realistic fixtures');
  assert.ok(manifest.fixtures.length <= 50, 'the corpus stays reviewable');

  const groups = new Set(manifest.fixtures.map((entry) => entry.group));
  for (const group of ['log-build', 'json-array', 'diff', 'protected']) {
    assert.ok(groups.has(group), `missing fixture group: ${group}`);
  }
  for (const entry of manifest.fixtures) {
    assert.equal(entry.origin, 'mco-authored', `${entry.path}: fixtures must carry their origin`);
    const input = await readFile(nodePath.join(fixtureRoot, entry.path));
    assert.equal(sha256(input), entry.inputSha256, `${entry.path}: input bytes drifted`);
    assert.equal(input.byteLength, entry.inputBytes, `${entry.path}: input size drifted`);
    if (entry.expectedStatus === 'compressed') {
      const expected = await readFile(nodePath.join(fixtureRoot, entry.expectedPath));
      assert.equal(sha256(expected), entry.expectedSha256, `${entry.path}: golden bytes drifted`);
      assert.equal(expected.byteLength, entry.expectedBytes, `${entry.path}: golden size drifted`);
      assert.ok(expected.byteLength < input.byteLength, `${entry.path}: a golden must be smaller`);
    } else {
      assert.equal(entry.expectedStatus, 'bypass');
      assert.equal(typeof entry.bypassReason, 'string', `${entry.path}: a bypass must state why`);
    }
  }
});

test('fixtures: every group with a compression goal has at least one saving fixture', async () => {
  const corpus = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));
  for (const group of ['log-build', 'json-array', 'diff']) {
    const saving = corpus.fixtures.filter((entry) => entry.group === group && entry.expectedStatus === 'compressed');
    assert.ok(saving.length >= 1, `${group}: no fixture demonstrates a reduction (§5.9)`);
  }
});

test('benchmark: the report accounts for every fixture and invents no token figure', async (t) => {
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const reportPath = nodePath.join(directory, 'report.json');
  const run = spawnSync(process.execPath, ['scripts/bench-tk07.mjs', '--json', reportPath, '--repeat', '3'], {
    cwd: repoRoot,
    encoding: 'utf8',
  });
  assert.equal(run.status, 0, `benchmark failed: ${run.stderr}`);

  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  const manifest = JSON.parse(await readFile(nodePath.join(fixtureRoot, 'manifest.json'), 'utf8'));

  assert.equal(report.fixtures.length, manifest.fixtures.length, 'every fixture stays in the denominator');
  assert.equal(report.total.n, manifest.fixtures.length);
  assert.equal(report.total.compressed + report.total.bypassed, report.total.n);
  assert.equal(report.total.inputBytes, report.fixtures.reduce((sum, row) => sum + row.inputBytes, 0));
  assert.equal(report.total.measuredOutputBytes, report.fixtures.reduce((sum, row) => sum + row.outputBytes, 0));
  assert.equal(report.determinism.stable, true, 'three runs must agree');
  assert.equal(report.determinism.repeats, 3);
  assert.equal(report.gates.passed, true, 'a clean corpus passes every quality gate');
  assert.equal(report.gates.qualityFailed, 0);

  // Every output byte count is the measured value, not a promise: a bypass
  // reports the input length exactly.
  for (const row of report.fixtures) {
    if (row.status === 'original') assert.equal(row.outputBytes, row.inputBytes);
    assert.equal(row.deltaBytes, row.inputBytes - row.outputBytes);
    if (row.status === 'compressed') assert.ok(row.outputBytes < row.inputBytes, `${row.path} grew`);
    assert.equal(row.creditedDeltaBytes, row.qualityPass ? row.deltaBytes : 0);
  }

  // The honest token handling: no local tokenizer means `null`, never a guess.
  if (!report.tokenizer.available) {
    for (const row of report.fixtures) {
      assert.equal(row.tokens.input, null, `${row.path}: a token figure was invented`);
      assert.equal(row.tokens.output, null);
      assert.equal(row.placeholderOverheadTokens, null);
    }
    assert.equal(report.total.tokenInput, null);
    assert.equal(report.total.tokenOutput, null);
    assert.equal(report.total.tokenReduction, null);
    assert.equal(report.total.placeholderOverheadTokens, null);
  }

  // The aggregate is a sum over all fixtures, bypasses included: a fixture that
  // did not compress contributes exactly zero saving. Both the raw measurement
  // and the credited saving are reported, and they agree because nothing failed.
  const compressedSaving = report.fixtures
    .filter((row) => row.status === 'compressed')
    .reduce((sum, row) => sum + row.deltaBytes, 0);
  const bypassDrift = report.fixtures
    .filter((row) => row.status !== 'compressed')
    .reduce((sum, row) => sum + row.deltaBytes, 0);
  assert.equal(bypassDrift, 0, 'a bypass may not contribute saving');
  assert.equal(report.total.measuredDeltaBytes, compressedSaving);
  assert.equal(report.total.creditedDeltaBytes, compressedSaving);
  assert.equal(report.total.creditedOutputBytes, report.total.inputBytes - compressedSaving);
});

test('benchmark: the tokenizer hook loads a caller-supplied encoder by relative path', async (t) => {
  // A silent "could not be loaded" fallback would turn a typo into a reassuring
  // `unavailable` result, so the hook is proven with a throwaway encoder — and
  // that encoder is explicitly **not** a model tokenizer, so no token figure from
  // this test is ever a claim about provider tokens.
  const directory = await mkdtemp(nodePath.join(tmpdir(), 'mco-tk07-tok-'));
  t.after(async () => {
    await rm(directory, { recursive: true, force: true });
  });
  const tokenizerPath = nodePath.join(directory, 'tokenizer.mjs');
  await writeFile(tokenizerPath, [
    "export const id = 'selftest-splitter';",
    "export const version = '0.0.0-not-a-model-tokenizer';",
    'export function encode(text) { return text.trim().length === 0 ? [] : text.trim().split(/\\s+/u).map((word) => word.length); }',
    '',
  ].join('\n'));

  const reportPath = nodePath.join(directory, 'report.json');
  const run = spawnSync(process.execPath, ['scripts/bench-tk07.mjs', '--json', reportPath], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, MCO_BENCH_TOKENIZER: tokenizerPath },
  });
  assert.equal(run.status, 0, run.stderr);
  const report = JSON.parse(await readFile(reportPath, 'utf8'));
  assert.equal(report.tokenizer.available, true);
  assert.equal(report.tokenizer.id, 'selftest-splitter');
  assert.equal(report.tokenizer.version, '0.0.0-not-a-model-tokenizer');
  assert.equal(typeof report.total.tokenInput, 'number');
  assert.equal(typeof report.total.tokenOutput, 'number');
  assert.equal(report.total.tokenReduction, report.total.tokenInput - report.total.tokenOutput);

  // A specifier that cannot load is **fail-closed**: the run aborts instead of
  // reporting byte tables as if a token measurement had happened.
  const broken = spawnSync(process.execPath, ['scripts/bench-tk07.mjs', '--json', nodePath.join(directory, 'broken.json')], {
    cwd: repoRoot,
    encoding: 'utf8',
    env: { ...process.env, MCO_BENCH_TOKENIZER: './does-not-exist.mjs' },
  });
  assert.notEqual(broken.status, 0, 'a requested tokenizer that cannot load must fail the run');
  const brokenReport = JSON.parse(await readFile(nodePath.join(directory, 'broken.json'), 'utf8'));
  assert.equal(brokenReport.tokenizer.requested, true);
  assert.equal(brokenReport.tokenizer.available, false);
  assert.match(brokenReport.tokenizer.reason, /could not be loaded/);
  assert.equal(brokenReport.total, undefined, 'no measurement payload for a failed tokenizer');
});
