#!/usr/bin/env node
/**
 * TK-14 / R27 — das **präregistrierte A/B-Protokoll** des Live-Smoke-Tests.
 *
 * ## Wozu
 *
 * Der R26 hat einen kleinen, hart begrenzten Pilot empfohlen (3 Slots,
 * 6 Arme, 120 Requests). Dieses Modul ist seine **präregistrierte**
 * Fassung: der Plan, die Gates, die Stop-Regeln, das Budget — **alles
 * vor** dem Lauf festgeschrieben und durch einen **Digest** benannt.
 *
 * Ein Lauf mit einem anderen Digest ist ein **anderes** Experiment. Der
 * Digest ist die **Identität** der Ausführung.
 *
 * ## Was das Protokoll **nicht** ist
 *
 * * **Kein** Wirksamkeitsnachweis. Sechs Paare sind keine Statistik.
 * * **Keine** Änderung am Produkt. Der Pilot prüft die **Kette**.
 * * **Keine** Gelockerung eines Qualitäts-Gates, um ein positives
 *   MCO-Ergebnis zu erzwingen.
 *
 * ## Die Reihenfolge — **fail-closed**
 *
 * ```
 * Vorbedingungen prüfen → Plan einfrieren → Lauf → Gates auswerten
 * ```
 *
 * Der Pilot startet **nicht**, wenn eine der Vorbedingungen V1–V3 nicht
 * erfüllt ist. Das ist die Konsequenz aus dem R26: ohne die Korrekturen
 * reproduziert der Pilot das R25-Ergebnis **0 von 6** — und die Gates
 * des R26 würden ihn stoppen, ohne dass er etwas über die Kette sagt.
 *

 * @module scripts/tk14-r27-protocol
 */

import { createHash } from 'node:crypto';

import {
  R27_BUILD_LOG_FAILURES,
  R27_HOLDOUT_FAILURES,
  R27_HOLDOUT_TASK_IDS,
  R27_TASK_SET_VERSION,
  R27_TABLE_OUTLIERS,
  R27_TASKS,
  R27_SMOKE_TASK_IDS,
  filesOf,
  testFilesOf,
} from './tk14-r27-task-suite.mjs';
import {
  R27_BUDGET,
  armIdsOf,
  armLimitsOf,
  checkBudgetConsistency,
} from './tk14-r27-budget.mjs';

/**
 * The **codes** of the protocol.
 */
export const R27_PROTOCOL_CODES = Object.freeze({
  PRECONDITION_FAILED: 'MCO_R27_PRECONDITION_FAILED',
  PLAN_EMPTY: 'MCO_R27_PLAN_EMPTY',
  TASK_SET_MISMATCH: 'MCO_R27_TASK_SET_MISMATCH',
  HOLDOUT_IN_SMOKE: 'MCO_R27_HOLDOUT_IN_SMOKE',
});

/**
 * The **preconditions** of the R27 — V1, V2 and V3, **wörtlich** aus dem
 * R26-Qualitätsaudit, § 7.5.
 *
 * Each precondition names the **evidence** which proves it. A
 * precondition without evidence is a claim; a precondition with evidence
 * is a **gate**.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R27_PRECONDITIONS = Object.freeze([
  Object.freeze({
    id: 'V1',
    name: 'harness',
    subject: 'the task checker names the suite of the task explicitly',
    requirement:
      'Harness — der Aufgabenprüfer nennt die Suite der Aufgabe explizit '
      + '(`node --test <datei>` statt `node --test`).',
    evidence: 'the R27 checker passes the explicit file list of the task to the test runner',
  }),
  Object.freeze({
    id: 'V2',
    name: 'task',
    subject: 'the fixture r27-s1-build-log is unambiguous',
    requirement:
      'Aufgabe — die Fixture `r25-s1-build-log` ist eindeutig: der `at`-Frame nennt das Paket '
      + 'der `FAIL`-Suite, und die drei Testnamen sind verschieden.',
    evidence: 'the R27 log carries one path per suite, and three different test names',
  }),
  Object.freeze({
    id: 'V3',
    name: 'tool-output',
    subject: 'the task r27-s2-padded-table is robust against the condensation',
    requirement:
      'Werkzeugausgabe — die Aufgabe `r25-s2-padded-table` ist gegen die Verdichtung robust '
      + '(eine vorberechnete Spalte statt einer Rechenaufgabe).',
    evidence:
      'the measured condensation of the product path keeps every outlier with its rate, and the '
      + 'outliers are not distinguishable from the shape of the row',
  }),
]);

/**
 * The **quality gates** of one arm — the R26 gates, unchanged.
 *
 * The gates are **nicht** gelockert: QG1–QG5 sind dieselben fünf
 * Entscheidungen wie im R26, und die Stop-Regeln S1–S6 dieselben sechs.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R27_QUALITY_GATES = Object.freeze([
  Object.freeze({
    id: 'QG1',
    name: 'quality',
    code: 'MCO_R27_PILOT_QUALITY_FAILED',
    rule: 'the arm solved the task: the checker of the task decided it',
    satisfied: (arm) => arm?.quality?.taskSucceeded === true,
  }),
  Object.freeze({
    id: 'QG2',
    name: 'exact-usage',
    code: 'MCO_R27_PILOT_USAGE_INCOMPLETE',
    rule: 'every request of the arm reported its usage: the sum of the arm is exact',
    satisfied: (arm) => arm?.withoutUsage === 0
      && arm?.tokens?.total !== null
      && arm?.tokens?.total !== undefined,
  }),
  Object.freeze({
    id: 'QG3',
    name: 'isolation',
    code: 'MCO_R27_PILOT_ISOLATION_BROKEN',
    rule: 'the treatment was isolated: the bypass arm admitted no mutation',
    satisfied: (arm) => arm?.isolation?.isolated === true,
  }),
  Object.freeze({
    id: 'QG4',
    name: 'technical-validity',
    code: 'MCO_R27_PILOT_TECHNICALLY_INVALID',
    rule: 'the host ended cleanly: the arm is technically valid',
    satisfied: (arm) => arm?.validity?.valid === true,
  }),
  Object.freeze({
    id: 'QG5',
    name: 'no-interrupted-request',
    code: 'MCO_R27_PILOT_REQUEST_INTERRUPTED',
    rule: 'no request of the arm was cut off: every usage is known',
    satisfied: (arm) => arm?.aborted === 0 && arm?.withoutUsage === 0,
  }),
]);

/**
 * The **stop rules** of the R27 — the R26 rules, unchanged.
 *
 * Die Regeln sehen **Zustände**, nie **Ergebnisse**.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R27_STOP_RULES = Object.freeze([
  Object.freeze({
    id: 'S1',
    name: 'arm-limit-reached',
    code: 'MCO_R27_PILOT_ARM_LIMIT_REACHED',
    rule: 'an arm reached its request limit: the limit was too tight',
    triggered: (arm) => arm?.atArmLimit === true,
  }),
  Object.freeze({
    id: 'S2',
    name: 'request-interrupted',
    code: 'MCO_R27_PILOT_REQUEST_INTERRUPTED',
    rule: 'a request was cut off: the usage is unknown and the pair is not exact',
    triggered: (arm) => arm?.aborted > 0 || arm?.withoutUsage > 0,
  }),
  Object.freeze({
    id: 'S3',
    name: 'host-did-not-end-cleanly',
    code: 'MCO_R27_PILOT_TECHNICALLY_INVALID',
    rule: 'the host did not end cleanly: the arm is technically invalid',
    triggered: (arm) => arm?.validity?.valid !== true,
  }),
  Object.freeze({
    id: 'S4',
    name: 'isolation-broken',
    code: 'MCO_R27_PILOT_ISOLATION_BROKEN',
    rule: 'the isolation broke: the treatment is no longer a confound-free contrast',
    triggered: (arm) => arm?.isolation?.isolated !== true,
  }),
  Object.freeze({
    id: 'S5',
    name: 'quality-failed',
    code: 'MCO_R27_PILOT_QUALITY_FAILED',
    rule: 'an arm did not solve its task: the task measures noise instead of the effect',
    triggered: (arm) => arm?.quality?.taskSucceeded !== true,
  }),
  Object.freeze({
    id: 'S6',
    name: 'bypass-compressed',
    code: 'MCO_R27_PILOT_BYPASS_COMPRESSED',
    rule: 'the bypass arm compressed: the treatment was not isolated and the contrast is void',
    triggered: (arm) => arm?.arm === 'A' && arm?.agentSteps?.compressions > 0,
  }),
]);

/**
 * The **arms** of the benchmark.
 */
export const R27_ARMS = Object.freeze({ BYPASS: 'A', MCO: 'B' });

/**
 * The **model** of the pilot: **fixed**.
 *
 * A pilot with two models measures the **model**, not the treatment. The
 * model is therefore written into the protocol and into the digest.
 */
export const R27_MODEL = 'manifest/minimax/MiniMax-M3-subscription';

/**
 * The **seed** of the randomisation of the arm order.
 */
export const R27_PROTOCOL_SEED = 'mco-r27-live-smoke-v1';

/**
 * The **random source** of the protocol — a deterministic PRNG.
 *
 * @param {string} seed the seed
 * @returns {() => number} the random source
 */
export function makeRandom(seed) {
  let state = 0;
  for (const character of String(seed)) {
    state = (state * 31 + character.codePointAt(0)) >>> 0;
  }
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

/**
 * The **shuffle** of a list.
 *
 * @param {() => number} random the random source
 * @param {readonly any[]} values the values
 * @returns {any[]} the shuffled list
 */
export function shuffle(random, values) {
  const output = [...values];
  for (let index = output.length - 1; index > 0; index -= 1) {
    const other = Math.floor(random() * (index + 1));
    [output[index], output[other]] = [output[other], output[index]];
  }
  return output;
}

/**
 * The **pre-registered plan** of the R27 live smoke test.
 *
 * ## Was der Plan festlegt
 *
 * | Größe | Wert |
 * |---|---|
 * | Slots | **3** — eine je Schicht |
 * | Arme | **6** — je ein Bypass und ein MCO |
 * | Reihenfolge | **randomisiert**, mit fester Balance |
 * | Modell | **fest** — {@link R27_MODEL} |
 * | Workspaces | **isoliert** — je Arm ein eigener, **außerhalb** des Repositorys |
 * | Kriterien | **unverändert** — die Einchluss- und Auswertungsregeln des R25 |
 * | Requests je Arm | **20** |
 * | Hartes Maximum | **120** |
 * | Überhead | **0** |
 *
 * ## Die Reihenfolge
 *
 * Die **Reihenfolge** der Arme ist **randomisiert**, aber **balanciert**:
 * in der Hälfte der Slots beginnt der Bypass-Arm, in der anderen Hälfte
 * der MCO-Arm. Eine rein zufällige Reihenfolge hätte bei drei Slots eine
 * Verteilung von 3:0 oder 2:1 — und damit einen **Systemfehler**, der
 * wie eine Wirkung aussieht.
 *
 * @param {object} [options] the options
 * @returns {object} the plan
 */
export function buildLiveSmokePlan(options = {}) {
  const seed = options.seed ?? R27_PROTOCOL_SEED;
  const taskIds = options.taskIds ?? [...R27_SMOKE_TASK_IDS];
  const random = makeRandom(seed);
  // The **balanced** first arm. With an **odd** number of slots an exact
  // balance is arithmetically impossible: the counts are `ceil(n/2)` and
  // `floor(n/2)` — for three slots, 2 and 1. The **counts** are fixed
  // first, and only their **placement** is randomised, so the balance
  // survives the shuffle. Shuffling the arm labels themselves would
  // destroy the balance — and a 3:0 split would be a systematic error
  // which looks like an effect.
  const bypassCount = Math.ceil(taskIds.length / 2);
  const orders = [
    ...Array.from({ length: bypassCount }, () => R27_ARMS.BYPASS),
    ...Array.from({ length: taskIds.length - bypassCount }, () => R27_ARMS.MCO),
  ];
  const randomizedOrders = shuffle(random, orders);
  // The **slot order** is randomized as well. This prevents a temporal
  // drift of the host from being confounded with one fixed stratum.
  const randomizedTasks = shuffle(random, taskIds);
  const cells = randomizedTasks.map((taskId, index) => {
    const task = R27_TASKS.find((entry) => entry.taskId === taskId);
    const first = randomizedOrders[index];
    return {
      index,
      taskId,
      stratum: task?.stratum ?? null,
      order: first === R27_ARMS.BYPASS
        ? [R27_ARMS.BYPASS, R27_ARMS.MCO]
        : [R27_ARMS.MCO, R27_ARMS.BYPASS],
    };
  });
  const plan = {
    version: 'r27-live-smoke-v1',
    taskSet: R27_TASK_SET_VERSION,
    seed,
    model: R27_MODEL,
    slots: cells.length,
    arms: cells.length * 2,
    cells,
    budget: R27_BUDGET,
    isolation: {
      workspacePerArm: true,
      outsideRepository: true,
      note:
        'every arm gets its own workspace directory, and every workspace lies outside the '
        + 'repository: a workspace inside the repository would let the test discovery of the '
        + 'repository execute the fixtures of the task (the R25 finding H4)',
    },
    criteria: Object.freeze({
      inclusion: 'the four rules of the suite, fixed before the run',
      evaluation: 'the six rules of the suite, fixed before the run',
      note: 'the inclusion and evaluation rules are the R25 rules, unchanged',
    }),
    usage: {
      everyRequest: true,
      note:
        'every request of every arm reports its usage; a missing usage is never estimated and '
        + 'makes the arm fail QG2',
    },
    stop: 'fixed-slots-no-replacement-no-efficacy-peeking',
    holdout: {
      taskIds: [...R27_HOLDOUT_TASK_IDS],
      inSmokeTest: false,
      note:
        'the holdout share is reserved for the later effectiveness validation and is not measured '
        + 'in the smoke test',
    },
    releaseTrustBasis: null,
  };
  return { ...plan, digest: digestOfPlan(plan) };
}

/**
 * The **digest** of a plan.
 *
 * @param {object} plan the plan
 * @returns {string} the digest
 */
export function digestOfPlan(plan) {
  const canonical = {
    version: plan.version,
    taskSet: plan.taskSet,
    seed: plan.seed,
    model: plan.model,
    slots: plan.slots,
    cells: plan.cells.map((cell) => [cell.index, cell.taskId, cell.stratum, [...cell.order]]),
    budget: plan.budget,
    gates: R27_QUALITY_GATES.map((gate) => [gate.id, gate.name, gate.code, gate.rule]),
    stops: R27_STOP_RULES.map((rule) => [rule.id, rule.name, rule.code, rule.rule]),
    releaseTrustBasis: plan.releaseTrustBasis ?? null,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * The **balance** of the arm order of a plan.
 *
 * @param {object} plan the plan
 * @returns {object} the balance
 */
export function armOrderBalance(plan) {
  const bypassFirst = plan.cells.filter((cell) => cell.order[0] === R27_ARMS.BYPASS).length;
  const mcoFirst = plan.cells.filter((cell) => cell.order[0] === R27_ARMS.MCO).length;
  const slots = plan.cells.length;
  // The **best** balance a plan of `slots` slots can have: the counts
  // differ by at most one. An exact balance is arithmetically possible
  // only for an **even** number of slots; for three slots the best
  // split is 2:1, and the difference of one is the price of the odd
  // slot count — not a defect of the randomisation.
  const balanced = Math.abs(bypassFirst - mcoFirst) <= (slots % 2 === 0 ? 0 : 1);
  return {
    bypassFirst,
    mcoFirst,
    slots,
    difference: Math.abs(bypassFirst - mcoFirst),
    balanced,
    note:
      'the balance is the best one the slot count allows: an even number of slots splits exactly, '
      + 'an odd number of slots differs by one',
  };
}

/**
 * The **evidence** of the preconditions — the **measured** facts which
 * prove V1, V2 and V3.
 *
 * @returns {Promise<object>} the evidence
 */
export async function collectPreconditionEvidence() {
  const evidence = {};

  // **V1** — the checker names the suite of the task explicitly.
  const testFiles = testFilesOf('r27-s3-small-repair');
  evidence.V1 = {
    id: 'V1',
    taskId: 'r27-s3-small-repair',
    explicitTestFiles: [...testFiles],
    named: testFiles.length > 0,
    note:
      'the checker passes these files to the test runner; without an explicit list the runner '
      + 'discovers the files of the workspace by its own rules — which is the R25 finding H4',
  };

  // **V2** — the fixture is unambiguous.
  const log = filesOf('r27-s1-build-log')['build.log'];
  const lines = log.split('\n');
  const failures = [];
  for (const [index, line] of lines.entries()) {
    if (!line.includes(' FAIL ')) continue;
    const suite = line.split(' FAIL ')[1].split(' › ')[0];
    const caseName = line.split(' › ')[1];
    const at = lines[index + 1]?.trim() ?? '';
    const frame = at.startsWith('at ') ? at.slice(3) : '';
    failures.push({ suite, caseName, frame, package: frame.split(':')[0] });
  }
  const namesDistinct = new Set(failures.map((failure) => failure.caseName)).size === failures.length;
  const frameNamesPackage = failures.every((failure) => failure.package.endsWith(`/${failure.suite}/index.ts`));
  const compilingPaths = [...log.matchAll(/Compiling (\S+)/g)].map((match) => match[1]);
  const framePathsAreCompiling = failures.every((failure) => compilingPaths.includes(failure.package));
  evidence.V2 = {
    id: 'V2',
    taskId: 'r27-s1-build-log',
    failures,
    namesDistinct,
    frameNamesPackage,
    framePathsAreCompiling,
    ok: namesDistinct && frameNamesPackage && framePathsAreCompiling,
    note:
      'each failing block names the package of its own suite in the stack frame, and the three '
      + 'test names are different — there is exactly one reading of the log',
  };

  // **V3** — the table survives the condensation.
  const metrics = filesOf('r27-s2-padded-table')['metrics.txt'];
  const condensed = await condenseForEvidence(metrics);
  const survivors = R27_TABLE_OUTLIERS.filter((outlier) => (
    condensed.includes(outlier.name) && condensed.includes(outlier.rate.toFixed(4))
  ));
  // The outliers must **not** be recognisable by the shape of their row.
  const noteValues = new Set(
    metrics.split('\n').slice(1).map((line) => line.split(/\s+/).pop()).filter(Boolean),
  );
  const outlierNotes = new Set(
    R27_TABLE_OUTLIERS.map((outlier) => {
      const line = metrics.split('\n').find((entry) => entry.startsWith(`${outlier.name} `));
      return line?.split(/\s+/).pop();
    }),
  );
  const notesDistinctAcrossOutliers = outlierNotes.size === R27_TABLE_OUTLIERS.length;
  evidence.V3 = {
    id: 'V3',
    taskId: 'r27-s2-padded-table',
    originalBytes: Buffer.byteLength(metrics, 'utf8'),
    condensedBytes: condensed === null ? null : Buffer.byteLength(condensed, 'utf8'),
    keptLines: condensed === null ? null : Number(/kept=(\d+)/.exec(condensed)?.[1] ?? null),
    outliers: R27_TABLE_OUTLIERS.length,
    survivors: survivors.length,
    noteValues: [...noteValues],
    notesDistinctAcrossOutliers,
    ok: survivors.length === R27_TABLE_OUTLIERS.length && notesDistinctAcrossOutliers,
    note:
      'every outlier survives the condensation of the product path with its rate, and the '
      + 'outliers are not distinguishable by the note column — the task still needs the whole '
      + 'table and a threshold decision',
  };
  return evidence;
}

/**
 * Condenses a text along the **product path** — the same core, the same
 * strategies, the same policy as the adapter.
 *
 * The function never throws: a failure is a `null`.
 *
 * @param {string} text the text
 * @returns {Promise<string|null>} the condensed text
 */
async function condenseForEvidence(text) {
  try {
    const {
      createCompressionCore,
      createCompressorRegistry,
      createCompressorSetA,
      createCompressorSetB,
    } = await import('../packages/mco-core/src/index.js');
    const { deriveStoreId } = await import('../packages/mco-core/src/store/ref.js');
    const authority = 'b'.repeat(64);
    const core = createCompressionCore({
      registry: createCompressorRegistry([
        ...createCompressorSetA(),
        ...createCompressorSetB(),
      ]),
      persistence: {
        persist: async (input) => ({
          ok: true,
          ref: {
            id: deriveStoreId(input.text),
            kind: 'tool-result',
            sizeBytes: Buffer.byteLength(input.text, 'utf8'),
            sessionId: input.sessionId,
            authority,
          },
          persistedText: input.text,
        }),
      },
      policy: { mode: 'apply' },
    });
    const result = await core.compress(text, {
      sessionId: 'r27-evidence',
      kind: 'tool-result',
      toolHint: 'bash',
      toolName: 'bash',
      toolCallId: 'r27-evidence',
    });
    return typeof result?.text === 'string' ? result.text : null;
  } catch {
    return null;
  }
}

/**
 * The **verdict** of the preconditions.
 *
 * The verdict is **fail-closed**: a precondition whose evidence is
 * missing or negative is **not** fulfilled.
 *
 * @param {object} evidence the evidence
 * @returns {object} the verdict
 */
export function preconditionVerdict(evidence) {
  const rows = R27_PRECONDITIONS.map((precondition) => {
    const found = evidence?.[precondition.id] ?? null;
    const ok = found !== null && found.ok !== false && found.named !== false;
    return {
      id: precondition.id,
      name: precondition.name,
      subject: precondition.subject,
      requirement: precondition.requirement,
      ok,
      note: found?.note ?? 'no evidence was collected',
    };
  });
  const failed = rows.filter((row) => !row.ok);
  return {
    ok: failed.length === 0,
    rows,
    failed: failed.map((row) => row.id),
    code: failed.length === 0 ? null : R27_PROTOCOL_CODES.PRECONDITION_FAILED,
    note: failed.length === 0
      ? 'V1, V2 and V3 are fulfilled and proven: the live smoke test may be requested'
      : `the preconditions ${failed.map((row) => row.id).join(', ')} are not fulfilled: the run is refused`,
  };
}

/**
 * The **readiness check** of the whole R27: the preconditions, the
 * budget, the plan and the task set.
 *
 * @param {object} [options] the options
 * @returns {Promise<object>} the readiness
 */
export async function checkReadiness(options = {}) {
  const evidence = await collectPreconditionEvidence();
  const preconditions = preconditionVerdict(evidence);
  const plan = buildLiveSmokePlan(options);
  const balance = armOrderBalance(plan);
  const armLimits = armLimitsOf(plan.slots);
  const budget = checkBudgetConsistency(R27_BUDGET, { armLimits, slots: plan.slots });
  const holdoutLeak = plan.cells.filter((cell) => R27_HOLDOUT_TASK_IDS.includes(cell.taskId));
  const problems = [];
  if (!preconditions.ok) problems.push(`the preconditions ${preconditions.failed.join(', ')} are not fulfilled`);
  if (!budget.ok) problems.push(...budget.problems);
  if (!balance.balanced) problems.push('the arm order of the plan is not balanced');
  if (holdoutLeak.length > 0) problems.push('the plan contains the reserved holdout share');
  if (plan.slots !== R27_BUDGET.slots) problems.push('the plan does not hold the pre-registered number of slots');
  return {
    ok: problems.length === 0,
    code: problems.length === 0 ? null : R27_PROTOCOL_CODES.PRECONDITION_FAILED,
    preconditions,
    evidence,
    budget,
    balance,
    plan,
    armLimits,
    problems,
    note: problems.length === 0
      ? 'the R27 is ready: the preconditions are proven, the budget is consistent and the plan is frozen'
      : 'the R27 is not ready: the problems above must be resolved before a live run',
  };
}

/**
 * The **quality gate** verdict of one arm.
 *
 * @param {object} arm the arm
 * @returns {object} the verdict
 */
export function gatesOf(arm) {
  const failed = R27_QUALITY_GATES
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
  for (const rule of R27_STOP_RULES) {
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
 * The **freeze digest** of the R27: the identity of the whole
 * pre-registration — the task set, the plan, the gates, the stop rules
 * and the budget.
 *
 * @param {object} [options] the options
 * @returns {string} the digest
 */
export function freezeDigest(options = {}) {
  const plan = buildLiveSmokePlan(options);
  const canonical = {
    taskSet: R27_TASK_SET_VERSION,
    planDigest: plan.digest,
    budget: R27_BUDGET,
    armLimits: armLimitsOf(plan.slots),
    armIds: armIdsOf(plan.slots),
    gates: R27_QUALITY_GATES.map((gate) => [gate.id, gate.name, gate.code, gate.rule]),
    stops: R27_STOP_RULES.map((rule) => [rule.id, rule.name, rule.code, rule.rule]),
    preconditions: R27_PRECONDITIONS.map((precondition) => [
      precondition.id,
      precondition.name,
      precondition.subject,
      precondition.requirement,
    ]),
    model: R27_MODEL,
    holdout: [...R27_HOLDOUT_TASK_IDS],
    releaseTrustBasis: null,
  };
  return createHash('sha256').update(JSON.stringify(canonical)).digest('hex');
}

/**
 * The **ground truth** of the R27 tasks, as one object.
 *
 * The object is the reference of the offline controls and of the
 * report: it names **what** a correct answer is.
 *
 * @returns {object} the ground truth
 */
export function groundTruthOf() {
  return {
    buildLog: R27_BUILD_LOG_FAILURES.map((failure) => ({ ...failure })),
    table: R27_TABLE_OUTLIERS.map((row) => ({ ...row })),
    holdout: R27_HOLDOUT_FAILURES.map((failure) => ({ ...failure })),
  };
}
