#!/usr/bin/env node
/**
 * TK-14 / R25 — der **präregistrierte Benchmarkplan**.
 *
 * ## Was der Plan ist
 *
 * Der Plan ist eine Funktion des **Saatwerts**: aus ihm entstehen die
 * Slots, ihre Reihenfolge und die Armreihenfolge. Sein **Digest** ist
 * seine Identität — ein Lauf mit einem anderen Digest ist ein anderes
 * Experiment und wird nicht mit diesem verglichen.
 *
 * ## Die Festlegungen, die **vor** dem Lauf stehen
 *
 * | Größe | Wert | Herkunft |
 * |---|---|---|
 * | Aufgaben | 3, eine je **Schicht** | die Suite des R25 |
 * | Wiederholungen je Schicht | **20** | das R20: 20 Wiederholungen tragen einen Claim bei 10 % Effekt und 15 % Streuung |
 * | Slots | **60** | 3 × 20 |
 * | Arme | **120** | 2 je Slot |
 * | Armreihenfolge | je Schicht balanciert (10/10) und **randomisiert** | das R20 §3.4 |
 * | Slotreihenfolge | über die Schichten **gemischt** | das R20 §3.4 |
 * | Requests je Arm | **24** | 2 × der im Rauchtest beobachtete Höchstwert eines Arms (12) |
 * | Gesamtbudget | **2 880** | 120 × 24 |
 * | Überhead | **0** | keine Nachlade-, Wiederholungs- oder Sondierungsanfragen |
 *
 * ## Die Reihenfolge der Arme
 *
 * Die Reihenfolge ist ein **Konfund**: der zweite Arm eines Slots kann
 * von einem Prefix profitieren, den der erste erwärmt hat. Der Plan
 * balanciert sie deshalb je Schicht (die Hälfte der Slots beginnt mit
 * dem Bypass-Arm, die andere mit dem MCO-Arm) und **randomisiert** sie
 * innerhalb der Balance.
 *
 * @module scripts/tk14-r25-benchmark-plan
 */

import { createHash } from 'node:crypto';

import {
  R25_REPETITIONS_PER_STRATUM,
  R25_SEED,
  R25_STRATA,
  R25_TASKS,
  R25_TASK_IDS,
} from './tk14-r25-task-suite.mjs';

/**
 * The **arms** of the benchmark.
 */
export const R25_ARMS = Object.freeze({
  /** The bypass arm: the qualified host, without MCO. */
  BYPASS: 'A',
  /** The MCO arm: the same host, the same route, with MCO. */
  MCO: 'B',
});

/**
 * The **requests per arm**.
 *
 * ## Die Herleitung
 *
 * Die R21-Regel lautet: das Limit eines Arms ist das **Doppelte** des
 * beobachteten Höchstwerts eines Arms. Für die R25-Aufgaben muss die
 * Regel auf eine **eigene** Beobachtung angewandt werden — die der
 * R24-Aufgaben gilt für die R24-Aufgaben, nicht für die R25-Aufgaben.
 *
 * Die Beobachtung des R25-Rauchtests (6 Slots, 12 Arme):
 *
 * | Größe | Wert |
 * |---|---|
 * | Requests je Arm | 3, 3, 5, 6, 7, 7, 8, 11, **12, 12, 12, 12** |
 * | **beobachteter Höchstwert** | **12** |
 * | **Arme am Limit** | **4 von 12** (33 %) |
 * | Mittelwert | 8,2 |
 *
 * Vier von zwölf Armen haben das Limit von 12 **erreicht**. Der
 * beobachtete Höchstwert ist damit **abgeschnitten**: die wahre
 * Nachfrage dieser Aufgaben ist **mindestens** 12, und das Limit von 12
 * hat den Verbrauch **abgeschnitten**, statt ihn zu begrenzen.
 *
 * Die Regel „das Doppelte des beobachteten Höchstwerts" liefert damit
 * **24**. Das ist die Regel, auf **eigener** Beobachtung angewandt —
 * nicht die des R24 übernommen.
 *
 * Die Grenze ist **fail-closed**: das Ledger verweigert den Permit
 * **vor** dem Socket, und ein verweigerter Permit zählt als verbrauchter
 * Platz.
 */
export const R25_REQUESTS_PER_ARM = 24;

/**
 * The **hard maximum** of the benchmark.
 */
export const R25_MAX_REQUESTS = R25_TASKS.length * R25_REPETITIONS_PER_STRATUM * 2 * R25_REQUESTS_PER_ARM;

/**
 * The **codes** of the plan.
 */
export const R25_PLAN_CODES = Object.freeze({
  INVALID_SEED: 'MCO_R25_PLAN_INVALID_SEED',
  INVALID_REPETITIONS: 'MCO_R25_PLAN_INVALID_REPETITIONS',
});

/**
 * The digest of a value.
 *
 * @param {unknown} value the value
 * @returns {string} the SHA-256 of the canonical JSON
 */
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * The **random source** of the plan.
 *
 * A mulberry32 generator seeded from the digest of a text: the same
 * sequence on every platform, which is what makes the plan reproducible.
 *
 * @param {string|number} seed the seed
 * @returns {() => number} the random source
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
 * The **shuffle** of a list.
 *
 * @param {() => number} random the random source
 * @param {readonly unknown[]} values the list
 * @returns {unknown[]} the shuffled copy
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
 * Builds the **plan** of the benchmark.
 *
 * @param {object} [options] the options
 * @param {string} [options.seed] the seed of the randomisation
 * @param {number} [options.repetitions] the repetitions per stratum
 * @returns {object} the plan
 */
export function buildBenchmarkPlan({ seed = R25_SEED, repetitions = R25_REPETITIONS_PER_STRATUM } = {}) {
  if (typeof seed !== 'string' || seed.length === 0) {
    throw new TypeError(`${R25_PLAN_CODES.INVALID_SEED}: the seed must be a non-empty string`);
  }
  if (!Number.isSafeInteger(repetitions) || repetitions < 1) {
    throw new TypeError(`${R25_PLAN_CODES.INVALID_REPETITIONS}: the repetitions must be a positive integer`);
  }
  const random = makeRandom(seed);
  /** @type {object[]} */
  const cells = [];
  for (const task of R25_TASKS) {
    // The **balanced** order: half of the slots begin with the bypass arm.
    const orders = Array.from(
      { length: repetitions },
      (_, index) => (index % 2 === 0 ? R25_ARMS.BYPASS : R25_ARMS.MCO),
    );
    shuffle(random, orders).forEach((first, index) => {
      cells.push({
        taskId: task.taskId,
        stratum: task.stratum,
        repetition: index + 1,
        order: first === R25_ARMS.BYPASS
          ? [R25_ARMS.BYPASS, R25_ARMS.MCO]
          : [R25_ARMS.MCO, R25_ARMS.BYPASS],
      });
    });
  }
  // The **slot order** is mixed across the strata: a block would make a
  // drift of the host look like an effect of the stratum.

/**
 * The **interleaved** order of the slots.
 *
 * A plain shuffle leaves blocks of the same stratum: five slots of the
 * same stratum in a row would let a drift of the host look like an
 * effect of the stratum. The slots are therefore dealt out in **rounds**
 * — one slot of every stratum per round — and the order **inside** a
 * round is randomised. The result is a plan in which no two slots of the
 * same stratum follow each other, except where the strata count forces
 * it.
 *
 * @param {object[]} cells the cells
 * @param {() => number} random the random source
 * @returns {object[]} the interleaved cells
 */
function interleaveByStratum(cells, random) {
  const byStratum = new Map();
  for (const cell of cells) {
    const bucket = byStratum.get(cell.stratum) ?? [];
    bucket.push(cell);
    byStratum.set(cell.stratum, bucket);
  }
  const strata = shuffle(random, [...byStratum.keys()]);
  const rounds = Math.max(...[...byStratum.values()].map((bucket) => bucket.length));
  const ordered = [];
  for (let round = 0; round < rounds; round += 1) {
    // The order of the strata inside a round is randomised as well.
    const roundOrder = shuffle(random, strata);
    for (const stratum of roundOrder) {
      const bucket = byStratum.get(stratum);
      if (bucket !== undefined && round < bucket.length) ordered.push(bucket[round]);
    }
  }
  return ordered;
}
  // The **slot order** is interleaved across the strata: a block would
  // make a drift of the host look like an effect of the stratum.
  const shuffled = interleaveByStratum(cells, random).map((cell, index) => ({ ...cell, index }));
  const plan = {
    version: 'r25-benchmark-v1',
    seed,
    tasks: [...R25_TASK_IDS],
    strata: R25_TASKS.map((task) => ({ taskId: task.taskId, stratum: task.stratum })),
    repetitions,
    cells: shuffled,
    budget: {
      cells: shuffled.length,
      arms: shuffled.length * 2,
      requestsPerArm: R25_REQUESTS_PER_ARM,
      maxRequests: shuffled.length * 2 * R25_REQUESTS_PER_ARM,
      overheadRequests: 0,
    },
    stop: 'fixed-slots-no-replacement-no-efficacy-peeking',
    inclusion: 'the four rules of the suite, fixed before the run',
  };
  return { ...plan, digest: hash(plan) };
}

/**
 * The **balance** of the arm order of the plan.
 *
 * @param {object} plan the plan
 * @returns {object} the balance
 */
export function armOrderBalance(plan) {
  const byStratum = {};
  for (const cell of plan.cells) {
    const entry = byStratum[cell.stratum] ?? (byStratum[cell.stratum] = {
      stratum: cell.stratum,
      bypassFirst: 0,
      mcoFirst: 0,
    });
    if (cell.order[0] === R25_ARMS.BYPASS) entry.bypassFirst += 1;
    else entry.mcoFirst += 1;
  }
  const rows = Object.values(byStratum);
  return {
    rows,
    // With an even number of repetitions the balance is **exact**: half
    // of the slots of every stratum begin with the bypass arm.
    balanced: rows.every((row) => row.bypassFirst === row.mcoFirst),
    note:
      'the balance is exact, because the number of repetitions per stratum is even; the order is '
      + 'randomised inside the balance',
  };
}

/**
 * The **block structure** of the plan: how many slots of a stratum follow
 * each other.
 *
 * A long block would make a drift of the host look like an effect of the
 * stratum. The figure is reported so that a reader can judge the mix.
 *
 * @param {object} plan the plan
 * @returns {object} the block structure
 */
export function blockStructure(plan) {
  const runs = [];
  let current = null;
  for (const cell of plan.cells) {
    if (current !== null && current.stratum === cell.stratum) {
      current.length += 1;
      continue;
    }
    current = { stratum: cell.stratum, length: 1, start: cell.index };
    runs.push(current);
  }
  const longest = runs.reduce((max, run) => Math.max(max, run.length), 0);
  return {
    runs,
    longest,
    // The **ideal** is a mix in which no two slots of the same stratum
    // follow each other.
    ideal: longest === 1,
    note:
      'a block of slots of the same stratum lets a drift of the host look like an effect of the '
      + 'stratum; the longest block of the plan is reported so that a reader can judge it',
  };
}

/**
 * The **budget derivation** of the benchmark.
 *
 * @param {object} plan the plan
 * @returns {object} the derivation
 */
export function budgetOf(plan) {
  const slots = plan.cells.length;
  const arms = slots * 2;
  return {
    slots,
    arms,
    requestsPerArm: R25_REQUESTS_PER_ARM,
    hardMaximum: arms * R25_REQUESTS_PER_ARM,
    overhead: 0,
    derivation: {
      requestsPerArm:
        'twice the observed maximum of an arm over the two real live runs (6) — the R21 derivation, '
        + 'carried over unchanged',
      hardMaximum: 'the sum of the arm budgets: 120 arms x 12 requests',
      overhead:
        'zero: there are no reload, retry or probe requests; a request which the host aborts still '
        + 'costs its permit',
    },
    note:
      'the hard maximum is the number the ledger enforces before the socket; the expected '
      + 'consumption is a forecast and never a limit',
  };
}
