#!/usr/bin/env node
/**
 * TK-14 / R14 — the **egress control** of the autonomous benchmark.
 *
 * ## Why this module exists
 *
 * The autonomous benchmark of R14 sends **real** model requests. The
 * controlled replay of R10–R13 sent them through a transport the
 * repository owns, so every request passed a gate which counted it. The
 * autonomous benchmark does not: the **host** owns the socket, and the
 * host has its **own** retry layers, its **own** fallback chains and its
 * **own** redirect handling.
 *
 * The question this module answers is the one the task poses:
 *
 * > Ist eine vollständige Kontrolle sämtlicher tatsächlich ausgehender
 * > Provider-Requests möglich?
 *
 * The answer is **no**, and the module says so in a form a test can
 * check. It is not a matter of opinion: every path carries the evidence
 * which decides it.
 *
 * ## The six paths
 *
 * | # | path | observable? | blockable before the socket? |
 * | --- | --- | --- | --- |
 * | 1 | the agent's own model requests | **yes** | **yes** |
 * | 2 | the host's internal retries | **partly** | **partly** |
 * | 3 | redirects | **no** | **no** |
 * | 4 | fallback attempts | **yes** | **yes** |
 * | 5 | aborted generations | **partly** | **no** |
 * | 6 | process restarts | **yes** (ledger) | **yes** (ledger) |
 *
 * ## What the host does to a request
 *
 * The qualified host (OMP 18.20.3) wraps a request in **five** nested
 * layers. Only the outermost ones re-enter the extension's pre-send hook:
 *
 * ```text
 * L5  model fallback          re-enters the hook   settings: retry.modelFallback
 * L4  agent auto-retry        re-enters the hook   settings: retry.maxRetries
 * L3  provider-error retry    re-enters the hook   internal constant: 1
 * L2  OpenAI HTTP wrapper     does NOT re-enter     internal constant: 6
 * L1  HTTP transport          does NOT re-enter     internal constant: 5
 * ```
 *
 * The consequence is a multiplication: **one** hook entry can become up
 * to `1 × 6 × 5 = 30` HTTP attempts. The hook counts one; the provider
 * is billed for up to thirty.
 *
 * ## What the harness does about it
 *
 * The harness writes a **per-process configuration overlay** and passes
 * it with `--config`. The overlay bounds the two layers which are
 * **settings** (`retry.enabled`, `retry.maxRetries`,
 * `retry.modelFallback`) and it never touches the global installation.
 * It closes the L3/L4/L5 part of path 2 and all of path 4.
 *
 * It closes **nothing** of L1/L2, of path 3 (redirects) or of path 5
 * (a request which already left). Those need a control which owns the
 * socket — an MCO-owned transport registered through the host's
 * `registerProvider` API, or an egress proxy in front of the provider.
 *
 * @module scripts/tk14-r14-egress-analysis
 */

/**
 * The **verdicts** the analysis can reach.
 */
export const R14_EGRESS_VERDICTS = Object.freeze({
  /** Every outgoing request is counted and bounded. */
  COMPLETE: 'complete',
  /** At least one path cannot be counted or bounded. */
  INCOMPLETE: 'incomplete',
});

/**
 * The **six request paths** of an autonomous run.
 *
 * Every entry carries the evidence which decides its verdict. The
 * `evidence` strings name the place: a repository file with its line, a
 * setting key, a constant in the qualified host binary, or a measurement.
 */
export const R14_EGRESS_PATHS = Object.freeze([
  Object.freeze({
    id: 'initial-model-requests',
    title: 'The model requests of the agent itself',
    observable: 'yes',
    blockable: 'yes',
    control: 'the extension hook `before_provider_request` and the host\'s own cost cap `--max-cost`',
    evidence: Object.freeze([
      'the hook fires once per agent model request — measured: "OMP\'s own `before_provider_request` hook fired exactly three times in the mutate arm — once per agent model request" (docs/development/tk12-omp-reference-adapter.md:516-522)',
      'the hook runs before the request is serialized and sent (omp 18.20.3: the payload is built and the fetch is issued in the provider call; the hook is invoked there)',
      'the host refuses a request itself before the socket when its cost cap is reached: "Cost cap reached: this session spent ... so the next model request was not sent."',
    ]),
    consequence: 'the agent\'s own requests are countable and refusable — the **auxiliary** requests of the host are not (see the note of the whole analysis)',
    closesWith: ['the extension hook', 'the per-process overlay'],
  }),
  Object.freeze({
    id: 'host-internal-retries',
    title: 'The host\'s internal retries',
    observable: 'partial',
    blockable: 'partial',
    control: 'the host settings `retry.enabled`, `retry.maxRetries`, `retry.baseDelayMs`, `retry.maxDelayMs` — and **no** control for the two transport layers',
    evidence: Object.freeze([
      'the retry loop of the provider layer re-invokes the whole provider call, so the hook fires again — observable and refusable',
      'the agent\'s automatic retry re-enters the agent loop, so the hook fires again — observable and refusable; it is bounded by `retry.maxRetries`',
      'the HTTP transport layer and the OpenAI wrapper layer retry the **same already-gated body** and do **not** call the hook again — neither observable nor refusable; their attempt counts are module constants (5 and 6), with no setting and no command-line flag',
      'the qualified host has **no** `--max-retries` flag: the complete flag table contains no retry flag',
      'the retry budget is nevertheless settable **per process**: `--config <overlay>` and `PI_CONFIG_FILES` override the global setting for one run',
      'the global configuration of this machine already bounds it: `retry.enabled: true`, `retry.maxRetries: 2`, `modelFallback: false` (~/.omp/agent/config.yml)',
    ]),
    consequence: 'one hook entry can become up to 30 HTTP attempts (1 × 6 × 5); the harness overlay closes the layers which are settings, but **not** the two transport layers',
    closesWith: ['the per-process overlay (partly)'],
  }),
  Object.freeze({
    id: 'redirects',
    title: 'Redirects which the host follows',
    observable: 'no',
    blockable: 'no',
    control: '**nowhere** — the host\'s HTTP client passes no redirect option, so the platform default applies and the request is followed',
    evidence: Object.freeze([
      'the HTTP client of the host is called without a `redirect` option, so the default of the runtime applies',
      'no hook fires for a followed redirect: the response hook reports only the **final** response',
      'the route is pinned afterwards by the harness (`routeOf`), which is a **detection after the fact**, not a prevention',
    ]),
    consequence: 'a request which is redirected leaves the machine a second time without being counted and without being gated',
    closesWith: [],
  }),
  Object.freeze({
    id: 'fallback-attempts',
    title: 'Fallback attempts on another route',
    observable: 'yes',
    blockable: 'yes',
    control: 'the host settings `retry.modelFallback`, `retry.fallbackChains`, `retry.fallbackOn`, `retry.usageAwareFallback`',
    evidence: Object.freeze([
      'the fallback walk is guarded by `retry.modelFallback` and emits a `retry_fallback_applied` session event',
      'a fallback is a **new** agent model request, so the pre-send hook is entered before it and can refuse it',
      'the setting is **off** in the global configuration of this machine (`modelFallback: false`) and the harness overlay sets it off again for the run',
    ]),
    consequence: 'a fallback would leave the pinned route; the overlay keeps the route pinned',
    closesWith: ['the per-process overlay'],
  }),
  Object.freeze({
    id: 'aborted-generations',
    title: 'Aborted generations — the request left, the answer was discarded',
    observable: 'partial',
    blockable: 'no',
    control: 'the pilot\'s ledger counts the attempt; the **spend** is bounded only by the provider',
    evidence: Object.freeze([
      'the request left the machine before the abort; no local control can undo it',
      'the host\'s own cost cap says so itself: "requests already in flight can finish past it"',
      'the ledger of the pilot counts the **agent runs**, not the HTTP attempts — documented as the open retry gap (docs/development/e3-live-ab-run.md:676-681 and §33.4)',
      'the transcript does record the requests the host **discarded** (`model_usage` entries with the purpose `discarded-turn`), so the number of provider requests is measurable — the number of HTTP attempts is not',
    ]),
    consequence: 'an aborted generation is a spent request; it can be counted but not prevented',
    closesWith: [],
  }),
  Object.freeze({
    id: 'process-restarts',
    title: 'Process restarts of the host or of the pilot',
    observable: 'yes',
    blockable: 'yes',
    control: 'the **persistent** egress ledger of the repository — not the host',
    evidence: Object.freeze([
      'the persistent ledger re-reads its policy on every open and refuses a different limit or a different release (`MCO_R11_EGRESS_LEDGER_MISMATCH`)',
      'a permit is a file which is created exclusively; a process which loses the race gives its slot back **before** the request leaves the machine',
      'the in-memory ledger of the live pilot does **not** survive a restart; the persistent one is not yet wired into the live pilot',
    ]),
    consequence: 'a restart cannot buy a second budget — but only where the persistent ledger is used, and the ledger counts agent runs, not HTTP attempts',
    closesWith: ['the persistent egress ledger'],
  }),
]);

/**
 * The **requirements** which would turn the analysis into `complete`.
 *
 * They are named so that a later E3 release can ask for exactly what is
 * missing — and so that nobody has to guess.
 */
export const R14_EGRESS_REQUIREMENTS = Object.freeze([
  Object.freeze({
    id: 'MCO-OWNED-TRANSPORT',
    requirement: 'An MCO-owned transport, registered through the host\'s `registerProvider` API, which owns the socket.',
    why: 'Only a transport which owns the socket can count the HTTP attempts, refuse the redirects and bound the two transport retry layers. The host exposes `runtime.registerProvider(name, { api, streamSimple })`, and a registered transport replaces the built-in path — so the construction exists; it is not built yet.',
    closes: ['host-internal-retries', 'redirects', 'aborted-generations'],
  }),
  Object.freeze({
    id: 'RETRY-AND-FALLBACK-OVERLAY',
    requirement: 'The per-process configuration overlay which bounds `retry.enabled`, `retry.maxRetries` and `retry.modelFallback`.',
    why: 'It closes the three retry layers which are settings, without touching the global installation. The harness already writes it; the live entry point has to use it.',
    closes: ['host-internal-retries', 'fallback-attempts'],
  }),
  Object.freeze({
    id: 'PERSISTENT-LEDGER-IN-THE-PILOT',
    requirement: 'The persistent egress ledger wired into the live pilot, with one permit per HTTP attempt.',
    why: 'The in-memory ledger of the pilot restarts at zero in every process, and it counts agent runs. The persistent ledger exists and is proven; it is not in the pilot.',
    closes: ['process-restarts', 'aborted-generations'],
  }),
  Object.freeze({
    id: 'PROVIDER-SIDE-SPEND-CAP',
    requirement: 'A provider-side spend cap for the exact window of the run.',
    why: 'Only the provider can bound the spend of a request which is already in flight. Under a subscription route the host\'s own cost cap is inert: the route reports a structural zero, and zero is not a bill (`FLAT_RATE_GAP`).',
    closes: ['aborted-generations'],
  }),
]);

/**
 * The **auxiliary requests** of the host.
 *
 * They are not one of the six paths, because they are not the agent's
 * requests either — they are the host's own, and they reach the provider
 * without the pre-send hook.
 */
export const R14_AUXILIARY_REQUESTS = Object.freeze({
  countedByTheHook: false,
  mitigation: '`--no-skills` — the pilot\'s own argument vector switches the skill-description compression off, which is where the 28 auxiliary calls per arm came from (measured: docs/development/tk12-omp-reference-adapter.md:507-514).',
  remaining: 'the title generation and the API-key validation of the host are not gated by the hook; whether they pass through a registered transport is **not** proven offline',
});

/**
 * The **analysis** of the egress control.
 *
 * The analysis is a **function** of the path table, so the verdict cannot
 * drift away from the evidence: a path whose verdict is "no" or "partial"
 * makes the whole analysis incomplete.
 *
 * @returns {object} the analysis
 */
export function analyseEgressControl() {
  const paths = R14_EGRESS_PATHS.map((entry) => ({
    id: entry.id,
    title: entry.title,
    observable: entry.observable,
    blockable: entry.blockable,
    controlled: entry.observable === 'yes' && entry.blockable === 'yes',
    control: entry.control,
    consequence: entry.consequence,
    closesWith: entry.closesWith,
    evidence: entry.evidence,
  }));
  const uncontrolled = paths.filter((entry) => entry.controlled === false);
  const complete = uncontrolled.length === 0;
  return {
    complete,
    verdict: complete ? R14_EGRESS_VERDICTS.COMPLETE : R14_EGRESS_VERDICTS.INCOMPLETE,
    paths,
    uncontrolled: uncontrolled.map((entry) => entry.id),
    requirements: R14_EGRESS_REQUIREMENTS,
    auxiliaryRequests: R14_AUXILIARY_REQUESTS,
    note: 'the safety of a live run may **not** be derived from the requests the pilot counted; the count is of agent runs, not of HTTP attempts',
  };
}

/**
 * The **live decision** which follows from the analysis.
 *
 * The autonomous live evaluation needs a **complete** control over every
 * outgoing request. The analysis says the control is incomplete, so the
 * decision is **BLOCKED** — and the blocking is not a formality: the
 * redirects and the two transport retry layers are neither countable nor
 * refusable with the extension as it is built.
 *
 * @returns {object} the decision
 */
export function liveDecisionOf() {
  const analysis = analyseEgressControl();
  if (analysis.complete === true) {
    return {
      decision: 'GO',
      reason: 'every outgoing request is counted and bounded',
      analysis,
    };
  }
  return {
    decision: 'BLOCKED',
    reason: `the control over the outgoing requests is incomplete: ${analysis.uncontrolled.join(', ')}`,
    analysis,
  };
}
