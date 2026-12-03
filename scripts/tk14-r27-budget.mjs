#!/usr/bin/env node
/**
 * TK-14 / R27 — das **Budget** des R27-Pilotlaufs.
 *
 * ## Der Befund, den dieses Modul behebt (WP5)
 *
 * Das R26 hat zwei **verschiedene** Budgets für denselben Lauf
 * festgeschrieben:
 *
 * | Größe | R26-Budgetantrag | Der tatsächlich gelaufene Code |
 * |---|---|---|
 * | Requests je Arm | **20** | **24** (`R25_REQUESTS_PER_ARM`) |
 * | Hartes Maximum | **120** | **2880** (`R25_EXPERIMENT_LIMIT`) |
 * | Summe der Arm-Limits (3 Slots) | **120** | **144** |
 *
 * Der im R26-Antrag dokumentierte Befehl
 * (`node scripts/tk14-r25-runner.mjs --slots 3`) hätte also **24×** das
 * freigegebene Budget angelegt — ohne dass ein Gate es bemerkt hätte.
 * Der Fehler war **stillschweigend**: das Ledger hätte die 24 Requests
 * je Arm **gewährt**, weil 24 die Grenze war, die im Code stand.
 *
 * ## Die Regel des R27
 *
 * **Eine** Zahl, **ein** Ort. Das Budget ist eine **Funktion** der
 * Slotzahl und des Limits je Arm — es gibt keine zweite, unabhängige
 * Quelle mehr:
 *
 * ```
 * arms        = slots × 2
 * maxRequests = arms × requestsPerArm
 * ```
 *
 * Die Arm-Limits **summieren** sich auf das Gesamtbudget. Ein Lauf,
 * dessen Summe der Arm-Limits **nicht** dem Gesamtbudget entspricht,
 * ist **kein** gültiger Lauf — und wird **vor** dem ersten Request
 * abgelehnt.
 *
 * @module scripts/tk14-r27-budget
 */

/**
 * The **codes** of the budget.
 */
export const R27_BUDGET_CODES = Object.freeze({
  LIMIT_INVALID: 'MCO_R27_BUDGET_LIMIT_INVALID',
  LIMITS_INCONSISTENT: 'MCO_R27_BUDGET_LIMITS_INCONSISTENT',
  OVERHEAD_NOT_ZERO: 'MCO_R27_BUDGET_OVERHEAD_NOT_ZERO',
});

/**
 * The **requests per arm** of the R27 pilot.
 *
 * The number is the **double of the observed mean** of an arm in the
 * R25 smoke test (9,75 → 20), exactly as the R26 derived it. It is
 * **not** the double of the observed maximum (12 → 24): that maximum
 * was **truncated** (four of twelve arms stood exactly on the limit),
 * and a truncated maximum is no yardstick.
 *
 * @type {number}
 */
export const R27_REQUESTS_PER_ARM = 20;

/**
 * The **expected** requests per arm: the observed R25 mean.
 *
 * @type {number}
 */
export const R27_EXPECTED_REQUESTS_PER_ARM = 9.75;

/**
 * The **slots** of the R27 pilot: one per stratum.
 *
 * @type {number}
 */
export const R27_SLOTS = 3;

/**
 * The **arms** of the R27 pilot: two per slot.
 *
 * @type {number}
 */
export const R27_ARMS = R27_SLOTS * 2;

/**
 * The **hard maximum** of the R27 pilot: the sum of the arm budgets.
 *
 * @type {number}
 */
export const R27_MAX_REQUESTS = R27_ARMS * R27_REQUESTS_PER_ARM;

/**
 * The **expected** consumption of the R27 pilot.
 *
 * @type {number}
 */
export const R27_EXPECTED_REQUESTS = Math.round(R27_ARMS * R27_EXPECTED_REQUESTS_PER_ARM);

/**
 * The **overhead** of the R27 pilot: zero.
 *
 * There are no reload, retry or probe requests. A request which the
 * host aborts still costs its permit — the overhead is **not** a hidden
 * reserve.
 *
 * @type {number}
 */
export const R27_OVERHEAD_REQUESTS = 0;

/**
 * The **budget** of the R27 pilot, as one object.
 *
 * Every number the approval request quotes comes from **here**. There
 * is no second table to keep in sync.
 *
 * @type {Readonly<object>}
 */
export const R27_BUDGET = Object.freeze({
  slots: R27_SLOTS,
  arms: R27_ARMS,
  requestsPerArm: R27_REQUESTS_PER_ARM,
  maxRequests: R27_MAX_REQUESTS,
  expectedRequests: R27_EXPECTED_REQUESTS,
  overheadRequests: R27_OVERHEAD_REQUESTS,
  reserve: R27_MAX_REQUESTS - R27_EXPECTED_REQUESTS,
  derivation: Object.freeze({
    requestsPerArm:
      'twice the observed mean of an arm over the R25 smoke test (9.75 → 20); not twice the '
      + 'observed maximum (12 → 24), because that maximum was truncated',
    maxRequests: 'the sum of the arm budgets: 6 arms x 20 requests',
    overhead: 'zero: there are no reload, retry or probe requests',
  }),
});

/**
 * The **arm limits** of a study with `slots` slots.
 *
 * Every arm carries the **same** limit, and the sum of the limits is
 * the **hard maximum** of the experiment. The function is the **only**
 * source of arm limits — the runner reads them from here.
 *
 * @param {number} slots the number of slots
 * @returns {Readonly<Record<string, number>>} the arm limits
 */
export function armLimitsOf(slots) {
  if (!Number.isSafeInteger(slots) || slots < 1) {
    throw new TypeError(`${R27_BUDGET_CODES.LIMIT_INVALID}: the number of slots must be a positive integer`);
  }
  const limits = {};
  for (let slot = 0; slot < slots; slot += 1) {
    limits[`A${slot}`] = R27_REQUESTS_PER_ARM;
    limits[`B${slot}`] = R27_REQUESTS_PER_ARM;
  }
  return Object.freeze(limits);
}

/**
 * The **arm ids** of a study with `slots` slots.
 *
 * @param {number} slots the number of slots
 * @returns {readonly string[]} the arm ids
 */
export function armIdsOf(slots) {
  return Object.freeze(Object.keys(armLimitsOf(slots)).sort());
}

/**
 * The **consistency check** of a budget.
 *
 * The check is **fail-closed**: it names the number which does not fit
 * and never repairs it. A budget which is not consistent is not run —
 * it is **reported**.
 *
 * @param {object} budget the budget
 * @param {object} [options] the options
 * @returns {object} the verdict
 */
export function checkBudgetConsistency(budget, options = {}) {
  const armLimits = options.armLimits ?? null;
  const slots = options.slots ?? budget?.slots ?? null;
  const requestsPerArm = options.requestsPerArm ?? budget?.requestsPerArm ?? null;
  const maxRequests = options.maxRequests ?? budget?.maxRequests ?? null;
  const overhead = options.overhead ?? budget?.overheadRequests ?? R27_OVERHEAD_REQUESTS;
  const problems = [];
  if (!Number.isSafeInteger(slots) || slots < 1) {
    problems.push(`the number of slots is ${String(slots)}`);
  }
  if (!Number.isSafeInteger(requestsPerArm) || requestsPerArm < 1) {
    problems.push(`the limit per arm is ${String(requestsPerArm)}`);
  }
  if (overhead !== 0) {
    problems.push(`the overhead is ${String(overhead)}: the pilot grants no request beyond the arms`);
  }
  if (problems.length === 0) {
    const arms = slots * 2;
    const expectedMaximum = arms * requestsPerArm;
    if (maxRequests !== expectedMaximum) {
      problems.push(
        `the hard maximum is ${String(maxRequests)} but ${arms} arms x ${requestsPerArm} requests are ${expectedMaximum}`,
      );
    }
    if (armLimits !== null) {
      const entries = Object.entries(armLimits);
      if (entries.length !== arms) {
        problems.push(`the budget names ${entries.length} arms but the plan holds ${arms}`);
      }
      for (const [armId, limit] of entries) {
        if (limit !== requestsPerArm) {
          problems.push(`the arm ${armId} carries the limit ${String(limit)} instead of ${requestsPerArm}`);
        }
      }
      const sum = entries.reduce((total, [, limit]) => total + limit, 0);
      if (sum !== maxRequests) {
        problems.push(
          `the arm limits sum to ${sum} but the hard maximum is ${String(maxRequests)}`,
        );
      }
    }
  }
  return {
    ok: problems.length === 0,
    problems,
    note: problems.length === 0
      ? 'the arm limits, the slot budget and the total budget are one number set'
      : 'the budget is inconsistent: the run is refused before the first request',
  };
}
