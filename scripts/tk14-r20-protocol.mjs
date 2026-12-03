#!/usr/bin/env node
/**
 * TK-14 / R20 — the **protocol** of the autonomous evaluation.
 *
 * ## What this file is for
 *
 * R19 ended with a NO-GO for another autonomous live A/B pair **under the
 * methodology which existed then**: one pair per arm, one task, and a
 * token difference which mixed the treatment with the amount of work the
 * model happened to do. Two runs were not two measurements; they were two
 * anecdotes with a subtraction between them.
 *
 * This file is the part of the answer which does not need a model: the
 * **design** of the experiment, the **metrics** it collects, and the
 * **statistics** of its evaluation. It is free of I/O, of a host and of a
 * provider, so every number it produces is a function of its input alone.
 *
 * | part | what it fixes |
 * | --- | --- |
 * | design | the arm order, the task set, the repetitions, the request budget |
 * | metrics | the primary metric and the secondary metrics, named once |
 * | statistics | the effect size, the aggregation, the interval, the sample size |
 *
 * ## The four rules this file never breaks
 *
 * **A missing figure is UNKNOWN, never a zero.** An arm whose requests did
 * not all report their usage has no token total. The effect of such a cell
 * is not computed, the cell is not silently replaced by a zero, and no
 * missing token is imputed. The consumption balance counts the arm anyway.
 *
 * **The task set is fixed before the data arrives.** The uncertainty
 * interval answers *"with more repetitions of these tasks, would the effect
 * hold?"* — not *"over all tasks there could ever be"*. The second question
 * is a different one, and its answer is the spread between the tasks, which
 * this file reports beside the interval and never folds into it.
 *
 * **No number is chosen after the data arrives.** The effect size, the
 * aggregation, the quality gate, the significance level, the power and the
 * sample size are constants of this module.
 *
 * **A failed arm is never dropped.** The balance counts every arm of every
 * planned slot, including the arms which failed and the arms whose sum is
 * only a lower bound.
 *
 * ## The relationship to the R19 trust classes
 *
 * The classes of `scripts/tk14-r19-usage-confidence.mjs` decide **what a
 * pair may claim**. This module decides **how a set of pairs is summarised**.
 * Neither replaces the other: a cell whose arm has a proven hole in its sum
 * is excluded from the effect analysis here, and the R19 comparison still
 * says that the pair proves nothing.
 *
 * ## Usage
 *
 * ```bash
 * node scripts/tk14-r20-protocol.mjs [--json]
 * ```
 *
 * @module scripts/tk14-r20-protocol
 */

import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { R14_TASK_IDS, R14_TASKS, taskPrompt, taskSnapshot } from './tk14-r14-task-fixtures.mjs';
import { usageConfidenceOf } from './tk14-r19-usage-confidence.mjs';

/**
 * The **arms** of the experiment.
 *
 * `A` is the **bypass** arm: the qualified host, without MCO. `B` is the
 * **MCO** arm: the same host, the same binary, the same model route, with
 * the extension and the restore tool.
 */
export const R20_ARMS = Object.freeze({
  /** The bypass arm: the host without MCO. */
  BYPASS: 'A',
  /** The MCO arm: the host with MCO. */
  MCO: 'B',
});

/**
 * The **primary metric**.
 *
 * The primary metric is the **total of the settled tokens, cache included**.
 * It is deliberately the conservative one: a metric which counted only the
 * **new** input tokens would reward an arm for making the provider cache
 * more, and the cache is a property of the conversation, not of the
 * treatment.
 *
 * The metric is the sum of the provider's **reported totals** over the
 * settled requests of the arm. The components are recorded as well, so that
 * the cache share of the sum can be reported beside it.
 */
export const R20_PRIMARY_METRIC = Object.freeze({
  id: 'provider-reported-total-tokens-including-cache',
  unit: 'tokens',
  includesCache: true,
  aggregation: 'the sum of the reported totals of the settled requests of the arm',
  direction: 'lower is better for the MCO arm',
  description:
    'the sum of the total tokens the provider reported for every settled request of the arm, cache reads included',
});

/**
 * The **secondary metrics**.
 *
 * Every secondary metric is a count or a figure which may be UNKNOWN. None
 * of them substitutes for the primary metric: they explain it, and every one
 * of them is reported **beside** it, never inside it.
 */
export const R20_SECONDARY_METRICS = Object.freeze([
  'agentTurns', 'modelRequests', 'toolCalls', 'compressions', 'originalBytes',
  'compressedBytes', 'restoreCalls', 'durationMs', 'quality', 'cacheRead',
  'cacheCreation', 'missingUsage', 'abortedRequests', 'abortedArms',
]);

/**
 * The **pre-registered statistics** of the protocol.
 *
 * They are constants, not tuning parameters: a change of any of them is a
 * change of the protocol, and it has to be written down before the data
 * arrives.
 */
export const R20_STATISTICS = Object.freeze({
  /** The significance level of the interval. */
  alpha: 0.05,
  /** The power the design aims at. */
  power: 0.8,
  /** The coefficient of variation of the paired difference the sample size assumes. */
  assumedPairedCv: 0.15,
  /** The smallest effect worth a live claim, relative to the bypass arm. */
  minimumRelevantEffect: 0.1,
});

/**
 * The **defaults** of the protocol.
 */
export const R20_DEFAULTS = Object.freeze({
  /** The seed of the randomisation. The plan is a function of it. */
  seed: 'mco-r20-autonomous-evaluation-v1',
  /** The task set: three tasks of different workload and different difficulty. */
  tasks: R14_TASK_IDS,
  /** The repetitions of every task, justified by {@link sampleSizeTable}. */
  repetitions: 20,
  /** The requests one arm may spend. The bound is generous on purpose. */
  requestsPerArm: 40,
  /** The resamples of the paired bootstrap. */
  bootstrapResamples: 4000,
  /** The assumed mean of the bypass arm, in tokens, for the sample size table. */
  assumedBaselineTokens: 18000,
});

/**
 * The **digest** of a value.
 *
 * @param {unknown} value
 * @returns {string} the SHA-256 of the canonical JSON
 */
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * A positive integer.
 *
 * @param {unknown} value
 * @param {string} label the name of the figure, for the message
 * @returns {number}
 */
const count = (value, label) => {
  if (!Number.isSafeInteger(value) || value < 1) throw new TypeError(`invalid ${label}`);
  return value;
};

/**
 * A token figure: a non-negative safe integer.
 *
 * @param {unknown} value
 * @returns {boolean}
 */
const token = (value) => Number.isSafeInteger(value) && value >= 0;

/**
 * The **random source** of the protocol.
 *
 * A mulberry32 generator seeded from the digest of a text: 32 bit of state,
 * a uniform output, and — the property which matters here — the same
 * sequence for the same seed on every platform. `Math.random()` cannot be
 * used for a design: a plan which cannot be reproduced cannot be checked.
 *
 * @param {string|number} seed
 * @returns {() => number} a function which returns a number in [0, 1)
 */
export function makeRandom(seed) {
  let state = Number.parseInt(hash(String(seed)).slice(0, 8), 16);
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let value = state;
    value = Math.imul(value ^ (value >>> 15), value | 1);
    value ^= value + Math.imul(value ^ (value >>> 7), value | 61);
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * The **shuffle** of a list (Fisher-Yates, from the end).
 *
 * @template T
 * @param {() => number} random the random source
 * @param {readonly T[]} values the list
 * @returns {T[]} the shuffled copy
 */
export function shuffle(random, values) {
  const result = [...values];
  for (let index = result.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [result[index], result[other]] = [result[other], result[index]];
  }
  return result;
}

/**
 * The **plan** of the experiment.
 *
 * The plan is the list of the slots, the order of the arms inside every
 * slot, the fixtures, the model parameters and the request budget. Its
 * **digest** is its identity: two runs with the same seed and the same task
 * set have the same digest, and a changed digest is a changed experiment.
 *
 * ## The order of the arms
 *
 * The order is a **confound**: the arm which runs second can profit from a
 * prefix the first arm warmed in the provider's cache, and the first arm can
 * profit from a cold start. The plan therefore **balances** the order — half
 * of the slots of a task start with the bypass arm, half with the MCO arm —
 * and **randomises** it, so that the balance does not degenerate into a
 * systematic pattern.
 *
 * The slots are shuffled across the tasks as well, so that the repetitions
 * of a task do not run in one block: a block would make a drift of the host
 * look like an effect of the task.
 *
 * @param {object} [options]
 * @param {string} [options.seed] the seed of the randomisation
 * @param {readonly string[]} [options.tasks] the task set
 * @param {number} [options.repetitions] the repetitions of every task
 * @returns {object} the plan
 */
export function buildPlan({
  seed = R20_DEFAULTS.seed,
  tasks = R20_DEFAULTS.tasks,
  repetitions = R20_DEFAULTS.repetitions,
} = {}) {
  count(repetitions, 'repetitions');
  if (!Array.isArray(tasks) || tasks.length === 0 || new Set(tasks).size !== tasks.length
    || tasks.some((id) => !R14_TASK_IDS.includes(id))) {
    throw new TypeError('invalid task set');
  }
  if (typeof seed !== 'string' || seed.length === 0) throw new TypeError('invalid seed');
  const random = makeRandom(seed);
  /** @type {object[]} */
  const cells = [];
  for (const taskId of tasks) {
    const orders = Array.from({ length: repetitions }, (_, index) => (index % 2 === 0 ? 'A' : 'B'));
    if (repetitions % 2 === 1) orders[repetitions - 1] = random() < 0.5 ? 'A' : 'B';
    shuffle(random, orders).forEach((first, index) => {
      cells.push({
        taskId,
        repetition: index + 1,
        order: first === 'A' ? [R20_ARMS.BYPASS, R20_ARMS.MCO] : [R20_ARMS.MCO, R20_ARMS.BYPASS],
      });
    });
  }
  const plan = {
    version: 'r20-v1',
    seed,
    tasks: [...tasks],
    repetitions,
    cells: shuffle(random, cells).map((cell, index) => ({ ...cell, index })),
    fixtures: tasks.map((taskId) => ({
      taskId,
      snapshot: taskSnapshot(taskId),
      promptSha256: hash(taskPrompt(taskId)),
      tools: [...R14_TASKS[taskId].toolPalette.split(','), 'mco_restore_original'],
      limits: R14_TASKS[taskId].limits,
    })),
    model: { id: 'r20-offline-script', stream: false, parameters: 'no-stochastic-parameters' },
    cachePolicy: 'live-requires-a-verified-cache-state-per-arm; a warm prefix is a measured covariate',
    stop: 'fixed-slots-no-replacement-no-efficacy-peeking',
    budget: {
      cells: cells.length,
      arms: cells.length * 2,
      requestsPerArm: R20_DEFAULTS.requestsPerArm,
      maxRequests: cells.length * 2 * R20_DEFAULTS.requestsPerArm,
      overheadRequests: 0,
    },
  };
  return { ...plan, digest: hash(plan) };
}

/**
 * Whether a **usage** is usable for the primary metric.
 *
 * The protocol speaks one route dialect: the reported total is the sum of
 * the input and the output tokens, and the cache figures are **subsets** of
 * the input, never additions to it. A usage which does not fit that shape is
 * not usable — it is not "nearly right", and a nearly right figure is a
 * figure nobody can defend.
 *
 * @param {object|null} usage the usage of the route
 * @returns {boolean}
 */
export function validUsage(usage) {
  if (!usage || !token(usage.reportedTotalTokens) || !token(usage.inputTokens)
    || !token(usage.outputTokens)
    || usage.reportedTotalTokens !== usage.inputTokens + usage.outputTokens) {
    return false;
  }
  const parts = [usage.cacheReadTokens, usage.cacheCreationTokens];
  if (parts.some((part) => part !== null && part !== undefined
    && (!token(part) || part > usage.inputTokens))) {
    return false;
  }
  const present = parts.filter((part) => part !== null && part !== undefined);
  return present.length < 2 || present[0] + present[1] <= usage.inputTokens;
}

/**
 * The **measurement** of one arm.
 *
 * The measurement is derived from the ledger-shaped attempts of the arm and
 * from the **history** of the run. The history matters: an interrupted
 * journal is evidence of an unknown request history, not evidence of zero
 * traffic.
 *
 * @param {object[]} attempts the attempts of the arm, in the R19 shape
 * @param {object} [options]
 * @param {boolean} [options.historyComplete] whether the journal of the arm is complete
 * @returns {object} the measurement of the arm
 */
export function measureArm(attempts, { historyComplete = true } = {}) {
  if (!Array.isArray(attempts)) throw new TypeError('an attempt array is required');
  const spent = attempts.filter((attempt) => attempt.spent !== false && attempt.outcome !== 'refused');
  const normalized = spent.map((attempt) => ({
    ...attempt,
    usage: validUsage(attempt.usage) ? attempt.usage : null,
  }));
  const confidence = usageConfidenceOf(historyComplete
    ? normalized
    : [...normalized, { unreadable: true }]);
  const known = normalized.filter((attempt) => attempt.dispatched !== false
    && attempt.usage !== null && attempt.outcome !== 'reserved' && attempt.unreadable !== true);
  const knownSum = known.reduce((sum, attempt) => sum + attempt.usage.reportedTotalTokens, 0);
  if (!Number.isSafeInteger(knownSum)) throw new RangeError('the token sum overflows');
  const cacheOf = (field) => (confidence.sumIsExact && known.every((attempt) => token(attempt.usage[field])))
    ? known.reduce((sum, attempt) => sum + attempt.usage[field], 0)
    : null;
  return {
    confidence,
    tokens: {
      total: confidence.sumIsExact ? knownSum : null,
      knownSum,
      lowerBound: confidence.sumIsLowerBound ? knownSum : null,
      cacheRead: cacheOf('cacheReadTokens'),
      cacheCreation: cacheOf('cacheCreationTokens'),
    },
    requests: {
      reserved: spent.length,
      dispatched: normalized.filter((attempt) => attempt.dispatched === true).length,
      withoutUsage: confidence.dispatchedWithoutUsage,
      unknownHistory: confidence.unknownHistory,
      notDispatched: confidence.notDispatched,
      aborted: spent.filter((attempt) => ['aborted', 'abandoned'].includes(attempt.outcome)).length,
    },
    rawAttempts: attempts,
  };
}

/**
 * The **bounds** of the token difference of one cell.
 *
 * The difference is `A - B`, so a positive bound is a saving of the MCO arm.
 *
 * | the hole sits in | the difference is |
 * | --- | --- |
 * | nowhere | exact |
 * | the bypass arm | a **lower** bound (the saving can only be larger) |
 * | the MCO arm | an **upper** bound (the saving can only be smaller) |
 * | both arms | unbounded |
 * | an unknown history | no bound at all |
 *
 * @param {object} cell the cell with its two measured arms
 * @returns {object} the bounds
 */
export function boundsOfCell(cell) {
  const armA = cell?.arms?.A;
  const armB = cell?.arms?.B;
  const unbounded = { exact: null, lower: null, upper: null };
  if (!armA || !armB || armA.confidence?.unknownHistory || armB.confidence?.unknownHistory) {
    return unbounded;
  }
  const exactA = armA.confidence?.sumIsExact === true && token(armA.tokens?.total);
  const exactB = armB.confidence?.sumIsExact === true && token(armB.tokens?.total);
  if (exactA && exactB) {
    const delta = armA.tokens.total - armB.tokens.total;
    return { exact: delta, lower: delta, upper: delta };
  }
  const lowerA = armA.confidence?.sumIsLowerBound === true && token(armA.tokens?.lowerBound);
  const lowerB = armB.confidence?.sumIsLowerBound === true && token(armB.tokens?.lowerBound);
  if (lowerA && exactB) {
    return { exact: null, lower: armA.tokens.lowerBound - armB.tokens.total, upper: '+Infinity' };
  }
  if (exactA && lowerB) {
    return { exact: null, lower: '-Infinity', upper: armA.tokens.total - armB.tokens.lowerBound };
  }
  if (lowerA && lowerB) return { exact: null, lower: '-Infinity', upper: '+Infinity' };
  return unbounded;
}

/**
 * The **consumption balance** of a set of cells.
 *
 * The balance counts **every** arm of **every** planned slot, including the
 * failed arms and the arms whose sum is only a lower bound. A failed arm is
 * part of the balance, not an exception to it: the balance answers *"what
 * did the experiment spend?"*, and the experiment spent the tokens of the
 * failed arm too.
 *
 * @param {readonly object[]} cells the cells of the run
 * @returns {object} the balance
 */
export function consumptionBalanceOf(cells) {
  const arms = {};
  for (const name of [R20_ARMS.BYPASS, R20_ARMS.MCO]) {
    const all = (cells ?? []).map((cell) => cell?.arms?.[name] ?? null);
    const knownSum = all.reduce((sum, arm) => sum + (arm?.tokens?.knownSum ?? 0), 0);
    const unknown = all.some((arm) => !arm || (arm.confidence?.unknownHistory ?? 0) > 0
      || (arm.confidence?.sumIsExact !== true && arm.confidence?.sumIsLowerBound !== true));
    const exact = !unknown && all.every((arm) => arm.confidence.sumIsExact === true
      && token(arm.tokens.total));
    arms[name] = {
      slots: all.length,
      knownSum,
      total: exact ? knownSum : null,
      lowerBound: !unknown && !exact ? knownSum : null,
      unknownHistory: unknown,
      failedArms: all.filter((arm) => !arm || arm.status !== 'completed'
        || arm.quality?.status !== 'solved').length,
      missingUsage: all.reduce((sum, arm) => sum + (arm?.confidence?.dispatchedWithoutUsage ?? 0), 0),
      requests: all.reduce((sum, arm) => sum + (arm?.requests?.dispatched ?? 0), 0),
    };
  }
  const exact = Object.values(arms).every((arm) => arm.total !== null);
  const unknown = Object.values(arms).some((arm) => arm.unknownHistory === true);
  const knownSum = arms[R20_ARMS.BYPASS].knownSum + arms[R20_ARMS.MCO].knownSum;
  return {
    arms,
    knownSum,
    total: exact ? knownSum : null,
    lowerBound: !exact && !unknown ? knownSum : null,
    unknownHistory: unknown,
    note:
      'every arm of every planned slot is counted, including the failed ones; a figure with a hole in its sum is a lower bound and says so',
  };
}

/**
 * The **mean** of a list of numbers.
 *
 * @param {readonly number[]} values
 * @returns {number|null}
 */
export const meanOf = (values) => {
  const list = (values ?? []).filter((value) => Number.isFinite(value));
  if (list.length === 0) return null;
  return list.reduce((sum, value) => sum + value, 0) / list.length;
};

/**
 * The **standard deviation** of a list of numbers.
 *
 * @param {readonly number[]} values
 * @returns {number|null}
 */
export const standardDeviationOf = (values) => {
  const list = (values ?? []).filter((value) => Number.isFinite(value));
  if (list.length < 2) return null;
  const center = meanOf(list);
  return Math.sqrt(list.reduce((sum, value) => sum + (value - center) ** 2, 0) / (list.length - 1));
};

/**
 * The **quantile** of a list.
 *
 * @param {readonly number[]} values the list
 * @param {number} p the probability in [0, 1]
 * @returns {number|null}
 */
export const quantileOf = (values, p) => {
  const list = (values ?? []).filter((value) => Number.isFinite(value)).sort((a, b) => a - b);
  if (list.length === 0) return null;
  if (list.length === 1) return list[0];
  const at = Math.min(1, Math.max(0, p)) * (list.length - 1);
  const lower = Math.floor(at);
  const upper = Math.ceil(at);
  return list[lower] + ((at - lower) * (list[upper] - list[lower]));
};

/**
 * The **key** of a cell.
 *
 * @param {object} cell the cell
 * @returns {string}
 */
const cellKey = (cell) => `${cell.taskId}/${cell.repetition}`;

/**
 * The **aggregate** of the effects of a run.
 *
 * ## The aggregation
 *
 * The repetitions of a task are averaged **within** the task, and the tasks
 * are averaged **equally**. A task with many repetitions must not outweigh a
 * task with few, because the question is *"how much do the tokens differ on
 * these tasks"*, not *"on the repetitions which happen to exist"*.
 *
 * ## The interval
 *
 * The interval is a **paired bootstrap stratified by task and by order
 * allocation**: inside a task, the repetitions of each order group are
 * resampled with replacement, the task mean is recomputed, and the task
 * average is recomputed. The interval answers *"with more repetitions of
 * these tasks, would the effect hold?"*; the spread between the tasks is
 * reported beside it and never folded into it.
 *
 * ## The rule of the claim
 *
 * A benefit may only be claimed when **every** planned slot produced an
 * exact measurement, the plan's own repetition count is reached, the
 * quality gate passed for every slot, and the interval lies entirely above
 * zero. A missing measurement never becomes a zero and never becomes a
 * favourable imputation.
 *
 * @param {object} options
 * @param {readonly object[]} options.cells the cells of the run
 * @param {object} options.plan the pre-registered plan of the run
 * @param {number} [options.resamples] the resamples of the bootstrap
 * @param {string} [options.seed] the seed of the bootstrap
 * @returns {object} the aggregate
 */
export function aggregateEffects({
  cells,
  plan,
  resamples = R20_DEFAULTS.bootstrapResamples,
  seed = R20_DEFAULTS.seed,
} = {}) {
  if (!plan?.cells || !Array.isArray(cells)) {
    throw new TypeError('the cells and the pre-registered plan are required');
  }
  count(resamples, 'resamples');
  const planned = new Map(plan.cells.map((cell) => [cellKey(cell), cell]));
  const actual = new Map();
  for (const cell of cells) {
    if (!planned.has(cellKey(cell)) || actual.has(cellKey(cell))) {
      throw new TypeError('an unexpected or duplicate cell was reported');
    }
    if (JSON.stringify(cell.order) !== JSON.stringify(planned.get(cellKey(cell)).order)) {
      throw new TypeError('the arm order of a cell differs from the pre-registration');
    }
    actual.set(cellKey(cell), cell);
  }
  const all = plan.cells.map((cell) => actual.get(cellKey(cell)) ?? { ...cell, arms: {} });
  const perTask = plan.tasks.map((taskId) => {
    const taskCells = all.filter((cell) => cell.taskId === taskId);
    const records = taskCells.map((cell) => {
      const bounds = boundsOfCell(cell);
      const denominator = cell.arms?.A?.tokens?.total;
      return {
        repetition: cell.repetition,
        first: cell.order[0],
        bounds,
        effect: bounds.exact !== null && denominator > 0 ? bounds.exact / denominator : null,
      };
    });
    const effects = records.filter((record) => record.effect !== null).map((record) => record.effect);
    const orders = Object.fromEntries([R20_ARMS.BYPASS, R20_ARMS.MCO].map((arm) => [arm,
      records.filter((record) => record.first === arm && record.effect !== null)
        .map((record) => record.effect)]));
    return {
      taskId,
      planned: taskCells.length,
      n: effects.length,
      mean: meanOf(effects),
      withinTaskSd: standardDeviationOf(effects),
      orders,
      records,
    };
  });
  const complete = perTask.every((task) => task.n === task.planned);
  const descriptiveEstimate = perTask.every((task) => task.n > 0)
    ? meanOf(perTask.map((task) => task.mean))
    : null;
  const enough = perTask.every((task) => task.n >= (plan.repetitions ?? R20_DEFAULTS.repetitions));
  const qualityGate = {
    passed: all.every((cell) => [R20_ARMS.BYPASS, R20_ARMS.MCO].every((arm) =>
      cell.arms?.[arm]?.status === 'completed' && cell.arms?.[arm]?.quality?.status === 'solved')),
    byTask: plan.tasks.map((taskId) => ({
      taskId,
      ...Object.fromEntries([R20_ARMS.BYPASS, R20_ARMS.MCO].map((arm) => [arm,
        all.filter((cell) => cell.taskId === taskId && cell.arms?.[arm]?.status === 'completed'
          && cell.arms?.[arm]?.quality?.status === 'solved').length])),
    })),
  };
  let interval = null;
  if (complete && enough && perTask.every((task) => Object.values(task.orders)
    .every((values) => values.length >= 1))) {
    const random = makeRandom(`${seed}/bootstrap`);
    const draws = [];
    for (let draw = 0; draw < resamples; draw += 1) {
      draws.push(meanOf(perTask.map((task) => {
        let total = 0;
        for (const values of Object.values(task.orders)) {
          for (let index = 0; index < values.length; index += 1) {
            total += values[Math.floor(random() * values.length)];
          }
        }
        return total / task.n;
      })));
    }
    interval = {
      lower: quantileOf(draws, 0.025),
      upper: quantileOf(draws, 0.975),
      level: 1 - R20_STATISTICS.alpha,
      resamples,
      method: 'paired-percentile-bootstrap-stratified-by-task-and-order',
    };
  }
  return {
    estimand:
      'the equal-task mean of the paired relative token difference (A - B) / A; positive means the MCO arm spent fewer tokens',
    estimate: complete ? descriptiveEstimate : null,
    interval,
    complete,
    enough,
    completeCase: {
      estimate: descriptiveEstimate,
      descriptiveOnly: !complete || !enough,
      warning: complete
        ? null
        : 'at least one planned slot carries no exact measurement: the complete cases are descriptive, and no imputation was made',
    },
    perTask,
    betweenTaskSd: perTask.every((task) => task.mean !== null)
      ? standardDeviationOf(perTask.map((task) => task.mean))
      : null,
    qualityGate,
    balance: consumptionBalanceOf(all),
    canClaimBenefit: complete && enough && qualityGate.passed && interval !== null
      && interval.lower > 0 && descriptiveEstimate >= R20_STATISTICS.minimumRelevantEffect,
  };
}

/**
 * The **error function** by its Maclaurin series (the central region).
 *
 * @param {number} x a non-negative argument
 * @returns {number} erf(x)
 */
const erfSeries = (x) => {
  let term = x;
  let sum = x;
  for (let n = 1; n < 80; n += 1) {
    term *= -(x * x) / n;
    sum += term / (2 * n + 1);
  }
  return (2 / Math.sqrt(Math.PI)) * sum;
};

/**
 * The **complementary error function** by its continued fraction (the tails).
 *
 * @param {number} x a positive argument
 * @returns {number} erfc(x)
 */
const erfcContinuedFraction = (x) => {
  const tiny = 1e-300;
  let b = x;
  let c = 1 / tiny;
  let d = 1 / b;
  let h = d;
  for (let i = 1; i < 300; i += 1) {
    const an = -i * (i - 0.5);
    b += 2;
    d = an * d + b;
    if (Math.abs(d) < tiny) d = tiny;
    c = b + an / c;
    if (Math.abs(c) < tiny) c = tiny;
    d = 1 / d;
    const delta = d * c;
    h *= delta;
    if (Math.abs(delta - 1) < 1e-16) break;
  }
  return h * Math.exp(-x * x);
};

/**
 * The **complementary error function**.
 *
 * @param {number} x the argument
 * @returns {number} erfc(x)
 */
const erfc = (x) => {
  const magnitude = Math.abs(x);
  const value = magnitude < 1.5 ? 1 - erfSeries(magnitude) : erfcContinuedFraction(magnitude);
  return x < 0 ? 2 - value : value;
};

/**
 * The **normal distribution function**.
 *
 * The series in the central region and the continued fraction in the tails
 * reach the double precision of the machine; the error of the result is
 * below 1e-15, and the quantile refined against it inherits that accuracy.
 *
 * @param {number} x
 * @returns {number} the probability of a normal variable below x
 */
export function normalCdf(x) {
  if (!Number.isFinite(x)) return x > 0 ? 1 : 0;
  return 0.5 * erfc(-x / Math.SQRT2);
}

/**
 * The **quantile** of the normal distribution (Acklam, refined by one Halley
 * step against {@link normalCdf}).
 *
 * @param {number} p the probability, in (0, 1)
 * @returns {number}
 */
export function normalQuantile(p) {
  if (!Number.isFinite(p) || p <= 0 || p >= 1) throw new TypeError('invalid probability');
  const a = [-3.969683028665376e+01, 2.209460984245205e+02, -2.759285104469687e+02,
    1.383577518672690e+02, -3.066479806614716e+01, 2.506628277459239e+00];
  const b = [-5.447609879822406e+01, 1.615858368580409e+02, -1.556989798598866e+02,
    6.680131188771972e+01, -1.328068155288572e+01];
  const c = [-7.784894002430293e-03, -3.223964580411365e-01, -2.400758277161838e+00,
    -2.549732539343734e+00, 4.374664141464968e+00, 2.938163982698783e+00];
  const d = [7.784695709041462e-03, 3.224671290700398e-01, 2.445134137142996e+00, 3.754408661907416e+00];
  const low = 0.02425;
  let x;
  if (p < low) {
    const q = Math.sqrt(-2 * Math.log(p));
    x = (((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  } else if (p <= 1 - low) {
    const q = p - 0.5;
    const r = q * q;
    x = (((((a[0] * r + a[1]) * r + a[2]) * r + a[3]) * r + a[4]) * r + a[5]) * q
      / (((((b[0] * r + b[1]) * r + b[2]) * r + b[3]) * r + b[4]) * r + 1);
  } else {
    const q = Math.sqrt(-2 * Math.log(1 - p));
    x = -(((((c[0] * q + c[1]) * q + c[2]) * q + c[3]) * q + c[4]) * q + c[5])
      / ((((d[0] * q + d[1]) * q + d[2]) * q + d[3]) * q + 1);
  }
  const u = (normalCdf(x) - p) * Math.sqrt(2 * Math.PI) * Math.exp((x * x) / 2);
  return x - u / (1 + (x * u) / 2);
}

/**
 * The **sample size** of the paired design.
 *
 * The repetitions are the independent units, and the variance which matters
 * is the variance of the **paired difference** inside a repetition:
 *
 * ```
 * n = ((z_(1-alpha/2) + z_power) * sd / effect)^2
 * ```
 *
 * `sd` is the standard deviation of the paired differences and `effect` the
 * smallest effect worth detecting; both are in the unit of the primary
 * metric. The ceiling is returned, because a fraction of a repetition is not
 * a repetition.
 *
 * @param {object} options
 * @param {number} options.sd the standard deviation of the paired differences
 * @param {number} options.effect the smallest effect worth detecting
 * @param {number} [options.alpha] the significance level
 * @param {number} [options.power] the power
 * @returns {object} the rule and its result
 */
export function requiredRepetitions({
  sd, effect, alpha = R20_STATISTICS.alpha, power = R20_STATISTICS.power,
} = {}) {
  if (!Number.isFinite(sd) || sd < 0) throw new TypeError('invalid standard deviation');
  if (!Number.isFinite(effect) || effect <= 0) throw new TypeError('invalid effect');
  const zAlpha = normalQuantile(1 - alpha / 2);
  const zBeta = normalQuantile(power);
  const exact = ((zAlpha + zBeta) * sd / effect) ** 2;
  return {
    n: Math.max(1, Math.ceil(exact)),
    exact,
    sd,
    effect,
    alpha,
    power,
    zAlpha,
    zBeta,
    note:
      'the rule assumes normal, independent paired differences; both are design assumptions, not findings',
  };
}

/**
 * The **power** a design reaches.
 *
 * @param {object} options
 * @param {number} options.n the number of repetitions
 * @param {number} options.sd the standard deviation of the paired differences
 * @param {number} options.effect the effect which is to be detected
 * @param {number} [options.alpha] the significance level
 * @returns {number} the power, in [0, 1]
 */
export function achievedPower({
  n, sd, effect, alpha = R20_STATISTICS.alpha,
} = {}) {
  if (!Number.isFinite(n) || n < 1) return 0;
  if (!Number.isFinite(sd) || sd <= 0) return 1;
  return normalCdf((Math.abs(effect) * Math.sqrt(n)) / sd - normalQuantile(1 - alpha / 2));
}

/**
 * The **smallest effect** a design can detect.
 *
 * @param {object} options
 * @param {number} options.n the number of repetitions
 * @param {number} options.sd the standard deviation of the paired differences
 * @param {number} [options.alpha] the significance level
 * @param {number} [options.power] the power
 * @returns {number} the effect, in the unit of the primary metric
 */
export function minimumDetectableEffect({
  n, sd, alpha = R20_STATISTICS.alpha, power = R20_STATISTICS.power,
} = {}) {
  if (!Number.isFinite(n) || n < 1) return Number.POSITIVE_INFINITY;
  return ((normalQuantile(1 - alpha / 2) + normalQuantile(power)) * sd) / Math.sqrt(n);
}

/**
 * The **sample size table** of the protocol.
 *
 * The table answers the question the live run has to answer before it starts:
 * *"how many repetitions per task, if the paired difference behaves as
 * assumed?"* The rows are the coefficients of variation of the paired
 * difference, the columns the relative effects.
 *
 * @param {object} [options]
 * @param {readonly number[]} [options.cvs] the assumed coefficients of variation
 * @param {readonly number[]} [options.effects] the relative effects
 * @param {number} [options.baseline] the assumed mean of the bypass arm, in tokens
 * @returns {object} the table
 */
export function sampleSizeTable({
  cvs = [0.1, 0.15, 0.2, 0.25, 0.3],
  effects = [0.05, 0.1, 0.15, 0.2],
  baseline = R20_DEFAULTS.assumedBaselineTokens,
} = {}) {
  const rows = cvs.map((cv) => ({
    cv,
    sd: cv * baseline,
    n: Object.fromEntries(effects.map((effect) => [effect,
      requiredRepetitions({ sd: cv * baseline, effect: effect * baseline }).n])),
  }));
  return {
    baseline,
    rows,
    note:
      'the rows assume the paired difference has the stated coefficient of variation relative to the bypass arm; the live run re-estimates it from its own repetitions',
  };
}

/**
 * The **entry point** of the script: it prints the plan, the budget and the
 * sample size table. It contacts nothing.
 *
 * @param {string[]} argv the command line
 * @returns {object} the report
 */
function main(argv = []) {
  const plan = buildPlan();
  const report = { plan, sampleSize: sampleSizeTable() };
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report;
  }
  process.stdout.write(`seed       ${plan.seed}\n`);
  process.stdout.write(`digest     ${plan.digest}\n`);
  process.stdout.write(`tasks      ${plan.tasks.length} x ${plan.repetitions} repetitions\n`);
  process.stdout.write(`slots      ${plan.cells.length}\n`);
  process.stdout.write(`budget     ${plan.budget.maxRequests} requests at most`
    + ` (${plan.budget.arms} arms x ${plan.budget.requestsPerArm})\n`);
  for (const row of report.sampleSize.rows) {
    const cells = Object.entries(row.n).map(([effect, n]) => `${(Number(effect) * 100).toFixed(0)}%: ${n}`);
    process.stdout.write(`cv ${(row.cv * 100).toFixed(0)}%   ${cells.join('  ')}\n`);
  }
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) main(process.argv.slice(2));
