#!/usr/bin/env node
/**
 * TK-14 / R13 — the **controlled reproducibility** of the token saving.
 *
 * ## What this file is for
 *
 * The ninth live test observed a controlled token saving of 79.22 % — in
 * **one** pair. One pair is a *first controlled finding*, not a
 * reproducibility proof: the variance of the model is not measured, and a
 * single observation cannot say whether the effect survives a different
 * **order** of the two arms.
 *
 * This file prepares **three** independent controlled A/B pairs:
 *
 * | pair | first arm | second arm |
 * | --- | --- | --- |
 * | 1 | original | MCO |
 * | 2 | MCO | original |
 * | 3 | original | MCO |
 *
 * The **order** is prescribed, because the order is a confound: the
 * second arm of a pair may profit from a prefix the first arm warmed.
 * Pair 2 puts the MCO arm first, so the sample contains both orders and
 * the analysis can show whether the order moved the result.
 *
 * ## What is frozen
 *
 * The benchmark is the **ninth live test**, unchanged:
 *
 * - the R10 controlled context replay (the contexts, the task, the
 *   generation parameters, the tool placement);
 * - the R11 response contract and the egress ledger;
 * - the R12 corrected HTTP transport;
 * - the MiniMax M3 subscription route, the `text` message format;
 * - the R3 log fixture of 39 325 byte;
 * - the compressed output the **MCO host really published**.
 *
 * The compression strategy is not touched. The reference of the ninth run
 * is **pinned by constants** in this file and is cross-checked against the
 * stored artefact and against the fresh preparation, so a drift of the
 * benchmark is a **named** finding and not a silent change of the
 * experiment.
 *
 * ## What the run refuses
 *
 * - **No provider call without a new E3 release.** The default mode is
 *   the offline preflight. The ninth release covered **one** pair and is
 *   consumed; this experiment needs its own release.
 * - **No more than six requests in total**, across all three pairs and
 *   across **several processes**: the budget of this experiment is
 *   **persistent** (`PersistentEgressBudget`), so a restart of the pilot
 *   cannot buy a second budget.
 * - **No retry, no fallback route, no second provider probe.** The
 *   transport of R10 already has these properties and is used unchanged.
 * - **No compensation.** A pair which fails is documented as failed; it is
 *   not repeated.
 *
 * ## What ends a run
 *
 * | # | condition | consequence |
 * | --- | --- | --- |
 * | 1 | a technically unusable answer | the run stops, the ledger and the measurements stay |
 * | 2 | a missing provider usage | the run stops, the ledger and the measurements stay |
 * | 3 | a quality loss | the pair is documented as **not successful** and the run stops for review |
 *
 * Usage:
 *   node scripts/tk14-r13-reproducibility.mjs --omp <absolute path to omp>
 *   node scripts/tk14-r13-reproducibility.mjs --omp <path> \
 *     --model manifest/minimax/MiniMax-M3-subscription \
 *     --endpoint http://100.64.0.10:2100/v1 \
 *     --e3-approval <token> --human-e3-approved --access-model flat_rate \
 *     --max-requests 6
 */

import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  REPLAY_ARMS,
  REPLAY_CODES,
  REPLAY_GENERATION,
  REPLAY_LIMITS,
  REPLAY_PLACEMENTS,
  REPLAY_ROUTE,
  buildReplayContexts,
  buildReplayMessages,
  checkRoute,
  compareReplayContexts,
  contextMeta,
  measurementOf,
  prepareFromHook,
  prepareFromHost,
  replayRequest,
  separationBlock,
  stripStoreReference,
  wireModelOf,
} from './tk14-controlled-context-replay.mjs';
import {
  RESPONSE_OUTCOMES,
  classifyResponse,
} from './tk14-response-contract.mjs';
import { PersistentEgressBudget } from './tk14-egress-budget.mjs';
import { sha256Of } from './tk14-http-body.mjs';
import { checkTaskSuccess } from './tk14-r4-task-set.mjs';
import { buildTestLog } from './build-tk14-r3-tasks.mjs';
import {
  E3_VARIABLE,
  PILOT_CODES,
  PILOT_PROVIDER_KEY_VARIABLE,
  checkPreconditions,
  checkTailscaleRoute,
  httpExceptionFor,
  tailscaleProbe,
} from './real-model-pilot.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/**
 * The **three pairs** of the experiment, in the prescribed order.
 *
 * The first arm of a pair is the **original** tool output of the native
 * OMP host, the second one the **compressed** output which the MCO host
 * really published. The arm names are the names of the R10 replay
 * (`native` is the original, `mco` is the published compression).
 */
export const R13_PAIRS = Object.freeze([
  Object.freeze({ pair: 1, order: Object.freeze([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO]) }),
  Object.freeze({ pair: 2, order: Object.freeze([REPLAY_ARMS.MCO, REPLAY_ARMS.NATIVE]) }),
  Object.freeze({ pair: 3, order: Object.freeze([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO]) }),
]);

/**
 * The **limits** of the experiment.
 *
 * The request limit covers **all three pairs**: six requests, one per
 * arm. It is a limit of the *experiment*, not of a process — the ledger
 * which carries it outlives the process.
 */
export const R13_LIMITS = Object.freeze({
  maxRequests: 6,
  maxRequestsPerArm: 1,
  maxPairs: 3,
});

/**
 * The **codes** which are specific to this experiment.
 *
 * The codes of the pilot and of the replay are reused verbatim; the
 * codes below name the findings which only this experiment can have.
 */
export const R13_CODES = Object.freeze({
  REFERENCE_UNREADABLE: 'MCO_R13_REFERENCE_UNREADABLE',
  REFERENCE_MISMATCH: 'MCO_R13_REFERENCE_MISMATCH',
  PLAN_INVALID: 'MCO_R13_PLAN_INVALID',
  QUALITY_GATE_FAILED: 'MCO_R13_QUALITY_GATE_FAILED',
  CONTEXT_DRIFT: 'MCO_R13_CONTEXT_DRIFT',
  // The **message format** of the frozen benchmark is `text`. A route
  // which answers in another modality would measure another thing.
  OUTPUT_MODALITY_UNEXPECTED: 'MCO_R13_OUTPUT_MODALITY_UNEXPECTED',
});

/**
 * The **frozen reference**: the ninth live test.
 *
 * The values are the ones the ninth run measured and the ones its
 * artefact stores. They are pinned here as **constants**, so that the
 * experiment has a reference which does not depend on a file which could
 * be edited. The artefact and the fresh preparation are checked against
 * these constants.
 */
export const R13_REFERENCE = Object.freeze({
  run: 9,
  artefact: 'artifacts/tk14-r10/live-e3-9.json',
  placement: 'tool',
  outputModality: 'text',
  payloadBytes: 39_325,
  payloadSha256: '189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3',
  arms: Object.freeze({
    [REPLAY_ARMS.NATIVE]: Object.freeze({
      requestSha256: 'ef3481db691854e2679b9425724a6dfd59463f3cbc928be86cdcb46b8b8ffee1',
      requestBytes: 41_181,
      toolOutputBytes: 39_325,
      totalTokens: 11_245,
      inputTokens: 11_116,
      outputTokens: 129,
      cacheReadTokens: 128,
      cacheCreationTokens: 0,
      uncachedInputTokens: 10_988,
      latencyMs: 4_475.5863,
    }),
    [REPLAY_ARMS.MCO]: Object.freeze({
      requestSha256: 'a4dbde7d3cb49f7b1a6c0fd6f2a943294abe2b7e4db18fd2c472c3d38570e647',
      requestBytes: 7_692,
      toolOutputBytes: 6_476,
      totalTokens: 2_337,
      inputTokens: 2_255,
      outputTokens: 82,
      cacheReadTokens: 327,
      cacheCreationTokens: 0,
      uncachedInputTokens: 1_928,
      latencyMs: 1_929.6686,
    }),
  }),
});

/**
 * The **plan** of the experiment: the six requests, in the order they
 * leave the machine.
 *
 * Every step is one arm of one pair, and every step carries **one**
 * request. The plan is the shape of the experiment — and the shape the
 * egress ledger has to allow.
 *
 * @returns {object[]}
 */
export function pairPlan() {
  const plan = [];
  for (const { pair, order } of R13_PAIRS) {
    order.forEach((arm, position) => {
      plan.push({
        pair,
        arm,
        // The position **inside** the pair: 0 is the first arm, 1 the
        // second one. The position is a confound and is therefore
        // recorded, not hidden.
        position,
        // The **conversation** of this arm. Every arm is a fresh,
        // isolated conversation: a new id, no carried history, its own
        // request. The id is recorded so that the isolation is visible
        // in the artefact.
        conversationId: `tk14-r13-p${pair}-${arm}-${position + 1}`,
        requests: R13_LIMITS.maxRequestsPerArm,
      });
    });
  }
  return plan;
}

/**
 * The **median** of a list of numbers.
 *
 * The median of an even number of values is the mean of the two middle
 * ones — the definition, not a convention of this repository.
 *
 * @param {number[]} values the values
 * @returns {number|null}
 */
export function medianOf(values) {
  const numbers = (Array.isArray(values) ? values : [])
    .filter((value) => typeof value === 'number' && Number.isFinite(value))
    .sort((left, right) => left - right);
  if (numbers.length === 0) return null;
  const middle = Math.floor(numbers.length / 2);
  if (numbers.length % 2 === 1) return numbers[middle];
  return (numbers[middle - 1] + numbers[middle]) / 2;
}

/**
 * The **range** of a list of numbers.
 *
 * @param {number[]} values the values
 * @returns {{ min: number|null, max: number|null, span: number|null, count: number }}
 */
export function rangeOf(values) {
  const numbers = (Array.isArray(values) ? values : [])
    .filter((value) => typeof value === 'number' && Number.isFinite(value));
  if (numbers.length === 0) {
    return { min: null, max: null, span: null, count: 0 };
  }
  const min = Math.min(...numbers);
  const max = Math.max(...numbers);
  return { min, max, span: Number((max - min).toFixed(2)), count: numbers.length };
}

/**
 * Reads the **artefact of the ninth run** and checks it against the
 * pinned constants.
 *
 * The artefact is the evidence of the reference; the constants are the
 * contract of the reference. A disagreement between the two is a
 * **named** finding: the reference of the experiment is not the one the
 * experiment was planned with.
 *
 * @param {object} [options]
 * @param {string} [options.artefactPath] the path of the artefact
 * @returns {Promise<object>}
 */
export async function readReference({ artefactPath = path.join(ROOT, R13_REFERENCE.artefact) } = {}) {
  let raw = null;
  try {
    raw = await readFile(artefactPath, 'utf8');
  } catch (error) {
    return {
      ok: false,
      code: R13_CODES.REFERENCE_UNREADABLE,
      artefact: artefactPath,
      detail: { reason: 'the artefact of the reference run could not be read' },
    };
  }
  let artefact = null;
  try {
    artefact = JSON.parse(raw);
  } catch (error) {
    return {
      ok: false,
      code: R13_CODES.REFERENCE_UNREADABLE,
      artefact: artefactPath,
      detail: { reason: 'the artefact of the reference run is not valid JSON' },
    };
  }
  const arms = {};
  const differences = [];
  for (const arm of [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO]) {
    const expected = R13_REFERENCE.arms[arm];
    const measured = {
      requestSha256: artefact?.contexts?.arms?.[arm]?.requestSha256 ?? null,
      requestBytes: artefact?.contexts?.arms?.[arm]?.requestBytes ?? null,
      toolOutputBytes: artefact?.arms?.[arm]?.toolOutputBytes ?? null,
      totalTokens: artefact?.measurement?.[arm]?.primary?.totalTokens ?? null,
      inputTokens: artefact?.measurement?.[arm]?.secondary?.inputTokens ?? null,
      outputTokens: artefact?.measurement?.[arm]?.secondary?.outputTokens ?? null,
      cacheReadTokens: artefact?.measurement?.[arm]?.secondary?.cacheReadTokens ?? null,
      cacheCreationTokens: artefact?.measurement?.[arm]?.secondary?.cacheCreationTokens ?? null,
      uncachedInputTokens: artefact?.measurement?.[arm]?.secondary?.uncachedInputTokens ?? null,
      latencyMs: artefact?.measurement?.[arm]?.secondary?.latencyMs ?? null,
    };
    const mismatches = [];
    for (const key of Object.keys(expected)) {
      if (measured[key] !== expected[key]) {
        mismatches.push({ key, expected: expected[key], measured: measured[key] });
      }
    }
    arms[arm] = { expected, measured, mismatches, matches: mismatches.length === 0 };
    differences.push(...mismatches.map((mismatch) => ({ arm, ...mismatch })));
  }
  const route = {
    model: artefact?.route?.requested ?? null,
    endpoint: artefact?.route?.endpoint ?? null,
    accessModel: artefact?.route?.accessModel ?? null,
    fallback: artefact?.route?.fallback ?? null,
  };
  const egress = {
    limit: artefact?.egress?.limit ?? null,
    requests: artefact?.egress?.requests ?? null,
    blocked: artefact?.egress?.blocked ?? null,
    limitReached: artefact?.egress?.limitReached ?? null,
    routeProbes: artefact?.egress?.routeProbes ?? [],
  };
  const consistency = {
    ok: artefact?.ok === true,
    providerCalls: artefact?.providerCalls ?? null,
    placement: artefact?.contexts?.placement ?? null,
    identicalExceptToolOutput: artefact?.comparison?.identicalExceptToolOutput ?? null,
    quality: Object.fromEntries([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO].map((arm) => [
      arm,
      artefact?.measurement?.[arm]?.secondary?.quality?.status ?? null,
    ])),
  };
  const ok = differences.length === 0
    && consistency.ok === true
    && consistency.providerCalls === 2
    && consistency.identicalExceptToolOutput === true
    && consistency.quality[REPLAY_ARMS.NATIVE] === 'solved'
    && consistency.quality[REPLAY_ARMS.MCO] === 'solved';
  return {
    ok,
    code: ok ? null : R13_CODES.REFERENCE_MISMATCH,
    artefact: artefactPath,
    run: R13_REFERENCE.run,
    arms,
    route,
    egress,
    consistency,
    differences,
    detail: ok ? null : { reason: 'the reference run does not match the pinned constants' },
  };
}

/**
 * Checks the **fresh preparation** against the frozen reference.
 *
 * The original arm is **exactly** reproducible: the tool output is the
 * fixture and the request body is built from literals, so the request
 * hash of the ninth run must reappear byte for byte.
 *
 * The MCO arm is reproducible **up to the session-bound store
 * reference**: the reference line names the store entry of the session
 * which produced it and changes with every run. The check therefore
 * compares the published text **without** that line and requires the
 * host path and the hermetic path to agree — the property which makes
 * the compressed context a property of the product and not of a session.
 *
 * @param {object} options
 * @param {object} options.reference the result of `readReference`
 * @param {object} options.contexts the prepared contexts
 * @param {object} options.preparation the preparation
 * @param {object} options.crossCheck the comparison of the two preparation paths
 * @param {string} options.payload the R3 payload both arms read
 * @returns {object}
 */
export function checkReference({ reference, contexts, preparation, crossCheck, payload = null } = {}) {
  const arms = {};
  for (const arm of [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO]) {
    const expected = R13_REFERENCE.arms[arm];
    const meta = contexts?.arms?.[arm]?.meta ?? null;
    const prepared = preparation?.arms?.[arm] ?? null;
    const published = prepared?.text ?? null;
    const stripped = published === null ? null : stripStoreReference(published);
    const entry = {
      requestSha256: {
        expected: expected.requestSha256,
        measured: meta?.requestSha256 ?? null,
        matches: meta?.requestSha256 === expected.requestSha256,
      },
      requestBytes: {
        expected: expected.requestBytes,
        measured: meta?.requestBytes ?? null,
        matches: meta?.requestBytes === expected.requestBytes,
      },
      toolOutputBytes: {
        expected: expected.toolOutputBytes,
        measured: prepared?.bytes ?? null,
        matches: prepared?.bytes === expected.toolOutputBytes,
      },
      // The hash of the published text **without** the session-bound
      // store reference. It is the stable part of the compressed arm
      // and the fingerprint of the next comparison.
      strippedSha256: stripped === null ? null : sha256OfText(stripped),
      strippedBytes: stripped === null ? null : Buffer.byteLength(stripped, 'utf8'),
      sessionBound: arm === REPLAY_ARMS.MCO,
    };
    if (arm === REPLAY_ARMS.NATIVE) {
      // The original arm has no session-bound part: it must be exact.
      entry.reproducible = entry.requestSha256.matches
        && entry.requestBytes.matches
        && entry.toolOutputBytes.matches;
      entry.basis = 'the original tool output is the fixture; the request body is built from literals and is reproduced byte for byte';
    } else {
      // The compressed arm carries the session-bound store reference. The
      // request hash therefore differs from run to run — and the check
      // says so instead of pretending the two are comparable.
      entry.reproducible = crossCheck?.identicalWithoutTheReference === true;
      entry.basis = 'the published text is reproduced without the session-bound store reference; the host path and the hermetic path agree byte for byte';
      entry.requestSha256Matches = entry.requestSha256.matches;
      entry.note = 'the request hash of the compressed arm is session-bound: it changes with the store reference and is therefore not comparable across runs';
    }
    arms[arm] = entry;
  }
  const payloadBytes = payload === null ? null : Buffer.byteLength(payload, 'utf8');
  const payloadSha256 = payload === null ? null : sha256OfText(payload);
  const checks = {
    theReferenceRunIsTheNinth: reference?.ok === true,
    theOriginalArmIsReproducedByteForByte: arms[REPLAY_ARMS.NATIVE].reproducible === true,
    theCompressedArmIsReproducedWithoutTheSessionReference: arms[REPLAY_ARMS.MCO].reproducible === true,
    thePayloadIsTheR3Fixture: payloadBytes === R13_REFERENCE.payloadBytes
      && payloadSha256 === R13_REFERENCE.payloadSha256,
    theContextsAreIdenticalExceptTheToolOutput: crossCheck?.identicalWithoutTheReference !== false
      && contexts?.comparison?.identicalExceptToolOutput !== false,
  };
  // The **deviations** from the reference benchmark. Every deviation is
  // named, quantified and explained; a deviation which is not explained
  // is a finding and would fail the check above.
  const deviations = [];
  for (const arm of [REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO]) {
    const entry = arms[arm];
    if (entry.requestSha256.matches === false) {
      deviations.push({
        arm,
        what: 'the request hash',
        expected: entry.requestSha256.expected,
        measured: entry.requestSha256.measured,
        bytes: entry.requestBytes.expected - entry.requestBytes.measured,
        explained: arm === REPLAY_ARMS.MCO,
        explanation: 'the published text carries the session-bound store reference; its length changes with the store path of the session, so the request body of the compressed arm differs from run to run',
      });
    }
    if (entry.toolOutputBytes.matches === false) {
      deviations.push({
        arm,
        what: 'the length of the tool output',
        expected: entry.toolOutputBytes.expected,
        measured: entry.toolOutputBytes.measured,
        bytes: entry.toolOutputBytes.expected - entry.toolOutputBytes.measured,
        explained: arm === REPLAY_ARMS.MCO,
        explanation: 'the session-bound store reference is part of the published text and is not part of the compressed content',
      });
    }
  }
  const unexplained = deviations.filter((deviation) => deviation.explained !== true);
  const ok = Object.values(checks).every((value) => value === true) && unexplained.length === 0;
  return {
    ok,
    code: ok ? null : R13_CODES.REFERENCE_MISMATCH,
    run: R13_REFERENCE.run,
    artefact: reference?.artefact ?? null,
    checks,
    payload: { bytes: payloadBytes, sha256: payloadSha256 },
    arms,
    deviations,
    unexplainedDeviations: unexplained,
    crossCheck: crossCheck ?? null,
    detail: ok ? null : { reason: 'the fresh preparation does not reproduce the frozen reference' },
  };
}

/**
 * The sha256 of a string, as the hex digest.
 *
 * The digest of the wire module is the one implementation of this
 * repository; this helper only gives it a name which says what it
 * hashes.
 *
 * @param {string} text
 * @returns {string}
 */
export function sha256OfText(text) {
  return sha256Of(text);
}

/**
 * Runs the **three pairs**.
 *
 * The arms of a pair run one after the other (parallelity 1), each with
 * exactly **one** request. The run stops at the first arm which fails,
 * and every measurement which was taken until then stays in the report.
 *
 * ## The abort conditions
 *
 * 1. **A technically unusable answer** — a body which cannot be read, a
 *    refused request, a route which drifted, an outcome which is not
 *    `answered`. The run stops: a second arm of a comparison which never
 *    happened would only spend tokens without measuring anything.
 * 2. **A missing provider usage** — the token figures would stay
 *    UNKNOWN, so the comparison cannot be formed. The run stops.
 * 3. **A quality loss** — an arm which did not name all four failure
 *    locations and all four failure messages. The pair is documented as
 *    **not successful** and the run stops for review. The pair is not
 *    repeated: a compensation attempt would be a second measurement of
 *    the same thing with a different budget.
 *
 * @param {object} options
 * @param {object} options.contexts the prepared contexts
 * @param {string} options.endpoint the pinned endpoint
 * @param {string} options.model the wire model id
 * @param {string} options.apiKey the provider key
 * @param {object} options.budget the persistent egress budget (mandatory)
 * @param {object[]} [options.plan] the plan of the experiment
 * @returns {Promise<object>}
 */
export async function runPairs({ contexts, endpoint, model, apiKey, budget, plan = pairPlan() } = {}) {
  if (budget === null || budget === undefined || typeof budget.reserve !== 'function') {
    return {
      ok: false,
      code: REPLAY_CODES.EGRESS_BUDGET_MISSING,
      pairs: [],
      abort: {
        code: REPLAY_CODES.EGRESS_BUDGET_MISSING,
        reason: 'no egress budget: the replay sends no request without one',
      },
      providerCalls: 0,
    };
  }
  const pairs = [];
  for (const step of plan) {
    let entry = pairs.find((candidate) => candidate.pair === step.pair);
    if (entry === undefined) {
      entry = {
        pair: step.pair,
        order: [],
        arms: {},
        valid: false,
        reason: null,
        started: false,
      };
      pairs.push(entry);
    }
    entry.order.push(step.arm);
  }
  let abort = null;
  let providerCalls = 0;
  for (const step of plan) {
    const entry = pairs.find((candidate) => candidate.pair === step.pair);
    const prepared = contexts?.arms?.[step.arm];
    if (prepared === undefined) {
      abort = {
        code: R13_CODES.PLAN_INVALID,
        pair: step.pair,
        arm: step.arm,
        reason: `the arm ${String(step.arm)} was not prepared`,
      };
      break;
    }
    // The **fresh conversation** of this arm: the body is built again
    // for this arm alone, from the prepared text. Nothing is carried
    // over from the previous arm — no history, no tool call, no
    // continuation — and the conversation id of the arm is unique.
    const messages = buildReplayMessages({
      toolOutput: prepared.toolOutput,
      placement: contexts.placement ?? 'tool',
    });
    const body = { model: contexts.model, messages, ...REPLAY_GENERATION };
    const meta = contextMeta(body, messages.length - 1);
    const response = await replayRequest({ endpoint, model, apiKey, body, budget });
    if (response.blocked !== true) providerCalls += 1;
    const record = response.record;
    // A body which could not be read is **named**: the wire failure is
    // the reason, and it is not a provider error.
    const wireFailure = response.decode !== undefined && response.decode.ok === false
      ? { code: response.decode.code, reason: response.decode.reason }
      : null;
    const classification = record === null
      ? {
        outcome: RESPONSE_OUTCOMES.UNUSABLE,
        code: wireFailure === null ? null : wireFailure.code,
        reason: wireFailure === null
          ? (response.error ?? 'the route answered with a body which cannot be read')
          : wireFailure.reason,
      }
      : classifyResponse(record);
    const usage = record === null ? null : record.usage;
    const answer = record === null ? '' : record.answer;
    const route = checkRoute(response.headers, model);
    const quality = checkTaskSuccess(answer);
    entry.started = true;
    entry.arms[step.arm] = {
      arm: step.arm,
      pair: step.pair,
      position: step.position,
      conversationId: step.conversationId,
      // The **isolation** of the conversation: a fresh id, no carried
      // history, one request.
      isolation: {
        conversationId: step.conversationId,
        carriedMessages: 0,
        requests: 1,
        fresh: true,
      },
      status: response.ok === true ? 'completed' : 'failed',
      request: {
        sha256: meta.requestSha256,
        bytes: meta.requestBytes,
        messages: meta.messages,
        generation: meta.generation,
        model: meta.model,
        toolIndex: meta.toolIndex,
      },
      toolOutputBytes: prepared.toolOutput === undefined
        ? null
        : Buffer.byteLength(prepared.toolOutput, 'utf8'),
      latencyMs: response.latencyMs,
      usage,
      measurement: measurementOf(usage === null ? [] : [usage], {
        latencyMs: response.latencyMs,
        quality,
      }),
      route,
      quality,
      response: {
        status: response.status,
        contentType: response.contentType ?? null,
        contentEncoding: response.contentEncoding ?? null,
        contentLength: response.contentLength ?? null,
        wireBytes: response.wireBytes ?? null,
        wireSha256: response.wireSha256 ?? null,
        bodyBytes: response.bodyBytes ?? null,
        bodySha256: response.bodySha256 ?? null,
        kind: record === null ? null : record.kind,
        outcome: classification.outcome,
        code: classification.code,
        reason: classification.reason,
        answerSource: record === null ? null : record.answerSource,
        finishReason: record === null ? null : record.finishReason,
        choices: record === null ? null : record.choices,
        usagePresent: record === null ? false : record.usagePresent,
        truncated: record === null ? false : record.truncated,
        streamComplete: record === null ? null : record.streamComplete,
        error: record === null ? null : record.error,
        diagnostics: record === null ? null : record.diagnostics,
      },
      answer: {
        bytes: Buffer.byteLength(answer, 'utf8'),
        sha256: sha256OfText(answer),
        text: answer.slice(0, REPLAY_LIMITS.maxAnswerBytes),
        truncated: Buffer.byteLength(answer, 'utf8') > REPLAY_LIMITS.maxAnswerBytes,
      },
    };
    // --- the abort conditions -------------------------------------
    if (response.blocked === true) {
      abort = {
        code: response.code,
        pair: step.pair,
        arm: step.arm,
        status: null,
        reason: response.error ?? 'the egress budget refused the request',
      };
      entry.reason = abort.reason;
      break;
    }
    if (wireFailure !== null) {
      abort = {
        code: wireFailure.code,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: wireFailure.reason,
      };
      entry.reason = abort.reason;
      break;
    }
    if (response.ok !== true) {
      abort = {
        code: REPLAY_CODES.PROVIDER_ERROR,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: response.error ?? 'the provider refused the request',
      };
      entry.reason = abort.reason;
      break;
    }
    if (route.ok !== true) {
      abort = {
        code: route.code,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: 'the route which answered is not the pinned route',
        detail: route.detail,
      };
      entry.reason = abort.reason;
      break;
    }
    // The **message format** of the frozen benchmark is `text`. A route
    // which answers in another modality would measure another thing; a
    // route which does not announce a modality is not contradicted and
    // is therefore allowed.
    const modality = route.detail?.outputModality ?? null;
    if (modality !== null && modality !== R13_REFERENCE.outputModality) {
      abort = {
        code: R13_CODES.OUTPUT_MODALITY_UNEXPECTED,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: `the route answered in the modality ${String(modality)} and not in ${R13_REFERENCE.outputModality}`,
        detail: { outputModality: modality, expected: R13_REFERENCE.outputModality },
      };
      entry.reason = abort.reason;
      break;
    }
    if (classification.outcome !== RESPONSE_OUTCOMES.ANSWERED) {
      abort = {
        code: classification.code ?? REPLAY_CODES.NO_ANSWER,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: classification.reason,
      };
      entry.reason = abort.reason;
      break;
    }
    if (usage === null) {
      abort = {
        code: REPLAY_CODES.USAGE_UNREPORTED,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: 'the route reported no usage block, so the token figures stay UNKNOWN',
      };
      entry.reason = abort.reason;
      break;
    }
    if (quality.status !== 'solved') {
      // The **quality gate**: the compressed context must not cost
      // information. A pair whose arm did not solve the task is
      // documented as not successful, and the run stops for review.
      abort = {
        code: R13_CODES.QUALITY_GATE_FAILED,
        pair: step.pair,
        arm: step.arm,
        status: response.status,
        reason: quality.reason,
        detail: {
          locationsMissing: quality.locationsMissing,
          messagesMissing: quality.messagesMissing,
        },
      };
      entry.reason = abort.reason;
      break;
    }
  }
  // A pair is **valid** when both of its arms ran, both carried a
  // complete usage and both solved the task.
  for (const entry of pairs) {
    const native = entry.arms[REPLAY_ARMS.NATIVE];
    const mco = entry.arms[REPLAY_ARMS.MCO];
    entry.valid = native !== undefined
      && mco !== undefined
      && native.usage !== null
      && mco.usage !== null
      && native.quality?.status === 'solved'
      && mco.quality?.status === 'solved';
    if (entry.valid === false && entry.reason === null) {
      entry.reason = 'the pair did not complete both arms';
    }
  }
  return {
    ok: abort === null && pairs.every((entry) => entry.valid === true),
    code: abort === null ? null : abort.code,
    pairs,
    abort,
    providerCalls,
  };
}

/**
 * The **analysis** of the pairs.
 *
 * The figures are computed from the **valid** pairs only. A pair which
 * failed has no comparable measurement, and it is listed as excluded —
 * it is never quietly dropped and never quietly averaged in.
 *
 * @param {object} options
 * @param {object[]} options.pairs the pairs of the run
 * @returns {object}
 */
export function analysePairs({ pairs = [] } = {}) {
  const valid = pairs.filter((pair) => pair.valid === true);
  const excluded = pairs
    .filter((pair) => pair.valid !== true)
    .map((pair) => ({
      pair: pair.pair,
      reason: pair.reason ?? 'the pair did not complete',
      // The quality of the pair which is **not** part of the sample: a
      // quality difference which ended the run has to be visible too.
      quality: {
        native: pair.arms?.[REPLAY_ARMS.NATIVE]?.quality?.status ?? null,
        mco: pair.arms?.[REPLAY_ARMS.MCO]?.quality?.status ?? null,
      },
    }));
  const perPair = valid.map((pair) => {
    const native = pair.arms[REPLAY_ARMS.NATIVE];
    const mco = pair.arms[REPLAY_ARMS.MCO];
    const nativeTotal = native.measurement?.primary?.totalTokens ?? null;
    const mcoTotal = mco.measurement?.primary?.totalTokens ?? null;
    const nativeUncached = native.measurement?.secondary?.uncachedInputTokens ?? null;
    const mcoUncached = mco.measurement?.secondary?.uncachedInputTokens ?? null;
    const absolute = nativeTotal !== null && mcoTotal !== null ? nativeTotal - mcoTotal : null;
    const relative = absolute !== null && nativeTotal !== null && nativeTotal > 0
      ? Number(((absolute / nativeTotal) * 100).toFixed(2))
      : null;
    const uncachedAbsolute = nativeUncached !== null && mcoUncached !== null
      ? nativeUncached - mcoUncached
      : null;
    const uncachedRelative = uncachedAbsolute !== null && nativeUncached !== null && nativeUncached > 0
      ? Number(((uncachedAbsolute / nativeUncached) * 100).toFixed(2))
      : null;
    return {
      pair: pair.pair,
      order: pair.order,
      native: {
        totalTokens: nativeTotal,
        inputTokens: native.measurement?.secondary?.inputTokens ?? null,
        outputTokens: native.measurement?.secondary?.outputTokens ?? null,
        cacheReadTokens: native.measurement?.secondary?.cacheReadTokens ?? null,
        cacheCreationTokens: native.measurement?.secondary?.cacheCreationTokens ?? null,
        uncachedInputTokens: nativeUncached,
        latencyMs: native.latencyMs,
        quality: native.quality?.status ?? null,
        requestSha256: native.request?.sha256 ?? null,
      },
      mco: {
        totalTokens: mcoTotal,
        inputTokens: mco.measurement?.secondary?.inputTokens ?? null,
        outputTokens: mco.measurement?.secondary?.outputTokens ?? null,
        cacheReadTokens: mco.measurement?.secondary?.cacheReadTokens ?? null,
        cacheCreationTokens: mco.measurement?.secondary?.cacheCreationTokens ?? null,
        uncachedInputTokens: mcoUncached,
        latencyMs: mco.latencyMs,
        quality: mco.quality?.status ?? null,
        requestSha256: mco.request?.sha256 ?? null,
      },
      absoluteChangeTokens: absolute,
      relativeChangePercent: relative,
      uncachedAbsoluteChangeTokens: uncachedAbsolute,
      uncachedRelativeChangePercent: uncachedRelative,
      quality: {
        native: native.quality?.status ?? null,
        mco: mco.quality?.status ?? null,
        equal: (native.quality?.status ?? null) === (mco.quality?.status ?? null),
        locationsFound: {
          native: native.quality?.locationsFound?.length ?? null,
          mco: mco.quality?.locationsFound?.length ?? null,
        },
        messagesFound: {
          native: native.quality?.messagesFound?.length ?? null,
          mco: mco.quality?.messagesFound?.length ?? null,
        },
      },
    };
  });
  const relatives = perPair.map((entry) => entry.relativeChangePercent);
  const absolutes = perPair.map((entry) => entry.absoluteChangeTokens);
  const uncachedRelatives = perPair.map((entry) => entry.uncachedRelativeChangePercent);
  const uncachedAbsolutes = perPair.map((entry) => entry.uncachedAbsoluteChangeTokens);
  const qualityDifferences = perPair
    .filter((entry) => entry.quality.equal !== true)
    .map((entry) => ({
      pair: entry.pair,
      native: entry.quality.native,
      mco: entry.quality.mco,
    }));
  return {
    sample: {
      pairs: valid.length,
      excluded,
      note: 'only the pairs which completed both arms with a complete usage and a solved task are part of the sample',
    },
    perPair,
    median: {
      relativeChangePercent: medianOf(relatives),
      absoluteChangeTokens: medianOf(absolutes),
      uncachedRelativeChangePercent: medianOf(uncachedRelatives),
      uncachedAbsoluteChangeTokens: medianOf(uncachedAbsolutes),
    },
    range: {
      relativeChangePercent: rangeOf(relatives),
      absoluteChangeTokens: rangeOf(absolutes),
      uncachedRelativeChangePercent: rangeOf(uncachedRelatives),
      uncachedAbsoluteChangeTokens: rangeOf(uncachedAbsolutes),
    },
    quality: {
      // Within the sample every pair solved the task in **both** arms —
      // that is what makes a pair valid. The differences which the run
      // found are therefore in the pairs **outside** the sample.
      identical: qualityDifferences.length === 0,
      differences: qualityDifferences,
      excluded: excluded
        .filter((entry) => entry.quality.native !== entry.quality.mco)
        .map((entry) => ({
          pair: entry.pair,
          native: entry.quality.native,
          mco: entry.quality.mco,
          reason: entry.reason,
        })),
      note: 'a difference is a quality difference between the two arms of the pair',
    },
    scope: 'the immediate effect of the compression on the provider\'s own token count; it is not an end-to-end figure and it is not a cost figure',
  };
}

/**
 * The **historical reference** of the experiment.
 *
 * The ninth run is a single observation from another day. It is
 * reported **next to** the sample and it is **not** part of it: mixing a
 * historical observation into the sample would change the sample.
 *
 * @returns {object}
 */
export function historicalReference() {
  const native = R13_REFERENCE.arms[REPLAY_ARMS.NATIVE];
  const mco = R13_REFERENCE.arms[REPLAY_ARMS.MCO];
  const absolute = native.totalTokens - mco.totalTokens;
  return {
    run: R13_REFERENCE.run,
    artefact: R13_REFERENCE.artefact,
    includedInSample: false,
    nativeTotalTokens: native.totalTokens,
    mcoTotalTokens: mco.totalTokens,
    absoluteChangeTokens: absolute,
    relativeChangePercent: Number(((absolute / native.totalTokens) * 100).toFixed(2)),
    uncachedAbsoluteChangeTokens: native.uncachedInputTokens - mco.uncachedInputTokens,
    uncachedRelativeChangePercent: Number(
      (((native.uncachedInputTokens - mco.uncachedInputTokens) / native.uncachedInputTokens) * 100).toFixed(2),
    ),
    quality: 'both arms solved',
    note: 'the ninth run is a single observation; it is a historical reference value and not a member of the sample of this experiment',
  };
}

/**
 * Proves the **global request limit** — offline and without a provider.
 *
 * The proof takes the permits of a **throwaway** ledger: six permits are
 * granted, the seventh is refused. No socket is created and no provider
 * is contacted; the ledger which the experiment uses is not touched.
 *
 * @param {object} [options]
 * @param {number} [options.maxRequests] the limit of the experiment
 * @returns {Promise<object>}
 */
export async function proveBudgetCap({ maxRequests = R13_LIMITS.maxRequests } = {}) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r13-budget-'));
  try {
    const budget = new PersistentEgressBudget({
      ledgerPath: path.join(directory, 'ledger'),
      maxRequests,
      e3Approval: 'the-offline-proof',
      humanE3Approved: true,
      label: 'r13-budget-proof',
    });
    const opened = await budget.open();
    const granted = [];
    for (let index = 0; index < maxRequests; index += 1) {
      const permit = await budget.reserve('r13-proof');
      granted.push(permit.ok);
    }
    const refused = await budget.reserve('r13-proof');
    const report = await budget.report();
    return {
      ok: opened.ok === true
        && granted.every((value) => value === true)
        && refused.ok === false,
      limit: maxRequests,
      granted: granted.filter((value) => value === true).length,
      refused: refused.ok === false,
      refusalCode: refused.code ?? null,
      requestsOnTheLedger: report.requests,
      note: 'the proof runs on a throwaway ledger: the ledger of the experiment is not touched and no provider is contacted',
    };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/* ------------------------------------------------------------------ */
/* The command line.                                                    */
/* ------------------------------------------------------------------ */

/**
 * The **options** of the experiment.
 *
 * @returns {object}
 */
function defaultOptions() {
  return {
    e3Approval: null,
    humanE3Approved: false,
    budgetUsd: null,
    maxRequests: R13_LIMITS.maxRequests,
    ompExe: null,
    model: REPLAY_ROUTE.model,
    endpoint: null,
    accessModel: null,
    source: 'host',
    placement: 'tool',
    dryRun: true,
    ledger: path.join(ROOT, 'artifacts', 'tk14-r13', 'egress-ledger'),
    out: null,
  };
}

/**
 * Parses the command line and runs the experiment.
 *
 * The **dry-run is the default**: the safe mode has to be the default.
 *
 * @param {string[]} argv
 * @returns {Promise<{ code: number, report: object }>}
 */
export async function runCli(argv) {
  const options = defaultOptions();
  let liveRequested = false;
  let dryRunRequested = false;
  let index = 0;
  while (index < argv.length) {
    const argument = argv[index];
    index += 1;
    const separator = argument.indexOf('=');
    const name = separator === -1 ? argument : argument.slice(0, separator);
    const inline = separator === -1 ? null : argument.slice(separator + 1);
    const next = () => {
      if (inline !== null) return inline;
      const value = argv[index];
      index += 1;
      return value;
    };
    if (name === '--dry-run') { options.dryRun = true; dryRunRequested = true; continue; }
    if (name === '--e3-approval') { options.e3Approval = next(); liveRequested = true; continue; }
    if (name === '--human-e3-approved') { options.humanE3Approved = true; liveRequested = true; continue; }
    if (name === '--access-model') { options.accessModel = next(); continue; }
    if (name === '--budget-usd') { options.budgetUsd = Number(next()); liveRequested = true; continue; }
    if (name === '--max-requests') { options.maxRequests = Number(next()); liveRequested = true; continue; }
    if (name === '--omp') { options.ompExe = next(); continue; }
    if (name === '--model') { options.model = next(); liveRequested = true; continue; }
    if (name === '--endpoint') { options.endpoint = next(); liveRequested = true; continue; }
    if (name === '--source') { options.source = next(); continue; }
    if (name === '--tool-output-placement') { options.placement = next(); continue; }
    if (name === '--ledger') { options.ledger = next(); liveRequested = true; continue; }
    if (name === '--out') { options.out = next(); continue; }
  }
  if (options.e3Approval === null && typeof process.env[E3_VARIABLE] === 'string'
    && process.env[E3_VARIABLE].length > 0) {
    options.e3Approval = process.env[E3_VARIABLE];
    liveRequested = true;
  }
  options.dryRun = liveRequested !== true || dryRunRequested;

  // The **known options only**. An unknown placement or an unknown
  // preparation source is refused **before** anything runs: a mistyped
  // flag must never fall back silently to another measurement.
  if (!REPLAY_PLACEMENTS.includes(options.placement)) {
    return {
      code: 1,
      report: {
        mode: options.dryRun === true ? 'offline-preflight' : 'live',
        started: false,
        ok: false,
        code: R13_CODES.PLAN_INVALID,
        providerCalls: 0,
        detail: { reason: `the placement ${String(options.placement)} is unknown`, placements: REPLAY_PLACEMENTS },
        separation: separationBlock(),
      },
    };
  }
  if (!['host', 'hook'].includes(options.source)) {
    return {
      code: 1,
      report: {
        mode: options.dryRun === true ? 'offline-preflight' : 'live',
        started: false,
        ok: false,
        code: R13_CODES.PLAN_INVALID,
        providerCalls: 0,
        detail: { reason: `the preparation source ${String(options.source)} is unknown`, sources: ['host', 'hook'] },
        separation: separationBlock(),
      },
    };
  }
  const report = options.dryRun === true
    ? await offlinePreflight(options)
    : await liveRun(options);
  return {
    code: report.started === false && report.code !== null ? 1 : (report.ok === false ? 1 : 0),
    report,
  };
}

/**
 * The **offline preflight**: prepare the contexts and prove that the
 * benchmark of the experiment is the frozen one. No provider is
 * contacted.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function offlinePreflight(options = {}) {
  const reference = await readReference();
  const payload = buildTestLog();
  const preparation = await prepare({ ...options, payload });
  if (preparation.ok !== true) {
    return {
      mode: 'offline-preflight',
      started: false,
      ok: false,
      code: preparation.code,
      providerCalls: 0,
      detail: preparation.reason ?? null,
      separation: separationBlock(),
    };
  }
  const wireModel = wireModelOf(options.model);
  const contexts = buildContexts(preparation, wireModel, options.placement ?? 'tool');
  // The cross-check is done on **both** paths: the hermetic path is
  // compared against a second, independent hermetic preparation, the
  // authoritative path against the hermetic one.
  const crossCheck = await crossCheckOf(preparation, payload);
  const referenceCheck = checkReference({ reference, contexts, preparation, crossCheck, payload });
  const plan = pairPlan();
  const budgetProof = await proveBudgetCap();
  const ok = reference.ok === true
    && referenceCheck.ok === true
    && contexts.comparison.identicalExceptToolOutput === true
    && budgetProof.ok === true
    && plan.length === R13_LIMITS.maxRequests;
  const report = {
    mode: 'offline-preflight',
    started: true,
    ok,
    code: ok ? null : (reference.ok !== true ? reference.code : referenceCheck.code),
    providerCalls: 0,
    plan: {
      pairs: R13_PAIRS.map((entry) => ({ pair: entry.pair, order: [...entry.order] })),
      requests: plan.length,
      requestsPerArm: R13_LIMITS.maxRequestsPerArm,
      maxRequests: R13_LIMITS.maxRequests,
      steps: plan,
    },
    reference: {
      run: reference.run ?? R13_REFERENCE.run,
      artefact: reference.artefact ?? R13_REFERENCE.artefact,
      ok: reference.ok === true,
      route: reference.route ?? null,
      egress: reference.egress ?? null,
      consistency: reference.consistency ?? null,
      differences: reference.differences ?? [],
    },
    referenceCheck,
    preparation: {
      source: preparation.source,
      payload: { bytes: Buffer.byteLength(payload, 'utf8'), sha256: sha256OfText(payload) },
      arms: Object.fromEntries([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO].map((arm) => [arm, {
        bytes: preparation.arms[arm].bytes,
        sha256: preparation.arms[arm].sha256,
        strategy: preparation.arms[arm].strategy ?? null,
      }])),
      evidence: preparation.evidence ?? null,
    },
    contexts: {
      model: contexts.model,
      placement: contexts.placement,
      arms: Object.fromEntries([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO].map((arm) => [arm, contexts.arms[arm].meta])),
    },
    comparison: contexts.comparison,
    budgetProof,
    historicalReference: historicalReference(),
    pairs: [],
    analysis: null,
    separation: separationBlock(),
    note: 'no provider was contacted: the offline preflight proves the comparability of the pairs and the global request limit',
  };
  await writeReport(report, options);
  return report;
}

/**
 * The **live run**: the three pairs to the route.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
export async function liveRun(options = {}) {
  const preconditions = checkPreconditions({
    mode: 'live',
    e3Approval: options.e3Approval,
    humanE3Approved: options.humanE3Approved,
    budgetUsd: options.budgetUsd,
    maxRequests: options.maxRequests,
    ompExe: options.ompExe,
    model: options.model,
    endpoint: options.endpoint,
    accessModel: options.accessModel,
  });
  if (preconditions.ok !== true) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: preconditions.code,
      providerCalls: 0,
      detail: preconditions.detail,
      separation: separationBlock(),
    };
  }
  const plan = pairPlan();
  if (plan.length !== R13_LIMITS.maxRequests) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: R13_CODES.PLAN_INVALID,
      providerCalls: 0,
      detail: { reason: 'the plan of the experiment does not match its limit', planned: plan.length, limit: R13_LIMITS.maxRequests },
      separation: separationBlock(),
    };
  }
  // The experiment needs **six** requests. A smaller limit would
  // truncate the experiment in the middle of a pair — and the
  // truncation would look like a measurement. It is refused.
  if (options.maxRequests < R13_LIMITS.maxRequests) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: R13_CODES.PLAN_INVALID,
      providerCalls: 0,
      detail: {
        reason: 'the request limit is smaller than the plan of the experiment',
        requested: options.maxRequests,
        needed: R13_LIMITS.maxRequests,
      },
      separation: separationBlock(),
    };
  }
  // The **persistent egress budget** of the experiment. Its limit is
  // the limit of the experiment — six requests over all three pairs —
  // and it lives on the disk, so a second process cannot start with a
  // fresh budget.
  const budget = new PersistentEgressBudget({
    ledgerPath: options.ledger ?? path.join(ROOT, 'artifacts', 'tk14-r13', 'egress-ledger'),
    maxRequests: Math.min(options.maxRequests, R13_LIMITS.maxRequests),
    declaredMaxRequests: options.maxRequests,
    e3Approval: options.e3Approval,
    humanE3Approved: options.humanE3Approved,
    label: 'r13-replay-provider',
  });
  const opened = await budget.open();
  if (opened.ok !== true) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: opened.code,
      providerCalls: 0,
      detail: opened.detail,
      separation: separationBlock(),
    };
  }
  // The **one** documented HTTP exception, with an active Tailscale proof.
  const httpException = httpExceptionFor(options.endpoint);
  if (httpException !== null) {
    const tailscale = await checkTailscaleRoute({ endpoint: options.endpoint, probe: tailscaleProbe() });
    if (tailscale.ok !== true) {
      return {
        mode: 'live',
        started: false,
        ok: false,
        code: PILOT_CODES.TAILSCALE_UNVERIFIED,
        providerCalls: 0,
        detail: tailscale,
        egress: await budget.report(),
        separation: separationBlock(),
      };
    }
    // The route proof is an outbound operation too: it is counted, by
    // name, next to the requests.
    await budget.recordProbe('tailscale-route-proof');
  }
  const apiKey = process.env[PILOT_PROVIDER_KEY_VARIABLE] ?? null;
  if (typeof apiKey !== 'string' || apiKey.length === 0) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: REPLAY_CODES.PROVIDER_ERROR,
      providerCalls: 0,
      detail: { reason: `the environment variable ${PILOT_PROVIDER_KEY_VARIABLE} is empty` },
      egress: await budget.report(),
      separation: separationBlock(),
    };
  }

  const reference = await readReference();
  const payload = buildTestLog();
  const preparation = await prepare({ ...options, payload });
  if (preparation.ok !== true) {
    return {
      mode: 'live',
      started: false,
      ok: false,
      code: preparation.code,
      providerCalls: 0,
      detail: preparation.reason ?? null,
      egress: await budget.report(),
      separation: separationBlock(),
    };
  }
  const wireModel = wireModelOf(options.model);
  const contexts = buildContexts(preparation, wireModel, options.placement ?? 'tool');
  const crossCheck = await crossCheckOf(preparation, payload);
  const referenceCheck = checkReference({ reference, contexts, preparation, crossCheck, payload });
  const run = await runPairs({
    contexts,
    endpoint: options.endpoint,
    model: wireModel,
    apiKey,
    budget,
    plan,
  });
  const analysis = analysePairs({ pairs: run.pairs });
  const egress = await budget.report();
  const report = {
    mode: 'live',
    started: true,
    ok: run.ok === true && referenceCheck.ok === true,
    code: run.ok === true ? (referenceCheck.ok === true ? null : referenceCheck.code) : run.code,
    providerCalls: run.providerCalls,
    // The **egress ledger** of the experiment: every attempt, its
    // outcome and the requests which were refused.
    egress,
    plan: {
      pairs: R13_PAIRS.map((entry) => ({ pair: entry.pair, order: [...entry.order] })),
      requests: plan.length,
      requestsPerArm: R13_LIMITS.maxRequestsPerArm,
      maxRequests: R13_LIMITS.maxRequests,
      steps: plan,
    },
    route: {
      requested: options.model,
      wireModel,
      endpoint: options.endpoint,
      accessModel: preconditions.detail.accessModel,
      fallback: 'none',
      httpException: preconditions.detail.httpException ?? null,
      tailscale: httpException === null ? null : { verified: true },
    },
    reference: {
      run: reference.run ?? R13_REFERENCE.run,
      artefact: reference.artefact ?? R13_REFERENCE.artefact,
      ok: reference.ok === true,
      route: reference.route ?? null,
      egress: reference.egress ?? null,
      consistency: reference.consistency ?? null,
      differences: reference.differences ?? [],
    },
    referenceCheck,
    preparation: {
      source: preparation.source,
      payload: { bytes: Buffer.byteLength(payload, 'utf8'), sha256: sha256OfText(payload) },
      arms: Object.fromEntries([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO].map((arm) => [arm, {
        bytes: preparation.arms[arm].bytes,
        sha256: preparation.arms[arm].sha256,
        strategy: preparation.arms[arm].strategy ?? null,
      }])),
      evidence: preparation.evidence ?? null,
    },
    contexts: {
      model: contexts.model,
      placement: contexts.placement,
      arms: Object.fromEntries([REPLAY_ARMS.NATIVE, REPLAY_ARMS.MCO].map((arm) => [arm, contexts.arms[arm].meta])),
    },
    comparison: contexts.comparison,
    pairs: run.pairs,
    analysis,
    // The ninth run is a **historical reference value** and not a member
    // of the sample of this experiment.
    historicalReference: historicalReference(),
    abort: run.abort,
    separation: separationBlock(),
    note: 'the provider reported its own token counts; the replay\'s own figures are never estimated',
  };
  await writeReport(report, options);
  return report;
}

/**
 * Builds the **contexts** of the experiment.
 *
 * @param {object} preparation the prepared tool outputs
 * @param {string} wireModel the wire model id
 * @param {'tool'|'text'} placement where the tool output sits
 * @returns {object}
 */
function buildContexts(preparation, wireModel, placement) {
  // The **contexts of the R10 replay**, unchanged: the same builder,
  // the same literals, the same generation parameters. The experiment
  // changes the number of pairs and the order of the arms — never the
  // benchmark itself.
  const contexts = buildReplayContexts({
    nativeText: preparation.arms[REPLAY_ARMS.NATIVE].text,
    mcoText: preparation.arms[REPLAY_ARMS.MCO].text,
    model: wireModel,
    placement,
  });
  return { ...contexts, comparison: compareReplayContexts(contexts) };
}

/**
 * The **cross-check** of two independent preparations.
 *
 * The published text of the compressed arm carries a **session-bound**
 * store reference: it names the store entry of the session which
 * produced it, and it changes from run to run. The reproducibility of
 * the compressed arm is therefore established by preparing the payload
 * a **second time**, independently, and by comparing the two texts
 * **without** that reference.
 *
 * On the authoritative path (`--source=host`) the second preparation is
 * the hermetic one, so the comparison is *host against hook*; on the
 * hermetic path it is *hook against hook*. Either way the two texts
 * were produced by two separate runs of the product's own path.
 *
 * @param {object} preparation the first preparation
 * @param {string} payload the uncompressed tool output
 * @returns {Promise<object>}
 */
async function crossCheckOf(preparation, payload) {
  const directory = await mkdtemp(path.join(tmpdir(), 'mco-r13-crosscheck-'));
  try {
    const second = await prepareFromHook({ text: payload, storeDirectory: directory });
    if (second.ok !== true) {
      return {
        available: false,
        identical: null,
        identicalWithoutTheReference: null,
        difference: null,
        reason: second.reason ?? second.code ?? null,
      };
    }
    const firstText = preparation.arms[REPLAY_ARMS.MCO].text;
    const secondText = second.arms[REPLAY_ARMS.MCO].text;
    return {
      available: true,
      identical: firstText === secondText,
      identicalWithoutTheReference: stripStoreReference(firstText) === stripStoreReference(secondText),
      difference: firstText === secondText
        ? null
        : 'the two published texts differ in the session-bound store reference',
      firstSource: preparation.source,
      secondSource: 'hook',
      firstBytes: Buffer.byteLength(firstText, 'utf8'),
      secondBytes: Buffer.byteLength(secondText, 'utf8'),
      firstStrippedBytes: Buffer.byteLength(stripStoreReference(firstText), 'utf8'),
      secondStrippedBytes: Buffer.byteLength(stripStoreReference(secondText), 'utf8'),
      firstStrippedSha256: sha256OfText(stripStoreReference(firstText)),
      secondStrippedSha256: sha256OfText(stripStoreReference(secondText)),
    };
  } finally {
    await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}

/**
 * The **preparation**, whichever source the caller named.
 *
 * @param {object} options
 * @returns {Promise<object>}
 */
async function prepare(options = {}) {
  const payload = options.payload ?? buildTestLog();
  if (options.source === 'hook') {
    const directory = await mkdtemp(path.join(tmpdir(), 'mco-r13-store-'));
    try {
      return await prepareFromHook({ text: payload, storeDirectory: directory });
    } finally {
      await rm(directory, { recursive: true, force: true }).catch(() => {});
    }
  }
  return await prepareFromHost({ ompExe: options.ompExe, payload });
}

/**
 * Writes the **report** of the experiment.
 *
 * The report carries hashes, lengths and structure — never a request
 * body and never a secret.
 *
 * @param {object} report
 * @param {object} options
 * @returns {Promise<string|null>} the path of the artefact
 */
async function writeReport(report, options = {}) {
  const target = options.out ?? path.join(ROOT, 'artifacts', 'tk14-r13', `${report.mode}.json`);
  await mkdir(path.dirname(target), { recursive: true });
  await writeFile(target, `${JSON.stringify(report, null, 2)}\n`, 'utf8');
  return target;
}

/**
 * The **command-line entry point**.
 *
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  const { code, report } = await runCli(argv);
  process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  return code;
}

const isMain = process.argv[1] !== undefined
  && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop());
if (isMain) {
  process.exitCode = await main(process.argv.slice(2));
}
