#!/usr/bin/env node
/**
 * TK-14 / R21 — der **Pilotplan** des autonomen A/B-Piloten.
 *
 * Das R20-Protokoll beschreibt das **vollständige** Experiment: drei
 * Aufgaben, 20 Wiederholungen je Aufgabe, 60 Slots, 120 Arme, 4 800
 * Anfragen. Der R21-Auftrag fragt nach einem **kleinen autonomen
 * Pilot**: drei Aufgaben, fünf Wiederholungen je Aufgabe, 15 A/B-Paare.
 *
 * Dieser Auftrag ändert **nichts** am R20-Protokoll: nicht die Metrik,
 * nicht die Effektgröße, nicht die Aggregation, nicht das Intervall, nicht
 * das Qualitätskriterium, nicht die Vertrauensklassen. Der Pilot ist
 * **derselbe** Versuch, auf eine kleinere Zahl von Slots reduziert. Er
 * ist deshalb als **`buildPlan()` des R20 mit `repetitions: 5`**
 * darstellbar und nicht als eigener Versuch.
 *
 * ## Was der Pilot leisten kann — und was nicht
 *
 * Der Pilot ist **keine** Wirksamkeitsstudie. Er ist eine **Plausibilitäts-
 * und Kostenstudie**: er zeigt, ob die Kette (Ablauf, Isolation, Abrechnung,
 * Diagnostik, Auswertung) an einem echten Host mit echten Anfragen trägt,
 * wie viel Verbrauch ein Slot tatsächlich kostet und ob die Stopp-
 * bedingungen in der Praxis greifen.
 *
 * Aus fünf Wiederholungen je Aufgabe lässt sich **kein** Wirksamkeitsclaim
 * ableiten: die geforderte Zahl für einen belastbaren Claim ist 20 (bei
 * 15 % angenommener Streuung). Der Pilot ist deshalb so gebaut, dass er
 * **gar nicht** in die Lage kommt, einen solchen Claim zu tragen — die
 * Auswertung meldet ihn als **unterdimensioniert** und verweigert ihn.
 *
 * ## Das Budget: Herleitung statt Übernahme
 *
 * Die 4 800 Anfragen des R20 sind **120 × 40**. Sie folgen aus der
 * Wiederholungszahl (20 je Aufgabe) und einem **fail-closed** Limit von
 * 40 Anfragen je Arm. Für den Pilot wird **nicht** dieselbe Zahl
 * heruntergerechnet — das wäre eine Wette auf einen Verbrauch, der nicht
 * gemessen ist. Stattdessen wird das Limit je Arm aus dem **beobachteten**
 * Verbrauch der beiden echten Läufe abgeleitet:
 *
 * | Lauf | Arm A (Bypass) | Arm B (MCO) | Summe je Slot |
 * |---|---|---|---|
 * | E3 Nr. 12 | 6 | 2 | 8 |
 * | E3 Nr. 14 | 4 | 6 | 10 |
 *
> Der beobachtete Höchstwert je Arm ist **6**. Das Limit je Arm wird
> auf **12** gesetzt: der doppelte Höchstwert. Das ist konservativ
> genug, um einen Arm zu tragen, der mehr als die Hälfte des
> beobachteten Maximums braucht (der MCO-Arm des Laufs E3 Nr. 14
> brauchte **6** Anfragen für dieselbe Aufgabe, die der Bypass-Arm mit
> **4** schaffte), und eng genug, um einen runaway Slot zu stoppen.
 *
 * **Keine Übertragung früherer E3-Freigaben.** Die Freigaben E3 Nr. 12 und
 * E3 Nr. 14 galten **je einem** Paar mit 12/24 Anfragen. Sie werden auf
 * dieses Budget **nicht** übertragen: der Pilot braucht eine **eigene**
 * Freigabe.
 *
 * @module scripts/tk14-r21-pilot-plan
 */

import { createHash } from 'node:crypto';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

import { R14_TASK_IDS } from './tk14-r14-task-fixtures.mjs';
import {
  R20_ARMS,
  R20_DEFAULTS,
  R20_PRIMARY_METRIC,
  R20_STATISTICS,
  buildPlan,
  requiredRepetitions,
} from './tk14-r20-protocol.mjs';

/**
 * The **seed** of the pilot.
 *
 * The pilot is a **different experiment** from the full R20 run: it has
 * five repetitions instead of twenty. It therefore has its own seed and
 * its own digest, and a pilot plan is never compared with a full plan.
 */
export const R21_SEED = 'mco-r21-pilot-autonomous-evaluation-v1';

/**
 * The **scope** of the pilot.
 *
 * Three tasks of R20, five repetitions each, fifteen paired slots. The
 * fixtures, the model parameters and the compression strategies are
 * **unchanged** — the pilot changes the *number of slots*, nothing else.
 */
export const R21_SCOPE = Object.freeze({
  /** The three R20 tasks, unchanged. */
  tasks: R14_TASK_IDS,
  /** The repetitions per task. */
  repetitions: 5,
  /** The slots: three tasks times five repetitions. */
  slots: R14_TASK_IDS.length * 5,
  /** The arms: two per slot. */
  arms: R14_TASK_IDS.length * 5 * 2,
  /** The pairs: one slot is one A/B pair. */
  pairs: R14_TASK_IDS.length * 5,
});

/**
 * The **observed** consumption of the two real live runs.
 *
 * These are the only two real autonomous A/B runs which exist. Every
 * number below is read from the artefacts of the runs, not estimated.
 *
 * | run | arm A requests | arm B requests | slot total |
 * |---|---|---|---|
 * | E3 Nr. 12 | 6 | 2 | 8 |
 * | E3 Nr. 14 | 4 | 6 | 10 |
 *
 * The requests of the bypass arm and of the MCO arm are counted as the
 * ledger counts them: an attempt which was reserved but never settled
 * **is** counted, because it may have left the machine.
 */
export const R21_OBSERVED_CONSUMPTION = Object.freeze([
  Object.freeze({
    run: 'e3-12',
    taskId: 'tk14-r14-a-log-diagnosis',
    arms: Object.freeze({
      A: Object.freeze({ requests: 6, answered: 5, withoutUsage: 1, tokens: 22749, cacheRead: 15744 }),
      B: Object.freeze({ requests: 2, answered: 2, withoutUsage: 0, tokens: 6509, cacheRead: 1358 }),
    }),
    slotTotal: 8,
    source: 'artifacts/tk14-e3-12/live-evaluation.json',
  }),
  Object.freeze({
    run: 'e3-14',
    taskId: 'tk14-r14-a-log-diagnosis',
    arms: Object.freeze({
      A: Object.freeze({ requests: 4, answered: 3, withoutUsage: 1, tokens: 17687, cacheRead: 16189 }),
      B: Object.freeze({ requests: 6, answered: 6, withoutUsage: 0, tokens: 19162, cacheRead: 13676 }),
    }),
    slotTotal: 10,
    source: 'artifacts/tk14-e3-14/live-evaluation.json',
  }),
]);

/**
 * The **hard request limit** of one arm of the pilot.
 *
 * The derivation is the point of this constant, so it is computed and not
 * written down as a magic number: twice the observed maximum of a single
 * arm over the two real runs.
 */
export const R21_REQUESTS_PER_ARM = Object.freeze(
  Math.max(...R21_OBSERVED_CONSUMPTION.flatMap((run) => [
    run.arms[R20_ARMS.BYPASS].requests,
    run.arms[R20_ARMS.MCO].requests,
  ])) * 2,
);

/**
 * The **observed maximum** of the consumption of a single arm.
 */
export const R21_OBSERVED_MAX_PER_ARM = Object.freeze(
  Math.max(...R21_OBSERVED_CONSUMPTION.flatMap((run) => [
    run.arms[R20_ARMS.BYPASS].requests,
    run.arms[R20_ARMS.MCO].requests,
  ])),
);

/**
 * The **expected** consumption of the pilot, at the observed rate.
 *
 * This is the *expected* value, not the maximum. It is reported beside
 * the maximum and never substituted for it.
 */
export const R21_EXPECTED_REQUESTS = Object.freeze(
  R21_OBSERVED_CONSUMPTION.reduce((sum, run) => sum + run.slotTotal, 0)
  / R21_OBSERVED_CONSUMPTION.length * R21_SCOPE.slots,
);

/**
 * The **hard maximum** of the pilot: the ledger refuses the request which
 * would exceed it.
 */
export const R21_MAX_REQUESTS = Object.freeze(R21_SCOPE.arms * R21_REQUESTS_PER_ARM);

/**
 * The **stop conditions** of the pilot.
 *
 * Every condition is **technical**: it watches the state of the run, not
 * its result. A stop condition never looks at the effectiveness — that
 * would be efficacy peeking, and the R20 forbids it.
 *
 * | # | condition | fires when | why |
 * |---|---|---|---|
 * | S1 | **Provider usage stays missing** | three consecutive arms of a slot report no usage at all | the run would produce holes in every sum; the token count would be a lower bound everywhere and nothing would be measurable |
 * | S2 | **The provider does not report a usage** | the share of requests without a usage exceeds 20 % over the run so far | the same hole, seen early and in proportion |
 * | S3 | **The route drifts** | a response carries a model other than the pinned one | the comparison would no longer be the comparison which was planned |
 * | S4 | **The host aborts repeatedly** | two consecutive slots end in an aborted arm | the host is unstable; the remaining slots would measure the instability |
 * | S5 | **The ledger refuses a request** | the arm limit of 12 is reached | the arm wanted more than the double of the observed maximum; the slot is not a measurement but a runaway |
 * | S6 | **The treatment is not applied** | an MCO arm completes without a single compression | the treatment was not in effect; the pair compares two bypass arms |
 * | S7 | **The quality criterion fails** | the checker of the task does not pass in an arm | the pair is no longer a comparison of equal work; the slot is excluded and, if it repeats, the run stops |
 */
export const R21_STOP_CONDITIONS = Object.freeze([
  Object.freeze({
    id: 'S1-missing-usage-streak',
    kind: 'technical',
    watches: 'the provider usage of the arms',
    fires: 'three consecutive arms of a slot report no usage at all',
    action: 'stop the pilot; the run is reported as a run without measurements',
  }),
  Object.freeze({
    id: 'S2-missing-usage-share',
    kind: 'technical',
    watches: 'the share of requests without a usage',
    fires: 'the share exceeds 20 % over the requests of the run so far',
    action: 'stop the pilot; the token balance is a lower bound, not a measurement',
  }),
  Object.freeze({
    id: 'S3-route-drift',
    kind: 'technical',
    watches: 'the model of every response',
    fires: 'a response carries a model other than the pinned one',
    action: 'stop the pilot; the comparison would no longer be the planned one',
  }),
  Object.freeze({
    id: 'S4-host-abort-streak',
    kind: 'technical',
    watches: 'the outcome of the arms',
    fires: 'two consecutive slots end in an aborted arm',
    action: 'stop the pilot; the host is unstable and the remaining slots would measure the instability',
  }),
  Object.freeze({
    id: 'S5-arm-limit-reached',
    kind: 'technical',
    watches: 'the ledger of the arm',
    fires: 'the arm limit of 12 is reached and the ledger refuses a request',
    action: 'stop the pilot; the arm wanted more than twice the observed maximum',
  }),
  Object.freeze({
    id: 'S6-treatment-not-applied',
    kind: 'technical',
    watches: 'the compression diagnostics of the MCO arms',
    fires: 'an MCO arm completes without a single compression',
    action: 'stop the pilot; the treatment was not in effect and the pair compares two bypass arms',
  }),
  Object.freeze({
    id: 'S7-quality-criterion',
    kind: 'technical',
    watches: 'the checker of the task',
    fires: 'the checker of the task does not pass in an arm of the second consecutive slot',
    action: 'stop the pilot; the tasks are no longer comparable between the arms',
  }),
]);

/**
 * The **diagnostics** of the pilot.
 *
 * The diagnostics are **passive**: they read what the transport and the
 * ledger already wrote. They issue **no** request of their own — a probe
 * would consume budget and would worsen the very balance the pilot
 * reports.
 */
export const R21_DIAGNOSTICS = Object.freeze([
  Object.freeze({
    id: 'cache-state-per-arm',
    question: 'was the cache state of the arm fresh or warm?',
    observable: 'not-observable-with-the-current-tooling',
    detail:
      'the provider reports the cache tokens of every response, but nothing in the repository '
      + 'establishes the cache state of an arm: there is no per-arm prefix, no cold-start '
      + 'measurement and no cache probe. The R20 condition B ("verified cache state per arm") '
      + 'is therefore not satisfiable today. The two real runs show why: their first request of '
      + 'a measured arm already read a cache prefix (128 and 159 tokens), because the preflight '
      + 'of the same run had already made 5 wire requests against the same live route before the '
      + 'measured arm began. A fresh cache state per arm would require taking the warming '
      + 'requests out of the cache path — an open decision about the shape of the run, not a '
      + 'measurement. The pilot records the cache usage per arm as a measured covariate and '
      + 'labels the cache state as UNKNOWN.',
    consequence:
      'the primary metric stays valid, because it includes the cache tokens; the cache share '
      + 'and the costs of an arm stay unproven.',
  }),
  Object.freeze({
    id: 'aborted-requests-separate',
    question: 'which requests were answered and which were aborted?',
    observable: 'observable',
    detail:
      'the ledger records the outcome of every attempt. The aborted requests are counted '
      + 'separately from the answered ones and are never merged into the token sum.',
    consequence: 'the consumption balance names both figures.',
  }),
  Object.freeze({
    id: 'no-imputation',
    question: 'what happens to a request whose usage is missing?',
    observable: 'observable',
    detail:
      'a request which left the machine without a usage stays a hole. The sum of the arm is a '
      + 'lower bound, the slot is excluded from the effect estimate, and the tokens are '
      + 'missing — not zero.',
    consequence: 'the R19 confidence classes decide what may be said.',
  }),
]);

/**
 * The **cost** of the pilot.
 *
 * The route is a **subscription** route: within the plan quota it reports
 * a cost of `0` structurally. Above the quota it would be metered. The
 * price list of the route is `0.3 / 1.2` USD per million input / output
 * tokens.
 *
 * The figures below are therefore **not** a cost statement: they are the
 * token volumes the hard maximum could correspond to, priced at the
 * public list price, so that the *size* of the risk is visible.
 */
export const R21_COST_MODEL = Object.freeze({
  route: 'manifest/minimax/MiniMax-M3-subscription',
  pricePerMillionInputUsd: 0.3,
  pricePerMillionOutputUsd: 1.2,
  withinQuotaCostUsd: 0,
  aboveQuota: 'metered',
  note:
    'the route reports a cost of 0 within the plan quota; above the quota it is metered. '
    + 'The pilot cannot bound that risk: there is no dollar figure on a flat-rate route which '
    + 'could be checked against a limit (FLAT_RATE_GAP). The bound is the provider quota.',
  sizes: {
    note:
      'the token volumes of the expected run and of the maximum case, priced at the list price. '
      + 'These are the SIZE of the risk, not a cost statement: the route reports 0 inside the '
      + 'quota, and the actual billing data (E1) does not exist.',
    expected: {
      tokensPerArm: Math.round(
        R21_OBSERVED_CONSUMPTION.reduce((sum, run) => sum + run.arms.A.tokens + run.arms.B.tokens, 0)
        / (R21_OBSERVED_CONSUMPTION.length * 2),
      ),
      tokensTotal: Math.round(
        R21_OBSERVED_CONSUMPTION.reduce((sum, run) => sum + run.arms.A.tokens + run.arms.B.tokens, 0)
        / (R21_OBSERVED_CONSUMPTION.length * 2),
      ) * R21_SCOPE.arms,
    },
    maximum: {
      note:
        'the conservative bound: every arm at its limit of 12 requests, extrapolated with the '
        + 'highest observed token rate per request (22749 tokens at 6 requests, the bypass arm '
        + 'of the run of the 12th November)',
      tokensPerArm: Math.round(
        Math.max(...R21_OBSERVED_CONSUMPTION.flatMap((run) => [run.arms.A, run.arms.B])
          .map((arm) => arm.tokens / arm.requests)) * R21_REQUESTS_PER_ARM,
      ),
    },
  },
});

/**
 * The **expected token volume** of the pilot.
 *
 * The mean token sum of an arm over the two real runs is the best
 * available estimate of the volume a slot consumes.
 */
export const R21_EXPECTED_TOKENS = Object.freeze({
  perArm: Math.round(
    R21_OBSERVED_CONSUMPTION.reduce((sum, run) => sum + run.arms.A.tokens + run.arms.B.tokens, 0)
    / (R21_OBSERVED_CONSUMPTION.length * 2),
  ),
  note:
    'the mean of the observed token sums of the two real arms; the hard maximum in requests '
    + 'and the expected consumption in tokens are two different figures and are not interchanged',
});

/**
 * The digest of a value.
 *
 * @param {unknown} value
 * @returns {string} the SHA-256 of the canonical JSON
 */
const hash = (value) => createHash('sha256').update(JSON.stringify(value)).digest('hex');

/**
 * Builds the **plan** of the pilot.
 *
 * The plan is the R20 plan with five repetitions and the pilot seed. The
 * budget of the plan carries the **pilot** limit, which is derived from
 * the observed consumption and not copied from the full experiment.
 *
 * @param {object} [options]
 * @param {string} [options.seed] the seed of the randomisation
 * @returns {object} the plan
 */
export function buildPilotPlan({ seed = R21_SEED } = {}) {
  const plan = buildPlan({ seed, tasks: R21_SCOPE.tasks, repetitions: R21_SCOPE.repetitions });
  const pilot = {
    ...plan,
    version: 'r21-pilot-v1',
    budget: {
      ...plan.budget,
      requestsPerArm: R21_REQUESTS_PER_ARM,
      maxRequests: R21_MAX_REQUESTS,
      overheadRequests: 0,
    },
    pilot: {
      kind: 'plausibility-and-cost-pilot',
      efficacyClaimAllowed: false,
      efficacyClaimReason:
        'five repetitions per task cannot carry a benefit claim; the R20 requires twenty at an '
        + 'assumed paired coefficient of variation of 15 %. The pilot reports the measurement '
        + 'and its limits, never an efficacy statement.',
      claimableRepetitions: R20_DEFAULTS.repetitions,
      pilotRepetitions: R21_SCOPE.repetitions,
    },
  };
  return { ...pilot, digest: hash(pilot) };
}

/**
 * The **balance** of the arm order of the plan.
 *
 * The pilot balances the order per task: with an odd number of
 * repetitions the last slot of a task is drawn at random, and the whole
 * order is shuffled. The check proves that the plan is not systematically
 * favouring one arm.
 *
 * @param {object} plan the plan
 * @returns {object} the balance
 */
export function armOrderBalance(plan) {
  const byTask = {};
  for (const cell of plan.cells) {
    const entry = byTask[cell.taskId] ?? { bypassFirst: 0, mcoFirst: 0 };
    if (cell.order[0] === R20_ARMS.BYPASS) entry.bypassFirst += 1;
    else entry.mcoFirst += 1;
    byTask[cell.taskId] = entry;
  }
  const rows = Object.entries(byTask).map(([taskId, entry]) => ({
    taskId,
    bypassFirst: entry.bypassFirst,
    mcoFirst: entry.mcoFirst,
    balanced: Math.abs(entry.bypassFirst - entry.mcoFirst) <= 1,
  }));
  return {
    rows,
    balanced: rows.every((row) => row.balanced),
    note:
      'with an odd number of repetitions the difference of one slot per task is unavoidable; '
      + 'the seed decides which arm takes it, and the order is randomised inside the balance',
  };
}

/**
 * The **power** of the pilot design.
 *
 * The pilot does not aim for a power. The figure is reported because it
 * is the honest statement of what five repetitions per task can see: at
 * the assumed 15 % paired spread, twenty repetitions would be needed for
 * the 10 % effect. The pilot reaches far less, and that is the point.
 *
 * @returns {object} the power of the design
 */
export function pilotPower() {
  const sd = R20_STATISTICS.assumedPairedCv * R20_DEFAULTS.assumedBaselineTokens;
  const effect = R20_STATISTICS.minimumRelevantEffect * R20_DEFAULTS.assumedBaselineTokens;
  const required = requiredRepetitions({ sd, effect });
  return {
    requiredRepetitions: required.n,
    required,
    pilotRepetitions: R21_SCOPE.repetitions,
    shortfall: required.n - R21_SCOPE.repetitions,
    sd,
    effect,
    note:
      'the required figure is the R20 figure for a claim at 10 % effect and 15 % paired spread. '
      + 'The pilot is short of it by design: the pilot measures the method, not the effect.',
  };
}

/**
 * The **report** of the pilot.
 *
 * The report is the complete, offline description of what the pilot would
 * do: the scope, the budget with its three separate figures (hard
 * maximum, expected consumption, possible cost), the diagnostics, the
 * stop conditions and the statement that no efficacy may be derived.
 *
 * @returns {object} the report
 */
export function pilotReport() {
  const plan = buildPilotPlan();
  const balance = armOrderBalance(plan);
  const perSlotExpected = R21_EXPECTED_REQUESTS / R21_SCOPE.slots;
  return {
    plan,
    scope: {
      ...R21_SCOPE,
      fixtures: plan.fixtures,
      model: plan.model,
      cachePolicy: plan.cachePolicy,
      stop: plan.stop,
      unchanged: [
        'the fixtures of the three tasks',
        'the model parameters',
        'the compression strategies',
        'the primary metric and the effect size',
        'the aggregation and the interval',
        'the quality criterion',
        'the R19 confidence classes',
      ],
      freshPerArm: [
        'the agent home',
        'the workspace',
        'the store',
        'the LOCALAPPDATA',
        'the session',
      ],
    },
    budget: {
      hardMaximumRequests: R21_MAX_REQUESTS,
      requestsPerArm: R21_REQUESTS_PER_ARM,
      arms: R21_SCOPE.arms,
      expectedRequests: Math.round(R21_EXPECTED_REQUESTS),
      expectedRequestsPerSlot: Math.round(perSlotExpected),
      expectedTokens: R21_EXPECTED_TOKENS,
      overheadRequests: 0,
      derivation: {
        observedMaxPerArm: R21_OBSERVED_MAX_PER_ARM,
        observedRuns: R21_OBSERVED_CONSUMPTION,
        rule: 'the limit of an arm is twice the observed maximum of an arm over the two real runs',
        note:
          'the 4 800 requests of the R20 are 120 arms times 40. They are NOT scaled down to the '
          + 'pilot: the pilot derives its limit from the observed consumption instead.',
        corroboration: {
          source: 'docs/development/tk14-r18-autonomous-benchmark-stability.md §6',
          finding:
            'the R18 independently recommends a hard limit of 12 requests per arm for a live A/B. '
            + 'Its measured value was 4 requests per arm on the offline run; the limit of 12 was '
            + 'three times that measurement.',
          note:
            'the pilot limit of 12 per arm coincides with the R18 recommendation, but the two '
            + 'reach it by different routes: the R18 triples its own offline measurement, the '
            + 'pilot doubles the maximum of an arm over the two real live runs (6). They are '
            + 'independent grounds for the same figure.',
        },
      },
      cost: R21_COST_MODEL,
      priorApprovals: {
        transferred: false,
        note:
          'the E3 approvals of the runs of the 12th and the 14th November covered one pair each '
          + 'with 12 requests per arm. They are not carried over: the pilot needs its own approval.',
      },
    },
    diagnostics: R21_DIAGNOSTICS,
    stopConditions: R21_STOP_CONDITIONS,
    balance,
    power: pilotPower(),
    claim: {
      efficacyClaimAllowed: false,
      reason:
        'five repetitions per task cannot carry a benefit claim. The pilot measures the method '
        + 'and the consumption; the claim about the effectiveness of MCO remains open.',
      requirement: {
        repetitionsPerTask: R20_DEFAULTS.repetitions,
        assumedPairedCv: R20_STATISTICS.assumedPairedCv,
        minimumRelevantEffect: R20_STATISTICS.minimumRelevantEffect,
        note: 'the R20 raises the repetitions to fifty if the first block shows a spread of 25 %',
      },
    },
    primaryMetric: R20_PRIMARY_METRIC,
    stop: 'fixed-slots-no-replacement-no-efficacy-peeking',
  };
}

/**
 * The **entry point** of the script: it prints the pilot plan, the budget
 * and the stop conditions. It contacts nothing.
 *
 * @param {string[]} argv the command line
 * @returns {object} the report
 */
function main(argv = []) {
  const report = pilotReport();
  if (argv.includes('--json')) {
    process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
    return report;
  }
  process.stdout.write(`seed              ${report.plan.seed}\n`);
  process.stdout.write(`digest            ${report.plan.digest}\n`);
  process.stdout.write(`tasks             ${report.scope.tasks.length} x ${report.scope.repetitions} repetitions\n`);
  process.stdout.write(`pairs             ${report.scope.pairs} (${report.scope.slots} slots, ${report.scope.arms} arms)\n`);
  process.stdout.write(`hard maximum      ${report.budget.hardMaximumRequests} requests `
    + `(${report.budget.arms} arms x ${report.budget.requestsPerArm})\n`);
  process.stdout.write(`expected          ~${report.budget.expectedRequests} requests `
    + `(~${report.budget.expectedRequestsPerSlot} per slot)\n`);
  process.stdout.write(`order balanced    ${report.balance.balanced ? 'yes' : 'NO'}\n`);
  process.stdout.write(`efficacy claim    not allowed (${report.scope.repetitions} of `
    + `${report.claim.requirement.repetitionsPerTask} repetitions)\n`);
  for (const condition of report.stopConditions) {
    process.stdout.write(`stop ${condition.id.padEnd(28)} ${condition.fires}\n`);
  }
  return report;
}

const isMain = fileURLToPath(import.meta.url) === path.resolve(process.argv[1] ?? '');
if (isMain) main(process.argv.slice(2));
