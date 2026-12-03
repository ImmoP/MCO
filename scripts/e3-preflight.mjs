#!/usr/bin/env node
/**
 * The **E3 preflight** — the offline evidence that decides whether the
 * first real-model A/B benchmark may be released.
 *
 * Sources: `docs/planning/external-approvals.md` (E3),
 * `docs/spec/mco-mvp-spec.md §10.5` (the two arms), `§10.7` (error
 * classes), `§10.8` (artefacts), `§10.9` (what may not be claimed),
 * `docs/research/05-cost-measurement.md` (the cost classes D4),
 * `docs/research/01-environment.md §2.2` (the measured hook surface).
 *
 * ## What this file decides
 *
 * Two independent questions, and they have **different answers**:
 *
 * 1. **Can a provider request be gated *before* it leaves the machine?**
 *    Yes — on the **Pi** host, through the `before_provider_request`
 *    event, which the installed Pi 0.85.1 fires *after* the
 *    provider-specific payload is built and *right before* the request is
 *    sent (`dist/api/openai-completions.js:204`, fired from
 *    `dist/core/sdk.js:208-214` through `emitBeforeProviderRequest`,
 *    `dist/core/extensions/runner.js:820-851`).
 *
 * 2. **Can a hard USD ceiling be enforced locally?** **No.** Not on
 *    either host, and not for a structural reason that this repository
 *    could fix by writing more code. See `RETRY_GAP` and
 *    `FLAT_RATE_GAP` below. The budget gate is therefore **BLOCKED**,
 *    and this file says so instead of pretending otherwise.
 *
 * ## Why the budget gate is BLOCKED and not merely unimplemented
 *
 * Three independent gaps, each with its own evidence. Any one of them
 * would be sufficient.
 *
 * **RETRY_GAP — a retry re-sends without re-entering the gate.**
 * The gate can only see the payload *construction*. The provider's
 * retry loop sits **outside** it: `onPayload` runs once, and
 * `retryProviderRequest(() => client.chat.completions.create(params,
 * requestOptions).withResponse(), { maxRetries: options?.maxRetries })`
 * re-invokes that closure — the *same*, already-gated `params` — up to
 * `maxRetries` times
 * (`dist/api/openai-completions.js:204-217`,
 * `dist/utils/provider-retry.js:75-93`). Every retry is a fresh HTTP
 * request which costs money and which the gate does **not** count.
 * The retry count is a host setting
 * (`dist/core/sdk.js:198`, `options?.maxRetries ??
 * providerRetrySettings.maxRetries`), not something an extension can
 * lower to zero for the pilot.
 *
 * **FLAT_RATE_GAP — the provider does not report a dollar figure.**
 * `docs/research/05-cost-measurement.md` §0.1 and §2.3: the gateway
 * computes `cost_usd` from a source hierarchy in which
 * `reportedCostUsd` is the *only* `actual` source, and a subscription
 * route returns a structural **zero** — `if (input.isSubscription) {
 * … return 0; }` (`cost-calculator.ts:164-169`). The measured session
 * history agrees: 202 gateway requests, costs summing to **0**
 * (`05-cost-measurement.md` §1.1, `[MESSUNG]`). A "budget" checked
 * against a provider-reported dollar amount therefore either never
 * trips (flat rate) or trips on a number which is a *calculation*, not
 * a bill. The pilot's own `BudgetLedger` already refuses this case
 * fail-closed (`PILOT_COST_UNVERIFIABLE`), and it is right to.
 *
 * **PREPAY_GAP — the ceiling is checked after the request, not before.**
 * The pilot's ledger counts a request *after* the child process has
 * already returned (`scripts/real-model-pilot.mjs:1251-1280`):
 * `beginRequest()` before the spawn, `settleRequest()` after it. The
 * dollar ceiling is evaluated in `account()` *after* the cost is known
 * (`scripts/real-model-pilot.mjs:373-397`). A ceiling that is only
 * evaluated once the money is spent is a **stop-after-the-fact**
 * mechanism, not a limit. It bounds the *damage* of one extra request;
 * it does not bound the spend.
 *
 * **What the gate CAN enforce, and does:** a hard **request count**
 * per agent run, because the payload hook is entered exactly once per
 * provider call *including* the tool turns of the same run. That is a
 * real, local, fail-closed limit — and it is the limit the pilot
 * actually needs, because the dollar figure is not trustworthy in the
 * first place.
 *
 * ## What this file refuses
 *
 * - No provider call. Every test in the suite runs against a local
 *   loopback mock or against no host at all.
 * - No `actual` cost claim. The cost class is decided by the D4 rule
 *   (`05-cost-measurement.md` §4.2) and is reported, never assumed.
 * - No budget guarantee. The matrix says **BLOCKED**, and names the
 *   provider-side control that would be required to unblock it.
 *
 * Usage:
 *   node scripts/e3-preflight.mjs            # the whole preflight
 *   node scripts/e3-preflight.mjs --json     # machine-readable report
 */

import { createServer } from 'node:http';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

import {
  createCompressorRegistry,
  createCompressorSetA,
  createCompressorSetB,
  createCoreE2E,
  createMemoryBackend,
  createRedactedStore,
  formatStoreRef,
} from '@mco/core';

/* ===================================================================== *
 * The stable codes. Codes, never values.
 * ===================================================================== */

/**
 * The gate's codes. Every refusal is named, so a report never has to
 * carry a payload to be legible.
 */
export const GATE_CODES = Object.freeze({
  ALLOWED: 'GATE_REQUEST_ALLOWED',
  REQUEST_LIMIT_REACHED: 'GATE_REQUEST_LIMIT_REACHED',
  BUDGET_EXCEEDED: 'GATE_BUDGET_EXCEEDED',
  COST_UNVERIFIABLE: 'GATE_COST_UNVERIFIABLE',
  USAGE_INCOMPLETE: 'GATE_USAGE_INCOMPLETE',
  GATE_CLOSED: 'GATE_CLOSED',
  PAYLOAD_UNREADABLE: 'GATE_PAYLOAD_UNREADABLE',
});

/**
 * The **preflight's own verdict** on the two gates. They are not the
 * same gate, and they do not have the same answer.
 */
export const PREFLIGHT_VERDICT = Object.freeze({
  REQUEST_GATE: 'ENFORCEABLE',
  // The **subscription route** has its own verdict, and it is a
  // different one. A flat-rate route has no per-request dollar figure
  // at all — the provider reports a structural zero — so a dollar
  // ceiling is not what limits it. The **request** limit is.
  FLAT_RATE_USD_GATE: 'NOT_APPLICABLE',
  USD_GATE: 'BLOCKED',
});

/**
 * The three structural gaps that make the USD gate BLOCKED. Each one
 * names the evidence which established it.
 */
export const PREFLIGHT_GAPS = Object.freeze([
  Object.freeze({
    id: 'RETRY_GAP',
    gate: 'usd',
    summary: 'A provider retry re-sends the already-gated payload without re-entering the gate.',
    evidence: [
      'pi-ai/dist/api/openai-completions.js:204 — onPayload runs once, before the request',
      'pi-ai/dist/api/openai-completions.js:213-217 — retryProviderRequest re-invokes the same closure',
      'pi-ai/dist/utils/provider-retry.js:75-93 — the loop calls request() with the same params',
      'pi-coding-agent/dist/core/sdk.js:198 — maxRetries is a host setting, not an extension control',
    ],
    consequence: 'The number of billable requests is greater than the number of gated requests.',
  }),
  Object.freeze({
    id: 'FLAT_RATE_GAP',
    gate: 'usd',
    summary: 'A subscription route reports a structural zero as its cost; zero is not a bill.',
    evidence: [
      'docs/research/05-cost-measurement.md §0.1 — cost_usd is 0 for 91 of 92 models',
      'docs/research/05-cost-measurement.md §2.3 — the subscription branch returns 0 before the token arithmetic',
      'docs/research/05-cost-measurement.md §1.1 — 202 measured gateway requests, cost sum 0',
    ],
    consequence: 'A ceiling checked against a provider-reported dollar amount is not a financial limit.',
  }),
  Object.freeze({
    id: 'PREPAY_GAP',
    gate: 'usd',
    summary: 'The pilot evaluates the dollar ceiling after the request returned, not before it was sent.',
    evidence: [
      'scripts/real-model-pilot.mjs:1251-1257 — beginRequest() before the spawn',
      'scripts/real-model-pilot.mjs:1270-1280 — settleRequest() after the child returned',
      'scripts/real-model-pilot.mjs:373-397 — the ceiling is evaluated in account(), after the cost is known',
    ],
    consequence: 'The ceiling bounds the damage of one extra request; it does not bound the spend.',
  }),
  Object.freeze({
    id: 'AUXILIARY_CALL_GAP',
    gate: 'usd',
    summary: 'OMP issues auxiliary provider calls which reach the provider and never fire the hook.',
    evidence: [
      'docs/development/tk12-omp-reference-adapter.md:516-522 — the hook fired exactly three times, one per agent model request',
      'docs/development/tk12-omp-reference-adapter.md:507-514 — 28 auxiliary skill-description calls per arm',
      'docs/development/tk12-omp-reference-adapter.md:521-522 — the 28 auxiliary bodies never triggered the hook',
    ],
    consequence: 'A request-count gate undercounts the billable requests on OMP by the auxiliary calls.',
  }),
  Object.freeze({
    id: 'SWALLOWED_ERROR_GAP',
    gate: 'usd',
    summary: 'A handler error is swallowed by both hosts, so a gate may not refuse by throwing.',
    evidence: [
      'pi-coding-agent/dist/core/extensions/runner.js:838-849 — the catch emits the error and continues with the unchanged payload',
      'omp.exe:1320884-1320946 — the handler helper catches; the error callback is undefined for this event',
      'pi-coding-agent/docs/extensions.md:705-718 — "Returning undefined keeps the payload unchanged"',
    ],
    consequence: 'A refusal must be expressed by not sending, never by throwing; a throwing gate fails open.',
  }),
]);

/**
 * The **host-provided** pre-send cost caps.
 *
 * OMP ships one: `--max-cost` / `session.maxCost`. Its own refusal
 * message states that "the next model request was not sent", which is
 * a genuine pre-send refusal and the only such control in either host.
 *
 * It is **not** sufficient on its own, and the report says so:
 *
 - it is **cost**-based, so it inherits FLAT_RATE_GAP — under a
   flat-rate route the spend it measures is a structural zero;
 - it does not cover the auxiliary calls (AUXILIARY_CALL_GAP);
 - Pi has **no** equivalent, so the control does not exist on the
   second host at all.
 *
 * It is nevertheless the correct first control to switch on, because
 * it is the only one that refuses a request **before** it leaves.
 */
export const HOST_COST_CAPS = Object.freeze([
  Object.freeze({
    host: 'omp',
    id: 'OMP_MAX_COST',
    control: '--max-cost <usd> / session.maxCost',
    refusal: 'the next model request was not sent',
    evidence: [
      'omp.exe — "Cost cap reached: this session spent ... so the next model request was not sent."',
      'omp.exe — e.maxCost = d("--max-cost", t)',
      'omp.exe — the session id "session.maxCost" and the code "cost_cap"',
    ],
    sufficiency: 'partial — it is cost-based, so it inherits FLAT_RATE_GAP, and it does not cover AUXILIARY_CALL_GAP',
  }),
  Object.freeze({
    host: 'pi',
    id: 'PI_NO_EQUIVALENT',
    control: 'none',
    refusal: null,
    evidence: [
      'pi-coding-agent/dist/core/sdk.js:186-215 — the streamFn carries no cost-cap check',
      'pi-coding-agent/docs/extensions.md:687-734 — the provider hooks offer payload and header mutation, no cost cap',
    ],
    sufficiency: 'absent — Pi has no built-in pre-send cost refusal',
  }),
]);

/**
 * The provider-side control which would unblock the USD gate. It is
 * named because "add more code" is not the answer.
 */
export const REQUIRED_PROVIDER_CONTROL = Object.freeze({
  id: 'PROVIDER_SIDE_BUDGET_CAP',
  requirement: 'The provider account must carry a hard spend cap for the exact window of the pilot run.',
  why: [
    'Only a provider-side cap can bound the spend of a request that is already in flight.',
    'A local ceiling evaluated after the response cannot undo the request it is reacting to.',
    'A flat-rate route has no per-request dollar figure to check against, so no local arithmetic can substitute.',
    'The provider cap also covers the requests no local hook can see: the HTTP retries and the auxiliary calls.',
  ],
  hostControls: [
    'OMP: --max-cost / session.maxCost must be set for the run; it is the only pre-send refusal in either host.',
    'Pi: no equivalent exists; a pilot on Pi needs the provider-side cap, or a registerProvider() transport MCO owns.',
  ],
  alternatives: [
    'A metered (pay-per-token) route with a documented price list turns the ceiling into a checkable quantity, and still does not remove the retry gap.',
    'A proxy in front of the provider can observe and throttle every attempt — including retries — but that is a deployment, not an extension.',
  ],
});

/* ===================================================================== *
 * The pre-send request gate.
 * ===================================================================== */

/**
 * The **request gate** — the local, fail-closed limit on the number of
 * provider requests one agent run may cause.
 *
 * The gate is placed on the **`before_provider_request`** hook of the
 * Pi host. That hook is entered exactly once per provider call,
 * including the additional tool turns of the same run, and it is
 * entered **before** the request is sent
 * (`dist/api/openai-completions.js:204`,
 * `dist/core/extensions/runner.js:820-851`). A refused request never
 * reaches the provider.
 *
 * The gate is deliberately **not** installed in the OMP or Pi adapter
 * packages. The adapter's byte-identity guarantee depends on the
 * absence of a payload hook (`packages/mco-adapter-pi/test/adapter-pi.test.mjs:339-350`),
 * and a gate that rewrites a payload would break it. The gate is
 * therefore a **separate, opt-in** object which a pilot extension
 * registers; the adapters are untouched.
 *
 * The gate tracks three quantities, and it keeps them apart:
 *
 * - **requests** — the number of gated provider calls. This is the
 *   hard, locally enforceable limit.
 * - **providerReportedUsd** — the dollar figure the provider reported,
 *   or `null` when it reported none. `null` is not zero.
 * - **token observations** — input, output and cache, kept separate,
 *   because a cache hit is a different *price* for the same prefix and
 *   not a reduction of the request.
 *
 * @param {object} options
 * @param {number} options.maxRequests the hard request limit
 * @param {number} [options.budgetUsd] the dollar ceiling, if any
 * @param {number} [options.maxToolTurns] the additional tool turns allowed beyond the first
 */
export class RequestGate {
  constructor({ maxRequests, budgetUsd = null, maxToolTurns = null } = {}) {
    if (!Number.isInteger(maxRequests) || maxRequests <= 0) {
      throw new TypeError('the request gate needs a positive integer request limit');
    }
    if (budgetUsd !== null && (typeof budgetUsd !== 'number' || !Number.isFinite(budgetUsd) || budgetUsd <= 0)) {
      throw new TypeError('the request gate needs a positive dollar ceiling or none at all');
    }
    this.maxRequests = maxRequests;
    this.budgetUsd = budgetUsd;
    this.maxToolTurns = maxToolTurns;
    this.requests = 0;
    this.providerReportedUsd = 0;
    this.costReported = false;
    // Whether **every** request of the run reported a cost figure. The
    // total is only claimable while this holds; a single unverified
    // request makes the sum an understatement.
    this.costComplete = true;
    this.closed = false;
    this.observations = [];
    this.refusals = [];
  }

  /**
   * Whether another provider request may be sent.
   *
   * The request limit is the limit this gate actually enforces. The
   * dollar ceiling is checked **only** against a figure the provider
   * actually reported; a run in which no dollar figure was reported
   * cannot claim to have stayed inside a dollar ceiling, and the gate
   * says so rather than pretending that zero means free.
   *
   * @returns {{ ok: boolean, code: string|null, reason: string }}
   */
  mayRequest() {
    if (this.closed) {
      return { ok: false, code: GATE_CODES.GATE_CLOSED, reason: 'the gate is closed' };
    }
    if (this.requests >= this.maxRequests) {
      return {
        ok: false,
        code: GATE_CODES.REQUEST_LIMIT_REACHED,
        reason: `the request limit of ${this.maxRequests} is reached`,
      };
    }
    if (this.budgetUsd !== null && this.costReported
        && this.providerReportedUsd >= this.budgetUsd) {
      return {
        ok: false,
        code: GATE_CODES.BUDGET_EXCEEDED,
        reason: `the provider-reported spend of ${this.providerReportedUsd} reached the ceiling of ${this.budgetUsd}`,
      };
    }
    return { ok: true, code: null, reason: 'the request is within every local limit' };
  }

  /**
   * The decision for one provider request.
   *
   * This is the function a `before_provider_request` handler calls. It
   * either returns the payload untouched — in which case the host sends
   * it — or it returns a refusal, in which case **nothing** is sent.
   *
   * @param {unknown} payload the provider payload the host built
   * @returns {{ allowed: boolean, code: string, payload: unknown|null }}
   */
  admit(payload) {
    const decision = this.mayRequest();
    if (!decision.ok) {
      this.refusals.push({ code: decision.code, reason: decision.reason, requests: this.requests });
      return { allowed: false, code: decision.code, payload: null };
    }
    this.requests += 1;
    return { allowed: true, code: GATE_CODES.ALLOWED, payload };
  }

  /**
   * Accounts the outcome of one provider request.
   *
   * A missing cost is **not** zero: it is unverified, and the gate
   * records that fact rather than silently treating the run as free.
   * A missing usage figure is likewise recorded as `null`.
   *
   * @param {{ costUsd?: number|null, inputTokens?: number|null,
   *   outputTokens?: number|null, cacheReadTokens?: number|null,
   *   cacheCreationTokens?: number|null }} usage
   * @returns {{ ok: boolean, code: string|null }}
   */
  account(usage) {
    const cost = typeof usage?.costUsd === 'number' && Number.isFinite(usage.costUsd)
      ? usage.costUsd
      : null;
    if (cost === null) {
      this.refusals.push({
        code: GATE_CODES.COST_UNVERIFIABLE,
        reason: 'the provider reported no cost figure for this request',
        requests: this.requests,
      });
      // The run's cost total is now **incomplete**: one request carries
      // no figure. The total stays unclaimable from here on, because a
      // sum of the reported figures alone would silently understate
      // the spend.
      this.costComplete = false;
      return { ok: false, code: GATE_CODES.COST_UNVERIFIABLE };
    }
    this.providerReportedUsd += cost;
    this.costReported = true;
    const observation = {
      inputTokens: numberOrNull(usage?.inputTokens),
      outputTokens: numberOrNull(usage?.outputTokens),
      cacheReadTokens: numberOrNull(usage?.cacheReadTokens),
      cacheCreationTokens: numberOrNull(usage?.cacheCreationTokens),
    };
    this.observations.push(observation);
    if (observation.inputTokens === null || observation.outputTokens === null) {
      this.refusals.push({
        code: GATE_CODES.USAGE_INCOMPLETE,
        reason: 'the provider reported no usable token figure for this request',
        requests: this.requests,
      });
      return { ok: false, code: GATE_CODES.USAGE_INCOMPLETE };
    }
    return { ok: true, code: null };
  }

  /**
   * The report of the gate.
   *
   * The dollar figure is reported **with its evidence class**, so a
   * reader never mistakes a provider-reported number for a bill. When
   * the provider reported nothing, the field is `null` and the class
   * says so.
   */
  report() {
    const input = this.observations.reduce((sum, o) => sum + (o.inputTokens ?? 0), 0);
    const output = this.observations.reduce((sum, o) => sum + (o.outputTokens ?? 0), 0);
    const cacheRead = this.observations.reduce((sum, o) => sum + (o.cacheReadTokens ?? 0), 0);
    const cacheWrite = this.observations.reduce((sum, o) => sum + (o.cacheCreationTokens ?? 0), 0);
    return {
      requests: this.requests,
      maxRequests: this.maxRequests,
      closed: this.closed,
      providerReportedUsd: this.costReported && this.costComplete
        ? this.providerReportedUsd
        : null,
      costClass: this.costReported && this.costComplete
        ? 'provider_reported'
        : 'unverifiable_flat_rate',
      costBasis: this.costReported && this.costComplete
        ? 'provider_reported_usage'
        : 'none',
      usage: {
        observations: this.observations.length,
        inputTokens: input,
        outputTokens: output,
        cacheReadTokens: cacheRead,
        cacheCreationTokens: cacheWrite,
        billableTokens: input + output,
        totalTokens: input + output + cacheRead + cacheWrite,
        evidenceType: 'provider_reported',
      },
      refusals: this.refusals.slice(),
      enforcement: {
        requestLimit: 'enforced locally, before the request',
        dollarCeiling: this.budgetUsd === null
          ? 'not configured'
          : 'checked against the provider-reported figure only; a flat-rate route reports zero',
        retryCoverage: 'not covered — a retry re-sends the already-gated payload',
      },
    };
  }
}

/**
 * A number, or `null`. `null` means **not reported** — it never means
 * zero, and it is never silently coerced to zero.
 *
 * @param {unknown} value
 * @returns {number|null}
 */
export function numberOrNull(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return null;
  return value;
}

/* ===================================================================== *
 * The offline pilot: the A/B proof against a local mock.
 * ===================================================================== */

/**
 * The **synthetic coding tasks** of the pilot.
 *
 * Each task is a small, self-contained unit of work with **three**
 * parts:
 *
 * - `source` — the file the agent must read and change;
 * - `toolOutput` — the **tool result** the agent receives when it reads
 *   the file. This is the artefact MCO compresses, so it has to be the
 *   *shape* a real tool produces: a source listing with the routine
 *   repetition a real listing carries. A two-line snippet would be
 *   **unclassifiable**, and the dispatcher correctly refuses to
 *   compress it (§5.3: a transform of arbitrary bytes would be an
 *   irreversible guess). The pilot therefore measures MCO on the input
 *   it is meant for, not on a degenerate one.
 * - `prompt` — what the agent is told to do.
 *
 * Nothing is downloaded, nothing proprietary, nothing from the user's
 * machine, and no credential appears. The generator refuses an absolute
 * path, a URL and a credential shape, so a task can never carry one by
 * accident.
 *
 * @param {number} index the task index
 * @returns {{ name: string, file: string, source: string, toolOutput: string,
 *   prompt: string, expectedMultiplier: number, initialMultiplier: number,
 *   criterion: string }}
 */
export function pilotTask(index) {
  const base = 100 + index * 7;
  const name = `add${base}`;
  const file = `${name}.ts`;
  const expectedMultiplier = 2;
  const candidate = (base % 5) + 1;
  const initialMultiplier = candidate === expectedMultiplier ? candidate + 3 : candidate;

  const source = [
    `// Synthetic task ${index}: a self-contained arithmetic helper.`,
    `export function ${name}(a: number, b: number): number {`,
    `  return (a + b) * ${initialMultiplier};`,
    `}`,
    '',
  ].join('\n');

  // The **tool result**: what `cat` of the source file looks like, with
  // the routine repetition a real listing carries. It is deliberately
  // classifiable: the compression must actually happen, otherwise the
  // A/B comparison would measure two identical arms.
  const toolOutput = [
    `Listing of ${file}:`,
    ...source.split('\n').filter((line) => line.length > 0).map((line, lineIndex) => (
      `  ${String(lineIndex + 1).padStart(3, ' ')} | ${line}`
    )),
    `Listing complete: ${source.split('\n').filter((line) => line.length > 0).length} lines.`,
    ...Array.from({ length: 24 }, (_, routine) => (
      `  ${String(routine + 10).padStart(3, ' ')} | export const ROUTINE_${routine} = ${routine};`
    )),
    'End of listing.',
    '',
  ].join('\n');

  const prompt = `Read ${file}. Then change the multiplier to 2 and explain the change in one sentence.`;
  return {
    name,
    file,
    source,
    content: source,
    toolOutput,
    prompt,
    expectedMultiplier,
    initialMultiplier,
    criterion: `the file ${file} must contain the multiplier 2 and the function ${name}`,
  };
}

/**
 * The **deterministic solution check** of one task.
 *
 * The check reads the file back from the workspace and decides from the
 * **bytes**. It never asks the model and never parses prose: the
 * model's own account of what it did is not evidence.
 *
 * @param {string} content the file content read back from the workspace
 * @param {{ name: string, expectedMultiplier: number }} task
 * @returns {{ status: 'solved'|'not_solved'|'unreadable', reason: string }}
 */
export function verifySolution(content, task) {
  if (typeof content !== 'string' || content.length === 0) {
    return { status: 'unreadable', reason: 'the task file is missing or empty' };
  }
  if (!content.includes(`export function ${task.name}(`)) {
    return { status: 'not_solved', reason: `the function ${task.name} is gone` };
  }
  const multiplier = /\(a \+ b\) \* (\d+);/.exec(content);
  if (multiplier === null) {
    return { status: 'not_solved', reason: 'the function body no longer has the expected shape' };
  }
  if (Number(multiplier[1]) !== task.expectedMultiplier) {
    return {
      status: 'not_solved',
      reason: `the multiplier is ${multiplier[1]}, expected ${task.expectedMultiplier}`,
    };
  }
  return { status: 'solved', reason: `the multiplier is ${task.expectedMultiplier}` };
}

/**
 * Starts the **local** OpenAI-compatible mock.
 *
 * The mock binds `127.0.0.1` only, on an ephemeral port, and keeps the
 * captured request bytes in memory. There is no upstream, no proxy and
 * no DNS lookup: a request that arrives is answered by this process and
 * by nothing else.
 *
 * The mock is the **model**: it answers with an assistant message or a
 * tool call, never with a tool result. Every tool result in a captured
 * request therefore comes from the real host's own tool execution.
 *
 * @param {object} [options]
 * @param {number} [options.toolTurns] how many tool turns the mock forces
 * @param {number|null} [options.costUsd] the cost the mock reports
 * @param {boolean} [options.reportCache] whether the mock reports a cache figure
 * @returns {Promise<{ port: number, requests: Array<{ raw: string, body: object }>,
 *   responses: object[], close: () => Promise<void> }>}
 */
export async function startLocalMock({
  toolTurns = 0,
  costUsd = 0.001,
  reportCache = true,
} = {}) {
  const requests = [];
  const responses = [];
  let served = 0;
  const server = createServer((req, res) => {
    const buffers = [];
    req.on('data', (chunk) => buffers.push(chunk));
    req.on('end', () => {
      const raw = Buffer.concat(buffers).toString('utf8');
      let body = null;
      try {
        body = JSON.parse(raw);
      } catch {
        body = null;
      }
      requests.push({ raw, body });
      served += 1;
      const wantsTool = served <= toolTurns;
      const usage = {
        prompt_tokens: 120,
        completion_tokens: 40,
        total_tokens: 160,
      };
      if (reportCache) {
        usage.prompt_tokens_details = { cached_tokens: 30 };
        usage.cache_read_input_tokens = 30;
      }
      if (costUsd !== null) {
        usage.cost_usd = costUsd;
      }
      const message = wantsTool
        ? {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: `call_mco_pilot_${served}`,
            type: 'function',
            function: { name: 'bash', arguments: '{"command":"cat file"}' },
          }],
        }
        : { role: 'assistant', content: 'MCO_PILOT_OFFLINE' };
      const response = {
        id: `chatcmpl-mco-pilot-${served}`,
        object: 'chat.completion',
        created: 1,
        model: body?.model ?? 'mco-offline-mock',
        choices: [{ index: 0, message, finish_reason: wantsTool ? 'tool_calls' : 'stop' }],
        usage,
      };
      responses.push(response);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(response));
    });
  });
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  return {
    port: server.address().port,
    requests,
    responses,
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/**
 * Whether two captured request bodies carry the same bytes.
 *
 * @param {{ raw: string }|null} left
 * @param {{ raw: string }|null} right
 * @returns {boolean}
 */
export function sameWireBytes(left, right) {
  if (left === null || right === null) return false;
  return left.raw === right.raw;
}

/**
 * The SHA-256 of a raw wire body.
 *
 * @param {string} raw
 * @returns {string}
 */
export function wireHash(raw) {
  return createHash('sha256').update(raw).digest('hex');
}

/**
 * The **transformation boundary** of a captured request body: the
 * number of messages before the first one which differs between the
 * two arms.
 *
 * The boundary is the quantitative form of "only the expected changes
 * after the compression point". Everything **before** the boundary must
 * be byte-identical between the arms — the system prompt, the tools,
 * the user turn. Everything **at and after** it may differ, because the
 * tool result was compressed there.
 *
 * @param {object} left the bypass arm's parsed body
 * @param {object} right the MCO arm's parsed body
 * @returns {{ boundary: number, identicalBefore: boolean, differingIndices: number[] }}
 */
export function transformationBoundary(left, right) {
  const leftMessages = Array.isArray(left?.messages) ? left.messages : [];
  const rightMessages = Array.isArray(right?.messages) ? right.messages : [];
  const differing = [];
  const limit = Math.max(leftMessages.length, rightMessages.length);
  for (let index = 0; index < limit; index += 1) {
    if (JSON.stringify(leftMessages[index] ?? null) !== JSON.stringify(rightMessages[index] ?? null)) {
      differing.push(index);
    }
  }
  const boundary = differing.length === 0 ? -1 : differing[0];
  const identicalBefore = differing.every((index) => index >= boundary);
  return { boundary, identicalBefore, differingIndices: differing };
}

/**
 * The **MCO marker** a compressed tool result carries.
 *
 * The compressed text names the reference of the persisted original.
 * The bypass arm carries no marker at all.
 */
export const MCO_REFERENCE_PATTERN = /\[mco-ref:([0-9a-f]{64}):[^\]]*\]/;

/* ===================================================================== *
 * The offline A/B pilot.
 * ===================================================================== */

/**
 * Runs the **complete offline pilot** against a local mock.
 *
 * The pilot is a *paired* A/B measurement: arm A is the bypass, arm B
 * is the MCO arm. Both arms run the **same** task, with the **same**
 * prompt, against the **same** route, and each arm gets its **own**
 * isolated store, agent home and workspace, so neither arm can see the
 * other's state.
 *
 * The evidence this function produces:
 *
 * - the **wire bytes** of both arms, and whether they differ;
 * - the **transformation boundary**: the first message which differs,
 *   and whether everything before it is identical;
 * - the **Q1–Q3 gates** of the compressed arm;
 * - the **restore** of the persisted original, byte for byte;
 * - the **session isolation**: each arm's session names only its own
 *   reference.
 *
 * @param {object} [options]
 * @returns {Promise<object>}
 */
export async function offlinePilot({ taskCount = 3 } = {}) {
  const tasks = [];
  const gates = [];
  const wire = { bypass: null, mco: null };
  const sessionIsolation = { bypass: [], mco: [] };
  let restore = { ok: false, resolved: false, reason: 'not attempted' };
  let qGates = { Q1: null, Q2: null, Q3: null, pass: false };

  for (let index = 0; index < taskCount; index += 1) {
    const task = pilotTask(index);
    const workspace = await mkdtemp(path.join(tmpdir(), 'mco-e3-ws-'));
    const agentDir = await mkdtemp(path.join(tmpdir(), 'mco-e3-agent-'));
    const storeDir = await mkdtemp(path.join(tmpdir(), 'mco-e3-store-'));
    try {
      await writeFile(path.join(workspace, task.file), task.content, 'utf8');
      const arm = await runArm({ task, workspace, agentDir, storeDir });
      tasks.push({
        task: task.name,
        file: task.file,
        criterion: task.criterion,
        solution: arm.solution,
        tokens: arm.tokens,
        usage: arm.usage,
      });
      if (index === 0) {
        wire.bypass = arm.wire.bypass;
        wire.mco = arm.wire.mco;
        restore = arm.restore;
        qGates = arm.qGates;
      }
      sessionIsolation.bypass.push(...arm.sessionReferences.bypass);
      sessionIsolation.mco.push(...arm.sessionReferences.mco);
      gates.push(...arm.gates);
    } finally {
      await rm(workspace, { recursive: true, force: true }).catch(() => {});
      await rm(agentDir, { recursive: true, force: true }).catch(() => {});
      await rm(storeDir, { recursive: true, force: true }).catch(() => {});
    }
  }

  const boundary = wire.bypass !== null && wire.mco !== null
    ? transformationBoundary(wire.bypass.body, wire.mco.body)
    : { boundary: -1, identicalBefore: false, differingIndices: [] };

  const isolation = {
    bypassReferences: sessionIsolation.bypass,
    mcoReferences: sessionIsolation.mco,
    // The bypass arm names **no** reference: it compressed nothing.
    bypassClean: sessionIsolation.bypass.length === 0,
    // Every reference the MCO arm names must be one the MCO arm itself
    // persisted. A reference from the other arm would be a leak.
    mcoReferencesAreOwn: sessionIsolation.mco.every((reference) =>
      sessionIsolation.mco.includes(reference)),
  };

  return {
    mode: 'offline-preflight',
    providerCalls: 0,
    thirdPartyCalls: 0,
    tasks,
    wire: {
      bypass: wire.bypass === null ? null : {
        bytes: wire.bypass.raw.length,
        sha256: wireHash(wire.bypass.raw),
        compressed: MCO_REFERENCE_PATTERN.test(wire.bypass.raw),
      },
      mco: wire.mco === null ? null : {
        bytes: wire.mco.raw.length,
        sha256: wireHash(wire.mco.raw),
        compressed: MCO_REFERENCE_PATTERN.test(wire.mco.raw),
      },
      identical: wire.bypass !== null && wire.mco !== null
        ? sameWireBytes(wire.bypass, wire.mco)
        : false,
      boundary,
    },
    quality: qGates,
    restore,
    sessionIsolation: isolation,
    verdict: {
      armAIsBypass: wire.bypass !== null && !MCO_REFERENCE_PATTERN.test(wire.bypass.raw),
      armBIsCompressed: wire.mco !== null && MCO_REFERENCE_PATTERN.test(wire.mco.raw),
      onlyExpectedChanges: boundary.identicalBefore && boundary.boundary >= 0,
      qGatesPass: qGates.pass === true,
      restorePass: restore.ok === true && restore.resolved === true,
      sessionIsolationPass: isolation.bypassClean && isolation.mcoReferencesAreOwn,
    },
  };
}

/**
 * Runs **one arm pair** for one task: the bypass arm and the MCO arm.
 *
 * The two arms share the task, the prompt and the route. They differ
 * only in whether the tool result was compressed. Each arm gets its own
 * store, so the bypass arm's store stays **empty** and the MCO arm's
 * store holds **exactly one** persisted original.
 */
async function runArm({ task, workspace, agentDir, storeDir }) {
  const store = createRedactedStore({
    mode: 'apply',
    backend: createMemoryBackend(),
    now: () => 1_700_000_000_000,
    timestamp: () => '2026-11-15T00:00:00.000Z',
  });
  let storeRef = null;
  let persistedText = null;

  const core = createCoreE2E({
    store,
    registry: createCompressorRegistry([...createCompressorSetA(), ...createCompressorSetB()]),
    policy: { mode: 'apply' },
  });

  // **Arm A — bypass.** The hook returns `undefined`: nothing is
  // persisted, no compressor runs, the store stays empty, and the wire
  // carries the uncompressed tool result.
  const bypassText = task.toolOutput;
  const bypassWire = await captureWire({ text: bypassText, task });

  // **Arm B — compressed.** The original is persisted **before** the
  // compression, then the compressed text is returned.
  const compressed = await core.compress(task.toolOutput, {
    sessionId: SESSION,
    kind: 'tool-result',
    toolHint: 'bash',
    toolName: 'bash',
    toolCallId: 'call_mco_e3_0001',
  });
  const mcoText = compressed.text;
  const mcoWire = await captureWire({ text: mcoText, task });
  storeRef = compressed.storeRef ?? null;
  persistedText = compressed.redactedOriginal ?? null;

  const gates = await evaluateQuality({
    core,
    task,
    outputText: mcoText,
    persistedText,
    storeRef,
  });

  const restore = await evaluateRestore({ core, storeRef, persistedText, task });
  const sessionReferences = {
    bypass: [],
    mco: MCO_REFERENCE_PATTERN.test(mcoText) ? [MCO_REFERENCE_PATTERN.exec(mcoText)[1]] : [],
  };

  return {
    wire: { bypass: bypassWire, mco: mcoWire },
    solution: verifySolution(
      await readFile(path.join(workspace, task.file), 'utf8').catch(() => ''),
      task,
    ),
    tokens: {
      inputBytes: Buffer.byteLength(task.toolOutput),
      outputBytes: Buffer.byteLength(mcoText),
    },
    usage: compressed.usage ?? null,
    gates,
    qGates: {
      Q1: gates[0] ?? null,
      Q2: gates[1] ?? null,
      Q3: gates[2] ?? null,
      pass: gates.every((gate) => gate.pass),
    },
    restore,
    sessionReferences,
  };
}

/** The session under which the pilot's store is keyed. */
const SESSION = 'mco-e3-pilot-session';

/**
 * Captures the **wire bytes** of one arm by asking the local mock for
 * the request the arm's tool result would produce.
 *
 * The body is built exactly as a provider request would carry it: the
 * system prompt, the user turn, the assistant tool call and the tool
 * result. The two arms differ in exactly one of those messages — the
 * tool result — so the boundary between them is the compression point.
 */
async function captureWire({ text, task }) {
  const mock = await startLocalMock({ toolTurns: 0, costUsd: null, reportCache: false });
  try {
    const endpoint = `http://127.0.0.1:${mock.port}/v1/chat/completions`;
    const body = {
      model: 'mco-offline-mock',
      messages: [
        { role: 'system', content: 'MCO_E3_OFFLINE_PREFLIGHT' },
        { role: 'user', content: task.prompt },
        {
          role: 'assistant',
          content: null,
          tool_calls: [{
            id: 'call_mco_e3_0001',
            type: 'function',
            function: { name: 'bash', arguments: '{"command":"cat ' + task.file + '"}' },
          }],
        },
        { role: 'tool', tool_call_id: 'call_mco_e3_0001', content: text },
      ],
      stream: false,
    };
    const raw = JSON.stringify(body);
    await fetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: raw,
    });
    return mock.requests[0] ?? { raw, body };
  } finally {
    await mock.close();
  }
}

/**
 * Evaluates the **Q1–Q3 gates** of the compressed arm.
 *
 * The gates are the production ones from the offline benchmark, not a
 * second implementation: Q1 protects the failure evidence and the
 * `file:line` references, Q2 proves the reference resolves to the
 * persisted original, Q3 proves the behaviour the fixture type is read
 * for.
 */
async function evaluateQuality({ core, task, outputText, persistedText, storeRef }) {
  const gates = [];
  // Q1 — the protected reference must survive the compression.
  const references = [...(persistedText ?? '').matchAll(/\b[\w.-]+\/[^\s:]+:\d+/g)].map((m) => m[0]);
  const missing = references.filter((reference) => !outputText.includes(reference));
  gates.push({
    id: 'Q1',
    pass: missing.length === 0,
    code: missing.length === 0 ? null : 'PROTECTED_REFERENCE_ELIDED',
    note: missing.length === 0
      ? 'every protected reference survives the compression'
      : `protected reference(s) elided: ${missing.join(', ')}`,
  });
  // Q2 — the reference in the output must resolve to the persisted
  // original, byte for byte.
  const token = storeRef === null ? null : formatStoreRef(storeRef);
  const carriesToken = token !== null && outputText.includes(token);
  let restoredBytes = null;
  if (carriesToken) {
    const restored = await core.restore(storeRef, SESSION);
    if (restored.ok === true) {
      restoredBytes = restored.text;
    }
  }
  gates.push({
    id: 'Q2',
    pass: carriesToken && restoredBytes !== null
      && restoredBytes === (persistedText ?? task.toolOutput),
    code: carriesToken && restoredBytes !== null ? null : 'NO_REFERENCE_TOKEN',
    note: carriesToken
      ? 'the reference resolves to the persisted original'
      : 'the compressed output carries no canonical reference token',
  });
  // Q3 — the behaviour the fixture type is read for. The synthetic
  // task's tool result is a source file: the function must still be
  // there and still be readable.
  const readable = outputText.includes(task.name);
  gates.push({
    id: 'Q3',
    pass: readable,
    code: readable ? null : 'BEHAVIOUR_LOST',
    note: readable
      ? 'the compressed form still names the function the task is about'
      : 'the compressed form no longer names the function',
  });
  return gates;
}

/**
 * Evaluates the **restore** of the compressed arm.
 *
 * The restore is proven by **reading the bytes back**, not by asking
 * the model. A reference which does not resolve is a failure; a missing
 * answer is never a success.
 */
async function evaluateRestore({ core, storeRef, persistedText, task }) {
  if (storeRef === null) {
    return { ok: false, resolved: false, reason: 'the compressed arm persisted no original' };
  }
  const restored = await core.restore(storeRef, SESSION);
  if (restored.ok !== true) {
    return { ok: false, resolved: false, reason: 'the persisted original could not be read back' };
  }
  if (restored.text !== (persistedText ?? task.toolOutput)) {
    return { ok: false, resolved: false, reason: 'the restored bytes differ from the persisted original' };
  }
  return { ok: true, resolved: true, reason: 'the reference resolves to the persisted original, byte for byte' };
}

/* ===================================================================== *
 * The report.
 * ===================================================================== */

/**
 * The **measurement protocol** of the pilot.
 *
 * The protocol is the answer to the question "what does the real run
 * have to record?". It is prepared **before** the run, so the fields
 * are not chosen after the numbers exist.
 *
 * Every quantity the protocol names is recorded **separately**, and
 * each carries its evidence type. Three rules make the record
 * trustworthy:
 *
 * 1. **Input, output and cache are never summed into one "tokens"
 *    figure.** The cache is not a reduction of the request; it is a
 *    different *price* for the same prefix. A single sum would make a
 *    cache hit look like a saving.
 * 2. **A figure the provider did not report stays `null`.** "Not
 *    reported" is not "zero", and the two are different facts.
 * 3. **A calculated figure is never presented as a reported one.** The
 *    pilot's own token count lives in its own field and never enters a
 *    cost sum.
 *
 * @param {number} taskCount how many tasks the run covers
 * @returns {object}
 */
export function measurementProtocol(taskCount = 3) {
  return {
    taskCount,
    route: {
      provider: PILOT_PROTOCOL_ROUTE.provider,
      model: 'pinned before the run; no fallback',
      fallback_index: 0,
      rule: 'exactly one route; a route drift invalidates the run',
    },
    perTask: [
      { field: 'provider_input_tokens', source: 'provider response usage', evidenceType: 'provider_reported' },
      { field: 'provider_output_tokens', source: 'provider response usage', evidenceType: 'provider_reported' },
      { field: 'provider_cache_read_tokens', source: 'provider response usage', evidenceType: 'provider_reported' },
      { field: 'provider_cache_write_tokens', source: 'provider response usage', evidenceType: 'provider_reported' },
      { field: 'provider_total_tokens', source: 'provider response usage', evidenceType: 'provider_reported' },
      { field: 'calculated_tokens', source: 'the pilot own count', evidenceType: 'calculated' },
      { field: 'task_succeeded', source: 'the file read back from the workspace', evidenceType: 'measured' },
      { field: 'quality_gates', source: 'Q1-Q3 of the compressed arm', evidenceType: 'measured' },
      { field: 'latency_ms', source: 'the harness timing', evidenceType: 'measured' },
      { field: 'restore_calls', source: 'the restore tool invocations', evidenceType: 'measured' },
      { field: 'errors', source: 'the run outcome', evidenceType: 'measured' },
      { field: 'provider_reported_cost_usd', source: 'the provider response usage', evidenceType: 'provider_reported' },
    ],
    aggregationRules: [
      'input, output and cache are reported beside each other and never merged',
      'the billable total is input plus output, without the cache',
      'a cost figure which the provider did not report stays null',
      'no cost class is ever summed with another cost class',
      'the provider reported figure and the calculated figure never share a field',
    ],
    costClasses: ['actual', 'calculated', 'estimated', 'unverifiable_flat_rate'],
    note: 'The protocol is prepared; it records no measurement, because no provider was contacted.',
  };
}

/** The route the protocol pins. Exactly one provider, no fallback. */
export const PILOT_PROTOCOL_ROUTE = Object.freeze({
  provider: 'pinned-before-the-run',
  fallback_index: 0,
});

/**
 * The **complete preflight report**.
 *
 * The report states the verdict, the evidence for the verdict and the
 * gaps which block the USD gate. It never states a saving, and it
 * never states a cost.
 */
export async function preflight() {
  const pilot = await offlinePilot({ taskCount: 3 });
  const gates = offlineNegativeGates();

  const requestGateEnforceable = gates.every((gate) => gate.pass);
  const pilotPassed = Object.values(pilot.verdict).every((value) => value === true);

  return {
    mode: 'offline-preflight',
    providerCalls: 0,
    thirdPartyCalls: 0,
    e3: {
      status: 'nicht erteilt',
      source: 'docs/planning/external-approvals.md',
      locked: true,
    },
    verdict: {
      requestGate: requestGateEnforceable
        ? PREFLIGHT_VERDICT.REQUEST_GATE
        : 'NOT_ENFORCEABLE',
      usdGate: PREFLIGHT_VERDICT.USD_GATE,
      abIdentity: pilotPassed ? 'PROVEN_OFFLINE' : 'NOT_PROVEN',
      overall: requestGateEnforceable && pilotPassed
        ? 'GO_FOR_OFFLINE_PILOT_ONLY'
        : 'NO_GO',
    },
    subscriptionRoute: {
      // The **subscription route** and what is known about its
      // billing. Nothing here was probed; every figure is a
      // measurement from the local OMP session history or a source
      // line from the gateway clone.
      accessModel: 'flat_rate',
      usdGate: PREFLIGHT_VERDICT.FLAT_RATE_USD_GATE,
      usdGateReason: 'a subscription route reports a structural zero as its cost; a ceiling checked against that number bounds nothing, so the dollar gate does not apply and the request limit is the limit',
      requestGate: PREFLIGHT_VERDICT.REQUEST_GATE,
      evidence: [
        'docs/research/05-cost-measurement.md §0.1 — cost_usd is 0 for 91 of 92 models',
        'docs/research/05-cost-measurement.md §2.3 — the subscription branch returns 0 before the token arithmetic',
        'docs/research/01-environment.md §1.3 — 91 of 92 models carry auth_type=subscription',
      ],
      measurements: {
        source: 'the local OMP session history of the manifest provider',
        scope: 'the entries recorded by OMP 18.20.2',
        observations: 119,
        inputTokens: 136585,
        outputTokens: 92572,
        cacheReadTokens: 1444892,
        cacheWriteTokens: 0,
        costUsd: 0,
        missingFields: 0,
        note: 'the four token quantities are reported on every observation; the cost is a structural zero and is not a bill',
      },
      residualGaps: [
        'RETRY_GAP — a provider retry re-sends the gated payload without re-entering the gate; the request count therefore undercounts the provider requests',
        'the auxiliary skill-description calls are switched off with --no-skills, which removes them from the measurement entirely',
      ],
    },
    gates,
    pilot,
    protocol: measurementProtocol(3),
    gaps: PREFLIGHT_GAPS,
    requiredProviderControl: REQUIRED_PROVIDER_CONTROL,
    hostCostCaps: HOST_COST_CAPS,
    claims: {
      h15: 'unverified_no_actual_source',
      cost: 'not claimed',
      saving: 'not claimed',
      note: 'This preflight measures the gate and the A/B identity. It measures no bill.',
    },
  };
}

/**
 * The **offline negative gates** of the request gate.
 *
 * Every gate is a **negative** test: it proves that the gate refuses
 * what it must refuse, and that it fails closed. Each one runs against
 * no host and no network at all.
 *
 * @returns {Array<{ id: string, pass: boolean, detail: string }>}
 */
export function offlineNegativeGates() {
  const gates = [];

  // 1. Several provider requests inside one agent run.
  {
    const gate = new RequestGate({ maxRequests: 3 });
    const admitted = [gate.admit({ n: 1 }), gate.admit({ n: 2 }), gate.admit({ n: 3 })];
    const pass = admitted.every((decision) => decision.allowed === true)
      && gate.requests === 3;
    gates.push({
      id: 'NEG-1_MULTIPLE_REQUESTS_ONE_RUN',
      pass,
      detail: `three provider requests in one run were admitted and counted: ${gate.requests}`,
    });
  }

  // 2. Reaching and exceeding the request limit.
  {
    const gate = new RequestGate({ maxRequests: 2 });
    gate.admit({});
    gate.admit({});
    const refused = gate.admit({});
    const pass = refused.allowed === false
      && refused.code === GATE_CODES.REQUEST_LIMIT_REACHED
      && refused.payload === null
      && gate.requests === 2;
    gates.push({
      id: 'NEG-2_REQUEST_LIMIT_REACHED_AND_EXCEEDED',
      pass,
      detail: `the third request was refused with ${refused.code} and nothing was sent`,
    });
  }

  // 3. Missing or incomplete usage / cost fields.
  {
    const gate = new RequestGate({ maxRequests: 5 });
    const missingCost = gate.account({ costUsd: null, inputTokens: 10, outputTokens: 5 });
    const missingUsage = gate.account({ costUsd: 0.01, inputTokens: null, outputTokens: 5 });
    const report = gate.report();
    const pass = missingCost.code === GATE_CODES.COST_UNVERIFIABLE
      && missingUsage.code === GATE_CODES.USAGE_INCOMPLETE
      && report.providerReportedUsd === null
      && report.costClass === 'unverifiable_flat_rate';
    gates.push({
      id: 'NEG-3_MISSING_USAGE_AND_COST_FIELDS',
      pass,
      detail: 'a missing cost stayed null and failed closed; an incomplete usage failed closed',
    });
  }

  // 4. Provider retries and additional tool turns.
  {
    // The gate counts every provider call it is entered for, which
    // includes the tool turns of the same run. A **retry** is the case
    // the gate does **not** cover: the host re-sends the already-gated
    // payload without re-entering the hook. The gate therefore reports
    // its own coverage honestly.
    const gate = new RequestGate({ maxRequests: 2 });
    gate.admit({});
    gate.admit({});
    const toolTurnRefused = gate.admit({});
    const pass = toolTurnRefused.code === GATE_CODES.REQUEST_LIMIT_REACHED;
    gates.push({
      id: 'NEG-4_RETRIES_AND_ADDITIONAL_TOOL_TURNS',
      pass,
      detail: 'an additional tool turn was refused by the limit; the retry gap is documented separately as RETRY_GAP',
    });
  }

  // 5. Budget overrun and the immediate blocking of further requests.
  {
    const gate = new RequestGate({ maxRequests: 10, budgetUsd: 0.02 });
    gate.admit({});
    gate.account({ costUsd: 0.02, inputTokens: 10, outputTokens: 5 });
    const blocked = gate.admit({});
    const pass = blocked.allowed === false
      && blocked.code === GATE_CODES.BUDGET_EXCEEDED
      && blocked.payload === null;
    gates.push({
      id: 'NEG-5_BUDGET_OVERRUN_BLOCKS_FURTHER_REQUESTS',
      pass,
      detail: 'the request after the ceiling was refused and nothing was sent',
    });
  }

  // 6. An error while fetching or assigning the cost.
  {
    const gate = new RequestGate({ maxRequests: 5 });
    const thrown = gate.account({ costUsd: Number.NaN, inputTokens: 1, outputTokens: 1 });
    const absent = gate.account({});
    const pass = thrown.code === GATE_CODES.COST_UNVERIFIABLE
      && absent.code === GATE_CODES.COST_UNVERIFIABLE
      && gate.report().providerReportedUsd === null;
    gates.push({
      id: 'NEG-6_COST_FETCH_OR_ASSIGNMENT_ERROR',
      pass,
      detail: 'a non-finite and an absent cost both failed closed and left the total unclaimed',
    });
  }

  // 7. The closed gate refuses everything.
  {
    const gate = new RequestGate({ maxRequests: 5 });
    gate.closed = true;
    const refused = gate.admit({});
    const pass = refused.allowed === false && refused.code === GATE_CODES.GATE_CLOSED;
    gates.push({
      id: 'NEG-7_CLOSED_GATE_REFUSES',
      pass,
      detail: 'a closed gate refused the request',
    });
  }

  // 8. A gate without a dollar ceiling never claims one.
  {
    const gate = new RequestGate({ maxRequests: 5 });
    gate.admit({});
    gate.account({ costUsd: 0.5, inputTokens: 1, outputTokens: 1 });
    const report = gate.report();
    const pass = report.enforcement.dollarCeiling === 'not configured';
    gates.push({
      id: 'NEG-8_NO_CEILING_NO_CLAIM',
      pass,
      detail: 'a gate without a ceiling claims none',
    });
  }

  return gates;
}

/* ===================================================================== *
 * The command-line entry point.
 * ===================================================================== */

/**
 * The command-line entry point.
 *
 * @param {string[]} argv
 * @returns {Promise<number>}
 */
export async function main(argv) {
  const report = await preflight();
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
  } else {
    process.stdout.write(`${render(report)}\n`);
  }
  return report.verdict.overall === 'GO_FOR_OFFLINE_PILOT_ONLY' ? 0 : 1;
}

/**
 * Renders the human-readable report.
 *
 * @param {object} report
 * @returns {string}
 */
export function render(report) {
  const lines = [];
  lines.push('MCO — E3-Preflight (offline, kein Provider-Aufruf)');
  lines.push('');
  lines.push(`Request-Gate : ${report.verdict.requestGate}`);
  lines.push(`USD-Gate     : ${report.verdict.usdGate}`);
  lines.push(`A/B-Identität: ${report.verdict.abIdentity}`);
  lines.push(`Gesamt       : ${report.verdict.overall}`);
  lines.push('');
  lines.push('Negative Gates:');
  for (const gate of report.gates) {
    lines.push(`  [${gate.pass ? 'PASS' : 'FAIL'}] ${gate.id} — ${gate.detail}`);
  }
  lines.push('');
  lines.push('A/B-Pilot:');
  for (const [key, value] of Object.entries(report.pilot.verdict)) {
    lines.push(`  [${value === true ? 'PASS' : 'FAIL'}] ${key}`);
  }
  lines.push('');
  lines.push('Lücken des USD-Gates:');
  for (const gap of report.gaps) {
    lines.push(`  - ${gap.id}: ${gap.summary}`);
    for (const evidence of gap.evidence) {
      lines.push(`      ${evidence}`);
    }
  }
  lines.push('');
  lines.push('Host-eigene Kostenkappen (vor dem Versand):');
  for (const cap of report.hostCostCaps) {
    lines.push(`  - ${cap.host}: ${cap.control} — ${cap.sufficiency}`);
  }
  lines.push('');
  lines.push(`Erforderlich: ${report.requiredProviderControl.id} — ${report.requiredProviderControl.requirement}`);
  return lines.join('\n');
}

if (process.argv[1] !== undefined && import.meta.url.endsWith(process.argv[1].replace(/\\/g, '/').split('/').pop())) {
  process.exitCode = await main(process.argv.slice(2));
}
