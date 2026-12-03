/**
 * TK-14/R30 — the **offline** regression suite of the pre-registered design.
 *
 * Three groups:
 *
 * 1. **The plan** — the digest is reproducible, the budget is one number set,
 *    the order is exactly balanced, and every arm's palette differs only by
 *    the restore tool. These are the properties the study claims *before* a
 *    single request, so they are checked without a host.
 * 2. **The measurement** — the observation reader counts what it says it
 *    counts, separates the host's wall-time notice from the payload, and
 *    never reports a byte figure as a token figure.
 * 3. **The frozen artefacts** — an existing definition is not overwritten,
 *    and a different one is refused by name.
 */

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R30_ANALYSIS,
  R30_ARMS,
  R30_ARM_IDS,
  R30_BLOCKS,
  R30_BLOCKS_PER_TASK,
  R30_BUDGET,
  R30_CONTEXT_MODE,
  R30_LIMITS,
  R30_MODEL,
  R30_RUNTIME,

  R30_TASKS,
  R30_USAGE_SEMANTICS,
  allPermutations,
  armManifest,
  blockOrders,
  canonicalPlan,
  checkBudgetConsistency,
  orderBalance,
  paletteOf,
  planDigest,
  scheduledArmRuns,
} from '../scripts/tk14-r30-protocol.mjs';
import {
  activationOf,
  observeRequest,
  reportMarkdown,
} from '../scripts/tk14-r30-schema-bytes.mjs';
import {
  R30_IMPLEMENTATIONS,
  implementationDigests,
  writeFrozen,
  writeStudyDefinition,
} from '../scripts/tk14-r30-preflight.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

test('TK-14/R30: the plan digest is reproducible and canonical', () => {
  const first = planDigest();
  const second = planDigest();
  assert.equal(first, second);
  assert.match(first, /^[0-9a-f]{64}$/);
  const canonical = canonicalPlan();
  assert.equal(canonical.releaseTrustBasis, null);
  assert.equal(canonical.version, 'mco-r30-abcd-v1');
  // A different seed is a different experiment, and says so by digest.
  assert.notEqual(planDigest(1), first);
  // The digest covers the order: two seed-shifted plans cannot share it.
  assert.equal(canonicalPlan(1).seed, 1);
});

test('TK-14/R30: the budget is one number set and cannot be extended', () => {
  const check = checkBudgetConsistency();
  assert.equal(check.ok, true, check.problems.join(','));
  assert.equal(R30_BUDGET.blocks, R30_BLOCKS.length);
  assert.equal(R30_BUDGET.armRuns, R30_BLOCKS.length * R30_ARM_IDS.length);
  assert.equal(R30_BUDGET.maxRequests, R30_BUDGET.armRuns * R30_LIMITS.requestsPerArm);
  assert.equal(R30_BUDGET.overheadRequests, 0);
  assert.match(R30_BUDGET.extensionNote, /new digest/);
  // A budget with an overhead reserve is refused, not tolerated.
  const inflated = { ...R30_BUDGET, overheadRequests: 1 };
  assert.equal(checkBudgetConsistency(inflated).ok, false);
});

test('TK-14/R30: every block carries all four arms exactly once', () => {
  const blocks = blockOrders();
  assert.equal(blocks.length, R30_TASKS.length * R30_BLOCKS_PER_TASK);
  assert.equal(blocks.length % 24, 0, 'the block count must complete the permutation cycle');
  for (const block of blocks) {
    assert.deepEqual([...block.order].sort(), [...R30_ARM_IDS].sort());
  }
  assert.equal(new Set(blocks.map((block) => block.blockId)).size, blocks.length);
});

test('TK-14/R30: the arm order is exactly balanced in every position', () => {
  const balance = orderBalance();
  assert.equal(balance.balanced, true);
  for (const arm of R30_ARM_IDS) {
    for (const count of balance.positions[arm]) {
      assert.equal(count, balance.perPosition);
    }
  }
  // 24 permutations, each arm in each position 6 times.
  const permutations = allPermutations();
  assert.equal(permutations.length, 24);
  const perPosition = permutations.flatMap((order) => order.map((arm, index) => `${arm}${index}`));
  for (let index = 0; index < 4; index += 1) {
    for (const arm of R30_ARM_IDS) {
      assert.equal(perPosition.filter((cell) => cell === `${arm}${index}`).length, 6);
    }
  }
});

test('TK-14/R30: the schedule contains every block-arm cell once', () => {
  const runs = scheduledArmRuns();
  assert.equal(runs.length, R30_BUDGET.armRuns);
  assert.equal(new Set(runs.map((run) => run.armRunId)).size, runs.length);
  for (const block of blockOrders()) {
    const cells = runs.filter((run) => run.blockId === block.blockId);
    assert.equal(cells.length, R30_ARM_IDS.length);
    assert.deepEqual(cells.map((cell) => cell.armId), [...block.order]);
    assert.deepEqual(cells.map((cell) => cell.position), [0, 1, 2, 3]);
  }
});

test('TK-14/R30: the palette differs only by the restore tool', () => {
  for (const task of R30_TASKS) {
    const baseline = new Set(paletteOf(task.taskId, 'A').split(','));
    for (const armId of R30_ARM_IDS) {
      const palette = new Set(paletteOf(task.taskId, armId).split(','));
      const missing = [...baseline].filter((name) => !palette.has(name));
      const extra = [...palette].filter((name) => !baseline.has(name));
      assert.deepEqual(missing, [], `${task.taskId}/${armId} dropped a built-in tool`);
      assert.deepEqual(
        extra,
        R30_ARMS[armId].restoreTool === true ? ['mco_restore_original'] : [],
        `${task.taskId}/${armId} added an unexpected tool`,
      );
    }
  }
  // The flag separates C from D and nothing else does.
  assert.equal(R30_ARMS.C.v1, true);
  assert.equal(R30_ARMS.D.v1, false);
  assert.equal(R30_ARMS.C.extension, R30_ARMS.D.extension);
});

test('TK-14/R30: the four arm manifests differ', () => {
  const digests = R30_ARM_IDS.map((armId) => armManifest(armId).digest);
  assert.equal(new Set(digests).size, R30_ARM_IDS.length);
  assert.match(digests[0], /^[0-9a-f]{64}$/);
  assert.equal(armManifest('A').restoreTool, false);
  assert.equal(armManifest('B').extension, `context-mode/${R30_CONTEXT_MODE.extensionFile}`);
});

test('TK-14/R30: the runtime, model and route are frozen', () => {
  assert.equal(R30_RUNTIME.version, '18.22.0');
  assert.equal(R30_RUNTIME.sha256, '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7');
  assert.equal(R30_MODEL.model, 'manifest/minimax/MiniMax-M3-subscription');
  assert.equal(R30_MODEL.accessModel, 'flat_rate');
  assert.equal(R30_MODEL.fallback, false);
  assert.equal(R30_MODEL.temperature, null);
  assert.match(R30_MODEL.temperatureNote, /no temperature/);
  assert.equal(R30_CONTEXT_MODE.commit, 'c78022e3e6374f982f3959c8014b49bb1add02f1');
  assert.match(R30_CONTEXT_MODE.extensionSha256, /^[0-9a-f]{64}$/);
});

test('TK-14/R30: the cache figures are subsets, never additions', () => {
  assert.match(R30_USAGE_SEMANTICS.invariant, /reportedTotalTokens === inputTokens \+ outputTokens/);
  assert.ok(R30_USAGE_SEMANTICS.never.some((rule) => /never sum cacheReadTokens/.test(rule)));
  assert.ok(R30_USAGE_SEMANTICS.never.some((rule) => /never treat an absent usage as zero/.test(rule)));
  assert.ok(R30_USAGE_SEMANTICS.never.some((rule) => /never infer a usage from a byte count/.test(rule)));
});

test('TK-14/R30: the statistical plan names its contrasts and its MDE', () => {
  assert.equal(R30_ANALYSIS.unit, 'block');
  assert.equal(R30_ANALYSIS.contrasts.length, 4);
  assert.deepEqual(R30_ANALYSIS.contrasts.map((entry) => entry.id), ['K1', 'K2', 'K3', 'K4']);
  assert.equal(R30_ANALYSIS.contrasts[0].left, 'C');
  assert.equal(R30_ANALYSIS.contrasts[0].right, 'A');
  assert.equal(R30_ANALYSIS.mde.n, R30_BLOCKS.length);
  // A 15 % ratio at 48 blocks: the number the report is allowed to claim.
  assert.ok(R30_ANALYSIS.mde.ratio <= 1.15 && R30_ANALYSIS.mde.ratio > 1.1);
  assert.ok(R30_ANALYSIS.forbidden.some((rule) => /no re-running a block/.test(rule)));
  assert.ok(R30_ANALYSIS.forbidden.some((rule) => /4.75/.test(rule)));
});

test('TK-14/R30: the observation separates schema, payload and the host notice', () => {
  const body = {
    model: 'fixture',
    tools: [
      { type: 'function', function: { name: 'bash', description: 'run', parameters: { type: 'object' } } },
      { type: 'function', function: { name: 'mco_restore_original', description: 'restore', parameters: { type: 'object' } } },
    ],
    messages: [
      { role: 'system', content: 'you are a coding assistant' },
      { role: 'user', content: 'do the task' },
      { role: 'tool', tool_call_id: 'x', content: 'line one\nline two\n\nWall time: 1.23 seconds\n[mco-ref:abc-D12-4096-session]' },
    ],
  };
  const observed = observeRequest(body);
  assert.equal(observed.toolsCount, 2);
  assert.deepEqual(observed.toolsNames, ['bash', 'mco_restore_original']);
  assert.equal(observed.toolsBytes, Buffer.byteLength(JSON.stringify(body.tools), 'utf8'));
  assert.equal(observed.systemMessageBytes, Buffer.byteLength('you are a coding assistant', 'utf8'));
  assert.equal(observed.references, 1);
  assert.equal(observed.referenceBytes, Buffer.byteLength('[mco-ref:abc-D12-4096-session]', 'utf8'));
  // The notice is named, and it is not part of the payload.
  assert.ok(observed.wallTimeNoticeBytes > 0);
  assert.equal(
    observed.toolResultPayloadBytes + observed.wallTimeNoticeBytes,
    observed.toolResultBytes,
  );
  // The temperature is what the host sent: nothing is invented.
  assert.equal(observed.temperature, null);
});

test('TK-14/R30: the activation rule of each arm is not "it looks shorter"', () => {
  const original = 1_000;
  const withResult = { toolResultBytes: 400, v1Frame: true };
  const names = ['bash', 'mco_restore_original'];

  const baseline = activationOf({
    armId: 'A',
    first: { toolsNames: ['bash'] },
    withResult: null,
    lifecycle: [],
    originalBytes: original,
  });
  assert.equal(baseline.active, true);
  assert.match(baseline.evidence, /no ctx_\*/);

  // Arm A stops being baseline the moment a ctx_* tool appears.
  const contaminated = activationOf({
    armId: 'A',
    first: { toolsNames: ['bash', 'ctx_search'] },
    withResult: null,
    lifecycle: [],
    originalBytes: original,
  });
  assert.equal(contaminated.active, false);

  // Arm B needs the plugin's tools **and** a replaced result.
  const pluginOnly = activationOf({
    armId: 'B',
    first: { toolsNames: ['bash', 'ctx_search'] },
    withResult: { toolResultBytes: original, v1Frame: false },
    lifecycle: [],
    originalBytes: original,
  });
  assert.equal(pluginOnly.active, false);

  // Arm C needs an admitted laboratory session, the flag and the frame.
  assert.equal(activationOf({
    armId: 'C',
    first: { toolsNames: names },
    withResult,
    lifecycle: [{ ev: 'session-start', admitted: true, v1Active: true }],
    originalBytes: original,
  }).active, true);
  // …and is not fooled by a D-shaped run.
  assert.equal(activationOf({
    armId: 'C',
    first: { toolsNames: names },
    withResult,
    lifecycle: [{ ev: 'session-start', admitted: true, v1Active: false }],
    originalBytes: original,
  }).active, false);

  // Arm D needs the admitted session, the flag **off** and a replacement.
  assert.equal(activationOf({
    armId: 'D',
    first: { toolsNames: names },
    withResult,
    lifecycle: [{ ev: 'session-start', admitted: true, v1Active: false }],
    originalBytes: original,
  }).active, true);
  assert.equal(activationOf({
    armId: 'D',
    first: { toolsNames: names },
    withResult: { toolResultBytes: original, v1Frame: false },
    lifecycle: [{ ev: 'session-start', admitted: true, v1Active: false }],
    originalBytes: original,
  }).active, false);
});

test('TK-14/R30: the schema report says bytes, and says so', () => {
  const report = {
    compared: [
      { arm: 'A', toolsCount: 1, toolsBytes: 2_120, systemMessageBytes: 6_479,
        integrationOverheadBytes: 8_599, publishedBytes: 16_501, contentToOverhead: 1.919 },
      { arm: 'C', toolsCount: 2, toolsBytes: 2_709, systemMessageBytes: 6_501,
        integrationOverheadBytes: 9_210, publishedBytes: 454, contentToOverhead: 0.049 },
    ],
  };
  const markdown = reportMarkdown(report);
  assert.match(markdown, /\| Arm \| Werkzeuge \| Schema-Bytes \|/);
  assert.match(markdown, /\| A baseline \| 1 \| 2120 \|/);
  assert.doesNotMatch(markdown, /token/i);
});

test('TK-14/R30: the frozen study definition is not overwritten', async () => {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r30-study-'));
  try {
    const first = await writeFrozen(path.join(directory, 'plan.json'), '{"a":1}\n');
    assert.equal(first.written, true);
    // The same content is an idempotent write, not a second artefact.
    const identical = await writeFrozen(path.join(directory, 'plan.json'), '{"a":1}\n');
    assert.equal(identical.written, false);
    assert.equal(identical.code, 'MCO_R30_ARTIFACT_IDENTICAL');
    // Different content is refused by name — the definition has no second edition.
    const different = await writeFrozen(path.join(directory, 'plan.json'), '{"a":2}\n');
    assert.equal(different.written, false);
    assert.equal(different.code, 'MCO_R30_ARTIFACT_EXISTS');
    assert.equal(await readFile(path.join(directory, 'plan.json'), 'utf8'), '{"a":1}\n');
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R30: the study definition names every implementation digest', async () => {
  const digests = await implementationDigests();
  assert.deepEqual(Object.keys(digests).sort(), [...R30_IMPLEMENTATIONS].sort());
  for (const [file, digest] of Object.entries(digests)) {
    assert.match(digest, /^[0-9a-f]{64}$/, `${file} has no digest`);
  }
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r30-study-'));
  try {
    const results = await writeStudyDefinition({
      directory,
      report: { implementations: digests },
    });
    assert.deepEqual(
      results.map((entry) => entry.name).sort(),
      ['README.txt', 'arm-A.json', 'arm-B.json', 'arm-C.json', 'arm-D.json',
        'implementations.sha256', 'plan.json'].sort(),
    );
    assert.equal(results.every((entry) => entry.written === true), true);
    const plan = JSON.parse(await readFile(path.join(directory, 'plan.json'), 'utf8'));
    assert.equal(plan.digest, planDigest());
    assert.equal(plan.plan.releaseTrustBasis, null);
    const readme = await readFile(path.join(directory, 'README.txt'), 'utf8');
    assert.match(readme, /RELEASE_TRUST_BASIS = null/);
    assert.match(readme, /No provider request/);
  } finally {
    await rm(directory, { recursive: true, force: true });
  }
});

test('TK-14/R30: the prepared artefacts on disk match the live plan', async (tracker) => {
  // `/artifacts/` is a **run output** by the repository's own policy, so a
  // fresh checkout does not carry it. The plan is reproducible from the
  // module — that is what the digest is for — and where the artefacts of a
  // real preflight exist, they must name the same digest.
  const file = path.resolve(REPO, 'artifacts/tk14-r30/study/plan.json');
  const text = await readFile(file, 'utf8').catch(() => null);
  if (text === null) {
    tracker.skip('no preflight artefacts on disk (run scripts/tk14-r30-preflight.mjs --study …)');
    return;
  }
  const plan = JSON.parse(text);
  assert.equal(plan.digest, planDigest());
  assert.equal(plan.plan.releaseTrustBasis, null);
  assert.equal(plan.plan.budget.maxRequests, R30_BUDGET.maxRequests);
});
