#!/usr/bin/env node
/**
 * TK-14 / R19 — die **Usage-Vertrauensklassen** der Auswertung.
 *
 * ## Warum diese Datei
 *
 * Die Auswertung eines autonomen A/B-Laufs kennt bisher **zwei**
 * Zustände: die Usage ist **vollständig**, oder sie hat eine **Lücke**.
 * Ein Permit mit dem Outcome `reserved` — ein Permit, das **nie
 * abgerechnet** wurde — landet dabei in derselben Klasse wie ein
 * Permit, dessen Request zwar draußen war, aber keine Usage gemeldet
 * hat. Die beiden Fälle sind **nicht** dasselbe:
 *
 * - ein Permit, das **nachweislich nicht dispatcht** wurde, hat **null**
 *   Verbrauch erzeugt: die Summe bleibt **exakt**;
 * - ein Permit, das **dispatcht** wurde und keine Usage meldete, hat
 *   einen **unbekannten** Verbrauch: die Summe ist eine **untere
 *   Schranke**;
 * - ein Permit, dessen Zustand **nicht rekonstruierbar** ist, erlaubt
 *   **gar keine** Aussage über die Summe.
 *
 * ## Die fünf Klassen
 *
 * | Klasse | Bedeutung |
 * |---|---|
 * | `exact-complete-usage` | jede Anfrage hat ihre Usage gemeldet — die Summe ist exakt |
 * | `not-dispatched` | die Anfrage ist **nachweislich** nicht abgefahren — ihr Verbrauch ist null |
 * | `dispatched-without-usage` | die Anfrage ist abgefahren, hat aber keine Usage gemeldet |
 * | `mathematical-lower-bound` | die Summe ist eine **mathematisch belegte** untere Schranke |
 * | `unknown-request-history` | der Zustand der Anfrage ist **nicht rekonstruierbar** |
 *
 * ## Usage:
 *
 * ```bash
 * node scripts/tk14-r19-usage-confidence.mjs [--json]
 * ```
 *
 * @module scripts/tk14-r19-usage-confidence
 */

import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SRC_DIR = path.dirname(fileURLToPath(import.meta.url));

/**
 * The **classes** of the usage confidence.
 */
export const USAGE_CONFIDENCE = Object.freeze({
  /** Every request reported its usage: the sum is exact. */
  EXACT: 'exact-complete-usage',
  /** The request provably never left the machine: its consumption is null. */
  NOT_DISPATCHED: 'not-dispatched',
  /** The request left the machine and reported no usage: the sum is a lower bound. */
  DISPATCHED_WITHOUT_USAGE: 'dispatched-without-usage',
  /** The sum is a lower bound, and the bound is **proven**. */
  LOWER_BOUND: 'mathematical-lower-bound',
  /** The state of the request cannot be reconstructed: no statement is possible. */
  UNKNOWN_HISTORY: 'unknown-request-history',
});

/**
 * The **outcome** of a permit which was never settled.
 *
 * The ledger writes it when the permit is taken; the settlement
 * overwrites it. A permit which still carries it was **never settled**,
 * and its dispatch state is unknown.
 */
const RESERVED_OUTCOME = 'reserved';

/**
 * The **classification** of one request.
 *
 * The classification is derived from the ledger alone. A figure the
 * route did not report stays UNKNOWN: it is never completed with a
 * zero, and it is never imputed.
 *
 * @param {object} attempt the attempt of the ledger
 * @returns {object} the classification
 */
export function classifyRequest(attempt) {
  const source = attempt ?? {};
  const usage = source.usage ?? null;
  const dispatched = source.dispatched ?? null;
  const settled = source.outcome !== RESERVED_OUTCOME && source.unreadable !== true;
  if (source.unreadable === true) {
    return {
      class: USAGE_CONFIDENCE.UNKNOWN_HISTORY,
      dispatched: null,
      usage: null,
      reason: 'the permit file could not be read: neither its dispatch nor its usage is known',
    };
  }
  if (settled !== true) {
    return {
      class: USAGE_CONFIDENCE.UNKNOWN_HISTORY,
      dispatched: null,
      usage: null,
      reason: 'the permit was never settled: whether the request left the machine is unknown',
    };
  }
  if (dispatched === false) {
    return {
      class: USAGE_CONFIDENCE.NOT_DISPATCHED,
      dispatched: false,
      usage: null,
      reason: 'the request never left the machine: the provider consumed nothing',
    };
  }
  if (usage !== null && usage !== undefined) {
    // The route reported the usage: the request left the machine. The
    // dispatch flag of a permit which predates it is not needed.
    return {
      class: USAGE_CONFIDENCE.EXACT,
      dispatched: true,
      usage,
      reason: 'the request left the machine and reported its usage',
    };
  }
  if (dispatched === true) {
    return {
      class: USAGE_CONFIDENCE.DISPATCHED_WITHOUT_USAGE,
      dispatched: true,
      usage: null,
      reason: 'the request left the machine and reported no usage: its consumption stays UNKNOWN',
    };
  }
  // The permit does not say whether the request left the machine: its
  // state is not reconstructable.
  return {
    class: USAGE_CONFIDENCE.UNKNOWN_HISTORY,
    dispatched: null,
    usage: null,
    reason: 'the permit does not say whether the request left the machine',
  };
}

/**
 * The **confidence** of one arm.
 *
 * @param {object[]} attempts the attempts of the arm, from the ledger
 * @returns {object} the confidence of the arm
 */
export function usageConfidenceOf(attempts) {
  const spent = (Array.isArray(attempts) ? attempts : [])
    .filter((attempt) => attempt.spent !== false);
  const classified = spent.map(classifyRequest);
  const count = (name) => classified.filter((entry) => entry.class === name).length;
  const exact = count(USAGE_CONFIDENCE.EXACT);
  const notDispatched = count(USAGE_CONFIDENCE.NOT_DISPATCHED);
  const withoutUsage = count(USAGE_CONFIDENCE.DISPATCHED_WITHOUT_USAGE);
  const unknown = count(USAGE_CONFIDENCE.UNKNOWN_HISTORY);
  let cls = USAGE_CONFIDENCE.EXACT;
  let reason = 'every request of the arm reported its usage: the sum of the arm is exact';
  if (unknown > 0) {
    cls = USAGE_CONFIDENCE.UNKNOWN_HISTORY;
    reason = `${unknown} request(s) of the arm have no reconstructable state: the sum of the arm is not even a lower bound`;
  } else if (withoutUsage > 0) {
    cls = USAGE_CONFIDENCE.LOWER_BOUND;
    reason = `${withoutUsage} request(s) of the arm left the machine without reporting a usage: the sum of the arm is a lower bound`;
  }
  return {
    class: cls,
    requests: spent.length,
    exact,
    notDispatched,
    dispatchedWithoutUsage: withoutUsage,
    unknownHistory: unknown,
    // A request which provably never left the machine consumed
    // nothing: it does **not** make the sum of the arm a lower bound.
    sumIsExact: unknown === 0 && withoutUsage === 0,
    sumIsLowerBound: unknown === 0 && withoutUsage > 0,
    // The sum can only be **proven** a lower bound when every hole
    // belongs to the arm which can only make the difference larger.
    lowerBoundIsProven: unknown === 0 && withoutUsage > 0,
    perRequest: classified,
    reason,
    note: 'a request which never left the machine is not a hole: its consumption is null and not an unknown figure',
  };
}

/**
 * The **comparison** of the confidences of two arms.
 *
 * The classes decide what the comparison may say:
 *
 * - two exact arms: the change is **measured**;
 * - a hole in the **bypass** arm alone: the saving is at least the
 *   measured difference — the bound is **proven**;
 * - a hole in the **MCO** arm: the difference can only shrink, and
 *   nothing is proven;
 * - an unclear history in either arm: **no** statement is possible.
 *
 * @param {object} armA the confidence of the bypass arm
 * @param {object} armB the confidence of the MCO arm
 * @returns {object} the comparison
 */
export function compareConfidence(armA, armB) {
  const a = armA ?? null;
  const b = armB ?? null;
  if (a === null || b === null) {
    return {
      class: USAGE_CONFIDENCE.UNKNOWN_HISTORY,
      measurable: false,
      proven: false,
      reason: 'one of the arms of the pair has no classification',
    };
  }
  const unclear = a.unknownHistory > 0 || b.unknownHistory > 0;
  if (unclear) {
    return {
      class: USAGE_CONFIDENCE.UNKNOWN_HISTORY,
      measurable: false,
      proven: false,
      reason: `the request history of the pair is not reconstructable (${a.unknownHistory} in the bypass arm, ${b.unknownHistory} in the MCO arm): no statement about the token change is possible`,
    };
  }
  if (a.sumIsExact === true && b.sumIsExact === true) {
    return {
      class: USAGE_CONFIDENCE.EXACT,
      measurable: true,
      proven: true,
      reason: 'both arms reported every usage: the token change is measured',
    };
  }
  const holeInA = a.dispatchedWithoutUsage > 0;
  const holeInB = b.dispatchedWithoutUsage > 0;
  if (holeInA === true && holeInB === false) {
    return {
      class: USAGE_CONFIDENCE.LOWER_BOUND,
      measurable: false,
      proven: true,
      reason: 'the only missing usage belongs to the bypass arm: the saving is at least the measured difference, and the bound is proven',
    };
  }
  if (holeInB === true && holeInA === false) {
    return {
      class: USAGE_CONFIDENCE.LOWER_BOUND,
      measurable: false,
      proven: false,
      reason: 'the only missing usage belongs to the MCO arm: the difference can only shrink, and nothing is proven',
    };
  }
  return {
    class: USAGE_CONFIDENCE.LOWER_BOUND,
    measurable: false,
    proven: false,
    reason: 'both arms have a request without a usage: neither the difference nor its bound is proven',
  };
}

/**
 * Reads the **attempts** of a ledger directory.
 *
 * @param {string} ledgerDirectory the directory of the ledger
 * @returns {Promise<object[]>} the attempts
 */
export async function attemptsOf(ledgerDirectory) {
  const attempts = [];
  const names = (await readdir(path.join(ledgerDirectory, 'permits'))).sort();
  for (const name of names) {
    const record = JSON.parse(await readFile(path.join(ledgerDirectory, 'permits', name), 'utf8'));
    attempts.push({
      index: record.index,
      purpose: record.purpose,
      outcome: record.outcome,
      status: record.status ?? null,
      arm: record.arm ?? null,
      usage: record.usage ?? null,
      dispatched: record.dispatched ?? null,
      spent: record.outcome !== 'refused',
      at: record.at ?? null,
      settledAt: record.settledAt ?? null,
    });
  }
  return attempts;
}

/**
 * The **entry point** of the script: it classifies the ledgers of the
 * archived runs, **read only**.
 *
 * @returns {Promise<void>} nothing
 */
async function main() {
  const roots = [
    { label: 'E3 Nr. 12', directory: path.resolve(SRC_DIR, '../artifacts/tk14-e3-12/egress-ledger') },
    { label: 'E3 Nr. 14', directory: path.resolve(SRC_DIR, '../artifacts/tk14-e3-14/egress-ledger') },
  ];
  const report = [];
  for (const root of roots) {
    try {
      const attempts = await attemptsOf(root.directory);
      const arms = {};
      for (const attempt of attempts) {
        const arm = attempt.arm ?? '?';
        arms[arm] = arms[arm] ?? [];
        arms[arm].push(attempt);
      }
      const confidences = Object.fromEntries(
        Object.entries(arms).map(([arm, list]) => [arm, usageConfidenceOf(list)]),
      );
      const comparison = compareConfidence(confidences.A ?? null, confidences.B ?? null);
      report.push({ label: root.label, directory: root.directory, attempts: attempts.length, arms: confidences, comparison });
    } catch (error) {
      report.push({ label: root.label, directory: root.directory, error: error.message });
    }
  }
  if (process.argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return;
  }
  for (const entry of report) {
    process.stdout.write(`${entry.label} (${entry.directory})\n`);
    if (entry.error !== undefined) {
      process.stdout.write(`      ${entry.error}\n`);
      continue;
    }
    for (const [arm, confidence] of Object.entries(entry.arms)) {
      process.stdout.write(`      arm ${arm}: ${confidence.class} — ${confidence.reason}\n`);
    }
    process.stdout.write(`      comparison: ${entry.comparison.class} — ${entry.comparison.reason}\n`);
  }
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) await main();
