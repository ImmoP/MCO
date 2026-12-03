/**
 * TK-14/R29 — the offline regression suite.
 *
 * Three groups of checks:
 *
 * 1. **Step 0** — the R27-QF1 result carries the numbers the assignment
 *    names, and the immutable snapshot is a faithful copy of it.
 * 2. **The comparison** — for every recorded tool result, MCO-V1 keeps every
 *    named fact, transfers fewer bytes than the original, never leaks a
 *    secret and restores the original byte for byte.
 * 3. **The protocol** — the V1 frame is deterministic, the store keeps the
 *    whole original and a range restore is lossless.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import path from 'node:path';

import {
  EXPECTED, R27QF1_SOURCES, createSnapshot, verifyR27QF1,
} from '../scripts/tk14-r29-snapshot.mjs';
import {
  CORPUS, FIXTURE_CORPUS, R24_CORPUS, compareCorpus, readStoredResult,
} from '../scripts/tk14-r29-offline-compare.mjs';
import { createV1Selection, resolveV1Slice, chunkBytes } from '@mco/core';

const SNAPSHOT = '/work/mco-R29-snapshot';

test('TK-14/R29: the R27-QF1 result carries the numbers the assignment names', async () => {
  const check = await verifyR27QF1(R27QF1_SOURCES.result);
  assert.equal(check.ok, true, check.problems.join(','));
  assert.equal(check.result.pairs[0].arms.A.tokens.total, EXPECTED.armATotalTokens);
  assert.equal(check.result.pairs[0].arms.B.tokens.total, EXPECTED.armBTotalTokens);
  assert.equal(check.result.pairs[0].arms.A.quality.taskStatus, 'solved');
  assert.equal(check.result.pairs[0].arms.B.quality.taskStatus, 'solved');
  assert.equal(check.result.pairs[0].arms.B.agentSteps.compressions, 2);
  assert.equal(check.result.stopped.id, 'S2');
  assert.equal(check.result.stopped.arm, 'B');
  assert.equal(check.result.releaseTrustBasis, null);
});

test('TK-14/R29: the aborted S5 run is a different run', async () => {
  const aborted = JSON.parse(await readFile('/work/mco-R27-results/smoke.json', 'utf8'));
  assert.equal(aborted.stopped.id, 'S5');
  assert.equal(aborted.stopped.arm, 'A');
  assert.equal(aborted.pairs.length, 1);
  assert.equal(aborted.pairs[0].arms.A.quality.taskSucceeded, false);
  assert.equal(aborted.pairs[0].arms.A.tokens.total, 14456);
  assert.equal(aborted.pairs[0].arms.B, undefined, 'the aborted run never reached arm B');
});

test('TK-14/R29: the immutable snapshot is a faithful copy of the run', async () => {
  const origin = await readFile(R27QF1_SOURCES.result);
  const copy = await readFile(path.join(SNAPSHOT, 'r27-qf1/smoke.json'));
  assert.deepEqual([...copy], [...origin], 'the snapshot holds the original bytes');
  const digest = createHash('sha256').update(copy).digest('hex');
  const manifest = await readFile(path.join(SNAPSHOT, 'MANIFEST.sha256'), 'utf8');
  assert.ok(manifest.includes(`${digest}  r27-qf1/smoke.json`), 'the manifest names the digest');
  const abandoned = await readFile(path.join(SNAPSHOT, 'r27/smoke.json'));
  assert.equal(
    createHash('sha256').update(abandoned).digest('hex'),
    createHash('sha256').update(await readFile('/work/mco-R27-results/smoke.json')).digest('hex'),
    'the snapshot of the aborted run is faithful too',
  );
});

test('TK-14/R29: the snapshot verification refuses a run without the assigned numbers', async () => {
  const check = await verifyR27QF1('/work/mco-R27-results/smoke.json');
  assert.equal(check.ok, false);
  assert.ok(check.problems.length > 0);
  const outcome = await createSnapshot({ write: false });
  assert.equal(outcome.ok, true, 'the real run passes the check');
});

test('TK-14/R29: the comparison keeps every named fact in every arm', async () => {
  const report = await compareCorpus();
  assert.ok(report.entries.length >= CORPUS.length + R24_CORPUS.length + FIXTURE_CORPUS.length);
  for (const entry of report.entries) {
    assert.equal(entry.a.factsPresent, entry.facts, `${entry.id}: the original has every fact`);
    assert.equal(entry.c.factsPresent, entry.facts, `${entry.id}: MCO-V1 keeps every fact`);
  }
});

test('TK-14/R29: MCO-V1 never transfers more bytes than the original', async () => {
  const report = await compareCorpus();
  for (const entry of report.entries) {
    assert.ok(
      entry.c.bytes <= entry.a.bytes,
      `${entry.id}: ${entry.c.bytes} B must not exceed ${entry.a.bytes} B`,
    );
  }
  assert.ok(
    report.totals.c.bytes < report.totals.b.bytes,
    'over the corpus MCO-V1 transfers fewer bytes than the compression of today',
  );
  assert.ok(
    report.totals.c.bytes < report.totals.a.bytes,
    'over the corpus MCO-V1 transfers fewer bytes than the original',
  );
});

test('TK-14/R29: neither arm leaks the credential of the adversarial fixture', async () => {
  const report = await compareCorpus();
  const entry = report.entries.find((candidate) => candidate.id === 'fixture-secret');
  assert.ok(entry, 'the adversarial fixture is part of the corpus');
  assert.deepEqual(entry.leaks.b, [], 'the compression of today does not leak');
  assert.deepEqual(entry.leaks.c, [], 'MCO-V1 does not leak');
  assert.ok(entry.leaks.a.length > 0, 'the raw tool result does carry it — that is why the redaction exists');
});

test('TK-14/R29: the empty and the too small result are left untouched', async () => {
  const report = await compareCorpus();
  for (const id of ['fixture-empty', 'fixture-small']) {
    const entry = report.entries.find((candidate) => candidate.id === id);
    assert.equal(entry.c.status, 'unchanged', `${id} stays untouched`);
    assert.equal(entry.c.bytes, entry.a.bytes);
  }
});

test('TK-14/R29: the selection is deterministic', async () => {
  const entry = CORPUS[0];
  const { text } = await readStoredResult(path.join(SNAPSHOT, entry.relative));
  const selection = createV1Selection();
  const first = selection.plan({ text, intent: { prompt: entry.prompt, toolInput: entry.toolInput } });
  const second = selection.plan({ text, intent: { prompt: entry.prompt, toolInput: entry.toolInput } });
  assert.deepEqual(
    first.selected.map((chunk) => chunk.id),
    second.selected.map((chunk) => chunk.id),
  );
  assert.deepEqual([...first.body], [...second.body]);
});

test('TK-14/R29: the restore gives back the whole original, byte for byte', async () => {
  const entry = CORPUS[0];
  const { text } = await readStoredResult(path.join(SNAPSHOT, entry.relative));
  const bytes = Buffer.from(text, 'utf8');
  const chunks = chunkBytes(bytes);

  const whole = resolveV1Slice({ bytes, chunks });
  assert.equal(whole.ok, true);
  assert.deepEqual([...bytes.subarray(whole.start, whole.end)], [...bytes]);

  // Every chunk is a range of the original, and the chunks cover it.
  let covered = 0;
  for (const chunk of chunks) {
    const slice = resolveV1Slice({ bytes, chunks, chunkId: chunk.id });
    assert.equal(slice.ok, true);
    assert.equal(slice.start, chunk.startByte);
    assert.equal(slice.end, chunk.endByte);
    covered += chunk.bytes;
  }
  assert.equal(covered, bytes.length, 'the chunks cover the original without a gap');
});

test('TK-14/R29: the report counts bytes and facts, never tokens', async () => {
  const report = await compareCorpus();
  assert.match(report.unit, /bytes and facts/);
  assert.match(report.unit, /NOT provider tokens/);
  assert.equal(report.totals.a.factsTotal, report.totals.c.factsTotal);
});
