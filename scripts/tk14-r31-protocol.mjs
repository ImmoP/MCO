#!/usr/bin/env node
/**
 * TK-14 / R31 — der **vorregistrierte Canary** vor dem A/B/C/D-Hauptbenchmark.
 *
 * ## Was dieses Modul ist
 *
 * Ein **eigenständiger** Plan mit **eigenem Digest**, der den eingefrorenen
 * R30-Plan **als Referenz** benutzt und **nichts** an ihm ändert: keine
 * Aufgabe, keine Randomisierung, kein Qualitätskriterium, kein Gate, keine
 * Stop-Regel. Der R30-Plan-Digest ist hier eine **Konstante**, gegen die
 * dieses Modul beim Import prüft — wer den R30 verändert, kann den R31 nicht
 * mehr laden.
 *
 * ## Was der Canary ist — und was nicht
 *
 * Er ist ein **Messketten-Nachweis**, kein Wirksamkeitsnachweis. Ein Block,
 * vier Arme, höchstens 16 Requests je Arm, **64** insgesamt. Der Canary
 * beantwortet genau eine Frage: *Ist jeder Providerrequest genau einmal im
 * Ledger, und überlebt ein laufender Request das Session-Disposal?* Er
 * beantwortet **nicht**, ob MCO wirkt — dafür sind 48 Blöcke registriert, und
 * ein Block ist keine Statistik.
 *
 * ## Die Blockwahl — abgeleitet, nicht gewählt
 *
 * `R31_BLOCK_ID` ist **berechnet**: der erste eingefrorene Block der
 * Schicht `log-intensive`, dessen Fixture die Ersetzungsschwelle von
 * context-mode (4 096 B) überschreitet. Nur so ist **jede** der vier
 * Behandlungen im selben Block aktiv; ein Block unter der Schwelle misst
 * Arm B als unbehandelt und wäre als Canary wertlos.
 *
 * Die Reihenfolge des Blocks ist die **eingefrorene** Reihenfolge aus R30
 * (`r27-s1-build-log#01` → `C B A D`). Der Canary randomisiert nicht neu.
 *
 * ## Was dieses Modul **nicht** tut
 *
 * Es stellt keinen Request. Es startet keinen Lauf. Es schreibt kein
 * Artefakt. Es ändert keinen R27/R29/R30-Historienstand.
 *
 * @module scripts/tk14-r31-protocol
 */

import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  R27_TASK_SET_VERSION,
} from './tk14-r27-task-suite.mjs';
import {
  R30_ANALYSIS,
  R30_ARMS,
  R30_ARM_IDS,
  R30_BLOCKS,
  R30_BUDGET,
  R30_CONTEXT_MODE,
  R30_LIMITS,
  R30_MODEL,
  R30_PROTOCOL_VERSION,
  R30_QUALITY_GATES,
  R30_RELEASE_TRUST_BASIS,
  R30_RUNTIME,
  R30_STOP_RULES,
  R30_TASKS,
  R30_UNKNOWN_USAGE,
  R30_USAGE_SEMANTICS,
  R30_VALIDITY,
  blockOrders,
  filesOfTask,
  paletteOf,
  planDigest as r30PlanDigest,
  promptOfTask,
  armManifest as r30ArmManifest,
} from './tk14-r30-protocol.mjs';

/**
 * Die **Implementierungsdateien**, deren Digests die Identität des Canary
 * mitbestimmen.
 *
 * Ein Plan, der nur den Code benennt, den er *beschreibt*, ist eine Absicht.
 * Der Digest dieses Plans schließt deshalb die **Digests der Dateien** ein,
 * die den Lauf tatsächlich ausführen: das Protokoll, die Sonde, den Preflight,
 * den Transport, das Budget und die Aufgabenprüfer. Damit ist jede Änderung an
 * einem davon ein **anderer** Plan — und nicht eine stillschweigende
 * Neuinterpretation desselben Digests.
 *
 * Die Dateien werden **gelesen**, nicht importiert: der Digest ist eine
 * Eigenschaft des Bytes, nicht des Modulgraphen.
 *
 * **Was nicht darin steht, und warum.** Der Preflight und die Sonde stehen
 * **nicht** in dieser Liste. Sie *berichten* über den Lauf; sie definieren ihn
 * nicht. Stünden sie darin, änderte jede Verbesserung an einem Bericht den
 * Digest des Experiments — und ein Bericht, der sein eigenes Experiment
 * umdefiniert, ist kein Bericht.
 *
 * @type {readonly string[]}
 */
export const R31_CODE = Object.freeze([
  // The plan and the protocol it inherits.
  'scripts/tk14-r31-protocol.mjs',
  'scripts/tk14-r30-protocol.mjs',
  'scripts/tk14-r27-protocol.mjs',
  'scripts/tk14-r27-budget.mjs',
  // The measurement chain: the transport, the ledger, the classes, the runner.
  'packages/mco-adapter-omp/src/tk15-benchmark-transport.js',
  'scripts/tk14-egress-budget.mjs',
  'scripts/tk14-r25-consumption.mjs',
  'scripts/tk14-r27-runner.mjs',
  // The managed-process primitive: the frozen checkers run the task's test
  // suite through it, so it decides whether an arm's answer counts as solved.
  'scripts/tk14-r25-process.mjs',
  'fixtures/tk14-r31-measurement-extension.ts',
  // The treatments.
  'packages/mco-adapter-omp/src/tk12-omp-extension.js',
  'packages/mco-adapter-omp/src/tk12-reference-adapter.js',
  'packages/mco-adapter-omp/src/tk14-mco-v1.js',
  'packages/mco-core/src/selection/index.js',
  'packages/mco-core/src/selection/selector.js',
  'packages/mco-core/src/selection/chunker.js',
  'packages/mco-core/src/selection/salience.js',
  'fixtures/tk14-r30-arm-extension.ts',
  // The tasks and their frozen checkers.
  'scripts/tk14-r27-task-suite.mjs',
  'scripts/tk14-r27-task-checkers.mjs',
  // The runtime pin and the isolation of the run.
  'packages/mco-adapter-omp/src/tk14-runtime-pin.js',
  'scripts/tk14-r22-isolation.mjs',
]);

/**
 * Der **Digest der Implementierung** — ein Hash über alle Bytes der
 * {@link R31_CODE}-Dateien, in der registrierten Reihenfolge, mit ihren Pfaden.
 *
 * Der Pfad steht mit im Hash: eine Datei, die nur umbenannt wurde, ist eine
 * andere Implementierung.
 *
 * @returns {string}
 */
export function implementationDigest() {
  const hash = createHash('sha256');
  for (const relative of R31_CODE) {
    hash.update(relative, 'utf8');
    hash.update('\0', 'utf8');
    // A missing file is a **named** absence, not an empty string: an empty file
    // and a file which was deleted are different states, and a digest which
    // cannot tell them apart is no identity.
    const content = readFileSync(path.resolve(REPO, relative));
    hash.update(content);
    hash.update('\0', 'utf8');
  }
  return hash.digest('hex');
}

/**
 * Das **Repository-Wurzelverzeichnis** — für den Implementierungsdigest.
 *
 * @type {string}
 */
const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** Der **eingefrorene** Pfad der Messkette, für alle vier Arme gleich. */
export const MEASUREMENT_EXTENSION = 'fixtures/tk14-r31-measurement-extension.ts';

/** Der **eingefrorene** Pfad der Laborerweiterung der Arme A/C/D. */
export const ARM_EXTENSION = 'fixtures/tk14-r30-arm-extension.ts';

/**
 * Der Pfad der **context-mode**-Erweiterung des eingefrorenen Klons.
 *
 * Der Klon ist **nicht** Teil des Repositorys: sein Digest ist im R30
 * eingefroren, und der Preflight prüft ihn. Ein anderer Klon ist ein anderer
 * Arm B.
 *
 * @returns {string} der Pfad der Erweiterungsdatei des Klons
 */
export function contextModeExtension() {
  const root = process.env.MCO_TK31_CONTEXT_MODE_ROOT
    ?? process.env.MCO_TK30_CONTEXT_MODE_ROOT
    ?? 'C:/tmp-mco/context-mode';
  return path.resolve(root, R30_CONTEXT_MODE.extensionFile);
}



/**
 * Die **Version** des Canary-Protokolls. Sie ändert sich nur mit dem Digest.
 *
 * @type {string}
 */
export const R31_PROTOCOL_VERSION = 'mco-r31-canary-v2';

/**
 * Die **eingefrorene Referenz**: der R30-Plan, gegen den dieser Canary läuft.
 *
 * Der Digest steht hier als **Konstante**. Eine Arbeitskopie, deren
 * `r30PlanDigest()` davon abweicht, ist **nicht** die Referenz dieses
 * Canary — und das Modul verweigert dann das Laden.
 *
 * @type {Readonly<object>}
 */
export const R31_REFERENCE = Object.freeze({
  version: R30_PROTOCOL_VERSION,
  digest: '398e5bceb66c4bae181c5e636a486ee2f170da329b2e21093696b0ec9e3fc9af',
  taskSet: R27_TASK_SET_VERSION,
  blocks: R30_BUDGET.blocks,
  armRuns: R30_BUDGET.armRuns,
  maxRequests: R30_BUDGET.maxRequests,
  note:
    'the frozen R30 plan is the reference of this canary; it is read, never written, and its '
    + 'tasks, randomisation and quality gates are unchanged',
});

/**
 * Der **Code** einer verletzten Referenz.
 *
 * @type {string}
 */
export const R31_REFERENCE_DRIFT = 'MCO_R31_REFERENCE_DRIFT';

/**
 * Die Ersetzungsschwelle von context-mode, wie sie der R28 §3.8 belegt hat.
 *
 * Ein Werkzeugergebnis **unter** dieser Größe wird von Arm B nicht ersetzt.
 * Die Blockwahl benutzt die Schwelle als **Filter**, nicht als Behauptung.
 *
 * @type {number}
 */
export const R31_CONTEXT_MODE_THRESHOLD_BYTES = 4096;

if (r30PlanDigest() !== R31_REFERENCE.digest) {
  const error = new Error(
    `${R31_REFERENCE_DRIFT}: the working copy does not carry the frozen R30 plan `
    + `(expected ${R31_REFERENCE.digest}, got ${r30PlanDigest()})`,
  );
  error.code = R31_REFERENCE_DRIFT;
  throw error;
}

/**
 * Die **größte Fixture-Datei** einer Aufgabe.
 *
 * Sie ist ein **Proxy** für die Größe des Werkzeugergebnisses, nicht das
 * Ergebnis selbst: der Host kann das Ergebnis umformen, und die
 * Laufzeitgröße wird erst am Draht beobachtet. Der Canary benutzt den Proxy
 * nur zur **Blockwahl** und verlangt die beobachtete Größe je Arm-Lauf.
 *
 * @param {string} taskId die Aufgabe
 * @returns {number} Bytes der größten Datei
 */
export function largestFixtureBytes(taskId) {
  const files = filesOfTask(taskId);
  return Math.max(...Object.values(files).map((content) => Buffer.byteLength(content, 'utf8')));
}

/**
 * Die **abgeleitete** Blockwahl.
 *
 * Regel, in dieser Reihenfolge:
 *
 * 1. die Schicht ist `log-intensive` (die Schicht mit dem größten
 *    komprimierbaren Anteil),
 * 2. die größte Fixture-Datei überschreitet
 *    {@link R31_CONTEXT_MODE_THRESHOLD_BYTES},
 * 3. der **erste** Block dieser Schicht in der eingefrorenen Reihenfolge.
 *
 * @returns {Readonly<object>} der Block mit seiner eingefrorenen Reihenfolge
 */
export function selectBlock() {
  const candidate = blockOrders().find((block) => block.stratum === 'log-intensive'
    && largestFixtureBytes(block.taskId) > R31_CONTEXT_MODE_THRESHOLD_BYTES);
  if (candidate === undefined) {
    throw new TypeError('MCO_R31_NO_REPRESENTATIVE_BLOCK: no frozen block exceeds the context-mode threshold');
  }
  return candidate;
}

/**
 * Die **eine** Aufgabe des Canary — aus dem eingefrorenen R30, unverändert.
 *
 * @type {Readonly<object>}
 */
export const R31_BLOCK = Object.freeze(selectBlock());

/**
 * Die Kennung der Blockzelle.
 *
 * @type {string}
 */
export const R31_BLOCK_ID = R31_BLOCK.blockId;

/**
 * Die **Aufgabe** des Canary.
 *
 * @type {Readonly<object>}
 */
export const R31_TASK = Object.freeze(
  R30_TASKS.find((task) => task.taskId === R31_BLOCK.taskId),
);

if (R31_TASK === undefined) {
  throw new TypeError(`MCO_R31_TASK_UNKNOWN: ${String(R31_BLOCK.taskId)}`);
}

/**
 * Die **Arme** — zeichengleich aus R30. Kein Arm wird neu definiert.
 *
 * @type {Readonly<Record<string, Readonly<object>>>}
 */
export const R31_ARMS = R30_ARMS;

/**
 * Die **Reihenfolge** der vier Arm-Läufe: die eingefrorene Reihenfolge des
 * Blocks, nicht eine neue Randomisierung.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R31_ARM_RUNS = Object.freeze(R31_BLOCK.order.map((armId, position) => Object.freeze({
  runIndex: position,
  armRunId: `${armId}@${R31_BLOCK.blockId}`,
  blockId: R31_BLOCK.blockId,
  armId,
  position,
  taskId: R31_BLOCK.taskId,
  repetition: R31_BLOCK.repetition,
  stratum: R31_BLOCK.stratum,
})));

/**
 * Die **Grenzen** eines Arm-Laufs — aus R30 geerbt, nicht gelockert.
 *
 * `requestsPerArm` gilt hier **je Arm-Lauf** (ein Block), nicht über 48
 * Blöcke. Die Grenze ist dieselbe Zahl wie im R30: 16.
 *
 * @type {Readonly<object>}
 */
export const R31_LIMITS = Object.freeze({
  ...R30_LIMITS,
  requestsPerArm: R30_LIMITS.requestsPerArm,
  // Der Host-Retry ist für **jeden** Arm abgeschaltet. Ein abgebrochener
  // Request wird nie automatisch wiederholt.
  retry: Object.freeze({ enabled: false, maxRetries: 0, modelFallback: false }),
  repeat: 'never',
  extension: 'never',
});

/**
 * Das **Budget** des Canary: eine Zahl, ein Ort.
 *
 * ```
 * armRuns     = 1 Block × 4 Arme           = 4
 * maxRequests = 4 × 16                     = 64
 * expected    = 4 × 7,23                   ≈ 29
 * overhead    = 0
 * ```
 *
 * @type {Readonly<object>}
 */
export const R31_BUDGET = Object.freeze({
  blocks: 1,
  arms: R30_ARM_IDS.length,
  armRuns: 1 * R30_ARM_IDS.length,
  requestsPerArm: R31_LIMITS.requestsPerArm,
  maxRequests: 1 * R30_ARM_IDS.length * R31_LIMITS.requestsPerArm,
  expectedRequests: Math.round(R30_ARM_IDS.length * R30_LIMITS.expectedRequestsPerArm),
  overheadRequests: 0,
  meanRequestsPerArmSource: 'R24 measured mean 7.23 requests per arm over 30 arms',
  extensionNote:
    'no automatic repetition and no budget extension: a canary beyond 64 requests is a new plan, '
    + 'a new digest and a new human E3 release',
});

/**
 * Die **Gates und Stop-Regeln** — zeichengleich aus R27 über R30.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R31_QUALITY_GATES = R30_QUALITY_GATES;

/**
 * @type {readonly Readonly<object>[]}
 */
export const R31_STOP_RULES = R30_STOP_RULES;

/**
 * Die **Abnahmekriterien** des Live-Canary.
 *
 * Sie sind die Bedingungen, unter denen der Canary als **bestanden** gilt.
 * Jedes Kriterium nennt die **Evidenz**, aus der es entschieden wird — ein
 * Kriterium ohne Evidenz ist eine Meinung.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R31_ACCEPTANCE = Object.freeze([
  Object.freeze({
    id: 'A1-unique-ledger-entry',
    name: 'every provider request is on the ledger exactly once',
    rule:
      'the count of dispatched permits equals the count of requests the route saw, and no permit '
      + 'index appears twice',
    evidence: 'ledger/permits/*.json plus the route mock count (loopback) or the provider usage count',
  }),
  Object.freeze({
    id: 'A2-no-unknown-or-double-billed',
    name: 'no unknown and no double-billed request',
    rule:
      'every permit is `ok` with a reported usage, or is named with one of the three R25 classes; no '
      + 'permit carries a usage twice and no block is counted twice',
    evidence: 'permit outcomes and classes; `reportedTotalTokens === inputTokens + outputTokens` per permit',
  }),
  Object.freeze({
    id: 'A3-no-uncontrolled-retry',
    name: 'no uncontrolled retry',
    rule:
      'the host ran with retry disabled and model fallback disabled, and no arm was re-run after an '
      + 'interruption',
    evidence: 'overlay digest, the durable checkpoints, the arm-run ledger slots',
  }),
  Object.freeze({
    id: 'A4-in-flight-at-session-end',
    name: 'a request which is in flight at the session end is accounted for',
    rule:
      'no permit is `reserved` after `close()` returned; a request which answered during the '
      + 'disposal carries its measurement, a request which never answered is `abandoned` with a '
      + 'null usage',
    evidence: 'permit records read at `close()` return and after the process exit',
  }),
  Object.freeze({
    id: 'A5-in-flight-observation',
    name: 'a parallel in-flight request was observed in the critical window',
    rule:
      'the canary reports whether two or more permits of the same arm were open at the same time '
      + 'when the session was disposed, and whether a settlement was still in flight when '
      + '`close()` returned; without that observation R1 is **not** proven in the real window',
    evidence:
      'permit `at`/`settledAt` overlap per arm plus the transport settlement counter at `close()`',
    required: true,
  }),
  Object.freeze({
    id: 'A6-s1-s6-qg1-qg5-unchanged',
    name: 'S1–S6 and QG1–QG5 are still in force, character-identical',
    rule: 'the gate and stop-rule lists of the run are the lists of the frozen protocol, by digest',
    evidence: 'the registered digests of `R31_QUALITY_GATES` and `R31_STOP_RULES`',
  }),
  Object.freeze({
    id: 'A7-all-four-arms-complete',
    name: 'the results of all four arms are complete and technically valid',
    rule:
      'four arm results exist, each with a clean host exit, an isolated workspace/home/store/ledger '
      + 'slot, and an active treatment in the sense of the arm',
    evidence: 'arm results per arm, `activationEvidence` per arm',
  }),
  Object.freeze({
    id: 'A8-quality-by-frozen-checker',
    name: 'task quality is decided by the frozen checker',
    rule: 'the checker of `r27-task-checkers-v2-qf1` decides, not the harness',
    evidence: 'the checker result per arm with its task-set version',
  }),
]);

/**
 * Die **Vorbedingungen** des Canary, wie sie geprüft werden müssen.
 *
 * Jede nennt die Prüfung, die sie entscheidet. Sie sind **nicht** Teil des
 * Digests: sie beschreiben den Stand der Arbeitskopie, nicht das Experiment.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R31_PRECONDITIONS = Object.freeze([
  Object.freeze({
    id: 'P1-s2-1-disposal',
    name: 'the S2-1 correction accounts for in-flight requests at the session disposal',
    decidedBy: 'the disposal probe of `scripts/tk14-r31-preflight.mjs`',
  }),
  Object.freeze({
    id: 'P2-timing-flake',
    name: 'the instability of the aggregate timing tests is explained and its residual risk named',
    decidedBy: 'the probe result of P1 plus three loaded aggregate runs',
  }),
  Object.freeze({
    id: 'P3-extension-loading',
    name: 'all four arms load the extensions which they actually intend',
    decidedBy: 'the arm extension inventory of the preflight',
  }),
  Object.freeze({
    id: 'P4-digests',
    name: 'every relevant implementation and configuration digest is captured and verified',
    decidedBy: 'the digest table of the readiness record',
  }),
  Object.freeze({
    id: 'P5-plan-and-readiness',
    name: 'the R31 plan digest exists and the readiness record is write-once',
    decidedBy: 'the digests of this plan and the frozen readiness record',
  }),
]);

/**
 * Die **Providerroute** — zeichengleich aus R30.
 *
 * @type {Readonly<object>}
 */
export const R31_MODEL = R30_MODEL;

/**
 * Die **Runtime** — zeichengleich aus R30.
 *
 * @type {Readonly<object>}
 */
export const R31_RUNTIME = R30_RUNTIME;

/**
 * Die **Anker** des eingefrorenen context-mode-Klons.
 *
 * @type {Readonly<object>}
 */
export const R31_CONTEXT_MODE = R30_CONTEXT_MODE;

/**
 * Die **Freigabegrenze**. Sie bleibt `null`.
 *
 * @type {null}
 */
export const R31_RELEASE_TRUST_BASIS = R30_RELEASE_TRUST_BASIS;

/**
 * Die **Host-Flags** eines Arm-Laufs, für **alle** Arme gleich bis auf die
 * Erweiterung und die Palette.
 *
 * Der Canary läuft im Print-Modus, mit abgeschaltetem Retry, ohne
 * Skill-Erkennung, ohne Titelgenerierung und mit **einem** Modell. Die
 * Erweiterung ist der **einzige** Unterschied zwischen den Armen.
 *
 * @param {string} armId der Arm
 * @returns {readonly string[]} die Argumente ohne das Prompt
 */
export function hostArgsFor(armId) {
  const arm = R31_ARMS[armId];
  if (arm === undefined) throw new TypeError(`MCO_R31_ARM_UNKNOWN: ${String(armId)}`);
  const palette = paletteOf(R31_TASK.taskId, armId);
  // **Two** extensions per arm, in a fixed order: the measurement chain first,
  // the treatment second. The chain is byte-identical in all four arms — that
  // is what makes this a comparison of treatments and not of measurement
  // chains.
  const extensions = [
    MEASUREMENT_EXTENSION,
    ...(arm.extension === null
      ? []
      : [arm.extension === 'mco' ? ARM_EXTENSION : contextModeExtension()]),
  ];
  return Object.freeze([
    '--no-extensions',
    '--no-skills',
    '--no-title',
    // The **requested** model is the model the measurement chain registers; a
    // run without the chain has no provider and therefore no request.
    '--model=mco-r15/mco-r15-model',
    '--approval-mode=yolo',
    `--tools=${palette}`,
    `--max-time=${Math.ceil(R31_TASK.limits.maxWallClockMs / 1000)}`,
    '--config=<overlay: retry disabled>',
    ...extensions.map((file) => `--extension=${file}`),
    '-p',
    promptOfTask(R31_TASK.taskId),
  ]);
}

/**
 * Das **kanonische** Objekt, dessen Digest die Identität des Canary ist.
 *
 * Alles, was den Canary definiert, steht darin. Die **Vorbedingungen** stehen
 * **nicht** darin: sie beschreiben die Arbeitskopie, nicht das Experiment.
 *
 * @returns {Readonly<object>}
 */
export function canonicalPlan() {
  return Object.freeze({
    version: R31_PROTOCOL_VERSION,
    // The **code** which runs is part of the identity: a change to the
    // transport, the ledger or a checker is a different experiment.
    implementationDigest: implementationDigest(),
    reference: R31_REFERENCE,
    runtime: R31_RUNTIME,
    model: R31_MODEL,
    contextMode: R31_CONTEXT_MODE,
    block: [R31_BLOCK.blockId, R31_BLOCK.taskId, R31_BLOCK.repetition, [...R31_BLOCK.order]],
    arms: R30_ARM_IDS.map((armId) => {
      const arm = R31_ARMS[armId];
      return [arm.id, arm.name, arm.treatment, arm.extension, arm.restoreTool, arm.v1];
    }),
    palette: R30_ARM_IDS.map((armId) => [armId, paletteOf(R31_TASK.taskId, armId)]),
    limits: R31_LIMITS,
    budget: R31_BUDGET,
    gates: R31_QUALITY_GATES.map((gate) => [gate.id, gate.name, gate.code, gate.rule]),
    stops: R31_STOP_RULES.map((rule) => [rule.id, rule.name, rule.code, rule.rule]),
    acceptance: R31_ACCEPTANCE.map((criterion) => [
      criterion.id, criterion.name, criterion.rule, criterion.evidence,
    ]),
    usageSemantics: R30_USAGE_SEMANTICS,
    unknownUsage: R30_UNKNOWN_USAGE,
    validity: R30_VALIDITY,
    analysis: R30_ANALYSIS,
    releaseTrustBasis: R31_RELEASE_TRUST_BASIS,
  });
}

/**
 * Der **Digest** des Canary.
 *
 * @returns {string}
 */
export function planDigest() {
  return createHash('sha256')
    .update(JSON.stringify(canonicalPlan()), 'utf8')
    .digest('hex');
}

/**
 * Die **Arm-Manifeste** des Canary — je Arm ein Fingerabdruck.
 *
 * Das Manifest ist das des R30, ergänzt um den Block und das Canary-Budget.
 * Der R30-Arm selbst bleibt damit nachweisbar unverändert: der Canary fügt
 * hinzu, er schreibt nicht um.
 *
 * @param {string} armId der Arm
 * @returns {Readonly<object>}
 */
export function armManifest(armId) {
  if (R31_ARMS[armId] === undefined) throw new TypeError(`MCO_R31_ARM_UNKNOWN: ${String(armId)}`);
  const manifest = {
    arm: armId,
    name: R31_ARMS[armId].name,
    treatment: R31_ARMS[armId].treatment,
    extension: R31_ARMS[armId].extension,
    restoreTool: R31_ARMS[armId].restoreTool,
    v1: R31_ARMS[armId].v1,
    runtime: R31_RUNTIME,
    model: R31_MODEL,
    block: R31_BLOCK.blockId,
    palette: paletteOf(R31_TASK.taskId, armId),
    limits: R31_LIMITS,
    budget: { requestsPerArm: R31_BUDGET.requestsPerArm, maxRequests: R31_BUDGET.maxRequests },
    r30ArmManifestDigest: r30ArmManifest(armId).digest,
    releaseTrustBasis: R31_RELEASE_TRUST_BASIS,
  };
  return Object.freeze({
    ...manifest,
    digest: createHash('sha256').update(JSON.stringify(manifest), 'utf8').digest('hex'),
  });
}

/**
 * Das **Budget** als eine konsistente Zahlenmenge.
 *
 * @param {object} [budget]
 * @returns {Readonly<object>}
 */
export function checkBudgetConsistency(budget = R31_BUDGET) {
  const problems = [];
  if (budget.blocks !== 1) problems.push('the canary is one block, not a study');
  if (budget.arms !== R30_ARM_IDS.length) problems.push('arms differ from the registered arms');
  if (budget.armRuns !== budget.blocks * budget.arms) problems.push('armRuns is not blocks × arms');
  if (budget.maxRequests !== budget.armRuns * budget.requestsPerArm) {
    problems.push('maxRequests is not armRuns × requestsPerArm');
  }
  if (budget.maxRequests !== 64) problems.push(`the canary ceiling is 64 requests, not ${budget.maxRequests}`);
  if (!Number.isInteger(budget.requestsPerArm) || budget.requestsPerArm !== 16) {
    problems.push('requestsPerArm is not 16');
  }
  if (budget.overheadRequests !== 0) problems.push('the budget carries an overhead reserve');
  if (budget.expectedRequests > budget.maxRequests) problems.push('the expected consumption exceeds the maximum');
  return Object.freeze({ ok: problems.length === 0, problems: Object.freeze(problems), maxRequests: budget.maxRequests });
}

/**
 * Der **Digest** einer Liste von Gates oder Stop-Regeln.
 *
 * Er ist die Kennzahl, mit der ein Lauf beweist, dass er **dieselben** Regeln
 * benutzt hat — nicht „dieselben dem Namen nach".
 *
 * @param {readonly object[]} rules
 * @returns {string}
 */
export function ruleDigest(rules) {
  return createHash('sha256').update(JSON.stringify(rules), 'utf8').digest('hex');
}

/**
 * Die **registrierten Regel-Digests** des Canary.
 *
 * @type {Readonly<object>}
 */
export const R31_RULE_DIGESTS = Object.freeze({
  qualityGates: ruleDigest(R31_QUALITY_GATES),
  stopRules: ruleDigest(R31_STOP_RULES),
});

/**
 * Die **Blockzellen** des Canary, als flache Liste.
 *
 * @returns {readonly Readonly<object>[]}
 */
export function scheduledArmRuns() {
  return R31_ARM_RUNS;
}

/**
 * Die **Unveränderlichkeit des R30** als Prüfung.
 *
 * @returns {Readonly<object>}
 */
export function checkReference() {
  const actual = r30PlanDigest();
  const blocks = R30_BLOCKS.length;
  const problems = [];
  if (actual !== R31_REFERENCE.digest) problems.push(`the R30 plan digest is ${actual}`);
  if (blocks !== R31_REFERENCE.blocks) problems.push(`the R30 block count is ${blocks}`);
  if (R30_BUDGET.maxRequests !== R31_REFERENCE.maxRequests) {
    problems.push(`the R30 budget is ${R30_BUDGET.maxRequests}`);
  }
  if (R30_TASKS.length !== 3) problems.push(`the R30 task count is ${R30_TASKS.length}`);
  return Object.freeze({
    ok: problems.length === 0,
    digest: actual,
    expected: R31_REFERENCE.digest,
    problems: Object.freeze(problems),
  });
}
