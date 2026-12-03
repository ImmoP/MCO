#!/usr/bin/env node
/**
 * TK-14 / R25 — die **Verbrauchsbilanz** eines Arms, mit ausgewiesener
 * Sensitivität.
 *
 * ## Das Problem, das dieses Modul löst
 *
 * Der R24-Lauf hat **sechs** Provider-Requests hinterlassen, die der Host
 * abbrach, bevor eine Antwort kam:
 *
 * ```json
 * { "index": 24, "outcome": "abandoned", "status": null,
 *   "dispatched": true, "settledAt": "2026-11-18T13:40:05.565Z" }
 * ```
 *
 * Diese Permits haben **kein** `usage`-Feld. Das ist richtig: der Provider
 * meldete nichts, und die Regel des R20 verbietet, eine fehlende Usage zu
 * schätzen oder als null zu zählen.
 *
 * Die Folge war, dass **sechs der fünfzehn** Paare keine exakte Messung
 * trugen und der R24 am Ende `INCONCLUSIVE` war — nicht weil die
 * Behandlung wirkungslos war, sondern weil **sechs fehlende Zahlen** den
 * ganzen Lauf entwertet haben.
 *
 * ## Die drei Fragen, die dieses Modul beantwortet
 *
 * | Frage | Antwort |
 * |---|---|
 * | **Was ist provider-bestätigt?** | jede Usage, die der Provider selbst gemeldet hat — sie ist eine **Messung** |
 * | **Was ist unbekannt?** | jede Usage, die der Provider **nicht** gemeldet hat — sie bleibt **UNKNOWN** und wird **nie** zu null |
 * | **Was gilt, wenn die unbekannten Zahlen hinzukommen?** | eine **Sensitivitätsspanne**: die Schranke der Ersparnis bei der kleinstmöglichen und der größtmöglichen Ergänzung |
 *
 * ## Die drei Klassen des Abbruchs
 *
 * Die Klasse `dispatched-without-usage` des R19 befasst **drei**
 * physikalisch verschiedene Zustände als eine. Das R25 trennt sie, weil
 * ihre **Beweislage** verschieden ist:
 *
 * | Klasse | Bedeutung | Beweislage |
 * |---|---|---|
 * | `abandoned-after-response` | der Provider **antwortete** (2xx), aber der Host brach den Strom ab, **bevor** er die Usage lesen konnte | die Antwort ist beim Provider in Rechnung gestellt; die Usage ist beim Transport **verloren**, aber der Provider **kennt** sie |
 * | `abandoned-before-response` | der Provider **antwortete nicht** (kein Status) — der Host brach ab, während die Verbindung stand | die Usage ist **unbekannt**; der Provider hat den Request zwar erhalten, aber es gibt keinen Beleg für eine Abrechnung |
 * | `abandoned-before-dispatch` | der Request hat die Maschine **nicht** verlassen | der Verbrauch ist **null** und der Platz ist verbraucht |
 *
 * ## Die Sensitivitätsspanne
 *
 * Für ein Paar mit `u` unbekannten Requests im Bypass-Arm und `v` im
 * MCO-Arm gilt:
 *
 * ```
 * Differenz(A − B) ∈ [ A_known − B_known − v·M , A_known − B_known − u·M ]
 * ```
 *
 * wobei `M` die **gemessene** Obergrenze eines einzelnen Requests dieses
 * Arms ist (der größte tatsächlich gemeldete `reportedTotalTokens` desselben
 * Arms). Die Spanne ist damit:
 *
 * - **eng**, wenn die unbekannten Requests klein waren gegenüber den
 *   gemessenen — das ist der Normalfall, weil ein abgebrochener Request
 *   in der Regel **kleiner** ist als ein vollständiger;
 * - **offen**, wenn der Abbruch früh im Kontext passierte.
 *
 * Die Spanne wird **nicht** als Ersparnis gemeldet. Sie ist die
 * **Bandbreite**, innerhalb derer die Ersparnis liegt, wenn die
 * unbekannten Zahlen hinzukommen.
 *
 * @module scripts/tk14-r25-consumption
 */

/**
 * The **states** of a request whose consumption is not a measurement.
 *
 * The names are stable and never change meaning.
 */
export const R25_REQUEST_STATE = Object.freeze({
  /** The provider answered and the host read its usage. */
  CONFIRMED: 'provider-confirmed',
  /** The provider answered (2xx) and the host aborted before reading the usage. */
  ABANDONED_AFTER_RESPONSE: 'abandoned-after-response',
  /** The provider did not answer; the host aborted while the connection stood. */
  ABANDONED_BEFORE_RESPONSE: 'abandoned-before-response',
  /** The request never left the machine. */
  NOT_DISPATCHED: 'not-dispatched',
  /** The state of the request cannot be reconstructed. */
  UNKNOWN: 'unknown-state',
});

/**
 * The **codes** of the module.
 */
export const R25_CODES = Object.freeze({
  ATTEMPTS_REQUIRED: 'MCO_R25_ATTEMPTS_REQUIRED',
  USAGE_INVALID: 'MCO_R25_USAGE_INVALID',
});

/**
 * Whether a **usage** is a well-formed measurement.
 *
 * The dialect is the one of the R20: the reported total is the sum of the
 * input and the output tokens, and the cache figures are **subsets** of the
 * input, never additions to it.
 *
 * @param {object|null} usage the usage of the route
 * @returns {boolean} whether the usage is usable
 */
export function isValidUsage(usage) {
  if (usage === null || typeof usage !== 'object') return false;
  const { inputTokens, outputTokens, reportedTotalTokens } = usage;
  for (const value of [inputTokens, outputTokens, reportedTotalTokens]) {
    if (!Number.isSafeInteger(value) || value < 0) return false;
  }
  if (reportedTotalTokens !== inputTokens + outputTokens) return false;
  for (const part of [usage.cacheReadTokens, usage.cacheCreationTokens]) {
    if (part === null || part === undefined) continue;
    if (!Number.isSafeInteger(part) || part < 0 || part > inputTokens) return false;
  }
  return true;
}

/**
 * The **state** of one request, derived from the ledger alone.
 *
 * The derivation never guesses. A request is `provider-confirmed` only when
 * the route reported a **usable** usage; a request whose route reported
 * something unusable is **not** a measurement and not a zero.
 *
 * @param {object} attempt the attempt of the ledger
 * @returns {object} the state
 */
export function stateOf(attempt) {
  const source = attempt ?? {};
  const outcome = source.outcome ?? null;
  const status = source.status ?? null;
  const dispatched = source.dispatched ?? null;
  const usage = source.usage ?? null;

  // **Never settled**: the state of the request is not reconstructable.
  if (outcome === 'reserved' || source.unreadable === true) {
    return {
      state: R25_REQUEST_STATE.UNKNOWN,
      usage: null,
      dispatched: null,
      reason: 'the permit was never settled: neither the dispatch nor the usage of the request is known',
    };
  }
  // **A measurement**: the route reported a usable usage.
  if (usage !== null && usage !== undefined) {
    if (isValidUsage(usage) !== true) {
      return {
        state: R25_REQUEST_STATE.UNKNOWN,
        usage: null,
        dispatched,
        reason: 'the route reported a usage which does not fit the dialect of the protocol: it is not a measurement',
      };
    }
    return {
      state: R25_REQUEST_STATE.CONFIRMED,
      usage,
      dispatched: dispatched === null ? true : dispatched,
      reason: 'the route reported its usage: the consumption is a measurement',
    };
  }
  // **Never left the machine**: the consumption is zero and the slot is
  // spent. This is not a hole.
  if (dispatched === false) {
    return {
      state: R25_REQUEST_STATE.NOT_DISPATCHED,
      usage: null,
      dispatched: false,
      reason: 'the request never left the machine: the provider consumed nothing',
    };
  }
  // **A status inside 2xx without a usage**: the answer came, and the host
  // stopped reading it before the usage was parsed. The provider knows
  // the figure; the transport lost it.
  if (status !== null && status >= 200 && status < 300) {
    return {
      state: R25_REQUEST_STATE.ABANDONED_AFTER_RESPONSE,
      usage: null,
      dispatched: true,
      reason: 'the route answered and the host stopped reading the answer: the provider accounted the request, the transport lost the usage',
    };
  }
  // **No answer at all**: the request left the machine, the provider
  // received it, and it never reported anything.
  if (dispatched === true) {
    return {
      state: R25_REQUEST_STATE.ABANDONED_BEFORE_RESPONSE,
      usage: null,
      dispatched: true,
      reason: 'the request left the machine and the route reported nothing: the consumption stays unknown',
    };
  }
  return {
    state: R25_REQUEST_STATE.UNKNOWN,
    usage: null,
    dispatched: null,
    reason: 'the permit does not say whether the request left the machine: its state is not reconstructable',
  };
}

/**
 * The **consumption** of one arm.
 *
 * The consumption carries three figures which must never be confused:
 *
 * | Feld | Bedeutung |
 * |---|---|
 * | `confirmed` | die Summe der **gemeldeten** Totaltokens — eine Messung |
 * | `unconfirmedRequests` | die Zahl der Requests **ohne** gemeldete Usage |
 * | `unconfirmedTokens` | **null** — die unbekannte Menge ist nicht null und nicht geschätzt |
 *
 * @param {object[]} attempts the attempts of the arm
 * @returns {object} the consumption
 */
export function consumptionOf(attempts) {
  if (!Array.isArray(attempts)) {
    throw new TypeError(`${R25_CODES.ATTEMPTS_REQUIRED}: an attempt array is required`);
  }
  const spent = attempts.filter((attempt) => attempt?.spent !== false);
  const states = spent.map((attempt) => ({ attempt, ...stateOf(attempt) }));
  const confirmed = states.filter((entry) => entry.state === R25_REQUEST_STATE.CONFIRMED);
  const confirmedTokens = confirmed.reduce(
    (sum, entry) => sum + entry.usage.reportedTotalTokens,
    0,
  );
  const confirmedInput = confirmed.reduce((sum, entry) => sum + entry.usage.inputTokens, 0);
  const confirmedOutput = confirmed.reduce((sum, entry) => sum + entry.usage.outputTokens, 0);
  const confirmedCacheRead = confirmed.reduce(
    (sum, entry) => sum + (entry.usage.cacheReadTokens ?? 0),
    0,
  );
  const confirmedCacheCreation = confirmed.reduce(
    (sum, entry) => sum + (entry.usage.cacheCreationTokens ?? 0),
    0,
  );
  const byState = {};
  for (const entry of states) {
    byState[entry.state] = (byState[entry.state] ?? 0) + 1;
  }
  const unconfirmed = states.filter((entry) => entry.state !== R25_REQUEST_STATE.CONFIRMED
    && entry.state !== R25_REQUEST_STATE.NOT_DISPATCHED);
  // The **largest measured request** of the arm: the empirical upper bound
  // of one unknown request. It is a measurement, not an estimate of the
  // unknown ones.
  const largestConfirmed = confirmed.reduce(
    (largest, entry) => Math.max(largest, entry.usage.reportedTotalTokens),
    0,
  );
  return {
    requests: spent.length,
    confirmed,
    confirmedTokens,
    confirmedInput,
    confirmedOutput,
    confirmedCacheRead,
    confirmedCacheCreation,
    unconfirmedRequests: unconfirmed.length,
    unconfirmedTokens: null,
    largestConfirmedTokens: largestConfirmed,
    byState,
    states: states.map((entry) => ({
      state: entry.state,
      dispatched: entry.dispatched,
      outcome: entry.attempt?.outcome ?? null,
      status: entry.attempt?.status ?? null,
      tokens: entry.usage?.reportedTotalTokens ?? null,
      reason: entry.reason,
    })),
    exact: unconfirmed.length === 0,
    note:
      'the confirmed sum is a measurement; the unconfirmed requests carry no figure at all '
      + '— never a zero, never an estimate',
  };
}

/**
 * The **sensitivity span** of a pair.
 *
 * The span answers the question: *if the unknown requests had reported a
 * usage, where would the difference lie?* The bounds use the largest
 * **measured** request of the respective arm as the extreme per request.
 *
 * @param {object} consumptionA the consumption of the bypass arm
 * @param {object} consumptionB the consumption of the MCO arm
 * @returns {object} the span
 */
export function sensitivityOf(consumptionA, consumptionB) {
  const a = consumptionA ?? null;
  const b = consumptionB ?? null;
  if (a === null || b === null) {
    return {
      ok: false,
      reason: 'one of the arms has no consumption',
      lower: null,
      upper: null,
    };
  }
  const measured = a.confirmedTokens - b.confirmedTokens;
  const maxA = a.largestConfirmedTokens;
  const maxB = b.largestConfirmedTokens;
  // Every unknown request **adds** to the total of its own arm, and the
  // difference is `A − B`. An unknown request in the bypass arm
  // therefore **lowers** the difference, and an unknown request in the
  // MCO arm lowers it as well — it adds to the subtracted side.
  //
  // The **worst case for a saving**: the unknown requests were as large
  // as the largest measured request of their arm.
  const lower = measured - a.unconfirmedRequests * maxA - b.unconfirmedRequests * maxB;
  // The **best case for a saving**: the unknown requests consumed
  // nothing at all. That is the extreme which the protocol forbids to
  // *assume*, and it is used here only as the **upper** end of the span.
  const upper = measured;
  const exact = a.exact && b.exact;
  return {
    ok: true,
    exact,
    measured,
    lower: exact ? measured : lower,
    upper: exact ? measured : upper,
    unknownInA: a.unconfirmedRequests,
    unknownInB: b.unconfirmedRequests,
    perRequestBoundA: maxA,
    perRequestBoundB: maxB,
    direction: lower > 0 ? 'saving' : (upper < 0 ? 'cost' : 'undetermined'),
    note:
      'the bounds use the largest **measured** request of the respective arm as the extreme per '
      + 'request; they bound the unknown figures without stating what those figures are',
  };
}

/**
 * The **reconciliation** of one arm: what left the machine, what was
 * answered, what was measured and what was lost.
 *
 * @param {object[]} attempts the attempts of the arm
 * @returns {object} the reconciliation
 */
export function reconciliationOf(attempts) {
  const consumption = consumptionOf(attempts);
  const spent = attempts.filter((attempt) => attempt?.spent !== false);
  const dispatched = spent.filter((attempt) => attempt?.dispatched === true).length;
  const notDispatched = spent.filter((attempt) => attempt?.dispatched === false).length;
  const refused = attempts.filter((attempt) => attempt?.spent === false
    || attempt?.outcome === 'refused').length;
  const settled = spent.filter((attempt) => attempt?.outcome !== 'reserved').length;
  return {
    permits: attempts.length,
    spent: spent.length,
    refused,
    dispatched,
    notDispatched,
    unsettled: spent.length - settled,
    consumption,
    // The **four** counts must agree with each other; a mismatch is the
    // signal of an accounting hole.
    consistent: dispatched + notDispatched + (spent.length - settled) === spent.length,
    note:
      'spent = dispatched + not dispatched + unsettled; the consumption adds the requests which '
      + 'reported their usage',
  };
}
