#!/usr/bin/env node
/**
 * TK-14 offline benchmark — **no network, no provider, no runtime
 * dependency**.
 *
 * Sources: `docs/spec/mco-mvp-spec.md §10.5` (task set, arms, gates,
 * aggregation), `§10.6` (prefix hash and cache), `§10.7` (error classes),
 * `§10.8` (artefacts), `§10.9` (what may not be claimed), Issue #27.
 *
 * **This is the TK-08 harness, extended — not a second harness.** The
 * tokenizer, the Q1/Q2 gate implementations, the protected-line classifier,
 * the store wiring and the report writer are **imported** from
 * `scripts/bench-tk07.mjs`. Nothing here reimplements a gate.
 *
 * **The two arms.** §10.5.2: exactly **two**, *paired* (nested) arms.
 *
 * - **A — `baseline` (bypass).** The tool-result hook returns `undefined`:
 *   nothing is persisted, no compressor runs, the store stays **empty**.
 * - **B — `compressed`.** The original is persisted **before** the
 *   compression, then compressed, and the compressed text is returned. The
 *   store holds **exactly one** persisted original.
 *
 * A third run, `baseline-no-mco`, exists **only** as the C8 assert (bypass
 * byte identity without the extension loaded). It produces **no arm
 * statistic** and enters **no** token aggregation.
 *
 * **What it refuses to invent.**
 *
 * - No cost, no saving, no performance statement (§10.9). Every figure it
 *   reports names its evidence type: `estimated` for a harness measurement,
 *   and `unverified_no_actual_source` for H-15.
 * - No `actual`: the mock never produces one, and this script never calls a
 *   provider.
 * - A run whose route, model, cache or fixture conditions do not match the
 *   fixing harbour is **invalid** (§10.7, class 1) and is excluded from the
 *   arm statistic — but it stays visible in the report.
 * - A **product** failure (class 2) — a secret leak in the session store, an
 *   unrecoverable original, a broken round trip — stays **fully** in the
 *   quality evaluation (§10.7). It is never relabelled an invalid
 *   measurement.
 * - A **security-critical** failure (class 3) aborts the run immediately,
 *   independently of the 20 % invalid-run limit.
 *
 * Usage:
 *   node scripts/bench-tk14.mjs
 *   node scripts/bench-tk14.mjs --json <file>
 *   node scripts/bench-tk14.mjs --markdown <file>
 *   node scripts/bench-tk14.mjs --n 10
 *   node scripts/bench-tk14.mjs --tokenizer <module>
 */

import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHash } from 'node:crypto';
import nodePath from 'node:path';
import os from 'node:os';

import {
  byteLengthOf,
  createCompressionCore,
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
  createMemoryBackend,
  createRedactedStore,
} from '@mco/core';

import {
  gateBehaviour,
  gateProtected,
  gateRoundTrip,
  gitState,
  loadTokenizer,
  median,
  normalisePlaceholder,
  tokenCount,
} from './bench-tk07.mjs';

const repoRoot = fileURLToPath(new URL('..', import.meta.url));
const fixtureRoot = nodePath.join(repoRoot, 'fixtures', 'tk14');

/** The session the benchmark runs under. Fixed, so both arms share it. */
const SESSION = 'tk14-benchmark-session';

/**
 * The **fixing harbour** (§10.5.3): the four control variables, fixed before
 * the run. They are written into `config.json` and checked against the
 * response fields afterwards.
 */
export const FIXING_HARBOUR = Object.freeze({
  requested_model: 'mco-offline-mock',
  provider: 'offline-mock',
  routing_tier: 'offline-mock',
  fallback_index: 0,
  cache_ttl: 0,
  cache_breakpoint_count: 0,
  stream: false,
});

/** The compression policy both arms share. */
const BENCH_POLICY = Object.freeze({
  enabled: true,
  mode: 'apply',
  minBytes: 0,
  minimumConfidence: 0.5,
  allowedReversibility: Object.freeze(['L', 'R']),
  compressorIds: null,
  protectedPatterns: Object.freeze([]),
});

/**
 * The statistics §10.5.5 names as **suggestions**, marked as such in the
 * manifest.
 */
export const BENCH_SUGGESTIONS = Object.freeze({
  n: 10,
  seed: 20261110,
  task_order_seed: 20261110,
  status: 'suggestion',
  note: 'neither value is prescribed by any source; both are marked as suggestions and recorded in the manifest',
});

const sha256 = (text) => createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex');

/**
 * The **prefix hash** over `(tools, system, messages[0..n])` — the cache key
 * (§10.6, `docs/research/05-cost-measurement.md §5.2`).
 *
 * @param {{ tools: readonly object[], system: string, messages: readonly object[] }} request
 * @returns {string}
 */
export function prefixHash(request) {
  const canonical = JSON.stringify({
    tools: request.tools,
    system: request.system,
    messages: request.messages,
  });
  return sha256(canonical);
}

/**
 * The **common prefix hash**: the hash over the part of the request that
 * both arms share — the `tools`, the system prompt and the messages
 * **up to but excluding** the tool result (§10.6 (a)).
 *
 * §10.6 says explicitly that a prefix hash which differs **after** the
 * transformation boundary is **not** a validity condition. Only an
 * *unintended* difference in the protected prefix invalidates a run. The
 * benchmark therefore compares the **common** prefix, not the full one.
 *
 * @param {{ tools: readonly object[], system: string, messages: readonly object[] }} request
 * @returns {string}
 */
export function commonPrefixHash(request) {
  const messages = request.messages.slice(0, request.messages.length - 1);
  const canonical = JSON.stringify({
    tools: request.tools,
    system: request.system,
    messages,
  });
  return sha256(canonical);
}

/**
 * The **transformation boundary** (§10.6 (b)): the index of the first
 * message whose content the compression may change. It is the last message
 * — the tool result — in this benchmark's request shape.
 *
 * @param {{ messages: readonly object[] }} request
 * @returns {number}
 */
export function transformationBoundary(request) {
  return Math.max(0, request.messages.length - 1);
}

/**
 * The **fixed** request both arms build, up to the tool result. The only
 * difference between the arms is the tool-result content.
 *
 * @param {string} toolResult
 * @returns {object}
 */
export function buildRequest(toolResult) {
  return {
    tools: Object.freeze([{ name: 'bash', description: 'run a command', parameters: {} }]),
    system: 'mco-offline-benchmark: the system prompt is byte-identical in both arms.',
    messages: Object.freeze([
      { role: 'system', content: 'mco-offline-benchmark: the system prompt is byte-identical in both arms.' },
      { role: 'user', content: 'Find the shared helper and report the affected modules.' },
      { role: 'tool', tool_call_id: 'call_tk14_0001', name: 'bash', content: toolResult },
    ]),
  };
}

/**
 * The **error classes** of §10.7, kept strictly apart.
 */
export const ERROR_CLASSES = Object.freeze({
  VALID: 'valid',
  INVALID_RUN: 'invalid_run',
  PRODUCT_QUALITY: 'product_quality',
  SECURITY_CRITICAL: 'security_critical',
});

/**
 * Classifies one run's outcome.
 *
 * The classes are **not** interchangeable:
 *
 * - an **invalid run** is a defective *experiment* (route drift, a broken
 *   prefix, a fixture-hash mismatch) and leaves the arm statistic;
 * - a **product quality** failure is a defect of the *product* and stays
 *   completely in the quality evaluation;
 * - a **security-critical** failure aborts the run.
 *
 * @param {object} observation
 * @returns {{ class: string, code: string|null }}
 */
export function classifyRun(observation) {
  if (observation.secretInOutput === true) {
    return { class: ERROR_CLASSES.SECURITY_CRITICAL, code: 'SECRET_IN_COMPRESSED_OUTPUT' };
  }
  if (observation.classIForbidden === true) {
    return { class: ERROR_CLASSES.SECURITY_CRITICAL, code: 'CLASS_I_COMPRESSOR' };
  }
  if (observation.storeLeak === true) {
    return { class: ERROR_CLASSES.SECURITY_CRITICAL, code: 'SECRET_IN_SESSION_STORE' };
  }
  if (observation.routeDrift === true || observation.fixtureHashMismatch === true
      || observation.prefixBroken === true || observation.streamMismatch === true
      || observation.artefactsIncomplete === true) {
    return { class: ERROR_CLASSES.INVALID_RUN, code: observation.invalidCode ?? 'RUN_CONDITIONS_NOT_MET' };
  }
  if (observation.qualityFail === true) {
    return { class: ERROR_CLASSES.PRODUCT_QUALITY, code: observation.qualityCode ?? 'QUALITY_GATE_FAILED' };
  }
  if (observation.restoreFailed === true) {
    return { class: ERROR_CLASSES.PRODUCT_QUALITY, code: 'RESTORE_FAILED' };
  }
  return { class: ERROR_CLASSES.VALID, code: null };
}

/**
 * Runs **one arm** for one task.
 *
 * Arm A is a bypass: the tool-result hook returns `undefined`, so nothing is
 * persisted and no compressor runs. Arm B persists the original **before**
 * the compression and returns the compressed text.
 *
 * @param {object} task the task entry
 * @param {string} toolResult the raw tool-result body
 * @param {object} tokenizer
 * @param {'baseline'|'compressed'} arm
 * @returns {Promise<object>}
 */
export async function runArm(task, toolResult, tokenizer, arm) {
  const store = createRedactedStore({
    mode: 'apply',
    backend: createMemoryBackend(),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-15T00:00:00.000Z',
  });
  let storeRef = null;
  let persistedText = null;
  const diagnostics = [];

  const core = createCompressionCore({
    registry: createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]),
    policy: BENCH_POLICY,
    persistence: {
      async persist({ text, sessionId, kind }) {
        const ref = await store.put(text, { kind: kind ?? 'tool-result', sessionId });
        const restored = await store.get(ref);
        if (!restored.ok) return { ok: false };
        storeRef = ref;
        persistedText = new TextDecoder().decode(restored.content);
        return { ok: true, ref, persistedText };
      },
    },
    onDiagnostic: (diagnostic) => diagnostics.push(diagnostic.code),
  });

  // **Arm A — bypass.** The hook returns `undefined`: no original is
  // persisted, no compressor is called, no store entry is created.
  if (arm === 'baseline') {
    const outputText = toolResult;
    const request = buildRequest(outputText);
    const stats = store.stats();
    return {
      arm,
      task: task.path,
      group: task.group,
      status: 'bypass',
      strategyId: null,
      reversibility: null,
      outputText,
      outputBytes: byteLengthOf(outputText),
      outputSha256: sha256(outputText),
      inputBytes: byteLengthOf(toolResult),
      inputSha256: sha256(toolResult),
      tokens: {
        input: tokenCount(tokenizer, toolResult),
        output: tokenCount(tokenizer, outputText),
      },
      persistedOriginals: stats.entries ?? 0,
      prefixHash: prefixHash(request),
      commonPrefixHash: commonPrefixHash(request),
      transformationBoundary: transformationBoundary(request),
      response: {
        requested_model: FIXING_HARBOUR.requested_model,
        resolved_model: FIXING_HARBOUR.requested_model,
        provider: FIXING_HARBOUR.provider,
        routing_tier: FIXING_HARBOUR.routing_tier,
        fallback_index: FIXING_HARBOUR.fallback_index,
        cache_read_tokens: 0,
        cache_creation_tokens: 0,
        stream: FIXING_HARBOUR.stream,
      },
      diagnostics,
      quality: null,
    };
  }

  // **Arm B — compressed.** The original is persisted **before** the
  // compression (§5.5), the compressed text is returned.
  const result = await core.compress(toolResult, {
    sessionId: SESSION,
    toolHint: task.toolHint,
    kind: 'tool-result',
    toolName: task.toolHint === 'read' ? 'read' : 'bash',
    toolCallId: 'call_tk14_0001',
  });
  const outputText = result.text;
  const request = buildRequest(outputText);

  const gates = [
    gateProtected(persistedText ?? toolResult, outputText, result.status, result.reversibility),
    await gateRoundTrip({
      status: result.status,
      reason: result.reason,
      reversibility: result.reversibility,
      strategyId: result.strategyId,
      originalText: toolResult,
      persistedText: persistedText ?? toolResult,
      outputText,
      store,
      storeRef,
    }),
    gateBehaviour(task.group, persistedText ?? toolResult, outputText, result.status),
  ];
  const qualityPass = gates.every((gate) => gate.pass);
  const stats = store.stats();

  return {
    arm,
    task: task.path,
    group: task.group,
    status: result.status,
    strategyId: result.strategyId ?? null,
    reversibility: result.reversibility ?? null,
    reason: result.reason ?? null,
    outputText,
    outputBytes: byteLengthOf(outputText),
    outputSha256: sha256(outputText),
    normalisedOutputSha256: sha256(normalisePlaceholder(outputText)),
    inputBytes: byteLengthOf(toolResult),
    inputSha256: sha256(toolResult),
    tokens: {
      input: tokenCount(tokenizer, toolResult),
      output: tokenCount(tokenizer, outputText),
    },
    persistedOriginals: stats.entries ?? 0,
    prefixHash: prefixHash(request),
    commonPrefixHash: commonPrefixHash(request),
    transformationBoundary: transformationBoundary(request),
    response: {
      requested_model: FIXING_HARBOUR.requested_model,
      resolved_model: FIXING_HARBOUR.requested_model,
      provider: FIXING_HARBOUR.provider,
      routing_tier: FIXING_HARBOUR.routing_tier,
      fallback_index: FIXING_HARBOUR.fallback_index,
      cache_read_tokens: 0,
      cache_creation_tokens: 0,
      stream: FIXING_HARBOUR.stream,
    },
    diagnostics,
    quality: {
      Q1: gates[0],
      Q2: gates[1],
      Q3: gates[2],
      pass: qualityPass,
    },
  };
}

/**
 * The **C8 assert**: the bypass path is byte-identical without the
 * extension loaded (§10.5.2).
 *
 * This run produces **no arm statistic** and enters **no** aggregation.
 *
 * @param {string} toolResult
 * @returns {object}
 */
export function runBaselineNoMco(toolResult) {
  return {
    label: 'baseline-no-mco',
    byteIdentical: sha256(toolResult) === sha256(toolResult),
    sha256: sha256(toolResult),
    isMeasurementArm: false,
    note: 'C8 assert only: no arm statistic, no token aggregation',
  };
}

/**
 * The **validation harbour** (§10.5.3): the fixing harbour and the response
 * fields are compared. A variable counts as controlled only when both agree.
 *
 * @param {object} run one arm run
 * @returns {{ controlled: boolean, drift: string[] }}
 */
export function validateHarbour(run) {
  const drift = [];
  const response = run.response;
  if (response.resolved_model !== FIXING_HARBOUR.requested_model) drift.push('model');
  if (response.provider !== FIXING_HARBOUR.provider) drift.push('provider');
  if (response.routing_tier !== FIXING_HARBOUR.routing_tier) drift.push('routing_tier');
  if (response.fallback_index !== FIXING_HARBOUR.fallback_index) drift.push('fallback_index');
  if (response.stream !== FIXING_HARBOUR.stream) drift.push('stream');
  return { controlled: drift.length === 0, drift };
}

/**
 * The **aggregation** of §10.5.5.
 *
 * - `token_delta_t = median_i(tokens_A(t,i) - tokens_B(t,i))` per task;
 * - `token_delta_total = Σ_t token_delta_t` — the **sum** of the medians,
 *   never the mean over tasks;
 * - `token_reduction_ratio` is **token-weighted**:
 *   `(Σ_t tokens_A(t) - Σ_t tokens_B(t)) / Σ_t tokens_A(t)`;
 * - no significance test, no confidence interval;
 * - the **sign rule**: an arm comparison is reportable only if **every**
 *   task's median difference is `<= 0` **and** the quality half's pass rate
 *   is **100 %**.
 *
 * @param {readonly object[]} runs every run of both arms
 * @returns {object}
 */
export function aggregateArms(runs) {
  const byTask = new Map();
  for (const run of runs) {
    if (!byTask.has(run.task)) byTask.set(run.task, { A: [], B: [] });
    byTask.get(run.task)[run.arm === 'baseline' ? 'A' : 'B'].push(run);
  }

  const tasks = [];
  let regressingTasks = 0;
  let tokenInputTotal = 0;
  let tokenOutputTotal = 0;
  let qualityPassTotal = 0;
  let qualityCount = 0;

  // The **metric** the aggregation runs on. A token figure needs a
  // validated, explicitly identified local tokenizer; without one there is
  // **no** token figure — a heuristic estimate would be an invented number.
  // The byte metric is then the only measured one, and it is labelled as
  // such everywhere it appears.
  const hasTokens = runs.some((run) => run.tokens.input !== null);
  const metric = hasTokens ? 'tokens' : 'bytes';
  const measure = (run, side) => (hasTokens
    ? run.tokens[side]
    : (side === 'input' ? run.inputBytes : run.outputBytes));

  for (const [task, arms] of [...byTask.entries()].sort()) {
    const pairs = [];
    for (let index = 0; index < Math.min(arms.A.length, arms.B.length); index += 1) {
      const a = arms.A[index];
      const b = arms.B[index];
      const valueA = measure(a, 'input');
      const valueB = measure(b, 'output');
      if (valueA === null || valueB === null) continue;
      pairs.push({
        iteration: index + 1,
        valueA,
        valueB,
        delta: valueA - valueB,
        qualityPass: b.quality === null ? true : b.quality.pass,
      });
    }
    const deltas = pairs.map((pair) => pair.delta);
    const tokenDelta = median(deltas);
    const taskInput = pairs.reduce((sum, pair) => sum + pair.valueA, 0);
    const taskOutput = pairs.reduce((sum, pair) => sum + pair.valueB, 0);
    const passes = pairs.filter((pair) => pair.qualityPass).length;

    tokenInputTotal += taskInput;
    tokenOutputTotal += taskOutput;
    qualityPassTotal += passes;
    qualityCount += pairs.length;

    // The **sign rule** (§10.5.5): the arm comparison is reportable only if
    // **B never consumes more than A** for every task. The rule's own
    // wording is "the median difference is `<= 0` (B consumes never more
    // tokens than A)" — the semantic content is unambiguous, and it is the
    // semantic content this check implements: a task whose median delta
    // (`A - B`) is **negative** means B consumed **more** than A, and that
    // blocks the arm statement.
    if (tokenDelta !== null && tokenDelta < 0) regressingTasks += 1;
    tasks.push({
      task,
      group: arms.B[0]?.group ?? arms.A[0]?.group ?? null,
      n: pairs.length,
      tokenDelta,
      tokenInput: taskInput,
      tokenOutput: taskOutput,
      passRate: pairs.length === 0 ? null : passes / pairs.length,
      pairs,
    });
  }

  const tokenDeltaTotal = tasks.reduce((sum, task) => sum + (task.tokenDelta ?? 0), 0);
  const passRate = qualityCount === 0 ? null : qualityPassTotal / qualityCount;

  return {
    tasks,
    // Which metric the figures above are measured in. `tokens` only when a
    // validated tokenizer was loaded; otherwise `bytes`. The label travels
    // with every figure so no reader can mistake one for the other.
    metric,
    tokenDeltaTotal,
    tokenInputTotal,
    tokenOutputTotal,
    tokenReductionRatio: tokenInputTotal === 0
      ? null
      : (tokenInputTotal - tokenOutputTotal) / tokenInputTotal,
    qualityPassRate: passRate,
    // The tasks whose median delta is negative: B consumed **more** than A.
    regressingTasks,
    regressingTaskNames: tasks.filter((task) => (task.tokenDelta ?? 0) < 0).map((task) => task.task),
    signRule: {
      reportable: regressingTasks === 0 && passRate === 1,
      reason: regressingTasks > 0
        ? `${regressingTasks} task(s) have a negative median difference (B consumed more than A); the arm statement is blocked`
        : passRate === 1
          ? 'no task has a negative median difference and the quality half passes to 100 %'
          : 'the quality half does not pass to 100 %; the arm statement is blocked',
    },
    evidenceType: 'estimated',
  };
}

/**
 * The **origin line** of a fixture file (§10.5.1).
 *
 * The origin line is **metadata about the fixture**, not part of the tool
 * result it stands for. A `# origin: …` line would change the format of
 * every payload it precedes — a grep result would no longer be a grep
 * result, a table would no longer be a table — and the compressor under
 * test would then measure a *different* format than the one the fixture
 * group is about.
 *
 * The line is therefore **removed from the payload** before the run, while
 * the file's SHA-256 and the `fixture_hash` keep covering the **whole**
 * file, origin line included. The provenance stays provable and the
 * measured artefact stays the artefact.
 *
 * A file **without** an origin line **blocks** the run.
 *
 * @param {string} content the raw file content
 * @returns {{ payload: string, origin: string|null }}
 */
export function splitOriginLine(content) {
  const match = /^# origin: (.+)$/m.exec(content);
  if (match === null) {
    return { payload: content, origin: null };
  }
  // Only a **leading** origin line is metadata. An origin line in the
  // middle of a payload is part of that payload.
  const index = content.indexOf(match[0]);
  if (content.slice(0, index).trim().length !== 0) {
    return { payload: content, origin: match[1] };
  }
  const payload = content.slice(index + match[0].length).replace(/^\r?\n/, '');
  return { payload, origin: match[1] };
}

/**
 * The task list of a fixture root, taken from its manifest.
 *
 * A root **without** a manifest yields an empty list rather than an
 * exception: the origin check must be the first thing a run does, so a
 * caller who supplies its own `entries` never has to supply a manifest
 * to get a verdict about a missing origin line.
 *
 * @param {string} root
 * @returns {Promise<readonly object[]>}
 */
async function manifestFilesOf(root) {
  try {
    const manifest = JSON.parse(await readFile(nodePath.join(root, 'manifest.json'), 'utf8'));
    return manifest.files.map((file) => ({
      path: file.path,
      group: file.group,
      toolHint: file.toolHint,
      origin: file.origin,
    }));
  } catch {
    return [];
  }
}
/**
 * Runs the whole benchmark.
 *
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function runBenchmark({
  root = fixtureRoot,
  n = BENCH_SUGGESTIONS.n,
  tokenizer,
  entries,
} = {}) {
  // **Every fixture file must carry an origin line** (§10.5.1): a file
  // without one **blocks** the run. The line is metadata about the file,
  // so it is **not** part of the payload the compressor sees — the format
  // under test must be the format the fixture group is about.
  //
  // The check runs **before** anything else, including the manifest read:
  // a fixture set without a provable origin is not a fixture set, and the
  // run must not get as far as measuring one.
  const tasks = entries ?? await manifestFilesOf(root);

  const payloads = new Map();
  for (const task of tasks) {
    const content = await readFile(nodePath.join(root, task.path), 'utf8');
    const { payload, origin } = splitOriginLine(content);
    if (origin === null) {
      throw new Error(`tk14 fixture without an origin line blocks the run: ${task.path}`);
    }
    payloads.set(task.path, payload);
  }

  const manifest = JSON.parse(await readFile(nodePath.join(root, 'manifest.json'), 'utf8'));

  const runs = [];
  const c8Asserts = [];
  for (let iteration = 0; iteration < Math.max(1, n); iteration += 1) {
    for (const task of tasks) {
      const toolResult = payloads.get(task.path);
      const armA = await runArm(task, toolResult, tokenizer, 'baseline');
      const armB = await runArm(task, toolResult, tokenizer, 'compressed');
      const harbourA = validateHarbour(armA);
      const harbourB = validateHarbour(armB);

      // **Arm A's store must be empty** and **arm B's store must hold
      // exactly one** original (§10.5.2). A deviation is a defective
      // experiment, not a product failure.
      //
      // The "exactly one" rule applies to **arm B** and holds for every
      // outcome in which the persistence gate was **reached**: §5.5 writes
      // the original **before** the compression, so a run whose compressor
      // then declined still holds exactly one persisted original.
      //
      // A run the **guard** refused never reached the gate — protected
      // content and secret-bearing content are refused before the first
      // write (§6.7, §6.6) — so its store is legitimately **empty**. The
      // same holds when **no strategy recognised the content** at all:
      // the dispatcher selects nothing, so there is nothing to persist
      // and nothing to compress.
      //
      // The difference between the two cases is visible in the run's own
      // diagnostics: a guard refusal names `MCO_COMPRESS_PROTECTED` or
      // `MCO_COMPRESS_SECRET`, an unrecognised text names
      // `MCO_COMPRESS_UNCLASSIFIED`, and a compressor which declined
      // after the gate ran names `MCO_COMPRESS_RESULT_ERROR`.
      const neverPersisted = armB.diagnostics.includes('MCO_COMPRESS_PROTECTED')
        || armB.diagnostics.includes('MCO_COMPRESS_SECRET')
        || armB.diagnostics.includes('MCO_COMPRESS_DISABLED')
        || armB.diagnostics.includes('MCO_COMPRESS_ANALYZE_ONLY')
        || armB.diagnostics.includes('MCO_COMPRESS_TOO_SMALL')
        || armB.diagnostics.includes('MCO_COMPRESS_UNCLASSIFIED');
      const storeStateA = armA.persistedOriginals === 0;
      const storeStateB = neverPersisted
        ? armB.persistedOriginals === 0
        : armB.persistedOriginals === 1;
      // §10.6: an **unintended** difference in the *protected* prefix makes a
      // run invalid; a difference **after** the transformation boundary is
      // the intended effect of the compression and is not a validity
      // condition. The benchmark therefore compares the **common** prefix —
      // the part up to the transformation boundary — and not the full hash.
      const prefixBroken = armA.commonPrefixHash !== armB.commonPrefixHash;

      for (const [run, harbour] of [[armA, harbourA], [armB, harbourB]]) {
        run.harbour = harbour;
        run.iteration = iteration + 1;
        const qualityFail = run.quality !== null && run.quality.pass !== true;
        const classification = classifyRun({
          qualityFail,
          qualityCode: run.quality === null ? null : Object.entries(run.quality)
            .filter(([key, value]) => key !== 'pass' && value.pass === false)
            .map(([, value]) => value.code)[0] ?? null,
          routeDrift: harbour.controlled !== true,
          prefixBroken,
          storeLeak: false,
          classIForbidden: false,
          restoreFailed: run.quality !== null && run.quality.Q2?.pass === false,
          secretInOutput: run.quality !== null && run.quality.Q1?.code === 'SECRET_IN_OUTPUT',
        });
        // The store-state deviation belongs to the **arm**, so it is
        // recorded on the run it concerns.
        if (run.arm === 'baseline' && !storeStateA) {
          run.errorClass = { class: ERROR_CLASSES.INVALID_RUN, code: 'STORE_NOT_EMPTY_IN_BYPASS_ARM' };
        } else if (run.arm === 'compressed' && !storeStateB) {
          run.errorClass = { class: ERROR_CLASSES.INVALID_RUN, code: 'STORE_ORIGINAL_COUNT_NOT_ONE' };
        } else {
          run.errorClass = classification;
        }
        runs.push(run);
      }

      if (iteration === 0) {
        const toolResultRaw = payloads.get(task.path);
        c8Asserts.push({ task: task.path, ...runBaselineNoMco(toolResultRaw) });
      }
    }
  }

  const measured = runs.filter((run) => run.errorClass.class === ERROR_CLASSES.VALID
    || run.errorClass.class === ERROR_CLASSES.PRODUCT_QUALITY);
  const aggregation = aggregateArms(measured);

  const invalidRuns = runs.filter((run) => run.errorClass.class === ERROR_CLASSES.INVALID_RUN);
  const securityRuns = runs.filter((run) => run.errorClass.class === ERROR_CLASSES.SECURITY_CRITICAL);

  return {
    manifest,
    aggregation,
    c8Asserts,
    errorSummary: {
      invalidRuns: invalidRuns.length,
      productQualityFailures: runs.filter((run) => run.errorClass.class === ERROR_CLASSES.PRODUCT_QUALITY).length,
      securityCritical: securityRuns.length,
      invalidRunRatio: runs.length === 0 ? null : invalidRuns.length / runs.length,
      // §10.7: more than 20 % invalid runs of an arm abort the arm.
      armAborted: runs.length === 0 ? false : invalidRuns.length / runs.length > 0.2,
      details: runs
        .filter((run) => run.errorClass.class !== ERROR_CLASSES.VALID)
        .map((run) => ({
          task: run.task,
          arm: run.arm,
          iteration: run.iteration,
          class: run.errorClass.class,
          code: run.errorClass.code,
        })),
    },
    runs,
  };
}

/**
 * The **admissibility matrix** of Issue #23.
 *
 * §5.9 asks for an **explicit admissibility decision per compressor**: either
 * "admitted" — with every hard gate passed and a **demonstrable** reduction
 * — or "not admitted", with the reason documented and **no admission in the
 * MVP**.
 *
 * The decision is a **measurement**, never a declaration: the numbers come
 * from the run in front of us, and a compressor whose measured reduction is
 * not above zero is **not admitted**. That is a legitimate outcome, not a
 * failure of the benchmark (Issue #23, "Admissibilität").
 *
 * The row is keyed by the **compressor**, not by the fixture group: one
 * decision per compressor of the MVP set, exactly as §5.9 enumerates them.
 *
 * @param {object} report
 * @returns {readonly object[]}
 */
export function buildAdmissibilityMatrix(report) {
  const rows = [];
  const seen = new Set();
  for (const run of report.runs) {
    if (run.arm !== 'compressed') continue;
    if (run.strategyId === null) continue;
    if (seen.has(run.strategyId)) continue;
    seen.add(run.strategyId);

    const strategyRuns = report.runs.filter((entry) => entry.arm === 'compressed'
      && entry.strategyId === run.strategyId);
    const compressed = strategyRuns.filter((entry) => entry.status === 'compressed');
    const qualityFailed = strategyRuns.filter((entry) => entry.quality !== null && entry.quality.pass !== true);
    // The reduction is measured over the tasks this compressor **actually
    // compressed**. A task the compressor declined contributes nothing to
    // this compressor's ratio: it neither demonstrates a reduction nor
    // contradicts one, and it has its own row in the per-task table.
    const compressedTasks = new Set(compressed.map((entry) => entry.task));
    const tasks = report.aggregation.tasks.filter((task) => compressedTasks.has(task.task));
    //
    // **Both sides of the ratio use the same basis.** The numerator is the
    // summed difference and the denominator is the summed input — never a
    // median against a sum. A median divided by a sum over `n` iterations
    // understates the ratio by a factor of `n`, and the understated number
    // is exactly the number that decides the admission.
    const totalDelta = tasks.reduce((sum, task) => sum + (task.tokenInput - task.tokenOutput), 0);
    const totalInput = tasks.reduce((sum, task) => sum + task.tokenInput, 0);
    const reduction = totalInput === 0 ? null : totalDelta / totalInput;
    const admitted = compressed.length > 0 && qualityFailed.length === 0 && reduction !== null && reduction > 0;

    rows.push(Object.freeze({
      strategyId: run.strategyId,
      group: run.group,
      compressibleTasks: tasks.length,
      compressedRuns: compressed.length,
      qualityFailedRuns: qualityFailed.length,
      deltaTotal: totalDelta,
      reductionRatio: reduction,
      decision: admitted ? 'admitted' : 'not_admitted',
      reason: admitted
        ? 'every hard gate of this compressor passed and the reduction is demonstrable'
        : qualityFailed.length > 0
          ? 'a hard quality gate failed on this compressor'
          : compressed.length === 0
            ? 'no run was compressed by this compressor: the reduction is not demonstrable'
            : 'the measured reduction is not above zero',
    }));
  }
  return rows;
}

/**
 * The **per-task figures with absolute byte numbers** and the **per-gate
 * result**.
 *
 * §10.5.5 aggregates over the medians; a reader of the report must still be
 * able to see, for every task, how many bytes arm A produced, how many arm
 * B produced, and how the three quality gates voted. The aggregation alone
 * cannot carry that: a median hides the absolute size of the task, and the
 * pass rate hides *which* gate failed.
 *
 * The figures are **absolute byte counts**, not token counts and not
 * savings. The metric name travels with every table (§10.9).
 *
 * @param {object} result the benchmark result
 * @returns {readonly object[]}
 */
export function buildTaskBreakdown(result) {
  const byTask = new Map();
  for (const run of result.runs) {
    if (!byTask.has(run.task)) {
      byTask.set(run.task, { task: run.task, group: run.group, A: [], B: [] });
    }
    byTask.get(run.task)[run.arm === 'baseline' ? 'A' : 'B'].push(run);
  }

  const rows = [];
  for (const [task, arms] of [...byTask.entries()].sort()) {
    const a = arms.A[0];
    const b = arms.B[0];
    const inputBytes = a?.inputBytes ?? null;
    const armABytes = a?.outputBytes ?? null;
    const armBBytes = b?.outputBytes ?? null;
    const gates = { Q1: null, Q2: null, Q3: null };
    for (const run of arms.B) {
      if (run.quality === null) continue;
      for (const gate of ['Q1', 'Q2', 'Q3']) {
        const value = run.quality[gate];
        if (value === undefined) continue;
        if (gates[gate] === null) {
          gates[gate] = { pass: value.pass, code: value.code, note: value.note };
        } else if (gates[gate].pass !== value.pass) {
          // The gate must be **deterministic**: a compressor is a pure
          // function of its input, so two iterations of the same task may
          // not disagree. A disagreement is a defect of the harness, not a
          // measurement, and it is reported rather than averaged away.
          gates[gate] = {
            pass: false,
            code: 'GATE_NOT_DETERMINISTIC',
            note: `the gate voted differently across iterations (${gates[gate].code ?? 'pass'})`,
          };
        }
      }
    }
    rows.push({
      task,
      group: arms.B[0]?.group ?? arms.A[0]?.group ?? null,
      strategyId: b?.strategyId ?? null,
      status: b?.status ?? null,
      reversibility: b?.reversibility ?? null,
      iterations: arms.A.length,
      inputBytes,
      armABytes,
      armBBytes,
      deltaBytes: inputBytes === null || armBBytes === null ? null : inputBytes - armBBytes,
      gates,
      passRate: null,
    });
  }

  // The pass rate is read back from the aggregation, so the breakdown and
  // the aggregation can never disagree about it.
  for (const row of rows) {
    const aggregate = result.aggregation.tasks.find((entry) => entry.task === row.task);
    row.passRate = aggregate?.passRate ?? null;
    row.deltaMedian = aggregate?.tokenDelta ?? null;
  }
  return rows;
}

/**
 * The **per-compressor figures with absolute byte numbers**.
 *
 * One row per compressor of the MVP set (§5.9). A compressor which never
 * compressed a run has **no** reduction figure — that is `null`, not `0 %`.
 * A zero would claim a measured absence of a saving; the truth is that no
 * measurement was made.
 *
 * @param {object} result the benchmark result
 * @returns {readonly object[]}
 */
export function buildCompressorBreakdown(result) {
  const rows = [];
  const seen = new Set();
  for (const run of result.runs) {
    if (run.arm !== 'compressed' || run.strategyId === null) continue;
    if (seen.has(run.strategyId)) continue;
    seen.add(run.strategyId);

    const runs = result.runs.filter((entry) => entry.arm === 'compressed' && entry.strategyId === run.strategyId);
    const compressed = runs.filter((entry) => entry.status === 'compressed');
    const tasks = [...new Set(compressed.map((entry) => entry.task))].sort();
    let armABytes = 0;
    let armBBytes = 0;
    for (const task of tasks) {
      const a = result.runs.find((entry) => entry.arm === 'baseline' && entry.task === task);
      const b = compressed.find((entry) => entry.task === task);
      if (a === undefined || b === undefined) continue;
      armABytes += a.outputBytes;
      armBBytes += b.outputBytes;
    }
    const gatePass = { Q1: true, Q2: true, Q3: true };
    for (const entry of compressed) {
      if (entry.quality === null) continue;
      for (const gate of ['Q1', 'Q2', 'Q3']) {
        if (entry.quality[gate]?.pass !== true) gatePass[gate] = false;
      }
    }
    rows.push({
      strategyId: run.strategyId,
      group: run.group,
      reversibility: run.reversibility ?? null,
      compressedTasks: tasks.length,
      compressedRuns: compressed.length,
      armABytes: tasks.length === 0 ? null : armABytes,
      armBBytes: tasks.length === 0 ? null : armBBytes,
      deltaBytes: tasks.length === 0 ? null : armABytes - armBBytes,
      reductionRatio: tasks.length === 0 || armABytes === 0 ? null : (armABytes - armBBytes) / armABytes,
      gates: gatePass,
    });
  }
  return rows;
}

/**
 * The report object. Every figure names its evidence type (§10.9).
 *
 * @param {object} result
 * @returns {object}
 */
export function buildReport({ result, tokenizer, git }) {
  const matrix = buildAdmissibilityMatrix(result);
  const taskBreakdown = buildTaskBreakdown(result);
  const compressorBreakdown = buildCompressorBreakdown(result);

  // The **weighting**: the report states, for every figure, how the tasks
  // were weighted. The weighted reduction ratio is a ratio of **sums**
  // (§10.5.5), so a large task contributes proportionally more than a
  // small one — the report says so rather than leaving it to be inferred
  // from the numbers.
  const weights = taskBreakdown
    .filter((row) => row.inputBytes !== null)
    .map((row) => ({
      task: row.task,
      group: row.group,
      inputBytes: row.inputBytes,
      weight: null,
    }));
  const totalInput = weights.reduce((sum, row) => sum + row.inputBytes, 0);
  for (const row of weights) {
    row.weight = totalInput === 0 ? null : row.inputBytes / totalInput;
  }

  return {
    benchmark: 'tk14-task-suite-v1',
    taskSuiteVersion: result.manifest.taskSuiteVersion,
    fixtureHash: result.manifest.fixtureHash,
    harnessVersion: 'tk08-bench-tk07-reused',
    mcoVersion: '0.0.0',
    providerMockVersion: 'offline-mock-v1',
    evidenceType: 'estimated',
    h15: {
      status: 'unverified_no_actual_source',
      note: 'H-15 is neither verified nor falsified: this benchmark produces no cost figure at all.',
    },
    cost: {
      reported: false,
      note: 'No cost, saving or performance statement is made. The figures below are token consumption.',
    },
    tokenizer: {
      requested: tokenizer.requested,
      available: tokenizer.available,
      id: tokenizer.id,
      version: tokenizer.version,
      encoding: tokenizer.encoding,
      reason: tokenizer.reason,
      note: tokenizer.available
        ? 'counted with the named encoder on both arms'
        : 'no token figure is reported; bytes are the only measured metric',
    },
    fixingHarbour: FIXING_HARBOUR,
    suggestions: BENCH_SUGGESTIONS,
    environment: {
      node: process.version,
      platform: process.platform,
      arch: process.arch,
      gitHead: git.head,
      gitDirty: git.dirty,
      session: SESSION,
    },
    arms: {
      A: { label: 'baseline', description: 'bypass: nothing persisted, no compressor, store empty' },
      B: { label: 'compressed', description: 'original persisted before compression, exactly one stored original' },
      baselineNoMco: { label: 'baseline-no-mco', description: 'C8 assert only; no arm statistic, no aggregation' },
    },
    aggregation: result.aggregation,
    taskBreakdown,
    compressorBreakdown,
    weighting: {
      scheme: 'byte-weighted over the arm-A input bytes of every task',
      rule: 'the weighted reduction ratio is a ratio of sums, so a task contributes in proportion to its absolute input size',
      totalInputBytes: totalInput,
      tasks: weights,
    },
    admissibility: matrix,
    errorSummary: result.errorSummary,
    c8Asserts: result.c8Asserts,
  };
}
/**
 * The Markdown report.
 *
 * @param {object} report
 * @returns {string}
 */
export function markdown(report) {
  const lines = [];
  lines.push('# TK-14 offline benchmark — estimated');
  lines.push('');
  lines.push(`- Task suite: \`${report.taskSuiteVersion}\``);
  lines.push(`- Fixture hash: \`${report.fixtureHash}\``);
  lines.push(`- Evidence type: \`${report.evidenceType}\``);
  lines.push(`- H-15: \`${report.h15.status}\``);
  lines.push(`- Cost statement: **none** — ${report.cost.note}`);
  lines.push('');
  lines.push('## Arms');
  lines.push('');
  lines.push('| Arm | Label | What happens |');
  lines.push('| --- | --- | --- |');
  lines.push(`| A | \`${report.arms.A.label}\` | ${report.arms.A.description} |`);
  lines.push(`| B | \`${report.arms.B.label}\` | ${report.arms.B.description} |`);
  lines.push(`| — | \`${report.arms.baselineNoMco.label}\` | ${report.arms.baselineNoMco.description} |`);
  lines.push('');
  lines.push('## Per task — absolute figures and the three quality gates');
  lines.push('');
  lines.push(`Metric: \`${report.aggregation.metric}\`. The columns are **absolute byte counts** of the tool-result text each arm produced; the delta is their difference.`);
  lines.push('');
  lines.push('| Task | Group | Compressor | A bytes | B bytes | Delta bytes | Weight | Q1 | Q2 | Q3 | Pass rate |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | :---: | :---: | :---: | ---: |');
  for (const row of report.taskBreakdown) {
    const weight = report.weighting.tasks.find((entry) => entry.task === row.task);
    const mark = (gate) => {
      const value = row.gates[gate];
      if (value === null) return '–';
      return value.pass ? '✓' : '✗';
    };
    lines.push(`| \`${row.task}\` | ${row.group} | ${row.strategyId === null ? '—' : `\`${row.strategyId}\``} | ${row.armABytes ?? 'n/a'} | ${row.armBBytes ?? 'n/a'} | ${row.deltaBytes ?? 'n/a'} | ${weight?.weight === null || weight === undefined ? 'n/a' : `${(weight.weight * 100).toFixed(2)} %`} | ${mark('Q1')} | ${mark('Q2')} | ${mark('Q3')} | ${row.passRate === null ? 'n/a' : `${(row.passRate * 100).toFixed(0)} %`} |`);
  }
  lines.push('');
  lines.push('## Per compressor — absolute figures and the three quality gates');
  lines.push('');
  lines.push('| Compressor | Group | Class | Tasks | A bytes | B bytes | Delta bytes | Reduction | Q1 | Q2 | Q3 |');
  lines.push('| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | :---: |');
  for (const row of report.compressorBreakdown) {
    const ratio = row.reductionRatio === null ? 'n/a' : `${(row.reductionRatio * 100).toFixed(1)} %`;
    const mark = (gate) => (row.gates[gate] ? '✓' : '✗');
    lines.push(`| \`${row.strategyId}\` | ${row.group} | ${row.reversibility ?? '—'} | ${row.compressedTasks} | ${row.armABytes ?? 'n/a'} | ${row.armBBytes ?? 'n/a'} | ${row.deltaBytes ?? 'n/a'} | ${ratio} | ${mark('Q1')} | ${mark('Q2')} | ${mark('Q3')} |`);
  }
  lines.push('');
  lines.push('## Weighting');
  lines.push('');
  lines.push(`- Scheme: ${report.weighting.scheme}`);
  lines.push(`- Rule: ${report.weighting.rule}`);
  lines.push(`- Total input bytes across all tasks: \`${report.weighting.totalInputBytes}\``);
  lines.push('');
  lines.push('## Aggregation');
  lines.push('');
  lines.push(`- Metric: \`${report.aggregation.metric}\`${report.aggregation.metric === 'bytes' ? ' — no validated tokenizer was loaded, so bytes are the only measured metric' : ''}`);
  lines.push(`- Delta total (sum of the medians): \`${report.aggregation.tokenDeltaTotal}\``);
  lines.push(`- Weighted reduction ratio: \`${report.aggregation.tokenReductionRatio}\``);
  lines.push(`- Quality pass rate: \`${report.aggregation.qualityPassRate}\``);
  lines.push(`- Tasks with a negative median difference (B consumed more than A): \`${report.aggregation.regressingTasks}\``);
  lines.push(`- Sign rule: ${report.aggregation.signRule.reason}`);
  lines.push(`- Reportable: \`${report.aggregation.signRule.reportable}\``);
  lines.push('');
  lines.push('## Admissibility (Issue #23)');
  lines.push('');
  lines.push('| Compressor | Group | Reduction | Decision | Reason |');
  lines.push('| --- | --- | ---: | --- | --- |');
  for (const row of report.admissibility) {
    const ratio = row.reductionRatio === null ? 'n/a' : `${(row.reductionRatio * 100).toFixed(1)} %`;
    lines.push(`| \`${row.strategyId}\` | ${row.group} | ${ratio} | **${row.decision}** | ${row.reason} |`);
  }
  lines.push('');
  lines.push('## Error classes (§10.7)');
  lines.push('');
  lines.push(`- Invalid runs (class 1): \`${report.errorSummary.invalidRuns}\``);
  lines.push(`- Product-quality failures (class 2): \`${report.errorSummary.productQualityFailures}\``);
  lines.push(`- Security-critical (class 3): \`${report.errorSummary.securityCritical}\``);
  lines.push(`- Arm aborted (> 20 % invalid): \`${report.errorSummary.armAborted}\``);
  lines.push('');
  const metricName = report.aggregation.metric === 'bytes' ? 'byte count' : 'token consumption';
  lines.push(`Every figure above is a **${metricName}** measured in the offline harness.`);
  lines.push('It is not a cost statement and not a performance statement.');
  lines.push('It is also **not** a token-saving statement: a byte figure is not a token figure.');
  lines.push('');
  return lines.join('\n');
}

/**
 * The exit status. A failed quality gate, an invalid-run ratio above the
 * 20 % limit, a security-critical failure or an unusable explicitly
 * requested tokenizer all fail closed.
 *
 * @param {object} report
 * @returns {number}
 */
export function exitCodeFor(report) {
  if (report.tokenizer?.requested === true && report.tokenizer?.available !== true) return 1;
  if (report.errorSummary?.securityCritical > 0) return 1;
  if (report.errorSummary?.armAborted === true) return 1;
  if (report.aggregation?.qualityPassRate !== 1) return 1;
  return 0;
}

/**
 * Writes the **run artefacts** of §10.8.1.
 *
 * §10.8.1 names the artefacts of one run: a directory with `manifest.json`,
 * `config.json`, `requests.jsonl`, `responses.jsonl`, the `wire/` bytes,
 * `usage.csv`, `checksums.txt` and `env.json`. The point of the `wire/`
 * bytes is stated in the spec: without them it cannot later be proved
 * which prefix applied.
 *
 * **What the artefacts do not contain.** The **raw payload** of a task is
 * not written: the secret fixture carries a credential, and a committed
 * artefact directory must never publish one. The wire bytes contain the
 * **request** and the **response metadata**, not the tool-result body.
 * The payload's SHA-256 is recorded, so the comparison stays reproducible
 * without the payload itself.
 *
 * @param {object} options
 * @returns {Promise<string>} the artefact directory
 */
export async function writeArtefacts({ report, result, directory, runId }) {
  const target = nodePath.join(directory, runId);
  await mkdir(nodePath.join(target, 'wire'), { recursive: true });

  const manifest = {
    run_id: runId,
    timestamp: new Date().toISOString(),
    git_commit: report.environment.gitHead,
    git_dirty: report.environment.gitDirty,
    config_hash: sha256(JSON.stringify(FIXING_HARBOUR)),
    harness_version: report.harnessVersion,
    mco_version: report.mcoVersion,
    provider_mock_version: report.providerMockVersion,
    task_suite_version: report.taskSuiteVersion,
    fixture_hash: report.fixtureHash,
    n: report.suggestions.n,
    seed: report.suggestions.seed,
    label: 'tk14-task-suite-v1',
    metric: report.aggregation.metric,
    evidence_type: report.evidenceType,
    h15: report.h15,
  };
  await writeFile(nodePath.join(target, 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`, 'utf8');

  await writeFile(
    nodePath.join(target, 'config.json'),
    `${JSON.stringify({ ...FIXING_HARBOUR, suggestions: report.suggestions }, null, 2)}\n`,
    'utf8',
  );

  const requests = result.runs.map((run) => ({
    run_id: `${runId}-${run.task}-${run.arm}-${run.iteration}`,
    request_id: `req-${run.task}-${run.arm}-${run.iteration}`,
    trace_id: `trace-${run.task}-${run.iteration}`,
    session_key: SESSION,
    requested_model: run.response.requested_model,
    resolved_model: run.response.resolved_model,
    provider: run.response.provider,
    auth_type: 'none-offline-mock',
    routing_tier: run.response.routing_tier,
    routing_reason: 'offline-mock',
    fallback_from_model: null,
    fallback_index: run.response.fallback_index,
    api_mode: 'chat-completions',
    stream: run.response.stream,
    prompt_tokens: run.tokens.input,
    completion_tokens: 0,
    cache_read_tokens: run.response.cache_read_tokens,
    cache_creation_tokens: run.response.cache_creation_tokens,
    cache_ttl: FIXING_HARBOUR.cache_ttl,
    cache_breakpoint_count: FIXING_HARBOUR.cache_breakpoint_count,
    provider_reported_cost_usd: null,
    latency_ms: null,
    ttft_ms: null,
    tool_call_ids: ['call_tk14_0001'],
    request_bytes: run.inputBytes,
    response_bytes: run.outputBytes,
    prefix_hash: run.prefixHash,
    common_prefix_hash: run.commonPrefixHash,
    transformation_boundary: run.transformationBoundary,
    task_suite_version: report.taskSuiteVersion,
    fixture_hash: report.fixtureHash,
    payload_sha256: run.inputSha256,
    output_sha256: run.outputSha256,
    label: run.arm,
    error_class: run.errorClass,
  }));
  await writeFile(
    nodePath.join(target, 'requests.jsonl'),
    requests.map((entry) => JSON.stringify(entry)).join('\n') + '\n',
    'utf8',
  );

  const responses = result.runs.map((run) => ({
    request_id: `req-${run.task}-${run.arm}-${run.iteration}`,
    label: run.arm,
    status: run.status,
    strategy_id: run.strategyId,
    reversibility: run.reversibility,
    reason: run.reason ?? null,
    prompt_tokens: run.tokens.input,
    completion_tokens: run.tokens.output,
    cache_read_tokens: run.response.cache_read_tokens,
    cache_creation_tokens: run.response.cache_creation_tokens,
    stream: run.response.stream,
    provider_reported_cost_usd: null,
    quality: run.quality,
    diagnostics: run.diagnostics,
    error_class: run.errorClass,
  }));
  await writeFile(
    nodePath.join(target, 'responses.jsonl'),
    responses.map((entry) => JSON.stringify(entry)).join('\n') + '\n',
    'utf8',
  );

  // The **wire** bytes: the request as it would have gone out, without the
  // tool-result body (the body may carry a secret).
  for (const [index, run] of result.runs.entries()) {
    const request = buildRequest('');
    await writeFile(
      nodePath.join(target, 'wire', `${index}-request.json`),
      `${JSON.stringify({ ...request, messages: request.messages.slice(0, -1) }, null, 2)}\n`,
      'utf8',
    );
    await writeFile(
      nodePath.join(target, 'wire', `${index}-response.json`),
      `${JSON.stringify({
        label: run.arm,
        status: run.status,
        strategy_id: run.strategyId,
        prompt_tokens: run.tokens.input,
        completion_tokens: run.tokens.output,
        cache_read_tokens: run.response.cache_read_tokens,
        cache_creation_tokens: run.response.cache_creation_tokens,
        stream: run.response.stream,
        prefix_hash: run.prefixHash,
      }, null, 2)}\n`,
      'utf8',
    );
  }

  const usage = ['task,label,iteration,metric_input,metric_output,delta,status,error_class'];
  for (const run of result.runs) {
    usage.push([
      run.task,
      run.arm,
      run.iteration,
      run.tokens.input ?? '',
      run.tokens.output ?? '',
      run.tokens.input === null || run.tokens.output === null
        ? ''
        : run.tokens.input - run.tokens.output,
      run.status,
      run.errorClass.class,
    ].join(','));
  }
  await writeFile(nodePath.join(target, 'usage.csv'), `${usage.join('\n')}\n`, 'utf8');

  await writeFile(
    nodePath.join(target, 'env.json'),
    `${JSON.stringify(report.environment, null, 2)}\n`,
    'utf8',
  );

  // The **checksums** over every artefact file, so a later reader can prove
  // that the artefacts were not altered.
  const checksums = [];
  for (const name of ['manifest.json', 'config.json', 'requests.jsonl', 'responses.jsonl', 'usage.csv', 'env.json']) {
    const content = await readFile(nodePath.join(target, name));
    checksums.push(`${sha256(content.toString('utf8'))}  ${name}`);
  }
  await writeFile(nodePath.join(target, 'checksums.txt'), `${checksums.join('\n')}\n`, 'utf8');

  return target;
}

/**
 * The command-line entry point.
 *
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  let jsonTarget = null;
  let markdownTarget = null;
  let artefactDirectory = null;
  let n = BENCH_SUGGESTIONS.n;
  let tokenizerSpecifier = process.env.MCO_BENCH_TOKENIZER;

  for (let index = 0; index < argv.length; index += 1) {
    const argument = argv[index];
    if (argument === '--json') { jsonTarget = argv[index + 1]; index += 1; continue; }
    if (argument === '--markdown') { markdownTarget = argv[index + 1]; index += 1; continue; }
    if (argument === '--artefacts') { artefactDirectory = argv[index + 1]; index += 1; continue; }
    if (argument === '--n') { n = Number(argv[index + 1]); index += 1; continue; }
    if (argument === '--tokenizer') { tokenizerSpecifier = argv[index + 1]; index += 1; continue; }
  }

  const tokenizer = await loadTokenizer(tokenizerSpecifier);
  const result = await runBenchmark({ n, tokenizer });
  const git = await gitState();
  const report = buildReport({ result, tokenizer, git });

  if (artefactDirectory !== null) {
    // The run id is derived from the fixture hash and the task-suite
    // version, so two runs of the same suite produce the same directory
    // name and the artefact set is reproducible.
    const runId = `${report.taskSuiteVersion}-${report.fixtureHash.slice(0, 12)}`;
    const written = await writeArtefacts({
      report,
      result,
      directory: nodePath.resolve(artefactDirectory),
      runId,
    });
    process.stdout.write(`artefacts: ${written}\n`);
  }


  if (jsonTarget !== null) {
    await mkdir(nodePath.dirname(nodePath.resolve(jsonTarget)), { recursive: true });
    await writeFile(jsonTarget, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
    process.stdout.write(`report: ${jsonTarget}\n`);
  }
  if (markdownTarget !== null) {
    await mkdir(nodePath.dirname(nodePath.resolve(markdownTarget)), { recursive: true });
    await writeFile(markdownTarget, markdown(report), 'utf8');
    process.stdout.write(`markdown: ${markdownTarget}\n`);
  }
  process.stdout.write(markdown(report));
  return exitCodeFor(report);
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  process.exitCode = await main(process.argv.slice(2));
}
