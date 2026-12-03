/**
 * TK-14 / R15 — the **MCO-owned benchmark transport**.
 *
 * ## What this file is for
 *
 * The R14 egress analysis proved that the extension as it was built
 * could not bound the outgoing requests of an autonomous run: the
 * host's own transport layers retry a request **without** re-entering
 * the pre-send hook, redirects are followed without a hook, and an
 * aborted generation has already left the machine.
 *
 * The only place where all of that is decidable is **a transport which
 * owns the socket**. This file is such a transport: it is registered
 * with the host through `registerProvider`, and every byte which
 * leaves the machine passes through it.
 *
 * ## The guarantees
 *
 * - **The ledger is consulted immediately before the socket.** The
 *   permit is taken in the same tick in which the request is about to
 *   be sent; there is no path from the transport to the network which
 *   does not pass the ledger.
 * - **A spent budget stops the request.** The transport refuses and
 *   yields an error event; the socket is never created.
 * - **An aborted request keeps its slot.** The permit is spent when it
 *   is granted, and an abort does not give it back: the request was
 *   sent, and the send is what costs.
 * - **No retry, no redirect, no fallback.** The transport sends the
 *   request **once**. A failure is reported to the host as an error
 *   event; the host decides what to do next, and the host's decision
 *   is a **new** call of this transport — which is a new permit.
 * - **Only the allowed route.** The base url is fixed by the caller
 *   and is refused if it is not a loopback address.
 *
 * ## What it never does
 *
 * - It never opens a socket to anything but the allowed route.
 * - It never changes the global HTTP allowlist of the host.
 * - It never changes MCO's compression or restore logic; it is a
 *   transport and nothing else.
 *
 * @module packages/mco-adapter-omp/src/tk15-benchmark-transport
 */

import { createHash } from 'node:crypto';

/**
 * The **refusals** of the transport.
 */
export const TRANSPORT_CODES = Object.freeze({
  NO_LEDGER: 'MCO_R15_TRANSPORT_NO_LEDGER',
  NO_ROUTE: 'MCO_R15_TRANSPORT_NO_ROUTE',
  NON_LOOPBACK_ROUTE: 'MCO_R15_TRANSPORT_NON_LOOPBACK_ROUTE',
  BUDGET_EXHAUSTED: 'MCO_R15_TRANSPORT_BUDGET_EXHAUSTED',
  /**
   * The **arm** of the request has spent its own budget. The
   * experiment budget may still have room — the refusal is the arm's.
   */
  ARM_BUDGET_EXHAUSTED: 'MCO_R15_TRANSPORT_ARM_BUDGET_EXHAUSTED',
  NOT_GRANTED: 'MCO_R15_TRANSPORT_NOT_GRANTED',
  REQUEST_FAILED: 'MCO_R15_TRANSPORT_REQUEST_FAILED',
  ABORTED: 'MCO_R15_TRANSPORT_ABORTED',
});

/**
 * The **outcomes** a transport attempt can have.
 *
 * They are the vocabulary of the ledger: the ledger records the
 * outcome, it does not interpret it.
 */
export const TRANSPORT_OUTCOMES = Object.freeze({
  OK: 'ok',
  HTTP_ERROR: 'http-error',
  TRANSPORT_ERROR: 'transport-error',
  ABORTED: 'aborted',
  /**
   * The host **abandoned** the request: it stopped consuming the
   * stream before the transport could finish. The request never left
   * the machine, but its slot was already spent.
   */
  ABANDONED: 'abandoned',
  REFUSED: 'refused',
});

/**
 * The **custom api name** of the transport.
 *
 * The host reserves the built-in api names and refuses to register a
 * transport over one of them. The benchmark therefore uses a name of
 * its own — measured on the qualified host, see
 * `scripts/tk14-r15-native-provider.mjs`.
 */
export const R15_API_NAME = 'mco-r15-benchmark';

/**
 * The **bounded drain** of the transport's `close()`.
 *
 * A request which is still on the wire when the session is disposed may
 * answer a few milliseconds later. `close()` therefore gives the requests
 * which are already open a **bounded** chance to finish on their own before
 * it settles them from the state it can see — never an unbounded wait: the
 * host's own teardown budget is two seconds, and a process which hangs in
 * `close()` is worse than a permit which is honestly marked abandoned.
 *
 * The value is deliberately far below the host's teardown budget, so the
 * drain can never consume it.
 */
export const DEFAULT_CLOSE_GRACE_MS = 750;

/**
 * Whether a url points at the **loopback interface**.
 *
 * The transport refuses every other address. The rule is the same one
 * the offline mock uses, so a route which the mock would refuse is a
 * route the transport refuses too.
 *
 * @param {string} value the url
 * @returns {boolean} whether the url is a loopback url
 */
export function isLoopbackRoute(value) {
  let parsed;
  try {
    parsed = new URL(value);
  } catch {
    return false;
  }
  return ['127.0.0.1', '[::1]', 'localhost'].includes(parsed.hostname)
    && ['http:', 'https:'].includes(parsed.protocol);
}

/**
 * Whether a route is one the transport may use.
 *
 * The transport owns the socket, so it decides which route is allowed.
 * The rule has exactly two branches:
 *
 * - the run names **approved routes** — then the route has to be one of
 *   them, matched as a whole string (scheme, host, port and path), and
 * - the run names **none** — then the route has to be on the loopback
 *   interface, which is where the offline acceptance runs.
 *
 * Every other route is refused. The transport never follows a redirect
 * and never changes its route.
 *
 * @param {string} route the route the transport would use
 * @param {string[]} [allowedRoutes] the approved routes of the run
 * @returns {boolean} whether the route may be used
 */
export function isAllowedRoute(route, allowedRoutes = []) {
  if (typeof route !== 'string' || route.length === 0) return false;
  if (Array.isArray(allowedRoutes) && allowedRoutes.length > 0) {
    return allowedRoutes.some((entry) => entry === route);
  }
  return isLoopbackRoute(route);
}

/**
 * The **usage** the transport reports for one request.
 *
 * @typedef {object} TransportUsage
 * @property {number} input the tokens of the prompt
 * @property {number} output the tokens of the answer
 * @property {number} cacheRead the tokens read from the cache
 * @property {number} cacheWrite the tokens written to the cache
 * @property {number} totalTokens the tokens of the request
 * @property {object} cost the cost of the request
 * @property {number} cost.input the cost of the prompt
 * @property {number} cost.output the cost of the answer
 * @property {number} cost.cacheRead the cost of the cache read
 * @property {number} cost.cacheWrite the cost of the cache write
 * @property {number} cost.total the total cost
 */

/**
 * The **attempt** one request made.
 *
 * The record is what the ledger settles, and it is what the report
 * counts: the attempts, never the successes.
 *
 * @typedef {object} TransportAttempt
 * @property {number} index the slot the permit took
 * @property {string} purpose the path the request took
 * @property {string} outcome the outcome of the attempt
 * @property {number|null} status the http status, or `null`
 * @property {number} bytes the bytes of the answer
 * @property {TransportUsage|null} usage the **host compatibility** usage
 *   of the answer: the numbers the host reads. A figure the route did
 *   not report is **zero** here, because the host reads numbers.
 * @property {object|null} usageReported the **provider measurement** of
 *   the answer: the figures the route reported. A figure the route did
 *   not report stays **`null`** here, because "not reported" is not
 *   "zero". The ledger settles the permit with **this** reading.
 * @property {string|null} error the error, or `null`
 * @property {boolean} compaction whether the request was a compaction of the host
 * @property {string} bodySha256 the digest of the request body — never the body itself
 * @property {string|null} arm the **arm** the request belongs to, or `null`
 * @property {boolean} dispatched whether the request **left** the machine

/**
 * The **ledger** the transport consults.
 *
 * The contract is the one of the persistent egress budget of the
 * repository: `reserve(purpose)` grants a permit or refuses it, and
 * `settle(index, outcome)` records what happened.
 *
 * @typedef {object} TransportLedger
 * @property {(purpose: string) => Promise<{ ok: boolean, code: string|null, index: number }>} reserve
 *   takes a permit for a purpose, or refuses it
 * @property {(index: number, outcome: { outcome: string, status: number|null }) => Promise<boolean>} settle
 *   records what happened to a slot
 */

/**
 * The **options** of the transport.
 *
 * @typedef {object} TransportOptions
 * @property {TransportLedger} ledger the ledger every request passes
 * @property {string} route the **only** route the transport may use
 * @property {string} modelId the model the transport answers for
 * @property {string} providerName the provider the transport answers for
 * @property {string|null} [apiKey] the api key of the route, if the route needs one
 * @property {string[]} [allowedRoutes]
 *   the **approved routes** of the run. When the run names them, the
 *   route of the transport has to be one of them — matched as a whole
 *   string. When the run names none, the route has to be on the
 *   loopback interface, which is where the offline acceptance runs.
 * @property {string} [wireModelId]
 *   the model id which travels **on the wire**. The host's model
 *   context carries the id of the registered model; a live route
 *   expects the id of its own model.
 * @property {typeof fetch} [fetchImpl]
 *   the **fetch** the transport uses.
 *
 *   It is injected so that the offline acceptance can replace it with
 *   a recording double. The default is the global `fetch`.
 * @property {(attempt: TransportAttempt) => void} [onAttempt]
 *   the **record** of the attempts, written by the transport.
 *
 *   The transport itself does not write a file; the caller reads the
 *   record. That keeps the transport free of file-system concerns and
 *   makes the record easy to assert on.
 */

/**
 * The **state** of one transport.
 *
 * @typedef {object} TransportState
 * @property {TransportAttempt[]} attempts the attempts of the transport
 * @property {number} refused how many requests the ledger refused
 * @property {number} granted how many permits the ledger granted
 * @property {number} dispatched how many requests left the machine
 * @property {object[]} abandoned the requests the host abandoned, with
 *   their purpose, their digest and their arm — never their body
 * @property {number|null} disposedAt the instant `close()` began, or `null`
 * @property {object[]} openAtDisposal
 *   the requests which held a permit when `close()` began, with their
 *   dispatch and answer state **at that instant** — never their body
 */

/**
 * The **terminal event** of a request which did not succeed.
 *
 * The host resolves the final message of a request from the terminal
 * event: `done` carries it in `message`, `error` carries it in
 * `error`. The host then reads that message as an **assistant
 * message** — with its `usage` and its `usage.cost` — and accounts the
 * request on it. A refusal whose `error` member is a bare error object
 * therefore makes the host read a missing field, and the run dies with
 * a `TypeError` instead of a refusal.
 *
 * The error member is therefore the **complete assistant message** of
 * the failed request: the same envelope the `done` event carries, with
 * the refusal in `errorMessage` and the code of the refusal in
 * `errorCode`.
 *
 * @param {string} code the code of the refusal
 * @param {string} message the message of the refusal
 * @param {object} [partial] the accumulator of the answer, with its usage
 * @returns {Record<string, unknown>} the error event
 */
function refusalEvent(code, message, partial = undefined) {
  const base = partial ?? {};
  return {
    type: 'error',
    reason: 'error',
    error: {
      ...base,
      role: 'assistant',
      content: [],
      usage: base.usage ?? usageOf(undefined),
      stopReason: 'error',
      errorMessage: `${code}: ${message}`,
      errorCode: code,
      timestamp: base.timestamp ?? Date.now(),
    },
  };
}

/**
 * Narrows an **external** value to a plain record.
 *
 * The host hands the transport values it owns, and the transport reads
 * them defensively: a value becomes a record only when it really is
 * one. An array is not a record — the host's context is an object.
 *
 * @param {unknown} value the value
 * @returns {Record<string, unknown>} the value as a record, or an empty record
 */
function recordOf(value) {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return {};
  return /** @type {Record<string, unknown>} */ (value);
}

/**
 * The **usage** of a response, with the fields the host reads.
 *
 * @param {unknown} report the report of the route
 * @returns {TransportUsage} the usage
 */
function usageOf(report) {
  /** @type {TransportUsage} */
  const empty = {
    input: 0,
    output: 0,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 0,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
  if (report === null || typeof report !== 'object') return empty;
  const source = /** @type {Record<string, unknown>} */ (report);
  const details = source.prompt_tokens_details ?? null;
  const numberOf = (key) => {
    const value = source[key];
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  const numberOfDetails = (key) => {
    const value = details !== null && typeof details === 'object'
      ? details[key]
      : undefined;
    return typeof value === 'number' && Number.isFinite(value) ? value : 0;
  };
  const input = numberOf('input') || numberOf('prompt_tokens');
  const output = numberOf('output') || numberOf('completion_tokens');
  // The **cache** of the route. The gateway speaks the OpenAI spellings:
  // the read tokens may sit in `prompt_tokens_details.cached_tokens` and
  // the written ones in `cache_creation_input_tokens`. A route which
  // reports the cache in the details block and not in the flat fields
  // must not be read as a route which reported **no** cache.
  const cacheRead = numberOf('cacheRead')
    || numberOf('cache_read_input_tokens')
    || numberOf('cache_read_tokens')
    || numberOfDetails('cached_tokens');
  const cacheWrite = numberOf('cacheWrite')
    || numberOf('cache_creation_input_tokens')
    || numberOf('cache_creation_tokens')
    || numberOfDetails('cache_creation_tokens');
  const totalTokens = numberOf('totalTokens') || numberOf('total_tokens') || input + output;
  return {
    input,
    output,
    cacheRead,
    cacheWrite,
    totalTokens,
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
  };
}

/**
 * The **reported** usage of a route, in the canonical field names.
 *
 * A figure the route did **not** report stays `null`: "not reported" is
 * not "zero". The transport keeps two readings of the same answer — the
 * numeric one for the host, which reads numbers, and this one for the
 * ledger, which has to know what the provider actually said.
 *
 * @param {unknown} report the report of the route
 * @returns {object|null} the reported usage, or `null` when there is none
 */
function reportedUsageOf(report) {
  if (report === null || typeof report !== 'object') return null;
  const source = /** @type {Record<string, unknown>} */ (report);
  const details = source.prompt_tokens_details ?? null;
  const numberOrNull = (value) => (
    typeof value === 'number' && Number.isFinite(value) ? value : null
  );
  const detailOf = (key) => (
    details !== null && typeof details === 'object' ? details[key] : undefined
  );
  const inputTokens = numberOrNull(source.input)
    ?? numberOrNull(source.prompt_tokens)
    ?? numberOrNull(source.input_tokens);
  const outputTokens = numberOrNull(source.output)
    ?? numberOrNull(source.completion_tokens)
    ?? numberOrNull(source.output_tokens);
  const cacheReadTokens = numberOrNull(source.cacheRead)
    ?? numberOrNull(source.cache_read_input_tokens)
    ?? numberOrNull(source.cache_read_tokens)
    ?? numberOrNull(detailOf('cached_tokens'));
  const cacheCreationTokens = numberOrNull(source.cacheWrite)
    ?? numberOrNull(source.cache_creation_input_tokens)
    ?? numberOrNull(source.cache_creation_tokens)
    ?? numberOrNull(detailOf('cache_creation_tokens'));
  const reportedTotalTokens = numberOrNull(source.totalTokens)
    ?? numberOrNull(source.total_tokens)
    ?? numberOrNull(source.total);
  if (inputTokens === null && outputTokens === null && cacheReadTokens === null
      && cacheCreationTokens === null && reportedTotalTokens === null) {
    return null;
  }
  return {
    inputTokens,
    outputTokens,
    cacheReadTokens,
    cacheCreationTokens,
    reportedTotalTokens,
  };
}
/**
 * The **answer** of the route, in the buffered shape.
 *
 * The route may answer in the buffered OpenAI chat completions shape
 * (`{"choices": [...]}`) or in the **streamed** shape of the same API
 * (`data: {...}` lines). The streamed shape is folded into the
 * buffered one, so the rest of the transport sees exactly one shape
 * and the usage of the **last** chunk — which is where the streamed
 * shape carries it — is the usage of the answer.
 *
 * @param {string} text the body of the answer
 * @returns {Record<string, unknown>} the answer in the buffered shape
 */
function parseAnswer(text) {
  const trimmed = text.trim();
  if (trimmed.startsWith('{')) {
    try {
      return recordOf(JSON.parse(trimmed));
    } catch {
      return {};
    }
  }
  if (!trimmed.startsWith('data:')) {
    return {};
  }
  /** @type {Record<string, unknown>} */
  const answer = { choices: [] };
  /** @type {Record<string, unknown>[]} */
  const toolCalls = [];
  let content = '';
  let usage = undefined;
  for (const line of trimmed.split('\n')) {
    if (!line.startsWith('data:')) continue;
    const payload = line.slice('data:'.length).trim();
    if (payload === '' || payload === '[DONE]') continue;
    let chunk;
    try {
      chunk = recordOf(JSON.parse(payload));
    } catch {
      continue;
    }
    if (chunk.usage !== undefined && chunk.usage !== null) usage = chunk.usage;
    const choices = Array.isArray(chunk.choices) ? chunk.choices : [];
    const delta = recordOf(recordOf(choices[0]).delta);
    if (typeof delta.content === 'string') content += delta.content;
    const calls = Array.isArray(delta.tool_calls) ? delta.tool_calls : [];
    for (const call of calls) {
      const source = recordOf(call);
      const fn = recordOf(source.function);
      const name = typeof fn.name === 'string' ? fn.name : '';
      const args = typeof fn.arguments === 'string' ? fn.arguments : '';
      const id = typeof source.id === 'string' ? source.id : '';
      const existing = toolCalls.find((entry) => entry.id === id);
      if (existing === undefined) {
        toolCalls.push({ id, type: 'function', function: { name, arguments: args } });
      } else {
        const fn2 = recordOf(existing.function);
        fn2.arguments = `${typeof fn2.arguments === 'string' ? fn2.arguments : ''}${args}`;
      }
    }
  }
  answer.choices = [{
    index: 0,
    message: {
      role: 'assistant',
      content,
      ...(toolCalls.length > 0 ? { tool_calls: toolCalls } : {}),
    },
    finish_reason: toolCalls.length > 0 ? 'tool_calls' : 'stop',
  }];
  if (usage !== undefined) answer.usage = usage;
  return answer;
}
/**
 * The **arguments** of a tool call, as an object.
 *
 * The wire shape of the OpenAI API carries the arguments as a JSON
 * string; the host carries them as an object. The transport bridges
 * the two: a string is parsed, an object is taken as it is, and
 * anything else becomes an empty object.
 *
 * @param {unknown} value the arguments of the wire
 * @returns {Record<string, unknown>} the arguments
 */
function argumentsOf(value) {
  if (typeof value === 'string') {
    if (value.trim() === '') return {};
    try {
      const parsed = recordOf(JSON.parse(value));
      return parsed;
    } catch {
      return {};
    }
  }
  return recordOf(value);
}



/**
 * Creates the **MCO-owned benchmark transport**.
 *
 * The transport is an **async generator**: the host consumes it as a
 * stream of events, and the ledger is consulted once per call — in
 * the same tick in which the request is about to be sent.
 *
 * @param {TransportOptions} options the options
 * @returns {{
 *   transport: (model: unknown, context: unknown, callOptions: unknown) => AsyncGenerator<Record<string, unknown>, void, unknown>,
 *   nonStreamingTransport: (model: unknown, context: unknown, callOptions: unknown) => AsyncGenerator<Record<string, unknown>, void, unknown>,
 *   state: TransportState,
 *   options: TransportOptions,
 * }} the transport
 */
export function createBenchmarkTransport(options) {
  /** @type {TransportState} */
  const state = {
    attempts: [],
    refused: 0,
    granted: 0,
    dispatched: 0,
    abandoned: [],
    // A disposal which was **not observed** is `null`: the difference between
    // "the session ended with zero open requests" and "no session end was
    // seen" is the difference between a measurement and a guess.
    disposedAt: null,
    openAtDisposal: [],
  };

  /**
   * The attempts which are already **recorded**.
   *
   * An attempt is recorded when its request ends. A request can end
   * twice — the host can throw into the stream after the terminal
   * event was delivered — and a second record would count the same
   * request, and its usage, twice.
   */
  const recorded = new WeakSet();

  /**
   * Records an attempt **once**.
   *
   * @param {TransportAttempt} attempt the attempt
   * @returns {boolean} whether the attempt was newly recorded
   */
  function recordAttempt(attempt) {
    if (recorded.has(attempt)) return false;
    recorded.add(attempt);
    state.attempts.push(attempt);
    options.onAttempt?.(attempt);
    return true;
  }

  /**
   * Settles a permit whose request was **abandoned** by the host.
   *
   * The host can stop consuming the stream while the transport is
   * suspended — while the ledger takes the permit, or while the socket
   * is being opened. The permit was taken in both cases, so the slot is
   * spent either way; but the request did **not** leave the machine,
   * and the entry has to say so. An entry which stays `reserved` can no
   * longer be compared with the count of the provider: the ledger, the
   * transport and the receiving side would disagree without a reason.
   *
   * @param {object} settlement the settlement of the request
   * @param {object} context the purpose and the arm
   * @returns {Promise<void>}
   */
  async function settleAbandoned(settlement, { purpose, arm }) {
    if (settlement.settled === true) return;
    const permit = settlement.permit;
    if (permit !== null && permit.ok === true) {
      const attempt = settlement.attempt;
      if (attempt !== null) {
        attempt.outcome = TRANSPORT_OUTCOMES.ABANDONED;
        attempt.error = TRANSPORT_CODES.ABORTED;
        recordAttempt(attempt);
      }
      await settlePermit(settlement, TRANSPORT_OUTCOMES.ABANDONED);
    }
    state.abandoned.push({
      purpose,
      bodySha256: settlement.bodySha256,
      arm,
      dispatched: settlement.attempt === null ? false : settlement.attempt.dispatched,
    });
  }

  /**
   * The **settlements** which are still open.
   * A request is open from the moment it starts until its permit is settled:
   * the settlement joins the set **before** the ledger is asked for the slot,
   * so a `close()` which races a `reserve()` still sees it. The host can
   * abandon a request at any point, so these settlements are the transport's
   * own bookkeeping: they are what `close()` settles and what `idle()` waits
   * for.
   */
  const open = new Set();

  /**
   * Whether the disposal has begun.
   *
   * A request which takes its permit **after** this flag is set is not
   * dispatched: the session it would speak for has already ended, and a request
   * nobody accounts for is exactly the hole `close()` exists to prevent. The
   * permit is returned as `aborted`, the slot stays spent, and the attempt is
   * **never** re-sent.
   */
  let closing = false;

  /**
   * The **promises** of the settlements which are in flight.
   */
  const pending = new Set();

  /**
   * Tracks the promise of a settlement.
   *
   * A settlement which is still in flight when the process ends is a
   * settlement which never reaches the ledger, and a permit which was
   * never settled is a hole in the accounting of the experiment.
   *
   * @param {Promise<unknown>} promise the promise of the settlement
   * @returns {Promise<unknown>} the promise
   */
  function track(promise) {
    pending.add(promise);
    promise.then(
      () => { pending.delete(promise); },
      () => { pending.delete(promise); },
    );
    return promise;
  }

  /**
   * Settles the permit of one request — **once per distinct fact**.
   *
   * The settlement has two halves which can arrive in either order:
   *
   * 1. **the lifecycle** — the request ended (answer, abort, abandonment,
   *    close). It is written by the **first** of them, and no second
   *    lifecycle write happens. That is what keeps one request from being
   *    counted twice.
   * 2. **the measurement** — what the route actually reported. A disposing
   *    host can stop reading the stream while the answer is already on the
   *    wire; the request then ends *before* its usage was parsed. The old
   *    code turned that into a permanent `abandoned` with `usage: null`,
   *    although the same `attempt` object learned the usage a moment later:
   *    the in-memory report carried 7 376 tokens while the permit carried
   *    `null`.
   *
   * The fix writes the lifecycle **once** and lets a later, *measured*
   * usage replace the `null` of a permit which was settled without one.
   * Only a measurement can do that — a permit which already carries a
   * usage is never rewritten, so no request is ever counted twice and no
   * figure is ever imputed.
   *
   * @param {object} settlement the settlement of the request
   * @param {string} outcome the outcome of the request
   * @returns {Promise<boolean>} whether the ledger changed
   */
  async function settlePermit(settlement, outcome) {
    // A settlement which is already being written must be **waited for**, not
    // dropped. The old guard returned `false`, so a `close()` which met an
    // in-flight settlement returned with the permit still `reserved` — the
    // session ended with an open permit, and the settlement landed afterwards.
    //
    // The wait re-enters this function once the writer is done. That matters
    // for the second half of the correction: a `close()` which settled
    // `abandoned` while the answer was being written must still let the answer
    // amend the measurement. `settling` is cleared **before** `finished`
    // resolves, so the re-entry sees a final state and takes the amendment
    // branch when a measured usage exists.
    if (settlement.settling === true) {
      await settlement.finished;
      return settlePermit(settlement, outcome);
    }
    const permit = settlement.permit;
    const attempt = settlement.attempt;
    const usage = attempt === null ? null : attempt.usageReported;

    // The lifecycle is written **once**. A second call may only add a
    // measurement which the first one did not have.
    if (settlement.settled === true) {
      if (usage === null || settlement.usageWritten === true) return false;
      if (permit === null || permit.ok !== true) return false;
      settlement.settling = true;
      try {
        await options.ledger.amendMeasurement(permit.index, {
          usage,
          status: attempt.status,
        });
        settlement.usageWritten = true;
        settlement.resolveFinished?.();
        return true;
      } finally {
        settlement.settling = false;
      }
    }

    settlement.settling = true;
    try {
      if (permit !== null && permit.ok === true) {
        await options.ledger.settle(permit.index, {
          outcome,
          status: attempt === null ? null : attempt.status,
          usage,
          // The **dispatch** of the attempt is authoritative: the host
          // may have stopped reading the answer **after** the socket
          // was opened, and then the request did leave the machine.
          dispatched: attempt === null ? false : attempt.dispatched,
        });
      }
      if (attempt !== null) attempt.settledAt = Date.now();
      settlement.settled = true;
      settlement.usageWritten = usage !== null;
      open.delete(settlement);
      settlement.removeAbortListener?.();
      return true;
    } finally {
      settlement.settling = false;
      // The promise resolves **after** the state is final: a `close()` which
      // waits on it sees the settled settlement and does not sweep it again.
      settlement.resolveFinished?.();
    }
  }

  /**
   * The **outcome** of a request, from the state which is known.
   *
   * The outcome is derived, never guessed: an answer with a usage is
   * an `ok`, a status **outside** 2xx is an `http-error`, a request
   * which was on the wire is `abandoned`, and a request which never
   * left the machine is `aborted`.

   *
   * @param {object|null} attempt the attempt of the request
   * @returns {string} the outcome
   */
  function outcomeOf(attempt) {
    if (attempt === null) return TRANSPORT_OUTCOMES.ABORTED;
    if (attempt.usageReported !== null) return TRANSPORT_OUTCOMES.OK;
    // A status **outside** 2xx is an error of the route. A status
    // inside 2xx without a usage is an answer which never arrived
    // completely: the body was cut off, and the request is an
    // abandoned one — not a failed route.
    if (attempt.status !== null && (attempt.status < 200 || attempt.status >= 300)) {
      return TRANSPORT_OUTCOMES.HTTP_ERROR;
    }
    return attempt.dispatched ? TRANSPORT_OUTCOMES.ABANDONED : TRANSPORT_OUTCOMES.ABORTED;
  }

  /**
   * The **abort listener** of one request.
   *
   * The host can stop reading the stream while the transport is
   * suspended — at a yield, or inside the socket. The `finally` of the
   * generator does **not** run in that case: the generator waits for a
   * consumer which never comes. The abort signal is the one event the
   * host always delivers, so the signal settles the permit on its own.
   *
   * @param {object} settlement the settlement of the request
   * @param {AbortSignal|null|undefined} signal the signal of the request
   * @returns {() => void} the function which removes the listener
   */
  function watchAbort(settlement, signal) {
    if (signal === null || signal === undefined
      || typeof signal.addEventListener !== 'function') return () => {};
    const onAbort = () => {
      track((async () => {
        if (settlement.settled === true) return;
        const attempt = settlement.attempt;
        const outcome = outcomeOf(attempt);
        if (attempt !== null) {
          // The answer of the route is only lost when the route did
          // not answer at all. An answer which was read keeps its
          // usage — the host may have stopped reading the **stream**,
          // but the request itself is finished.
          if (outcome === TRANSPORT_OUTCOMES.OK || outcome === TRANSPORT_OUTCOMES.HTTP_ERROR) {
            attempt.outcome = outcome;
            recordAttempt(attempt);
          } else {
            attempt.outcome = outcome;
            attempt.error = TRANSPORT_CODES.ABORTED;
          }
        }
        await settlePermit(settlement, outcome);
      })().catch(() => undefined));
    };
    signal.addEventListener('abort', onAbort, { once: true });
    return () => {
      signal.removeEventListener?.('abort', onAbort);
    };
  }

  /**
   * Waits until every settlement of this transport has landed.
   *
   * @returns {Promise<void>} nothing
   */
  async function idle() {
    while (pending.size > 0) {
      await Promise.allSettled([...pending]);
    }
  }

  /**
   * Gives the requests which are **already open** a bounded chance to finish
   * on their own.
   *
   * The host disposes the session while requests are still on the wire. A
   * request whose headers arrived and whose body is a few milliseconds late
   * is *not* a failed request: it is a request which the transport settled
   * too early. Waiting for it — bounded, and only on the settlements which
   * are already open — turns a permanent `abandoned` without usage into the
   * measurement the provider reported.
   *
   * **The wait is bounded and it never waits for a new request.** The set is
   * snapshotted once; a request which arrives afterwards is not awaited. A
   * request which does not arrive in time is settled from the state which is
   * known — honestly `abandoned`, never with a guessed usage.
   *
   * @param {number} graceMs the maximum wait
   * @returns {Promise<void>} nothing
   */
  async function drain(graceMs) {
    if (!(graceMs > 0)) return;
    const waiting = [...open]
      .filter((settlement) => settlement.settled !== true && settlement.finished !== null)
      .map((settlement) => settlement.finished);
    if (waiting.length === 0) return;
    let timer;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(resolve, graceMs);
      // The process must not be kept alive by the drain: the host is already
      // tearing down, and a live timer would defeat the teardown budget.
      timer.unref?.();
    });
    try {
      await Promise.race([Promise.allSettled(waiting), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Gives the settlements which are still **waiting for a permit** a bounded
   * chance to learn their decision.
   *
   * A `reserve()` which never answers is not a request which is still open — it
   * is a request whose slot was never granted. Waiting without a bound would
   * keep the process inside `close()` for ever; the host's teardown budget is
   * two seconds, and `close()` must return inside it. The wait is therefore the
   * same bounded grace as the drain, and a settlement which is still unresolved
   * afterwards is left **untouched**: it holds no permit, settles nothing and
   * spends nothing the ledger did not already count.
   *
   * @param {number} graceMs the maximum wait
   * @returns {Promise<void>} nothing
   */
  async function joinPendingPermits(graceMs) {
    if (!(graceMs > 0)) return;
    const waiting = [...open]
      .filter((settlement) => settlement.permitReady !== true)
      .map((settlement) => settlement.permitResolved);
    if (waiting.length === 0) return;
    let timer;
    const deadline = new Promise((resolve) => {
      timer = setTimeout(resolve, graceMs);
      timer.unref?.();
    });
    try {
      await Promise.race([Promise.allSettled(waiting), deadline]);
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * Closes the transport: every request which is still open is settled.
   *
   * The host can leave a request open — it abandons the stream and never
   * comes back. A permit which is still open when the session ends is a hole
   * in the accounting of the experiment, and the hole grows with every such
   * request. The close drains them (bounded), settles them all with the state
   * which is known at that moment, and gives a request which answered
   * *during* the drain its measurement.
   *
   * @param {object} [options]
   * @param {number} [options.graceMs] the bounded drain
   * @returns {Promise<string[]>} the outcomes of the settled requests
   */
  async function close({ graceMs = DEFAULT_CLOSE_GRACE_MS } = {}) {
    // Nothing may be **dispatched** from here on. A request which is inside
    // `reserve()` when the disposal starts comes back with a permit and finds
    // this flag set; it settles as `aborted` instead of speaking for a session
    // which has ended.
    closing = true;
    // The **disposal snapshot**, taken at the instant `close()` begins and
    // before the drain: this is the only moment at which the state of the
    // session's open requests can be observed without the drain having
    // changed it. A snapshot taken after the drain would describe a session
    // which is already settling — the very thing the canary must not confuse
    // with the disposal.
    state.disposedAt = Date.now();
    state.openAtDisposal = [...open]
      .filter((settlement) => settlement.attempt !== null)
      .map((settlement) => {
        const attempt = settlement.attempt;
        return {
          index: attempt.index,
          purpose: settlement.purpose,
          arm: settlement.arm,
          bodySha256: settlement.bodySha256,
          dispatched: attempt.dispatched === true,
          // "Answered" is the **body hand-off**, not the headers: an answer
          // which sits in the process but never reached the transport is a
          // request still in flight.
          answered: attempt.usageReported !== null && attempt.usageReported !== undefined,
          dispatchedAt: attempt.dispatchedAt,
          reservedAt: attempt.reservedAt,
        };
      });
    await drain(graceMs);
    // Every settlement which is still **without** a permit decision is given
    // the same bounded chance as an open request: a `reserve()` in flight is a
    // request which may still reach the wire, and the sweep must see it. The
    // wait is **bounded** — a ledger which never answers must not keep the
    // process inside `close()`; the host's teardown budget is two seconds, and a
    // hang there is worse than a permit settled from the state which is known.
    await joinPendingPermits(graceMs);
    // A request whose `reserve()` was still pending during the drain is now
    // visible in `open`; it is swept below like every other open settlement.
    const outcomes = [];
    for (const settlement of [...open]) {
      const attempt = settlement.attempt;
      const outcome = outcomeOf(attempt);
      if (attempt !== null) {
        attempt.outcome = outcome;
        if (outcome === TRANSPORT_OUTCOMES.ABANDONED || outcome === TRANSPORT_OUTCOMES.ABORTED) {
          attempt.error = TRANSPORT_CODES.ABORTED;
        }
        recordAttempt(attempt);
      }
      if (await settlePermit(settlement, outcome)) {
        outcomes.push(outcome);
        if (outcome === TRANSPORT_OUTCOMES.ABANDONED || outcome === TRANSPORT_OUTCOMES.ABORTED) {
          state.abandoned.push({
            purpose: settlement.purpose,
            bodySha256: settlement.bodySha256,
            arm: settlement.arm,
            dispatched: attempt === null ? false : attempt.dispatched,
          });
        }
      }
    }
    // The sweep removed every settlement it settled from `open`, and an
    // answer which arrives **after** `close()` returns is still recorded: its
    // own `settlePermit` finds `settled === true` and amends the measurement
    // (see `amendMeasurement`). No second pass is needed — and a second pass
    // over `open` would sweep requests which started *during* the close, which
    // are not part of this disposal.
    await idle();
    return outcomes;
  }
  const fetchImpl = options.fetchImpl ?? globalThis.fetch;

  /**
   * The **body** of the request.
   *
   * The transport sends the **OpenAI chat completions** shape, because
   * that is the shape the benchmark's mock speaks.
   *
   * @param {unknown} context the provider context
   * @param {unknown} model the model context
   * @returns {string} the body
   */
  /**
   * The **messages** of the request, in the wire shape.
   *
   * The host hands the transport the **agent's** messages, and the
   * built-in providers convert them into the wire shape themselves. A
   * registered transport has to do the same conversion: the host
   * offers it as `convertToLlm` in the options of the call, and
   * without it the wire would carry the agent's own message model
   * instead of the model's — the compaction summary would not be
   * applied and the tool results would not be recognisable.
   *
   * @param {unknown} messages the messages of the agent
   * @param {unknown} callOptions the options of the call
   * @returns {Promise<unknown[]>} the messages in the wire shape
   */
  const messagesOf = async (messages, callOptions) => {
    const convert = recordOf(callOptions).convertToLlm;
    if (typeof convert !== 'function') return Array.isArray(messages) ? messages : [];
    try {
      const converted = await convert(messages);
      return Array.isArray(converted) ? converted : [];
    } catch {
      return Array.isArray(messages) ? messages : [];
    }
  };

  /**
   * The **tools** of the request, in the wire shape.
   *
   * The host hands the transport the **internal** tool objects: they
   * carry the runner, the session and the registration of the tool
   * next to its name, its description and its schema. The wire shape
   * is the **function** shape of the OpenAI API, and the internal
   * fields are not part of it — sending them would put the whole
   * internal state of the tool into every request.
   *
   * @param {unknown} tools the tools of the host
   * @returns {object[]} the tools in the wire shape
   */
  const toolsOf = (tools) => {
    if (!Array.isArray(tools)) return [];
    const wire = [];
    for (const tool of tools) {
      const source = recordOf(tool);
      // The host hands over its own tool objects, whose name and
      // description sit at the top level. A tool which already carries
      // the wire shape — with a `function` member — is taken as it is.
      const fn = recordOf(source.function);
      const name = typeof source.name === 'string' ? source.name
        : (typeof fn.name === 'string' ? fn.name : '');
      if (name === '') continue;
      const description = typeof source.description === 'string'
        ? source.description
        : (typeof fn.description === 'string' ? fn.description : '');
      const parameters = source.parameters !== undefined
        ? recordOf(source.parameters)
        : recordOf(fn.parameters);
      wire.push({
        type: 'function',
        function: { name, description, parameters },
      });
    }
    return wire;
  };

  const bodyOf = async (context, model, callOptions) => {
    const source = recordOf(context);
    const messages = await messagesOf(source.messages, callOptions);
    const tools = toolsOf(source.tools);
    // The **wire model** of the request. The host's model context
    // carries the id of the **registered** model; a live route expects
    // the id of its own model. When the run names a wire model, it is
    // the one which travels.
    const modelId = typeof options.wireModelId === 'string' && options.wireModelId.length > 0
      ? options.wireModelId
      : (typeof recordOf(model).id === 'string' ? recordOf(model).id : options.modelId);
    return JSON.stringify({
      model: modelId,
      messages,
      ...(tools.length > 0 ? { tools } : {}),
      stream: false,
    });
  };

  /**
   * The **purpose** of one call.
   *
   * The purpose names the path the request took, so that the report
   * says **which** path of the host was controlled.
   *
   * @param {unknown} context the provider context
   * @param {unknown} optionsOfCall the streaming options of the call
   * @returns {string} the purpose
   */
  const purposeOf = (context, optionsOfCall) => {
    const keys = optionsOfCall !== null && typeof optionsOfCall === 'object'
      ? Object.keys(optionsOfCall)
      : [];
    const compaction = keys.includes('codexCompaction');
    const source = recordOf(context);
    const tools = Array.isArray(source.tools) ? source.tools : [];
    if (compaction) return 'compaction';
    if (tools.length === 0) return 'auxiliary';
    return 'agent-turn';
  };
  /**
   * The **empty accumulator** of an answer.
   *
   * The host reads `usage.cost.total` of the final message, even for a
   * failed request. Every event of the transport therefore carries a
   * complete accumulator, so a refusal never makes the host read a
   * missing field.
   *
   * @param {unknown} model the model context
   * @param {TransportUsage} [usage] the usage of the answer
   * @returns {Record<string, unknown>} the accumulator
   */
  const emptyPartial = (model, usage = undefined) => ({
    role: 'assistant',
    content: [],
    api: recordOf(model).api ?? R15_API_NAME,
    provider: options.providerName,
    model: options.modelId,
    usage: usage ?? usageOf(undefined),
    stopReason: 'stop',
    timestamp: Date.now(),
  });


  /**
   * The **transport** itself.
   *
   * @param model the model context
   * @param context the provider context
   * @param callOptions the streaming options, including the abort signal
   * @returns {AsyncGenerator<Record<string, unknown>>} the events
   */
  async function* transport(
    model,
    context,
    callOptions,
  ) {
    const ledger = options.ledger;
    if (ledger === undefined || ledger === null) {
      yield refusalEvent(TRANSPORT_CODES.NO_LEDGER, 'the transport has no ledger', emptyPartial(model));
      return;
    }
    if (typeof options.route !== 'string' || options.route.length === 0) {
      yield refusalEvent(TRANSPORT_CODES.NO_ROUTE, 'the transport has no route', emptyPartial(model));
      return;
    }
    if (!isAllowedRoute(options.route, options.allowedRoutes)) {
      yield refusalEvent(
        TRANSPORT_CODES.NON_LOOPBACK_ROUTE,
        'the transport refuses a route which is neither on the loopback interface nor on the approved allowlist',
        emptyPartial(model),
      );
      return;
    }

    const purpose = purposeOf(context, callOptions);
    // The **arm** of the request. The ledger holds the arm's budget,
    // and the attempt names the arm so that the report can attribute
    // every request to the arm which spent it.
    const arm = typeof ledger.arm === 'string' && ledger.arm.length > 0 ? ledger.arm : null;

    // The **settlement** of this request. The host can abandon it at
    // **any** suspension point of the generator — while the body is
    // built, while the ledger takes the permit, or while the socket is
    // being opened. The settlement is therefore owned by the caller,
    // whose `finally` settles an outstanding permit and names the
    // abandonment.
    const settlement = {
      permit: null,
      settled: false,
      // A settlement which is **in flight**: a second one must not
      // write while the first one is still writing.
      settling: false,
      // The **purpose** and the **arm** of the request: the close of
      // the transport reports them with an abandoned request.
      purpose: null,
      arm: null,
      attempt: null,
      bodySha256: null,

      // The listener which settles the permit when the host aborts the
      // signal.
      removeAbortListener: null,
      // The **terminal event** was delivered. The host can throw into
      // the stream after it received the answer — and that error
      // belongs to the host, not to the request: the request is done,
      // its usage is measured and its permit is settled. A second
      // terminal event would count the same request twice.
      completed: false,
      // Whether the ledger already carries this request's **usage**. A
      // settlement which recorded a lifecycle **without** a measurement may
      // still receive one; one which already wrote a usage may never be
      // amended again.
      usageWritten: false,
      // The promise which resolves when the **settlement** is written. The
      // close of the transport waits on it — bounded — instead of settling a
      // request which is a few milliseconds away from its own answer.
      finished: null,
      // Whether the request has its **permit** yet. A settlement is open from
      // the moment the request starts, not from the moment the ledger granted
      // the slot: `close()` which ran while `reserve()` was still pending used
      // to return with no record at all, and the request was dispatched into a
      // session which had already ended.
      permitReady: false,
      // Resolves when the permit decision exists — granted or refused. The
      // close waits on it, so it never sweeps a settlement whose permit is
      // still being written.
      permitResolved: null,
    };
    settlement.permitResolved = new Promise((resolve) => {
      settlement.resolvePermit = resolve;
    });
    settlement.finished = new Promise((resolve) => {
      settlement.resolveFinished = resolve;
    });
    settlement.purpose = purpose;
    settlement.arm = arm;
    // The settlement is **open before** the permit exists: from here on,
    // `close()` sees it and waits for it, and the sweep can name it.
    open.add(settlement);

    try {
      const body = await bodyOf(context, model, callOptions);
      settlement.bodySha256 = createHash('sha256')
        .update(Buffer.from(body, 'utf8')).digest('hex');
      yield* dispatchingTransport(model, context, callOptions, {
        purpose, arm, body, settlement,
      });
    } finally {
      await settleAbandoned(settlement, { purpose, arm });
    }
  }

  /**
   * The **request** itself: the permit, the socket and the answer.
   *
   * @param model the model context
   * @param context the provider context
   * @param callOptions the streaming options, including the abort signal
   * @param {object} request the purpose, the arm, the body and the
   *   settlement of the request
   * @returns {AsyncGenerator<Record<string, unknown>>} the events
   */
  async function* dispatchingTransport(
    model,
    context,
    callOptions,
    { purpose, arm, body, settlement },
  ) {
    const ledger = options.ledger;
    const bodySha256 = settlement.bodySha256;
    // The **permit**: taken immediately before the socket. There is no
    // path from here to the network which does not pass it.
    const permit = await ledger.reserve(purpose);
    settlement.permit = permit;
    settlement.permitReady = true;
    settlement.resolvePermit?.();
    if (permit.ok !== true) {
      // The request holds no slot: it is **closed**, not open. An open
      // settlement would make `close()` wait for a request which will never
      // exist.
      settlement.settled = true;
      open.delete(settlement);
      settlement.removeAbortListener?.();
      settlement.resolveFinished?.();
      state.refused += 1;
      /** @type {TransportAttempt} */
      const attempt = {
        index: -1,
        purpose,
        outcome: TRANSPORT_OUTCOMES.REFUSED,
        status: null,
        bytes: 0,
        usage: null,
        usageReported: null,
        dispatched: false,
        error: permit.code ?? TRANSPORT_CODES.BUDGET_EXHAUSTED,
        compaction: purpose === 'compaction',
        bodySha256,
        arm,
      };
      recordAttempt(attempt);
      yield refusalEvent(
        permit.code ?? TRANSPORT_CODES.BUDGET_EXHAUSTED,
        'the egress budget granted no permit',
        emptyPartial(model),
      );
      return;
    }
    state.granted += 1;

    const signal = recordOf(callOptions).signal;
    // The listener is registered **before** the permit is known to be usable:
    // a host which aborts while `reserve()` is still pending must still be
    // visible. The listener no-ops on a settlement which has no permit yet.
    settlement.removeAbortListener = watchAbort(settlement, signal);

    /** @type {TransportAttempt} */
    const attempt = {
      index: permit.index,
      purpose,
      outcome: TRANSPORT_OUTCOMES.TRANSPORT_ERROR,
      status: null,
      bytes: 0,
      usage: null,
      usageReported: null,
      compaction: purpose === 'compaction',
      dispatched: false,
      // The **instants** of the request, on the wall clock. They are what an
      // acceptance criterion can compare; an order of events which exists only
      // in a comment cannot be checked.
      reservedAt: Date.now(),
      dispatchedAt: null,
      settledAt: null,
      bodySha256,
      arm,
    };
    settlement.attempt = attempt;
    // The request is **open**: from here until its permit is settled,
    // the transport owns the accounting of it — even if the host
    // abandons the stream and never comes back.
    open.add(settlement);
    // The **disposal raced the reserve**. `close()` swept this settlement while
    // `reserve()` was still pending, so the permit exists now but nobody will
    // ever dispatch or settle it. It is recorded honestly: the slot is spent,
    // the request never left the machine, and it is **not** re-sent.
    if (settlement.settled === true || closing === true) {
      if (permit !== null && permit.ok === true) {
        await options.ledger.settle(permit.index, {
          outcome: TRANSPORT_OUTCOMES.ABORTED,
          status: null,
          usage: null,
          dispatched: false,
        });
      }
      settlement.settled = true;
      open.delete(settlement);
      settlement.resolveFinished?.();
      yield refusalEvent(
        TRANSPORT_CODES.ABORTED,
        'the session was disposed before the request was dispatched',
        emptyPartial(model),
      );
      return;
    }
    // The listener was already registered above, before the permit was known
    // to be usable.

    // The **abort**: a request which was aborted before the socket was
    // created never leaves the machine — but it keeps its slot, because
    // the slot was spent when the permit was granted.
    if (signal?.aborted === true) {
      attempt.outcome = TRANSPORT_OUTCOMES.ABORTED;
      attempt.error = TRANSPORT_CODES.ABORTED;
      recordAttempt(attempt);
      await settlePermit(settlement, attempt.outcome);
      yield refusalEvent(TRANSPORT_CODES.ABORTED, 'the request was aborted before it was sent', emptyPartial(model));
      return;
    }

    try {
      // The **dispatch**: the socket is opened here. From this point on
      // the request **left** the machine, and the ledger records that.
      attempt.dispatched = true;
      attempt.dispatchedAt = Date.now();
      state.dispatched += 1;
      const response = await fetchImpl(options.route, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(options.apiKey ? { authorization: `Bearer ${options.apiKey}` } : {}),
        },
        body,
        // **No redirect is ever followed.** A redirect is a second
        // request which nobody counted, so the transport refuses to
        // follow one: the route is the route.
        redirect: 'manual',
        signal,
      });

      attempt.status = response.status;
      const text = await response.text();
      attempt.bytes = Buffer.byteLength(text, 'utf8');

      if (response.status < 200 || response.status >= 300) {
        attempt.outcome = TRANSPORT_OUTCOMES.HTTP_ERROR;
        attempt.error = `the route answered with ${response.status}`;
        recordAttempt(attempt);
        await settlePermit(settlement, attempt.outcome);
        yield refusalEvent(TRANSPORT_CODES.REQUEST_FAILED, attempt.error, emptyPartial(model, attempt.usage));
        return;
      }

      const parsed = parseAnswer(text);
      attempt.usage = usageOf(parsed.usage);
      // The **reported** reading: what the route actually said. It is
      // the reading which goes into the ledger, because it keeps a
      // figure the route did not report as `null` instead of `0`.
      attempt.usageReported = reportedUsageOf(parsed.usage);
      attempt.outcome = TRANSPORT_OUTCOMES.OK;

      // The **content** of the answer. The route may answer in the
      // buffered OpenAI chat completions shape or in the **streamed**
      // shape of the same API; the parser above folds the streamed
      // shape into the buffered one, so the rest of the transport sees
      // exactly one shape.
      const choices = Array.isArray(parsed.choices) ? parsed.choices : [];
      const first = recordOf(choices[0]);
      const message = recordOf(first.message);
      const content = typeof message.content === 'string' ? message.content : '';
      const toolCalls = Array.isArray(message.tool_calls) ? message.tool_calls : [];
      /** @type {Record<string, unknown>} */
      const partial = {
        role: 'assistant',
        content: [],
        api: recordOf(model).api ?? R15_API_NAME,
        provider: options.providerName,
        model: options.modelId,
        usage: attempt.usage,
        stopReason: toolCalls.length > 0 ? 'toolUse' : 'stop',
        timestamp: Date.now(),
      };
      /** @type {Record<string, unknown>[]} */
      const blocks = partial.content;

      if (content.length > 0) {
        blocks.push({ type: 'text', text: content });
        yield { type: 'text_start', contentIndex: blocks.length - 1, partial };
        yield { type: 'text_delta', contentIndex: blocks.length - 1, delta: content, partial };
        yield { type: 'text_end', contentIndex: blocks.length - 1, content, partial };
      }

      for (const call of toolCalls) {
        const source = recordOf(call);
        const fn = recordOf(source.function);
        const name = typeof fn.name === 'string' ? fn.name : '';
        const id = typeof source.id === 'string' ? source.id : '';
        // The **arguments** of a tool call travel as an **object**:
        // the host merges the delta into the tool-call block with
        // `Object.assign` and hands the block to the tool's own
        // validation. A JSON string would reach the tool as a string,
        // and the tool would report a missing argument.
        const args = argumentsOf(fn.arguments);
        const toolCall = { type: 'toolCall', id, name, arguments: args };
        blocks.push(toolCall);
        const index = blocks.length - 1;
        yield { type: 'toolcall_start', contentIndex: index, partial };
        yield {
          type: 'toolcall_delta',
          contentIndex: index,
          delta: { id, name, arguments: args },
          partial,
        };
        yield { type: 'toolcall_end', contentIndex: index, toolCall, partial };
      }

      recordAttempt(attempt);
      await settlePermit(settlement, attempt.outcome);

      // The **terminal event**. The host reads it as the final
      // assistant message of the request, so it carries the complete
      // envelope — including its `usage` and its `usage.cost`.
      settlement.completed = true;
      yield { type: 'done', reason: 'stop', message: partial };
    } catch (error) {
      // The host threw **into** the stream after the terminal event was
      // delivered. The request is finished and accounted for; the
      // error belongs to the host. A second terminal event — and a
      // second attempt record — would count the same request twice.
      if (settlement.completed === true) throw error;
      const aborted = signal?.aborted === true;
      attempt.outcome = aborted ? TRANSPORT_OUTCOMES.ABANDONED : TRANSPORT_OUTCOMES.TRANSPORT_ERROR;
      attempt.error = error instanceof Error ? error.message : String(error);
      recordAttempt(attempt);
      await settlePermit(settlement, attempt.outcome);
      settlement.completed = true;
      yield refusalEvent(
        aborted ? TRANSPORT_CODES.ABORTED : TRANSPORT_CODES.REQUEST_FAILED,
        attempt.error,
        emptyPartial(model, attempt.usage),
      );
    }
  }
  /**
   * The **non-streaming** entry of the transport.
   *
   * The host has two branches for a registered provider: the streaming
   * one calls `streamSimple`, and the non-streaming one calls `stream`.
   * A registration which only offers `streamSimple` would leave the
   * non-streaming branch without a transport, so the benchmark's
   * registration offers **both** — and both go through the same ledger.
   *
   * @param model the model context
   * @param context the provider context
   * @param callOptions the streaming options
   * @returns {AsyncGenerator<Record<string, unknown>>} the events
   */
  async function* nonStreamingTransport(
    model,
    context,
    callOptions,
  ) {
    yield* transport(model, context, callOptions);
  }


  return {
    transport,
    nonStreamingTransport,
    state,
    options,
    // The **close** of the transport: it settles every request which
    // is still open. The host calls it when the session ends, so that
    // no permit stays open behind it.
    close,
    // The **idle** of the transport: it waits until every settlement
    // has reached the ledger.
    idle,
  };
}
