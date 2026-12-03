#!/usr/bin/env node
/**
 * TK-14 / R24 — die **Auswertung** des autonomen Wirksamkeits-Piloten.
 *
 * ## Was dieses Modul ist
 *
 * Der Pilot sammelt die Daten; dieses Modul wertet sie aus — nach genau
 * den Regeln des R20-Protokolls:
 *
 * - die **Primärmetrik** ist die Summe der vom Provider gemeldeten
 *   Totaltokens **einschließlich** des Caches;
 * - eine **fehlende Usage** bleibt eine Lücke: die Arm-Summe ist eine
 *   untere Schranke, und die Richtung der Schranke wird genannt;
 * - die **Aggregation** ist zweistufig und gleich gewichtet: erst der
 *   Mittelwert je Aufgabe, dann der Mittelwert der Aufgabenmittel;
 * - das **Intervall** ist der gepaarte Percentile-Bootstrap, stratifiziert
 *   nach Aufgabe und Reihenfolge;
 * - **jeder** geplante Slot zählt in die Bilanz, auch der ausgefallene.
 *
 * ## Die vier Kennzahlen, die der Bericht nennt
 *
 * | # | Kennzahl | Bedeutung |
 * |---|---|---|
 * | 1 | **Nettoeinsparung absolut** | die Token-Differenz `A − B` je Paar und aggregiert |
 * | 2 | **Nettoeinsparung relativ** | `(A − B) / A` je Paar und aggregiert |
 * | 3 | **Qualitätsänderung** | die gelösten Aufgaben je Arm |
 * | 4 | **Zusatzschritte und Restores** | die Turns, die Werkzeugaufrufe und die Restores je Arm |
 *
 * ## Die Entscheidung
 *
 * Die Entscheidung **POSITIVE / NEGATIVE / INCONCLUSIVE** ist eine
 * Entscheidung **über diesen Pilot**. Sie folgt aus den Regeln des R20
 * und **nicht** aus einem Blick auf die Daten während des Laufs:
 *
 * | Entscheidung | Bedingung |
 * |---|---|
 * | **POSITIVE** | der Effekt ist mit einer unteren Intervallgrenze **über null** gemessen, **alle** geplanten Slots tragen eine exakte Messung, das Qualitätskriterium ist in **allen** Armen bestanden und der Effekt erreicht die Mindestwirkung (10 %) |
 * | **NEGATIVE** | derselbe Nachweis, aber die obere Intervallgrenze liegt **unter null** |
 * | **INCONCLUSIVE** | alles andere — und insbesondere jeder Fall, in dem ein Slot keine exakte Messung trägt |
 *
 * Usage:
 *   node scripts/tk14-r24-analysis.mjs --input artifacts/tk14-r24/pilot.json [--json]
 *
 * @module scripts/tk14-r24-analysis
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R20_ARMS,
  R20_STATISTICS,
  aggregateEffects,
  boundsOfCell,
  consumptionBalanceOf,
  meanOf,
  standardDeviationOf,
} from './tk14-r20-protocol.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **verdicts** of the analysis.
 */
export const R24_VERDICTS = Object.freeze({
  POSITIVE: 'POSITIVE',
  NEGATIVE: 'NEGATIVE',
  INCONCLUSIVE: 'INCONCLUSIVE',
});

/**
 * The **cost model** of the route.
 *
 * The route is a **subscription** route: inside the plan quota it reports
 * a cost of `0` structurally. The figures below are the token volumes
 * priced at the public list price, so that the **size** of the effect is
 * visible. They are **not** a cost statement.
 */
export const R24_PRICE = Object.freeze({
  inputUsdPerMillion: 0.3,
  outputUsdPerMillion: 1.2,
});

/**
 * The **cell** of the pilot: one A/B pair.
 *
 * @param {object} pair the pair of the artefact
 * @returns {object} the cell in the shape of the R20 protocol
 */
export function cellOf(pair) {
  const arms = {};
  for (const arm of [R20_ARMS.BYPASS, R20_ARMS.MCO]) {
    const measurement = pair?.arms?.[arm] ?? null;
    arms[arm] = measurement === null ? null : {
      confidence: measurement.confidence,
      tokens: measurement.tokens,
      requests: {
        reserved: measurement.requestsSpent,
        dispatched: measurement.requestsSpent,
        withoutUsage: measurement.withoutUsage,
        unknownHistory: measurement.confidence?.unknownHistory ?? 0,
        notDispatched: 0,
        aborted: measurement.aborted,
      },
      status: measurement.quality?.taskSucceeded === true ? 'completed' : 'failed',
      quality: {
        status: measurement.quality?.taskSucceeded === true ? 'solved' : 'unsolved',
      },
    };
  }
  return {
    taskId: pair.taskId,
    repetition: pair.repetition,
    order: pair.order,
    arms,
  };
}

/**
 * The **detail** of one cell: the figures the report names per pair.
 *
 * @param {object} pair the pair of the artefact
 * @returns {object} the detail
 */
export function detailOf(pair) {
  const a = pair?.arms?.A ?? null;
  const b = pair?.arms?.B ?? null;
  const bounds = boundsOfCell(cellOf(pair));
  const exact = bounds.exact;
  const denominator = a?.tokens?.total ?? null;
  const effect = exact !== null && denominator !== null && denominator > 0
    ? exact / denominator
    : null;
  const costOf = (arm) => {
    const observed = arm?.observed ?? null;
    const input = observed?.inputTokens;
    const output = observed?.outputTokens;
    if (typeof input !== 'number' || typeof output !== 'number') return null;
    return (input / 1_000_000) * R24_PRICE.inputUsdPerMillion
      + (output / 1_000_000) * R24_PRICE.outputUsdPerMillion;
  };
  return {
    taskId: pair.taskId,
    repetition: pair.repetition,
    order: pair.order,
    // The **tokens** of the arms.
    bypass: {
      tokens: a?.tokens?.total ?? null,
      lowerBound: a?.tokens?.lowerBound ?? null,
      knownSum: a?.tokens?.knownSum ?? null,
      confidence: a?.confidence?.class ?? null,
      input: a?.observed?.inputTokens ?? null,
      output: a?.observed?.outputTokens ?? null,
      cacheRead: a?.observed?.cacheReadTokens ?? null,
      requests: a?.requestsSpent ?? null,
      withoutUsage: a?.withoutUsage ?? null,
      aborted: a?.aborted ?? null,
      cost: costOf(a),
    },
    mco: {
      tokens: b?.tokens?.total ?? null,
      lowerBound: b?.tokens?.lowerBound ?? null,
      knownSum: b?.tokens?.knownSum ?? null,
      confidence: b?.confidence?.class ?? null,
      input: b?.observed?.inputTokens ?? null,
      output: b?.observed?.outputTokens ?? null,
      cacheRead: b?.observed?.cacheReadTokens ?? null,
      requests: b?.requestsSpent ?? null,
      withoutUsage: b?.withoutUsage ?? null,
      aborted: b?.aborted ?? null,
      cost: costOf(b),
    },
    // The **net** figures of the pair.
    absolute: exact,
    lowerBound: bounds.lower,
    upperBound: bounds.upper,
    relative: effect,
    // The **quality** of the arms.
    quality: {
      bypassSolved: a?.quality?.taskSucceeded === true,
      mcoSolved: b?.quality?.taskSucceeded === true,
    },
    // The **steps** of the arms: the additional work the treatment caused.
    steps: {
      bypass: a?.agentSteps ?? null,
      mco: b?.agentSteps ?? null,
      deltaToolCalls: (b?.agentSteps?.toolCalls ?? 0) - (a?.agentSteps?.toolCalls ?? 0),
      deltaRestores: (b?.agentSteps?.restoreCalls ?? 0) - (a?.agentSteps?.restoreCalls ?? 0),
    },
    // The **isolation** of the treatment.
    isolation: {
      bypass: a?.isolation ?? null,
      mco: b?.isolation ?? null,
      isolated: a?.isolation?.isolated === true && b?.isolation?.isolated === true,
    },
    // Whether the pair is **comparable**.
    comparable: exact !== null
      && a?.quality?.taskSucceeded === true
      && b?.quality?.taskSucceeded === true,
  };
}

/**
 * The **analysis** of the pilot.
 *
 * @param {object} pilot the artefact of the pilot
 * @returns {object} the analysis
 */
export function analyse(pilot) {
  const pairs = Array.isArray(pilot?.pairs) ? pilot.pairs : [];
  const details = pairs.map((pair) => detailOf(pair));
  const cells = pairs.map((pair) => cellOf(pair));

  // The **plan** of the pilot, in the shape of the R20 protocol. The
  // pilot artefact carries the executed cells; the planned cells are the
  // first N of the pre-registered plan.
  const plan = {
    tasks: [...new Set(pairs.map((pair) => pair.taskId))],
    repetitions: pilot?.plan?.repetitions ?? 5,
    cells: cells.map((cell, index) => ({
      taskId: cell.taskId,
      repetition: cell.repetition,
      order: cell.order,
      index,
    })),
  };

  const aggregate = aggregateEffects({
    cells,
    plan,
    seed: pilot?.plan?.seed ?? 'mco-r24-analysis',
  });

  // The **per task type** figures.
  const byTask = {};
  for (const detail of details) {
    const entry = byTask[detail.taskId] ?? (byTask[detail.taskId] = {
      taskId: detail.taskId,
      pairs: 0,
      comparablePairs: 0,
      effects: [],
      absolutes: [],
      bypassTokens: 0,
      mcoTokens: 0,
      bypassSolved: 0,
      mcoSolved: 0,
      bypassToolCalls: 0,
      mcoToolCalls: 0,
      bypassRestores: 0,
      mcoRestores: 0,
      bypassCompressions: 0,
      mcoCompressions: 0,
      incompletePairs: 0,
    });
    entry.pairs += 1;
    if (detail.comparable) {
      entry.comparablePairs += 1;
      entry.effects.push(detail.relative);
      entry.absolutes.push(detail.absolute);
      entry.bypassTokens += detail.bypass.tokens ?? 0;
      entry.mcoTokens += detail.mco.tokens ?? 0;
    }
    if (detail.quality.bypassSolved === true) entry.bypassSolved += 1;
    if (detail.quality.mcoSolved === true) entry.mcoSolved += 1;
    entry.bypassToolCalls += detail.steps.bypass?.toolCalls ?? 0;
    entry.mcoToolCalls += detail.steps.mco?.toolCalls ?? 0;
    entry.bypassRestores += detail.steps.bypass?.restoreCalls ?? 0;
    entry.mcoRestores += detail.steps.mco?.restoreCalls ?? 0;
    entry.bypassCompressions += detail.steps.bypass?.compressions ?? 0;
    entry.mcoCompressions += detail.steps.mco?.compressions ?? 0;
    if (!detail.comparable) entry.incompletePairs += 1;
  }
  for (const entry of Object.values(byTask)) {
    entry.meanEffect = meanOf(entry.effects);
    entry.meanAbsolute = meanOf(entry.absolutes);
    entry.totalSaving = entry.bypassTokens - entry.mcoTokens;
    entry.relativeSaving = entry.bypassTokens > 0
      ? (entry.bypassTokens - entry.mcoTokens) / entry.bypassTokens
      : null;
  }

  // The **balance** of the consumption: every arm of every planned slot.
  const balance = consumptionBalanceOf(cells);

  // The **decision**. The rules are fixed before the data is read.
  const estimate = aggregate.completeCase?.estimate ?? null;
  const interval = aggregate.interval;
  const qualityPassed = aggregate.qualityGate?.passed === true;
  const complete = aggregate.complete === true;
  const allMeasured = details.length > 0 && details.every((detail) => detail.comparable);
  let verdict = R24_VERDICTS.INCONCLUSIVE;
  let verdictReason = 'the pilot does not carry the conditions of a claim';
  if (complete && qualityPassed && interval !== null && estimate !== null) {
    if (interval.lower > 0 && estimate >= R20_STATISTICS.minimumRelevantEffect) {
      verdict = R24_VERDICTS.POSITIVE;
      verdictReason = 'the interval lies entirely above zero and the effect reaches the minimum relevant effect';
    } else if (interval.upper < 0) {
      verdict = R24_VERDICTS.NEGATIVE;
      verdictReason = 'the interval lies entirely below zero: the treatment costs more';
    } else {
      verdict = R24_VERDICTS.INCONCLUSIVE;
      verdictReason = 'the interval contains zero';
    }
  } else if (!allMeasured) {
    verdictReason = 'at least one planned slot carries no exact measurement: no claim is possible';
  } else if (!qualityPassed) {
    verdictReason = 'the quality criterion did not pass in every arm';
  } else if (interval === null) {
    verdictReason = 'the interval could not be computed: the design is underpowered for a claim';
  }

  // The **net** figures of the whole run, over the **comparable** pairs.
  const comparable = details.filter((detail) => detail.comparable);
  const netAbsolute = comparable.length > 0
    ? comparable.reduce((sum, detail) => sum + detail.absolute, 0)
    : null;
  const netBypass = comparable.reduce((sum, detail) => sum + (detail.bypass.tokens ?? 0), 0);
  const netMco = comparable.reduce((sum, detail) => sum + (detail.mco.tokens ?? 0), 0);

  return {
    schema: 'mco-r24-autonomous-effectiveness-analysis/v1',
    at: new Date().toISOString(),
    source: {
      commit: pilot?.host?.ompSha256 ?? null,
      host: pilot?.host ?? null,
      planDigest: pilot?.plan?.digest ?? null,
      seed: pilot?.plan?.seed ?? null,
      executedCells: pilot?.plan?.executedCells ?? null,
      plannedCells: pilot?.plan?.plannedCells ?? null,
      stopped: pilot?.stopped ?? null,
    },
    budget: pilot?.budget ?? null,
    ledger: pilot?.ledger ?? null,
    // The **matrix** of the pairs.
    matrix: details,
    // The **aggregate** of the R20 protocol.
    aggregate,
    // The **balance** of the consumption.
    balance,
    // The **per task type** figures.
    byTask,
    // The **net** figures.
    net: {
      comparablePairs: comparable.length,
      totalPairs: details.length,
      absoluteSaving: netAbsolute,
      bypassTokens: netBypass,
      mcoTokens: netMco,
      relativeSaving: netBypass > 0 ? (netBypass - netMco) / netBypass : null,
      meanEffect: estimate,
      interval,
      betweenTaskSd: aggregate.betweenTaskSd,
    },
    // The **quality** of the run.
    quality: {
      bypassSolved: details.filter((detail) => detail.quality.bypassSolved).length,
      mcoSolved: details.filter((detail) => detail.quality.mcoSolved).length,
      pairs: details.length,
      isolatedPairs: details.filter((detail) => detail.isolation.isolated).length,
      incompletePairs: details.filter((detail) => !detail.comparable).length,
    },
    // The **steps** and the **restore costs**.
    steps: {
      bypassToolCalls: details.reduce((sum, detail) => sum + (detail.steps.bypass?.toolCalls ?? 0), 0),
      mcoToolCalls: details.reduce((sum, detail) => sum + (detail.steps.mco?.toolCalls ?? 0), 0),
      bypassRestores: details.reduce((sum, detail) => sum + (detail.steps.bypass?.restoreCalls ?? 0), 0),
      mcoRestores: details.reduce((sum, detail) => sum + (detail.steps.mco?.restoreCalls ?? 0), 0),
      bypassCompressions: details.reduce((sum, detail) => sum + (detail.steps.bypass?.compressions ?? 0), 0),
      mcoCompressions: details.reduce((sum, detail) => sum + (detail.steps.mco?.compressions ?? 0), 0),
    },
    // The **decision**.
    verdict,
    verdictReason,
    claim: {
      efficacyClaimAllowed: false,
      reason:
        'five repetitions per task cannot carry a benefit claim; the R20 requires twenty at an '
        + 'assumed paired coefficient of variation of 15 %. The verdict is a verdict about this '
        + 'pilot, not a release statement about the product.',
      requiredRepetitions: 20,
      pilotRepetitions: pilot?.plan?.repetitions ?? 5,
    },
    releaseTrustBasis: null,
  };
}

/**
 * The **CLI** of the analysis.
 *
 * @param {string[]} argv the arguments
 * @returns {Promise<object|null>} the analysis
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
    process.stdout.write(`the pilot artefact cannot be read: ${String(error && error.message)}\n`);
    return null;
  }
  const analysis = analyse(pilot);
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(analysis, null, 2)}\n`);
    return analysis;
  }
  process.stdout.write(`verdict            ${analysis.verdict}\n`);
  process.stdout.write(`reason             ${analysis.verdictReason}\n`);
  process.stdout.write(`pairs              ${analysis.net.totalPairs} (${analysis.net.comparablePairs} comparable)\n`);
  process.stdout.write(`net absolute       ${analysis.net.absoluteSaving ?? 'UNKNOWN'} tokens\n`);
  process.stdout.write(`net relative       ${analysis.net.relativeSaving === null ? 'UNKNOWN' : `${(analysis.net.relativeSaving * 100).toFixed(2)} %`}\n`);
  process.stdout.write(`mean effect        ${analysis.net.meanEffect === null ? 'UNKNOWN' : `${(analysis.net.meanEffect * 100).toFixed(2)} %`}\n`);
  process.stdout.write(`interval           ${analysis.net.interval === null ? 'none' : `[${(analysis.net.interval.lower * 100).toFixed(2)} %, ${(analysis.net.interval.upper * 100).toFixed(2)} %]`}\n`);
  for (const entry of Object.values(analysis.byTask)) {
    process.stdout.write(`  ${entry.taskId.padEnd(28)} ${entry.comparablePairs}/${entry.pairs} comparable, effect ${entry.meanEffect === null ? 'UNKNOWN' : `${(entry.meanEffect * 100).toFixed(2)} %`}, compressions ${entry.mcoCompressions}\n`);
  }
  return analysis;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await runCli(process.argv.slice(2));
