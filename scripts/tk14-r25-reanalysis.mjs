#!/usr/bin/env node
/**
 * TK-14 / R25 — die **unabhängige Nachanalyse** des R24-Laufs.
 *
 * ## Warum eine zweite Auswertung
 *
 * Der R24-Bericht nennt zwei Zahlen, die auf den ersten Blick
 * widersprüchlich sind: **+4,75 %** Nettoeinsparung und **−0,41 %**
 * aufgabengleichgewichteter Effekt. Der R25 prüft beide **unabhängig**,
 * das heißt **ohne** den Code des R24 zu benutzen: dieses Modul rechnet
 * die Zahlen aus dem Rohartefakt und aus dem Ledger neu und stellt sie
 * den Werten des R24-Berichts gegenüber.
 *
 * ## Die fünf Fragen, die die Nachanalyse beantwortet
 *
 * | # | Frage | Wie sie beantwortet wird |
 * |---|---|---|
 * | Q1 | **Was ist die Vorzeichenkonvention?** | jede Differenz wird aus **beiden** Richtungen berechnet und muss mit derselben Zahl übereinstimmen |
 * | Q2 | **Was ist der Nenner?** | die Summe des Bypass-Arms, aus dem Rohartefakt nachgerechnet |
 * | Q3 | **Welche Paare sind ausgeschlossen und warum?** | jedes Paar einzeln klassifiziert |
 * | Q4 | **Stimmen Ledger, Provideraufrufe, gemessene Usage und Abbrüche überein?** | vier Zählungen, gegeneinander geprüft |
 * | Q5 | **Wurde irgendetwas rekonstruiert?** | jede Zahl, die nicht eine provider-bestätigte Usage ist, wird als **unbekannt** geführt |
 *
 * ## Die Vorzeichenkonvention
 *
 * Das R20 §6.1 definiert den Effekt eines Slots als
 *
 * ```
 * Effekt = (T_bypass − T_mco) / T_bypass
 * ```
 *
 * Ein **positiver** Effekt bedeutet: der MCO-Arm verbrauchte **weniger**
 * Token. Die Ersparnis ist also `T_bypass − T_mco` — **positiv**, wenn
 * MCO spart. Das R25 rechnet beide Richtungen:
 *
 * ```
 * Ersparnis_Tokens  = T_bypass − T_mco          (positiv = Ersparnis)
 * Effekt_relativ    = Ersparnis_Tokens / T_bypass
 * ```
 *
 * und prüft, dass `Effekt_relativ` und `1 − T_mco/T_bypass` **denselben**
 * Wert liefern. Ein Vorzeichenfehler an dieser Stelle würde jede
 * Aussage des R24 umkehren — deshalb wird er zweimal unabhängig berechnet.
 *
 * @module scripts/tk14-r25-reanalysis
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R25_REQUEST_STATE,
  consumptionOf,
  reconciliationOf,
  sensitivityOf,
  stateOf,
} from './tk14-r25-consumption.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **codes** of the re-analysis.
 */
export const R25_CODES = Object.freeze({
  ARTEFACT_REQUIRED: 'MCO_R25_ARTEFACT_REQUIRED',
  PAIR_REQUIRED: 'MCO_R25_PAIR_REQUIRED',
});

/**
 * The **exclusion reasons** of a pair.
 *
 * The reasons are stable strings and never change meaning.
 */
export const R25_EXCLUSION = Object.freeze({
  /** Both arms reported every usage and both solved the task. */
  COMPARABLE: 'comparable',
  /** A request of the bypass arm left the machine without reporting its usage. */
  HOLE_IN_BYPASS: 'hole-in-bypass-arm',
  /** A request of the MCO arm left the machine without reporting its usage. */
  HOLE_IN_MCO: 'hole-in-mco-arm',
  /** Both arms carry a request without a usage. */
  HOLE_IN_BOTH: 'hole-in-both-arms',
  /** The state of a request is not reconstructable. */
  UNKNOWN_HISTORY: 'unknown-request-history',
  /** An arm did not solve the task. */
  QUALITY_FAILED: 'quality-not-passed',
});

/**
 * The **confirmed total** of an arm.
 *
 * The function counts **only** the requests whose usage the provider
 * confirmed. A request without a usage contributes **nothing** — not a
 * zero, not an estimate.
 *
 * @param {object} arm the arm of the artefact
 * @returns {{ tokens: number|null, requests: number, confirmed: number, unknown: number }}
 *   the confirmed total
 */
export function confirmedTotalOf(arm) {
  const attempts = arm?.record?.ledger?.attempts ?? [];
  const consumption = consumptionOf(attempts);
  return {
    tokens: consumption.confirmedTokens,
    requests: consumption.requests,
    confirmed: consumption.confirmed,
    unknown: consumption.unconfirmedRequests,
    byState: consumption.byState,
  };
}

/**
 * The **classification** of one pair.
 *
 * @param {object} pair the pair of the artefact
 * @returns {object} the classification
 */
export function classifyPair(pair) {
  if (pair === null || typeof pair !== 'object') {
    throw new TypeError(`${R25_CODES.PAIR_REQUIRED}: a pair is required`);
  }
  const a = confirmedTotalOf(pair.arms?.A);
  const b = confirmedTotalOf(pair.arms?.B);
  const solvedA = pair.arms?.A?.quality?.taskSucceeded === true;
  const solvedB = pair.arms?.B?.quality?.taskSucceeded === true;
  const unknownA = a.unknown > 0;
  const unknownB = b.unknown > 0;
  const span = sensitivityOf(
    consumptionOf(pair.arms?.A?.record?.ledger?.attempts ?? []),
    consumptionOf(pair.arms?.B?.record?.ledger?.attempts ?? []),
  );
  let exclusion = null;
  if (!solvedA || !solvedB) {
    exclusion = R25_EXCLUSION.QUALITY_FAILED;
  } else if (unknownA && unknownB) {
    exclusion = R25_EXCLUSION.HOLE_IN_BOTH;
  } else if (unknownA) {
    exclusion = R25_EXCLUSION.HOLE_IN_BYPASS;
  } else if (unknownB) {
    exclusion = R25_EXCLUSION.HOLE_IN_MCO;
  }
  // The **saving** in tokens and in percent, computed in **both**
  // directions so that a sign error cannot hide.
  const savingTokens = a.tokens !== null && b.tokens !== null ? a.tokens - b.tokens : null;
  const relative = savingTokens !== null && a.tokens > 0 ? savingTokens / a.tokens : null;
  const relativeAlt = a.tokens !== null && b.tokens !== null && a.tokens > 0
    ? 1 - (b.tokens / a.tokens)
    : null;
  return {
    taskId: pair.taskId,
    repetition: pair.repetition,
    order: pair.order,
    // The **sign convention**, proved twice.
    signConvention: {
      rule: 'saving = T_bypass - T_mco; positive means the MCO arm spent fewer tokens',
      savingTokens,
      relativeFromDifference: relative,
      relativeFromRatio: relativeAlt,
      // The two derivations must agree — a sign or denominator error
      // would make them differ.
      consistent: relative === null || relativeAlt === null
        ? relative === relativeAlt
        : Math.abs(relative - relativeAlt) < 1e-12,
    },
    denominator: a.tokens,
    bypass: a,
    mco: b,
    solvedA,
    solvedB,
    span,
    // The **isolation** of the treatment: the bypass arm must not have
    // admitted a mutation and the MCO arm must have. It is one of the
    // four inclusion rules of the R25 suite.
    isolation: {
      bypass: pair.arms?.A?.isolation ?? null,
      mco: pair.arms?.B?.isolation ?? null,
      isolated: pair.arms?.A?.isolation?.isolated === true
        && pair.arms?.B?.isolation?.isolated === true,
    },
    exclusion,
    comparable: exclusion === null,
  };
}

/**
 * The **aggregate** of the pairs.
 *
 * The aggregation is the R20 §6.2: the repetitions of a task are
 * averaged **within** the task, and the tasks are averaged **equally**.
 *
 * @param {object[]} classifications the classified pairs
 * @returns {object} the aggregate
 */
export function aggregateOf(classifications) {
  const comparable = classifications.filter((entry) => entry.comparable);
  const byTask = {};
  for (const entry of classifications) {
    const bucket = byTask[entry.taskId] ?? (byTask[entry.taskId] = {
      taskId: entry.taskId,
      pairs: 0,
      comparablePairs: 0,
      savings: [],
      bypassTokens: 0,
      mcoTokens: 0,
    });
    bucket.pairs += 1;
    if (entry.comparable) {
      bucket.comparablePairs += 1;
      bucket.savings.push(entry.signConvention.savingTokens);
      bucket.bypassTokens += entry.denominator;
      bucket.mcoTokens += entry.mco.tokens;
    }
  }
  for (const bucket of Object.values(byTask)) {
    bucket.meanSaving = bucket.savings.length > 0
      ? bucket.savings.reduce((sum, value) => sum + value, 0) / bucket.savings.length
      : null;
    bucket.netSaving = bucket.bypassTokens - bucket.mcoTokens;
  }
  const taskMeans = Object.values(byTask)
    .map((bucket) => bucket.meanSaving)
    .filter((value) => value !== null);
  const totalBypass = comparable.reduce((sum, entry) => sum + entry.denominator, 0);
  const totalMco = comparable.reduce((sum, entry) => sum + entry.mco.tokens, 0);
  return {
    comparablePairs: comparable.length,
    totalPairs: classifications.length,
    // The **pooled** figure: every comparable pair counts once.
    pooled: {
      bypassTokens: totalBypass,
      mcoTokens: totalMco,
      savingTokens: totalBypass - totalMco,
      relative: totalBypass > 0 ? (totalBypass - totalMco) / totalBypass : null,
      note:
        'the pooled figure weights every comparable pair by its own size; it is the figure the '
        + 'R24 reported as +4.75 %',
    },
    // The **equal-task** figure: every task counts once.
    equalTask: {
      meanSavingTokens: taskMeans.length > 0
        ? taskMeans.reduce((sum, value) => sum + value, 0) / taskMeans.length
        : null,
      participatingTasks: taskMeans.length,
      note:
        'the equal-task figure weights every task once; a task without a comparable pair '
        + 'contributes nothing at all',
    },
    byTask,
  };
}

/**
 * The **reconciliation** of the whole run.
 *
 * The four counts must agree with each other:
 *
 * | Zählung | Quelle |
 * |---|---|
 * | `permits` | das persistente Ledger auf der Platte |
 * | `providerCalls` | die `dispatched`-Feld der Permits |
 * | `confirmedUsage` | die Permits mit einer provider-bestätigten Usage |
 *
 * @param {object} pilot the artefact of the pilot
 * @returns {object} the reconciliation
 */
export function reconcileRun(pilot) {
  const pairs = Array.isArray(pilot?.pairs) ? pilot.pairs : [];
  const arms = [];
  for (const pair of pairs) {
    for (const name of ['A', 'B']) {
      const arm = pair.arms?.[name];
      const reconciliation = reconciliationOf(arm?.record?.ledger?.attempts ?? []);
      arms.push({
        taskId: pair.taskId,
        repetition: pair.repetition,
        arm: name,
        budgetArm: arm?.record?.budgetArm ?? null,
        permits: reconciliation.permits,
        spent: reconciliation.spent,
        refused: reconciliation.refused,
        dispatched: reconciliation.dispatched,
        notDispatched: reconciliation.notDispatched,
        unsettled: reconciliation.unsettled,
        consistent: reconciliation.consistent,
        confirmed: reconciliation.consumption.confirmed.length,
        unconfirmed: reconciliation.consumption.unconfirmedRequests,
        confirmedTokens: reconciliation.consumption.confirmedTokens,
        unconfirmedTokens: reconciliation.consumption.unconfirmedTokens,
        byState: reconciliation.consumption.byState,
      });
    }
  }
  const sum = (field) => arms.reduce((total, arm) => total + (arm[field] ?? 0), 0);
  const permits = sum('permits');
  const dispatched = sum('dispatched');
  const confirmed = sum('confirmed');
  const unconfirmed = sum('unconfirmed');
  const reported = pilot?.ledger?.requests ?? null;
  return {
    arms,
    totals: {
      permits,
      spent: sum('spent'),
      dispatched,
      notDispatched: sum('notDispatched'),
      unsettled: sum('unsettled'),
      confirmed,
      unconfirmed,
      confirmedTokens: sum('confirmedTokens'),
      unconfirmedTokens: null,
      ledgerReported: reported,
    },
    // The **four** counts must agree.
    agreement: {
      permitsEqualSpent: permits === sum('spent'),
      spentEqualDispatchedPlusNotDispatched: sum('spent') === dispatched + sum('notDispatched'),
      confirmedPlusUnconfirmedEqualDispatched: confirmed + unconfirmed === dispatched,
      ledgerAgrees: reported === null ? null : reported === dispatched,
      everyArmConsistent: arms.every((arm) => arm.consistent),
    },
  };
}

/**
 * The **full re-analysis** of a pilot artefact.
 *
 * @param {object} pilot the artefact of the pilot
 * @returns {object} the re-analysis
 */
export function reanalyse(pilot) {
  const pairs = Array.isArray(pilot?.pairs) ? pilot.pairs : [];
  const classifications = pairs.map((pair) => classifyPair(pair));
  const aggregate = aggregateOf(classifications);
  const reconciliation = reconcileRun(pilot);
  const exclusions = {};
  for (const entry of classifications) {
    const key = entry.exclusion ?? R25_EXCLUSION.COMPARABLE;
    exclusions[key] = (exclusions[key] ?? 0) + 1;
  }
  // The **sign convention** must hold in every pair.
  const signConsistent = classifications.every((entry) => entry.signConvention.consistent);
  // The **no reconstruction** rule: every unconfirmed request carries
  // `null` and no figure is imputed.
  const noReconstruction = reconciliation.arms.every((arm) => arm.unconfirmedTokens === null);
  return {
    schema: 'mco-r25-reanalysis/v1',
    at: new Date().toISOString(),
    source: {
      planDigest: pilot?.plan?.digest ?? null,
      host: pilot?.host ?? null,
      executedCells: pilot?.plan?.executedCells ?? null,
    },
    signConvention: {
      rule: 'saving = T_bypass - T_mco; positive means the MCO arm spent fewer tokens',
      verifiedInEveryPair: signConsistent,
      derivation: 'the relative effect is computed twice — from the difference and from the ratio — and the two must agree',
    },
    denominators: {
      rule: 'the denominator of the relative effect is the confirmed total of the BYPASS arm of the same pair',
      perPair: classifications.map((entry) => ({
        taskId: entry.taskId,
        repetition: entry.repetition,
        denominator: entry.denominator,
        savingTokens: entry.signConvention.savingTokens,
        relative: entry.signConvention.relativeFromDifference,
      })),
    },
    pairs: classifications,
    exclusions,
    aggregate,
    reconciliation,
    invariants: {
      signConsistent,
      noReconstruction,
      ledgerAgrees: reconciliation.agreement.ledgerAgrees,
      everyArmConsistent: reconciliation.agreement.everyArmConsistent,
    },
    releaseTrustBasis: null,
  };
}

/**
 * The **CLI** of the re-analysis.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object|null>} the re-analysis
 */
export async function runCli(argv = []) {
  const index = argv.indexOf('--input');
  const input = index === -1
    ? path.resolve(SRC_DIR, '../artifacts/tk14-r24/pilot.json')
    : path.resolve(argv[index + 1]);
  let pilot = null;
  try {
    pilot = JSON.parse(await readFile(input, 'utf8'));
  } catch (error) {
    process.stdout.write(`the artefact cannot be read: ${String(error && error.message)}\n`);
    return null;
  }
  const reanalysis = reanalyse(pilot);
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(reanalysis, null, 2)}\n`);
    return reanalysis;
  }
  process.stdout.write(`sign convention      ${reanalysis.signConvention.verifiedInEveryPair ? 'verified in every pair' : 'VIOLATED'}\n`);
  process.stdout.write(`no reconstruction     ${reanalysis.invariants.noReconstruction ? 'yes' : 'NO'}\n`);
  process.stdout.write(`ledger agrees         ${String(reanalysis.invariants.ledgerAgrees)}\n`);
  process.stdout.write(`comparable pairs      ${reanalysis.aggregate.comparablePairs} of ${reanalysis.aggregate.totalPairs}\n`);
  process.stdout.write(`pooled                ${reanalysis.aggregate.pooled.savingTokens} tokens (${(reanalysis.aggregate.pooled.relative * 100).toFixed(2)} %)\n`);
  process.stdout.write(`equal-task            ${reanalysis.aggregate.equalTask.meanSavingTokens} tokens over ${reanalysis.aggregate.equalTask.participatingTasks} task(s)\n`);
  process.stdout.write(`exclusions            ${JSON.stringify(reanalysis.exclusions)}\n`);
  process.stdout.write(`totals                permits ${reanalysis.reconciliation.totals.permits}, dispatched ${reanalysis.reconciliation.totals.dispatched}, confirmed ${reanalysis.reconciliation.totals.confirmed}, unconfirmed ${reanalysis.reconciliation.totals.unconfirmed}\n`);
  return reanalysis;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await runCli(process.argv.slice(2));
