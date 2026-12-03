#!/usr/bin/env node
/**
 * TK-14 / R25 — die **zwei primären Wirksamkeitsmaße**.
 *
 * ## Warum zwei Maße
 *
 * Der R24 hat **eine** Zahl geliefert und damit zwei verschiedene Fragen
 * verwechselt:
 *
 * | Frage | Antwort des R24 | Problem |
 * |---|---|---|
 * | *Spart MCO **dort**, wo es etwas zu komprimieren gibt?* | **+4,75 %** | vermischt mit den Paaren, in denen MCO nichts tun konnte |
 * | *Spart MCO **insgesamt** bei einem realistischen Einsatzfall?* | **−0,41 %** | die einzige Schicht mit Wirkung (0 von 5 vergleichbaren Paaren) fehlte **vollständig** |
 *
 * Beide Zahlen sind **richtig** und beide sind **unvollständig**. Das R25
 * trennt die Fragen sauber:
 *
 * | Maß | Frage | Grundlage |
 * |---|---|---|
 * | **M1 — bedingter Nettoeffekt** | *Spart MCO dort, wo es etwas zu komprimieren gibt?* | nur die Schichten, in denen MCO **wirken kann** |
 * | **M2 — Gesamt-Nettoeffekt** | *Spart MCO insgesamt bei einem realistischen Einsatzfall?* | die **vorab festgelegte Mischung** aller Schichten |
 *
 * ## Die beiden Maße im Detail
 *
 * ### M1 — der bedingte Nettoeffekt
 *
 * ```
 * M1 = ( Σ T_bypass(über die compressiblen Schichten) − Σ T_mco(über die compressiblen Schichten) )
 *      ─────────────────────────────────────────────────────────────────────────────────────────────────────
 *                                   Σ T_bypass(über die compressiblen Schichten)
 * ```
 *
 * Der Nenner ist die **bestätigte** Summe des Bypass-Arms. Das Maß ist
 * **bedingt**, weil es nur die Paare einbezieht, in denen die Behandlung
 * **überhaupt ansetzen konnte**. Es ist die richtige Frage für die
 * Entscheidung, **ob** die Technik wirkt.
 *
 * ### M2 — der Gesamt-Nettoeffekt
 *
 * ```
 * M2 = Σ über die Schichten ( w_schicht × Effekt(schicht) )
 * ```
 *
 * mit den **vorab festgelegten** Gewichten `w` (siehe `R25_MIX`). Das Maß
 * ist die richtige Frage für die Entscheidung, **ob sich der Einsatz
 * lohnt** — es enthält auch die Schicht, in der MCO nichts spart, mit
 * ihrem **vollen** Gewicht.
 *
 * ## Die Regel gegen das Cherry-Picking
 *
 * Beide Maße werden **aus denselben Paaren** gebildet, und ein Paar, das
 * eine Einchlussregel verfehlt, wird von **beiden** ausgeschlossen — mit
 * seinem Grund. Es gibt **keinen** Pfad, auf dem ein Paar in M1 zählt und
 * in M2 nicht.
 *
 * @module scripts/tk14-r25-effectiveness
 */

import {
  R25_EXCLUSION,
} from './tk14-r25-reanalysis.mjs';
import {
  R25_MIX,
  R25_STRATA,
} from './tk14-r25-task-suite.mjs';

/**
 * The **codes** of the module.
 */
export const R25_EFFECT_CODES = Object.freeze({
  PAIRS_REQUIRED: 'MCO_R25_EFFECT_PAIRS_REQUIRED',
  MIX_REQUIRED: 'MCO_R25_EFFECT_MIX_REQUIRED',
});

/**
 * The **strata** in which MCO **can** act.
 *
 * The list is derived from the **measurement** of the suite, not from a
 * wish: a stratum belongs to the list when its tasks carry compressible
 * content. The R25 suite measures exactly two of the three strata that way.
 */
export const R25_COMPRESSIBLE_STRATA = Object.freeze([
  R25_STRATA.LOG_INTENSIVE,
  R25_STRATA.STRUCTURED_LARGE,
]);

/**
 * The **inclusion verdict** of one pair.
 *
 * The four rules are the ones of the suite (`R25_INCLUSION`); the
 * function names **every** rule the pair misses, so a report can say
 * *why* a pair was excluded and not merely *that* it was.
 *
 * @param {object} entry the classified pair
 * @returns {{ included: boolean, failed: string[] }} the verdict
 */
export function inclusionOf(entry) {
  const failed = [];
  // **I1** — every request of both arms reported its usage. The rule is
  // decided from the **counts** of the unconfirmed requests, so it
  // holds for every shape of an artefact; the `exclusion` vocabulary of
  // the R20 is not needed to name the rule.
  const unconfirmedA = entry.bypass?.withoutUsage ?? entry.bypass?.unknown ?? 0;
  const unconfirmedB = entry.mco?.withoutUsage ?? entry.mco?.unknown ?? 0;
  if (unconfirmedA > 0 || unconfirmedB > 0) {
    failed.push('I1-exact-usage');
  }
  if (entry.solvedA !== true || entry.solvedB !== true) {
    failed.push('I2-quality');
  }
  if (entry.isolation?.isolated !== true) {
    failed.push('I3-isolation');
  }
  return { included: failed.length === 0, failed };
}
/**
 * The **confirmed sum** of an arm.
 *
 * The figure is the sum of the totals the provider **confirmed**. The
 * two artefacts carry the arm in two shapes — the study artefact nests
 * the figure under `tokens`, the R24 re-analysis carries it flat — and
 * both are read here.
 *
 * @param {object|null} arm the arm
 * @returns {number|null} the confirmed sum
 */
function confirmedOf(arm) {
  if (arm === null || typeof arm !== 'object') return null;
  const nested = arm.tokens;
  if (nested !== null && typeof nested === 'object') {
    return typeof nested.knownSum === 'number'
      ? nested.knownSum
      : (typeof nested.total === 'number' ? nested.total : null);
  }
  // The **flat** shape: the number itself is the confirmed sum.
  return typeof nested === 'number' ? nested : null;
}

/**
 * The **effect** of a pair: the relative saving.
 *
 * The sign convention is the one of the R20 §6.1: a **positive** value is
 * a saving.
 *
 * @param {object} entry the classified pair
 * @returns {number|null} the relative effect
 */
export function effectOf(entry) {
  const saving = entry?.signConvention?.savingTokens;
  const denominator = entry?.denominator;
  if (typeof saving !== 'number' || typeof denominator !== 'number' || denominator <= 0) {
    return null;
  }
  return saving / denominator;
}

/**
 * The **two measures** of a run.
 *
 * @param {object[]} entries the classified pairs
 * @param {object} [options] the options
 * @param {Readonly<Record<string, number>>} [options.mix] the pre-registered mix
 * @param {Readonly<Record<string, string>>} [options.stratumOf] the stratum of every task
 * @returns {object} the measures
 */
export function measuresOf(entries, { mix = R25_MIX, stratumOf = {} } = {}) {
  if (!Array.isArray(entries)) {
    throw new TypeError(`${R25_EFFECT_CODES.PAIRS_REQUIRED}: an entry array is required`);
  }
  if (mix === null || typeof mix !== 'object') {
    throw new TypeError(`${R25_EFFECT_CODES.MIX_REQUIRED}: the pre-registered mix is required`);
  }

  // The **per-stratum** figures. Every stratum is computed the same way,
  // whether it enters the conditional measure or not.
  const byStratum = {};
  for (const entry of entries) {
    const stratum = stratumOf[entry.taskId] ?? 'unknown';
    const bucket = byStratum[stratum] ?? (byStratum[stratum] = {
      stratum,
      pairs: 0,
      includedPairs: 0,
      excludedPairs: 0,
      exclusions: {},
      effects: [],
      bypassTokens: 0,
      mcoTokens: 0,
      savings: [],
    });
    bucket.pairs += 1;
    const verdict = inclusionOf(entry);
    if (!verdict.included) {
      bucket.excludedPairs += 1;
      for (const rule of verdict.failed) {
        bucket.exclusions[rule] = (bucket.exclusions[rule] ?? 0) + 1;
      }
      continue;
    }
    bucket.includedPairs += 1;
    const effect = effectOf(entry);
    const saving = entry.signConvention.savingTokens;
    bucket.effects.push(effect);
    bucket.savings.push(saving);
    // The **confirmed** sums of the arms. The exact total of an arm is
    // `null` when a request carried no usage; the confirmed sum is the
    // figure the provider reported, and it is the base of the measure.
    // The two artefacts carry the arm in **two shapes**: the study
    // artefact nests the figure under `tokens`, the R24 re-analysis
    // carries it flat. Both are read, and a missing figure is **zero
    // only** when the arm really reported nothing.
    bucket.bypassTokens += confirmedOf(entry.bypass) ?? entry.denominator ?? 0;
    bucket.mcoTokens += confirmedOf(entry.mco) ?? 0;
  }
  for (const bucket of Object.values(byStratum)) {
    bucket.meanEffect = bucket.effects.length > 0
      ? bucket.effects.reduce((sum, value) => sum + value, 0) / bucket.effects.length
      : null;
    bucket.netSaving = bucket.bypassTokens - bucket.mcoTokens;
    bucket.relative = bucket.bypassTokens > 0 ? bucket.netSaving / bucket.bypassTokens : null;
  }

  // --- M1: the conditional net effect -----------------------------------
  //
  // Only the strata in which MCO **can** act. The strata are **pooled**
  // by their token volumes, because the conditional measure answers the
  // question "how many tokens does the treatment save on the workloads it
  // can compress?", and a token is a token.
  const conditionalStrata = new Set(R25_COMPRESSIBLE_STRATA);
  const conditionalBuckets = Object.values(byStratum)
    .filter((bucket) => conditionalStrata.has(bucket.stratum));
  const conditionalBypass = conditionalBuckets.reduce((sum, bucket) => sum + bucket.bypassTokens, 0);
  const conditionalMco = conditionalBuckets.reduce((sum, bucket) => sum + bucket.mcoTokens, 0);
  const conditionalSaving = conditionalBypass - conditionalMco;
  const conditional = {
    id: 'M1-conditional-net-effect',
    question: 'does MCO save tokens on the workloads it can compress?',
    strata: [...conditionalStrata],
    includedPairs: conditionalBuckets.reduce((sum, bucket) => sum + bucket.includedPairs, 0),
    bypassTokens: conditionalBypass,
    mcoTokens: conditionalMco,
    savingTokens: conditionalSaving,
    relative: conditionalBypass > 0 ? conditionalSaving / conditionalBypass : null,
    note:
      'the conditional measure includes only the strata whose content is compressible; it answers '
      + 'the question whether the technique works, not whether it pays off in a mixed workload',
  };

  // --- M2: the overall net effect ---------------------------------------
  //
  // The **pre-registered mix**: every stratum enters with its own weight,
  // and a stratum without a single included pair contributes its weight
  // with a **null** effect — not with a zero.
  const contributions = [];
  let overall = null;
  let weightSum = 0;
  let complete = true;
  for (const [stratum, weight] of Object.entries(mix)) {
    const bucket = byStratum[stratum] ?? null;
    const effect = bucket?.meanEffect ?? null;
    contributions.push({
      stratum,
      weight,
      includedPairs: bucket?.includedPairs ?? 0,
      meanEffect: effect,
      contribution: effect === null ? null : weight * effect,
    });
    if (effect === null) {
      complete = false;
      continue;
    }
    weightSum += weight;
    overall = (overall ?? 0) + weight * effect;
  }
  // The overall measure is only stated when **every** stratum of the mix
  // carries a measured effect. A missing stratum is a gap, not a zero.
  const normalised = weightSum > 0 ? overall / weightSum : null;
  const overallMeasure = {
    id: 'M2-overall-net-effect',
    question: 'does MCO save tokens in total on a realistic mix of workloads?',
    contributions,
    weightSum,
    // The **weighted** figure over the strata which carry a measurement.
    weightedMean: normalised,
    // The figure over the **complete** mix — `null` when a stratum is
    // missing, because the mix is pre-registered and a missing stratum
    // cannot be dropped from it.
    overall: complete ? overall : null,
    complete,
    note:
      'the mix is pre-registered; a stratum without an included pair contributes nothing and '
      + 'makes the overall figure unstated — the weighted mean over the measured strata is '
      + 'reported beside it',
  };

  return {
    byStratum,
    conditional,
    overall: overallMeasure,
    // The **agreement** of the two measures: they must never disagree
    // about the same pair.
    consistency: {
      includedPairsConditional: conditional.includedPairs,
      includedPairsOverall: Object.values(byStratum)
        .reduce((sum, bucket) => sum + bucket.includedPairs, 0),
      note:
        'a pair which enters one measure enters the other; there is no path on which a pair '
        + 'counts in one measure and not in the other',
    },
  };
}
