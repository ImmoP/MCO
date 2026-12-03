#!/usr/bin/env node
/**
 * TK-14 / R25 — die **Auswertung** der Wirksamkeitsstudie.
 *
 * Das Modul rechnet die **zwei primären Maße** aus dem Artefakt des
 * Laufs:
 *
 * | Maß | Frage | Grundlage |
 * |---|---|---|
 * | **M1** | *Spart MCO dort, wo es etwas zu komprimieren gibt?* | die Schichten, in denen MCO **wirken kann** |
 * | **M2** | *Spart MCO insgesamt bei einem realistischen Einsatzfall?* | die **vorab festgelegte Mischung** aller Schichten |
 *
 * ## Die Regel gegen das Cherry-Picking
 *
 * Die Einbeziehung eines Paares wird **einmal** entschieden und gilt für
 * **beide** Maße. Es gibt keinen Pfad, auf dem ein Paar in M1 zählt und in
 * M2 nicht, und keinen Pfad, auf dem ein Paar nach der Auswertung
 * hinzukommt.
 *
 * ## Die Regel gegen die Stille
 *
 * Fehlt einer Schicht **jede** vergleichbare Messung, ist M2
 * **unbestimmt**. Die Mischung ist vorab festgelegt, und eine fehlende
 * Schicht kann nicht aus ihr herausfallen.
 *
 * @module scripts/tk14-r25-study-analysis
 */

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R25_COMPRESSIBLE_STRATA,
  effectOf,
  inclusionOf,
  measuresOf,
} from './tk14-r25-effectiveness.mjs';
import { R25_MIX, R25_STRATA } from './tk14-r25-task-suite.mjs';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **codes** of the analysis.
 */
export const R25_ANALYSIS_CODES = Object.freeze({
  ARTEFACT_REQUIRED: 'MCO_R25_ANALYSIS_ARTEFACT_REQUIRED',
});

/**
 * The **classification** of one pair of the study artefact.
 *
 * The classification mirrors the one of the R20: a pair carries an effect
 * only when **both** arms reported every usage, both solved the task and
 * the treatment was isolated.
 *
 * @param {object} pair the pair of the artefact
 * @returns {object} the classification
 */
export function classifyStudyPair(pair) {
  const a = pair?.arms?.A ?? null;
  const b = pair?.arms?.B ?? null;
  // The **confirmed** sum of an arm: the figure the provider confirmed.
  // The exact total is `null` when a request carried no usage — the
  // figure is then a **lower bound**, and the span carries the
  // direction.
  const bypassConfirmed = a?.tokens?.knownSum ?? null;
  const mcoConfirmed = b?.tokens?.knownSum ?? null;
  const bypassExact = a?.tokens?.total ?? null;
  const savingTokens = bypassConfirmed !== null && mcoConfirmed !== null
    ? bypassConfirmed - mcoConfirmed
    : null;
  const denominator = bypassExact ?? bypassConfirmed;
  const relative = savingTokens !== null && denominator > 0 ? savingTokens / denominator : null;
  const entry = {
    taskId: pair?.taskId ?? null,
    stratum: pair?.stratum ?? null,
    repetition: pair?.repetition ?? null,
    order: pair?.order ?? null,
    denominator,
    bypass: a,
    mco: b,
    solvedA: a?.quality?.taskSucceeded === true,
    solvedB: b?.quality?.taskSucceeded === true,
    signConvention: {
      rule: 'saving = T_bypass - T_mco; positive means the MCO arm spent fewer tokens',
      savingTokens,
      relativeFromDifference: relative,
      relativeFromRatio: denominator !== null && denominator > 0 && mcoConfirmed !== null
        ? 1 - (mcoConfirmed / denominator)
        : null,
    },
    isolation: {
      bypass: a?.isolation ?? null,
      mco: b?.isolation ?? null,
      isolated: a?.isolation?.isolated === true && b?.isolation?.isolated === true,
    },
    exclusion: null,
  };
  // The **exclusion** is the one of the R25 suite: the first rule which
  // the pair misses.
  const verdict = inclusionOf(entry);
  entry.failedRules = verdict.failed;
  entry.exclusion = verdict.failed.length === 0 ? null : verdict.failed[0];
  entry.comparable = verdict.failed.length === 0;
  // The **span** of the pair: the direction which the unknown requests
  // cannot change.
  entry.span = spanOf(a, b);
  return entry;
}

/**
 * The **sensitivity span** of a pair of the study artefact.
 *
 * @param {object|null} a the bypass arm
 * @param {object|null} b the MCO arm
 * @returns {object} the span
 */
export function spanOf(a, b) {
  const bypassConfirmed = a?.tokens?.knownSum ?? null;
  const mcoConfirmed = b?.tokens?.knownSum ?? null;
  if (bypassConfirmed === null || mcoConfirmed === null) {
    return { ok: false, measured: null, lower: null, upper: null, direction: 'undetermined' };
  }
  const measured = bypassConfirmed - mcoConfirmed;
  const unknownA = a?.withoutUsage ?? 0;
  const unknownB = b?.withoutUsage ?? 0;
  const maxA = largestOf(a);
  const maxB = largestOf(b);
  const lower = measured - unknownA * maxA - unknownB * maxB;
  const upper = measured;
  return {
    ok: true,
    measured,
    lower,
    upper,
    unknownInA: unknownA,
    unknownInB: unknownB,
    direction: lower > 0 ? 'saving' : (upper < 0 ? 'cost' : 'undetermined'),
  };
}

/**
 * The **largest measured request** of an arm.
 *
 * The figure is the empirical upper bound of one unknown request of that
 * arm: it is a **measurement**, not an estimate of the unknown ones.
 *
 * @param {object|null} arm the arm
 * @returns {number} the figure
 */
function largestOf(arm) {
  const confirmed = arm?.confirmedRequests ?? null;
  if (Array.isArray(confirmed) && confirmed.length > 0) {
    return confirmed.reduce((largest, entry) => Math.max(largest, entry ?? 0), 0);
  }
  // The **observed** total divided by the number of requests is the
  // bound which the artefact carries.
  const tokens = arm?.observed?.totalTokensIncludingCache ?? null;
  const requests = arm?.requestsSpent ?? 0;
  if (typeof tokens === 'number' && requests > 0) return Math.round(tokens / requests);
  return 0;
}

/**
 * The **analysis** of a study artefact.
 *
 * @param {object} study the artefact of the study
 * @returns {object} the analysis
 */
export function analyseStudy(study) {
  const pairs = Array.isArray(study?.pairs) ? study.pairs : [];
  const classified = pairs.map((pair) => classifyStudyPair(pair));
  const stratumOf = {};
  for (const entry of classified) stratumOf[entry.taskId] = entry.stratum;
  const measures = measuresOf(classified, { mix: R25_MIX, stratumOf });

  // The **balance** of the consumption: every arm of every planned slot.
  const balance = { A: { requests: 0, confirmedTokens: 0, unknown: 0, solved: 0 }, B: { requests: 0, confirmedTokens: 0, unknown: 0, solved: 0 } };
  for (const entry of classified) {
    for (const [name, arm] of [['A', entry.bypass], ['B', entry.mco]]) {
      if (arm === null) continue;
      balance[name].requests += arm.requestsSpent ?? 0;
      balance[name].confirmedTokens += arm.tokens?.knownSum ?? 0;
      balance[name].unknown += arm.withoutUsage ?? 0;
      if (arm.quality?.taskSucceeded === true) balance[name].solved += 1;
    }
  }

  // The **steps** and the **restore costs**.
  const steps = {
    bypassToolCalls: 0,
    mcoToolCalls: 0,
    bypassRestores: 0,
    mcoRestores: 0,
    bypassCompressions: 0,
    mcoCompressions: 0,
    bypassLatencyMs: 0,
    mcoLatencyMs: 0,
  };
  for (const entry of classified) {
    steps.bypassToolCalls += entry.bypass?.agentSteps?.toolCalls ?? 0;
    steps.mcoToolCalls += entry.mco?.agentSteps?.toolCalls ?? 0;
    steps.bypassRestores += entry.bypass?.agentSteps?.restoreCalls ?? 0;
    steps.mcoRestores += entry.mco?.agentSteps?.restoreCalls ?? 0;
    steps.bypassCompressions += entry.bypass?.agentSteps?.compressions ?? 0;
    steps.mcoCompressions += entry.mco?.agentSteps?.compressions ?? 0;
    steps.bypassLatencyMs += entry.bypass?.latencyMs ?? 0;
    steps.mcoLatencyMs += entry.mco?.latencyMs ?? 0;
  }

  // The **cache** — der Kovariate.
  const cache = { bypassRead: 0, bypassTotal: 0, mcoRead: 0, mcoTotal: 0 };
  for (const entry of classified) {
    cache.bypassRead += entry.bypass?.observed?.cacheReadTokens ?? 0;
    cache.bypassTotal += entry.bypass?.observed?.totalTokensIncludingCache ?? 0;
    cache.mcoRead += entry.mco?.observed?.cacheReadTokens ?? 0;
    cache.mcoTotal += entry.mco?.observed?.totalTokensIncludingCache ?? 0;
  }

  // The **exclusions**, einzeln gezählt.
  const exclusions = {};
  for (const entry of classified) {
    for (const rule of entry.failedRules) {
      exclusions[rule] = (exclusions[rule] ?? 0) + 1;
    }
  }

  return {
    schema: 'mco-r25-study-analysis/v1',
    at: new Date().toISOString(),
    source: {
      planDigest: study?.plan?.digest ?? null,
      host: study?.host ?? null,
      executedCells: study?.plan?.executedCells ?? null,
      plannedCells: study?.plan?.plannedCells ?? null,
    },
    budget: study?.budget ?? null,
    ledger: study?.ledger ?? null,
    pairs: classified,
    exclusions,
    measures,
    balance,
    steps,
    cache: {
      ...cache,
      bypassShare: cache.bypassTotal > 0 ? cache.bypassRead / cache.bypassTotal : null,
      mcoShare: cache.mcoTotal > 0 ? cache.mcoRead / cache.mcoTotal : null,
    },
    // The **decision** — nach den vorab festgelegten Regeln.
    verdict: verdictOf(measures),
    releaseTrustBasis: null,
  };
}

/**
 * The **decision** of the analysis.
 *
 * The rules are the des R25: **M1** und **M2** sind die beiden
 * primären Maße, und ein Claim braucht eine **belegte** Richtung.
 *
 * @param {object} measures the measures
 * @returns {object} the decision
 */
export function verdictOf(measures) {
  const conditional = measures.conditional;
  const overall = measures.overall;
  const conditionalDirection = conditional.savingTokens > 0 ? 'saving'
    : (conditional.savingTokens < 0 ? 'cost' : 'none');
  const overallDirection = overall.overall === null ? 'unbestimmt'
    : (overall.overall > 0 ? 'saving' : (overall.overall < 0 ? 'cost' : 'none'));
  return {
    id: 'M1/M2',
    conditional: {
      value: conditional.relative,
      savingTokens: conditional.savingTokens,
      includedPairs: conditional.includedPairs,
      direction: conditionalDirection,
    },
    overall: {
      value: overall.overall,
      weightedMean: overall.weightedMean,
      complete: overall.complete,
      direction: overallDirection,
    },
    // Der **Claim**: er braucht eine belegte Richtung in **beiden**
    // Maßen und eine Mindestwirkung von 10 %.
    claimAllowed: conditional.includedPairs > 0
      && conditional.relative !== null
      && conditional.relative >= 0.1
      && overall.complete
      && overall.overall !== null
      && overall.overall > 0,
    note:
      'der Claim braucht eine belegte Richtung in beiden Maßen und die Mindestwirkung von 10 %; '
      + 'die Sensitivitätsspanne weist die Richtung aus, auch wenn die Zahl unbekannt bleibt',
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
    ? path.resolve(SRC_DIR, '../artifacts/tk14-r25/study.json')
    : path.resolve(argv[index + 1]);
  let study = null;
  try {
    study = JSON.parse(await readFile(input, 'utf8'));
  } catch (error) {
    process.stdout.write(`the artefact cannot be read: ${String(error && error.message)}\n`);
    return null;
  }
  const analysis = analyseStudy(study);
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(analysis, null, 2)}\n`);
    return analysis;
  }
  process.stdout.write(`pairs              ${analysis.pairs.length}\n`);
  process.stdout.write(`M1 conditional     ${analysis.verdict.conditional.savingTokens} tokens = ${analysis.verdict.conditional.value === null ? 'UNKNOWN' : `${(analysis.verdict.conditional.value * 100).toFixed(2)} %`} over ${analysis.verdict.conditional.includedPairs} pairs (${analysis.verdict.conditional.direction})\n`);
  process.stdout.write(`M2 overall        ${analysis.verdict.overall.value === null ? 'UNSTATED' : `${(analysis.verdict.overall.value * 100).toFixed(2)} %`} (${analysis.verdict.overall.direction})\n`);
  process.stdout.write(`exclusions         ${JSON.stringify(analysis.exclusions)}\n`);
  process.stdout.write(`restores           ${analysis.steps.bypassRestores} / ${analysis.steps.mcoRestores}\n`);
  process.stdout.write(`claim allowed      ${analysis.verdict.claimAllowed}\n`);
  return analysis;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await runCli(process.argv.slice(2));
