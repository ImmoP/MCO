#!/usr/bin/env node
/**
 * TK-14 / R26 — die **Pilotfreigabe** des nächsten kleinen A/B-Laufs.
 *
 * ## Der Ausgangspunkt
 *
 * Der R25-Smoke-Test hat **0 von 6** Paaren verwertbar. Sechs Arme von
 * zwölf haben die Qualitätsprüfung nicht bestanden, ein Arm war technisch
 * ungültig, und fünf Requests haben eine unbekannte Usage. Das R26 hat
 * die sechs Qualitätsfehler **klassifiziert** (siehe den R26-Bericht) und
 * die Prüfer **unabhängig** kontrolliert.
 *
 * Der nächste Lauf ist deshalb **klein** und **hart begrenzt**, und er
 * trägt **keine** Wirkungsaussage: er prüft, ob die **Kette** trägt, und
 * ob die **Qualität** der Aufgaben gehalten wird.
 *
 * ## Die Gates — **vor** dem Lauf festgelegt
 *
 * | # | Gate | Was es verlangt |
 * |---|---|---|
 * | **QG1** | **Qualität je Arm** | jeder Arm besteht die Prüfer seiner Aufgabe |
 * | **QG2** | **Usage vollständig** | beide Arme eines Paares melden **jede** Usage |
 * | **QG3** | **Isolation** | der Bypass-Arm mutiert nichts |
 * | **QG4** | **technische Gültigkeit** | der Host endete sauber (`hostRan`) |
 * | **QG5** | **kein abgeschnittener Request** | kein Arm trägt eine unbekannte Usage |
 *
 * ## Die Stop-Regeln — **fail-closed**
 *
 * Der Lauf **stoppt sofort**, wenn eines der Ereignisse eintritt. Jede
 * Regel nennt den **Grund**, damit der Abbruch im Protokoll lesbar ist.
 *
 * | # | Ereignis | Wirkung |
 * |---|---|---|
 * | **S1** | ein Arm erreicht sein **Request-Limit** | Stopp — das Limit war zu knapp |
 * | **S2** | ein Request wird **abgeschnitten** | Stopp — die Usage ist unbekannt |
 * | **S3** | ein Arm endet **nicht sauber** | Stopp — der Arm ist ungültig |
 * | **S4** | die **Isolation** bricht | Stopp — der Konfund ist zurück |
 * | **S5** | ein Arm besteht die **Qualität nicht** | Stopp — die Aufgabe ist ungeeignet |
 * | **S6** | der **Bypass-Arm** komprimiert | Stopp — die Behandlung ist nicht isoliert |
 *
 * Die Regel **S6** ist die Umkehrung des R25-Befunds H3: eine *unprofitabele*
 * Ablehnung der Strategie ist **kein** Fehler — sie ist der Normalfall in
 * der Schicht `non-compressible-coding`. Ein **erfolgreich komprimierter**
 * Bypass-Arm bedeutet dagegen, dass die Palette **nicht** asymmetrisch
 * war — und **das** wäre ein Fehler.
 *
 * @module scripts/tk14-r26-pilot
 */

import { createHash } from 'node:crypto';

import { R25_TASKS } from './tk14-r25-task-suite.mjs';

/**
 * The **codes** of the pilot gates.
 */
export const R26_PILOT_CODES = Object.freeze({
  QUALITY_FAILED: 'MCO_R26_PILOT_QUALITY_FAILED',
  USAGE_INCOMPLETE: 'MCO_R26_PILOT_USAGE_INCOMPLETE',
  ISOLATION_BROKEN: 'MCO_R26_PILOT_ISOLATION_BROKEN',
  TECHNICALLY_INVALID: 'MCO_R26_PILOT_TECHNICALLY_INVALID',
  ARM_LIMIT_REACHED: 'MCO_R26_PILOT_ARM_LIMIT_REACHED',
  REQUEST_INTERRUPTED: 'MCO_R26_PILOT_REQUEST_INTERRUPTED',
  BYPASS_COMPRESSED: 'MCO_R26_PILOT_BYPASS_COMPRESSED',
  BUDGET_EXCEEDED: 'MCO_R26_PILOT_BUDGET_EXCEEDED',
});

/**
 * The **quality gates** of one arm.
 *
 * A gate is **satisfied** when its predicate holds. Every gate names the
 * **code** it reports, so a refusal is always readable.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R26_QUALITY_GATES = Object.freeze([
  Object.freeze({
    id: 'QG1',
    name: 'quality',
    code: R26_PILOT_CODES.QUALITY_FAILED,
    rule: 'the arm solved the task: the checker of the task decided it',
    satisfied: (arm) => arm?.quality?.taskSucceeded === true,
  }),
  Object.freeze({
    id: 'QG2',
    name: 'exact-usage',
    code: R26_PILOT_CODES.USAGE_INCOMPLETE,
    rule: 'every request of the arm reported its usage: the sum of the arm is exact',
    satisfied: (arm) => arm?.withoutUsage === 0
      && arm?.tokens?.total !== null
      && arm?.tokens?.total !== undefined,
  }),
  Object.freeze({
    id: 'QG3',
    name: 'isolation',
    code: R26_PILOT_CODES.ISOLATION_BROKEN,
    rule: 'the treatment was isolated: the bypass arm admitted no mutation',
    satisfied: (arm) => arm?.isolation?.isolated === true,
  }),
  Object.freeze({
    id: 'QG4',
    name: 'technical-validity',
    code: R26_PILOT_CODES.TECHNICALLY_INVALID,
    rule: 'the host ended cleanly: the arm is technically valid',
    satisfied: (arm) => arm?.validity?.valid === true,
  }),
  Object.freeze({
    id: 'QG5',
    name: 'no-interrupted-request',
    code: R26_PILOT_CODES.REQUEST_INTERRUPTED,
    rule: 'no request of the arm was cut off: every usage is known',
    satisfied: (arm) => arm?.aborted === 0 && arm?.withoutUsage === 0,
  }),
]);

/**
 * The **stop rules** of the pilot.
 *
 * A stop rule is **fail-closed**: it stops the run on a **suspicion**, not
 * on a proof. The rules watch the **state** of the run, never its
 * **result** — a Regel, die auf das Ergebnis schaut, wäre eine
 * nachträgliche Anpassung an den Befund.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R26_STOP_RULES = Object.freeze([
  Object.freeze({
    id: 'S1',
    name: 'arm-limit-reached',
    code: R26_PILOT_CODES.ARM_LIMIT_REACHED,
    rule: 'an arm reached its request limit: the limit was too tight',
    triggered: (arm) => arm?.atArmLimit === true,
  }),
  Object.freeze({
    id: 'S2',
    name: 'request-interrupted',
    code: R26_PILOT_CODES.REQUEST_INTERRUPTED,
    rule: 'a request was cut off: the usage is unknown and the pair is not exact',
    triggered: (arm) => arm?.aborted > 0 || arm?.withoutUsage > 0,
  }),
  Object.freeze({
    id: 'S3',
    name: 'host-did-not-end-cleanly',
    code: R26_PILOT_CODES.TECHNICALLY_INVALID,
    rule: 'the host did not end cleanly: the arm is technically invalid',
    triggered: (arm) => arm?.validity?.valid !== true,
  }),
  Object.freeze({
    id: 'S4',
    name: 'isolation-broken',
    code: R26_PILOT_CODES.ISOLATION_BROKEN,
    rule: 'the isolation broke: the treatment is no longer a confound-free contrast',
    triggered: (arm) => arm?.isolation?.isolated !== true,
  }),
  Object.freeze({
    id: 'S5',
    name: 'quality-failed',
    code: R26_PILOT_CODES.QUALITY_FAILED,
    rule: 'an arm did not solve its task: the task measures noise instead of the effect',
    triggered: (arm) => arm?.quality?.taskSucceeded !== true,
  }),
  Object.freeze({
    id: 'S6',
    name: 'bypass-compressed',
    code: R26_PILOT_CODES.BYPASS_COMPRESSED,
    rule: 'the bypass arm compressed: the treatment was not isolated and the contrast is void',
    triggered: (arm) => arm?.arm === 'A' && arm?.agentSteps?.compressions > 0,
  }),
]);

/**
 * The **budget** of the pilot.
 *
 * The numbers are **small** on purpose: der Pilot prüft die Kette, er
 * sucht keine Wirkung. Das Limit je Arm ist das **Doppelte** des im R25-
 * Rauchtest beobachteten **Mittelwerts** eines Arms (9,75 → 20), nicht
 * das Doppelte des Höchstwerts (12 → 24): der Höchstwert des R25 wurde
 * **abgeschnitten** und taugt nicht als Maßstab.
 *
 * @type {Readonly<object>}
 */
export const R26_PILOT_BUDGET = Object.freeze({
  /** The slots: one pair per stratum. */
  slots: R25_TASKS.length,
  /** The arms: two per slot. */
  arms: R25_TASKS.length * 2,
  /** The requests per arm. */
  requestsPerArm: 20,
  /** The hard maximum of the pilot. */
  maxRequests: R25_TASKS.length * 2 * 20,
  /** The expected consumption, from the R25 smoke mean of 9.75 per arm. */
  expectedRequests: Math.round(R25_TASKS.length * 2 * 9.75),
});

/**
 * The **quality gate** verdict of one arm.
 *
 * @param {object} arm the arm
 * @returns {object} the verdict
 */
export function gatesOf(arm) {
  const failed = R26_QUALITY_GATES
    .filter((gate) => !gate.satisfied(arm))
    .map((gate) => ({ id: gate.id, name: gate.name, code: gate.code, rule: gate.rule }));
  return {
    satisfied: failed.length === 0,
    failed,
    codes: failed.map((entry) => entry.code),
  };
}

/**
 * The **stop rule** verdict of one arm.
 *
 * @param {object} arm the arm
 * @returns {object|null} the first triggered rule, or `null`
 */
export function stopRuleOf(arm) {
  for (const rule of R26_STOP_RULES) {
    if (rule.triggered(arm)) {
      return { id: rule.id, name: rule.name, code: rule.code, rule: rule.rule };
    }
  }
  return null;
}

/**
 * The **pair verdict**: the gates of both arms and the stop rule.
 *
 * @param {object} pair the pair
 * @returns {object} the verdict
 */
export function pairVerdict(pair) {
  const arms = pair?.arms ?? {};
  const a = gatesOf(arms.A);
  const b = gatesOf(arms.B);
  const stopA = stopRuleOf({ ...(arms.A ?? {}), arm: 'A' });
  const stopB = stopRuleOf({ ...(arms.B ?? {}), arm: 'B' });
  return {
    taskId: pair?.taskId ?? null,
    stratum: pair?.stratum ?? null,
    repetition: pair?.repetition ?? null,
    gates: { A: a, B: b },
    usable: a.satisfied && b.satisfied,
    stop: stopA ?? stopB ?? null,
  };
}

/**
 * The **plan digest** of the pilot.
 *
 * The digest names the **exakte** Ausführung, die freigegeben wird: die
 * Aufgaben, die Grenzen, die Gates, die Stop-Regeln. Ein Lauf mit einem
 * anderen Digest ist ein **anderes** Experiment.
 *
 * @param {object} [options] the options
 * @returns {string} the digest
 */
export function pilotDigest(options = {}) {
  const canonical = {
    budget: R26_PILOT_BUDGET,
    gates: R26_QUALITY_GATES.map((gate) => [gate.id, gate.name, gate.code, gate.rule]),
    stops: R26_STOP_RULES.map((rule) => [rule.id, rule.name, rule.code, rule.rule]),
    strata: R25_TASKS.map((task) => [task.taskId, task.stratum]),
    tasks: R25_TASKS.map((task) => task.taskId),
    options,
    releaseTrustBasis: null,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}
