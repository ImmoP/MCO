#!/usr/bin/env node
/**
 * TK-14 / R25 — die Regressionstests der **Aufgaben-Prüfer**.
 *
 * Die Tests sichern die Eigenschaften ab, auf denen die Prüfer beruhen:
 *
 * 1. ein Prüfer unterscheidet eine **richtige** von einer **falschen**
 *    Antwort;
 * 2. ein Prüfer liest das **Dateisystem** und den **Testlauf**, nicht
 *    die Prosa des Modells;
 * 3. ein Prüfer erkennt einen **grünen** Testlauf in **beiden**
 *    Ausgabeformen des Testrunners;
 * 4. ein Prüfer **wirft nie**.
 *
 * @module test/tk14-r25-task-checkers.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { mkdtemp, rm, writeFile, mkdir } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  R25_CHECK_CODES,
  checkTaskQuality,
} from '../scripts/tk14-r25-task-checkers.mjs';
import {
  R25_BUILD_LOG_FAILURES,
  R25_TABLE_OUTLIERS,
  filesOf,
} from '../scripts/tk14-r25-task-suite.mjs';

test('TK-14-R25: a correct answer to the build log is solved', async () => {
  const answer = R25_BUILD_LOG_FAILURES
    .map((failure) => `${failure.file}:${failure.line} — ${failure.message}`)
    .join('\n');
  const quality = await checkTaskQuality('r25-s1-build-log', { answer });
  assert.equal(quality.status, 'solved');
  assert.equal(quality.checks.length, 6);
  assert.ok(quality.checks.every((check) => check.ok));
});

test('TK-14-R25: a partial answer to the build log is unsolved', async () => {
  const answer = `${R25_BUILD_LOG_FAILURES[0].file}:${R25_BUILD_LOG_FAILURES[0].line} — ${R25_BUILD_LOG_FAILURES[0].message}`;
  const quality = await checkTaskQuality('r25-s1-build-log', { answer });
  assert.equal(quality.status, 'unsolved');
  assert.ok(quality.checks.some((check) => !check.ok));
});

test('TK-14-R25: an empty answer is unsolved and never throws', async () => {
  const quality = await checkTaskQuality('r25-s1-build-log', { answer: '' });
  assert.equal(quality.status, 'unsolved');
  assert.equal(quality.reason, 'no answer text was produced');
});

test('TK-14-R25: a correct answer to the padded table is solved', async () => {
  const answer = R25_TABLE_OUTLIERS
    .map((row) => `${row.name} — ${row.rate.toFixed(4)} %`)
    .join('\n');
  const quality = await checkTaskQuality('r25-s2-padded-table', { answer });
  assert.equal(quality.status, 'solved');
});

test('TK-14-R25: the rate is compared numerically, not textually', async () => {
  // The same number, written with two decimals instead of four. A
  // textual comparison would call this wrong.
  const answer = R25_TABLE_OUTLIERS
    .map((row) => `${row.name} — ${row.rate.toFixed(2)} %`)
    .join('\n');
  const quality = await checkTaskQuality('r25-s2-padded-table', { answer });
  assert.equal(quality.status, 'solved');
});

test('TK-14-R25: a wrong rate is unsolved', async () => {
  const answer = R25_TABLE_OUTLIERS
    .map((row) => `${row.name} — 99.99 %`)
    .join('\n');
  const quality = await checkTaskQuality('r25-s2-padded-table', { answer });
  assert.equal(quality.status, 'unsolved');
});

test('TK-14-R25: the repair task is decided by the test run, not by the prose', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r25-check-'));
  try {
    const files = filesOf('r25-s3-small-repair');
    const workspace = path.join(root, 'workspace');
    await mkdir(path.join(workspace, 'src'), { recursive: true });
    await mkdir(path.join(workspace, 'test'), { recursive: true });
    await writeFile(path.join(workspace, 'src/format.js'), files['src/format.js'], 'utf8');
    await writeFile(path.join(workspace, 'test/format.test.js'), files['test/format.test.js'], 'utf8');
    await writeFile(path.join(workspace, 'package.json'), files['package.json'], 'utf8');

    // **The unrepaired workspace**: the suite is red.
    const before = await checkTaskQuality('r25-s3-small-repair', { workspaceDir: workspace });
    assert.equal(before.status, 'unsolved');
    assert.equal(before.checks.find((check) => check.id === 'tests-pass').ok, false);

    // **The repaired workspace**: the standard idiom for the
    // floating-point rounding. The suite is green, and the source has
    // changed.
    await writeFile(
      path.join(workspace, 'src/format.js'),
      files['src/format.js'].replace(
        'return Math.round(value * 100) / 100;',
        'return Math.round((value + Number.EPSILON) * 100) / 100;',
      ),
      'utf8',
    );
    const after = await checkTaskQuality('r25-s3-small-repair', { workspaceDir: workspace });
    assert.equal(after.status, 'solved', after.reason);
    assert.equal(after.checks.find((check) => check.id === 'tests-pass').ok, true);
    assert.equal(after.checks.find((check) => check.id === 'defect-fixed').ok, true);
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R25: the prose alone never solves the repair task', async () => {
  const root = await mkdtemp(path.join(tmpdir(), 'mco-r25-check-'));
  try {
    const workspace = path.join(root, 'workspace');
    await mkdir(workspace, { recursive: true });
    const quality = await checkTaskQuality('r25-s3-small-repair', {
      answer: 'The suite now passes. All 3 tests are green.',
      workspaceDir: workspace,
    });
    assert.equal(quality.status, 'unsolved');
  } finally {
    await rm(root, { recursive: true, force: true });
  }
});

test('TK-14-R25: an unknown task is refused without throwing', async () => {
  const quality = await checkTaskQuality('nope', { answer: 'x' });
  assert.equal(quality.status, 'unsolved');
  assert.match(quality.reason, new RegExp(R25_CHECK_CODES.TASK_UNKNOWN));
});

test('TK-14-R25: a missing workspace is a result, not an exception', async () => {
  const quality = await checkTaskQuality('r25-s3-small-repair', { workspaceDir: null });
  assert.equal(quality.status, 'unsolved');
  assert.match(quality.reason, new RegExp(R25_CHECK_CODES.QUALITY_UNREADABLE));
});
