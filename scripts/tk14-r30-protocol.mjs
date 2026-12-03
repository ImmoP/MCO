#!/usr/bin/env node
/**
 * TK-14 / R30 — das **vorregistrierte** A/B/C/D-Protokoll.
 *
 * ## Was dieses Modul ist
 *
 * Es ist die **unveränderliche Versuchsdefinition** des Vier-Arm-Vergleichs,
 * den der R30-Auftrag vorbereitet. Alles, was vor dem ersten Live-Request
 * feststehen muss, steht **hier** und nirgends sonst: die Arme, die Aufgaben,
 * die Wiederholungszahl, die Reihenfolge, die Konfiguration, die Limits, die
 * Abbruchregeln, die Qualitäts-Gates, die Zielgrößen, die Gültigkeitsregeln,
 * der Umgang mit unbekannter Usage und der statistische Auswertungsplan.
 *
 * Der **Digest** dieses Objekts ist die Identität des Experiments. Ein Lauf
 * mit einem anderen Digest ist ein **anderes** Experiment.
 *
 * ## Die vier Arme
 *
 * | Arm | Behandlung | Aktivierung |
 * |---|---|---|
 * | **A** | keine | keine Erweiterung außer dem Messinstrument |
 * | **B** | context-mode 2.2.1, Commit `c78022e…` | `--extension <clone>/plugins/claude-code/omp/index.js` |
 * | **C** | MCO-V1 | Laborerweiterung mit `v1.enabled` |
 * | **D** | MCO heute | Laborerweiterung ohne `v1` |
 *
 * **Warum `--extension` und nicht `omp plugin install`.** `[MESS]` R30 §2.2:
 * der Plugin-Installationspfad schreibt auf Windows in den **globalen**
 * Store (`%USERPROFILE%\.omp\plugins`) und folgt `HOME`/`PI_CODING_AGENT_DIR`
 * **nicht**. Ein `plugin install` im Labor wäre damit ein Schreibzugriff auf
 * den qualifizierten Host — genau das, was R28 V6 verbietet. Der
 * `--extension`-Pfad lädt dieselbe Datei, ohne den Plugin-Store zu berühren,
 * und ist derselbe Mechanismus, den C und D benutzen. Das ist die einzige
 * Form, in der die vier Arme **denselben** Ladevorgang haben.
 *
 * ## Die eine Messkette
 *
 * Alle vier Arme laufen über **dasselbe** Messinstrument
 * (`fixtures/tk14-r30-measurement-extension.ts`): den MCO-eigenen Transport
 * mit dem persistenten Ledger. Er ist der **einzige** Ort, an dem eine
 * Provider-Usage entsteht, und er ist in jedem Arm derselbe. Die Behandlung
 * ist davon getrennt: nur C und D installieren zusätzlich die MCO-Hälfte.
 *
 * @module scripts/tk14-r30-protocol
 */

import { createHash } from 'node:crypto';

import { R27_QUALITY_GATES, R27_STOP_RULES } from './tk14-r27-protocol.mjs';
import {
  R27_SMOKE_TASK_IDS, R27_TASK_SET_VERSION, filesOf, taskOf,
} from './tk14-r27-task-suite.mjs';

/**
 * Die **Version** des Protokolls. Sie ändert sich nur mit dem Digest.
 *
 * @type {string}
 */
export const R30_PROTOCOL_VERSION = 'mco-r30-abcd-v1';

/**
 * Die **Arme** und ihre technische Aktivierung.
 *
 * `extension` nennt die Erweiterungsdatei, die der Arm **zusätzlich** zum
 * Messinstrument lädt; `null` heißt: keine.
 *
 * @type {Readonly<Record<string, Readonly<object>>>}
 */
export const R30_ARMS = Object.freeze({
  A: Object.freeze({
    id: 'A',
    name: 'baseline',
    label: 'Baseline — OMP ohne Kontextoptimierung',
    treatment: 'none',
    extension: null,
    restoreTool: false,
    v1: false,
    treatmentNote: 'no context optimisation: the model sees the unchanged tool result',
  }),
  B: Object.freeze({
    id: 'B',
    name: 'context-mode',
    label: 'Context Mode — Referenzplugin, eingefroren auf c78022e3',
    treatment: 'context-mode',
    extension: 'context-mode/plugins/claude-code/omp/index.js',
    restoreTool: false,
    v1: false,
    treatmentNote:
      'the third-party plugin replaces the tool result with selected chunks and appends its '
      + 'system payload; both are part of the treatment and are measured',
  }),
  C: Object.freeze({
    id: 'C',
    name: 'mco-v1',
    label: 'MCO-V1 — sofort bereitgestellte relevante Ausschnitte',
    treatment: 'mco-v1',
    extension: 'mco',
    restoreTool: true,
    v1: true,
    treatmentNote:
      'the MCO half publishes a deterministic excerpt of the stored original and offers the '
      + 'range restore; the restore schema is larger than the one of D and is measured',
  }),
  D: Object.freeze({
    id: 'D',
    name: 'mco-legacy',
    label: 'MCO Legacy — die bisherige Kompressionspipeline',
    treatment: 'mco',
    extension: 'mco',
    restoreTool: true,
    v1: false,
    treatmentNote: 'the MCO half compresses exactly as today; no excerpt path is active',
  }),
});

/**
 * Die **Reihenfolge** der Arme in der Auswertung.
 *
 * @type {readonly string[]}
 */
export const R30_ARM_IDS = Object.freeze(['A', 'B', 'C', 'D']);

/**
 * Der **eingefrorene** context-mode-Commit.
 *
 * Ein anderer Commit ist ein anderes Plugin und damit ein anderer Arm.
 *
 * @type {string}
 */
export const R30_CONTEXT_MODE = Object.freeze({
  repository: 'https://github.com/mksglu/context-mode',
  commit: 'c78022e3e6374f982f3959c8014b49bb1add02f1',
  version: '2.2.1',
  license: 'Elastic-2.0',
  extensionFile: 'plugins/claude-code/omp/index.js',
  // [MESS] R30 §5.3: die beiden Bundle-Digests des eingefrorenen Commits.
  extensionSha256: '61d6599bc5a861d378bafc89fcbe9b52d503720de60b47d9b7639547ad067061',
  bundleSha256: '8b8cc6a163210096daba9de2ab1cc8345cf0387e48a58e77b7c5e9f33c335dff',
});

/**
 * Die gepinnte **Runtime**: Version **und** Digest.
 *
 * @type {Readonly<object>}
 */
export const R30_RUNTIME = Object.freeze({
  version: '18.22.0',
  sha256: '3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7',
  relativePath: '.runtime/omp/18.22.0/omp.exe',
});

/**
 * Modell und Route — für **alle** Arme identisch und vor dem Lauf fixiert.
 *
 * `[MESS]` Der Host sendet **kein** `temperature`-Feld (R30 §5.4). Die
 * Temperatur ist damit keine Einstellung des Harnesses, sondern eine
 * Eigenschaft des Hosts; sie wird protokolliert, nicht gesetzt.
 *
 * @type {Readonly<object>}
 */
export const R30_MODEL = Object.freeze({
  model: 'manifest/minimax/MiniMax-M3-subscription',
  provider: 'manifest',
  wireModelId: 'MiniMax-M3-subscription',
  route: 'http://100.64.0.10:2100/v1/chat/completions',
  endpoint: 'http://100.64.0.10:2100/v1',
  accessModel: 'flat_rate',
  reasoning: true,
  temperature: null,
  temperatureNote:
    'the host sends no temperature field; the harness neither sets nor overrides one',
  fallback: false,
});

/**
 * Die **Aufgaben**. Es sind die R27-Aufgaben mit ihren unveränderten
 * Prüfern (`r27-task-checkers-v2-qf1`), Holdout ausgeschlossen.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R30_TASKS = Object.freeze(
  R27_SMOKE_TASK_IDS.map((taskId) => {
    const task = taskOf(taskId);
    return Object.freeze({
      taskId,
      stratum: task.stratum,
      title: task.title,
      kind: task.kind,
      toolPalette: task.toolPalette,
      limits: task.limits,
      prompt: task.prompt,
    });
  }),
);

/**
 * Die **Wiederholungen** je Aufgabe: 16 Blöcke.
 *
 * ## Warum 16 — und was es **nicht** ist
 *
 * Die Analyseeinheit ist der **Block** (Aufgabe × Wiederholung), nicht der
 * einzelne Arm-Lauf. Ein Block enthält **alle vier** Arme; die Auswertung
 * ist paarweise je Block.
 *
 * `[MESS]` Die gepaarte Streuung der Logarithmen des Tokenverhältnisses
 * zweier Arme desselben Blocks beträgt im R24 **σ = 0,263** (10 Paare);
 * die Streuung **innerhalb** eines Arms **σ = 0,321** (42 Wiederholungspaare).
 * Für die gepaarte Auswertung zählt die **kleinere** Zahl.
 *
 * `[RECHNER]` Bei α = 0,05 zweiseitig, Holm über **vier** Kontraste
 * (α/4 = 0,0125 → z = 2,50) und Power 0,80 (z = 0,84) ist die kleinste
 * nachweisbare Wirkung bei *n* Blöcken:
 *
 * ```
 * δ(n) = (2,50 + 0,84) · 0,263 / √n
 * ```
 *
 * | n | δ | Verhältnis |
 * |---|---|---|
 * | 12 | 0,254 | 29 % |
 * | 24 | 0,179 | 20 % |
 * | 36 | 0,146 | 15,7 % |
 * | **48** | **0,127** | **13,5 %** |
 *
 * **3 Aufgaben × 16 Blöcke = 48 Blöcke.** Die kleinste nachweisbare Wirkung
 * ist **≈ 13,5 %** auf den bestätigten Gesamttokens. Das ist die Zahl, die
 * der Bericht nennen darf — und **nicht** mehr.
 *
 * **Warum 16 und nicht 12.** 16 ist ein **Vielfaches von vier**, und 48 ist
 * ein **Vielfaches von 24**: die Blockzahl durchläuft den vollen
 * Permutationszyklus **zweimal**. Damit ist jede Position **und** jeder
 * Vorgänger jedes Arms **exakt** gleich oft besetzt (`orderBalance`).
 * Bei 12 Blöcken je Aufgabe wäre die Positionsbalance nur mit einer
 * zyklischen Teilmenge erreichbar, und die wäre in den **Vorgängern**
 * unbalanciert — genau die Asymmetrie, die ein Reihenfolgeeffekt braucht,
 * um sich als Behandlung zu tarnen.
 *
 * **Was 48 Blöcke nicht leisten.** Drei Aufgaben sind eine **kleine
 * Aufgabenstichprobe**. Die Inferenz gilt für den Block, nicht für die
 * Aufgabe: eine Wirkung, die von der Aufgabe abhängt, ist **nicht** gedeckt.
 * Der Bericht weist die Wirkung je Aufgabe **deskriptiv** aus und behauptet
 * keine Übertragbarkeit.
 *
 * @type {number}
 */
export const R30_BLOCKS_PER_TASK = 16;

/**
 * Die **Blöcke**: jede Aufgabe so oft, wie registriert.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R30_BLOCKS = Object.freeze(
  R30_TASKS.flatMap((task) => Array.from({ length: R30_BLOCKS_PER_TASK }, (_, repetition) => (
    Object.freeze({
      index: 0, // wird unten gesetzt
      blockId: `${task.taskId}#${String(repetition + 1).padStart(2, '0')}`,
      taskId: task.taskId,
      repetition: repetition + 1,
      stratum: task.stratum,
    })
  ))).map((block, index) => Object.freeze({ ...block, index })),
);

/**
 * Die **24 Permutationen** von vier Armen.
 *
 * Sie sind die vollständige Menge der Reihenfolgen; jede Position jedes
 * Arms kommt darin **6-mal** vor. Ein Durchlauf durch alle 24 — und damit
 * jede Blockzahl, die ein Vielfaches von 24 ist — ist **exakt balanciert**
 * in jeder Position und in jedem Vorgänger.
 *
 * @returns {readonly (readonly string[])[]}
 */
export function allPermutations() {
  const result = [];
  const walk = (prefix, rest) => {
    if (rest.length === 0) {
      result.push(Object.freeze([...prefix]));
      return;
    }
    for (const arm of rest) {
      walk([...prefix, arm], rest.filter((entry) => entry !== arm));
    }
  };
  walk([], R30_ARM_IDS);
  return Object.freeze(result);
}

/**
 * Der **Seed** der Reihenfolge.
 *
 * @type {number}
 */
export const R30_SEED = 20261119;

/**
 * Die **Reihenfolge** der Arme je Block.
 *
 * Die Reihenfolge ist der **volle Permutationszyklus**, zweimal durchlaufen;
 * `seed` verschiebt nur den **Einstieg**. Ein Lauf mit einem anderen Seed
 * ist damit ein anderer Digest — und nach der Regel dieses Moduls ein
 * anderer Lauf.
 *
 * @param {number} [seed] der im Protokoll registrierte Seed
 * @returns {readonly Readonly<object>[]}
 */
export function blockOrders(seed = R30_SEED) {
  const orders = allPermutations();
  const start = (Math.abs(Math.trunc(seed)) * 7 + 13) % orders.length;
  return R30_BLOCKS.map((block) => Object.freeze({
    ...block,
    order: orders[(start + block.index) % orders.length],
  }));
}

/**
 * Die **Grenzen** eines Laufs — für alle Arme gleich.
 *
 * `requestsPerArm` ist die Grenze je **Arm eines Blocks**, nicht je Arm des
 * ganzen Experiments. `[RECHNER]` Sie ist der beobachtete Maximalwert des
 * R24 (11) mit 45 % Aufschlag — gerundet auf 16.
 *
 * @type {Readonly<object>}
 */
export const R30_LIMITS = Object.freeze({
  requestsPerArm: 16,
  expectedRequestsPerArm: 7.2,
  maxToolCalls: 24,
  maxTurns: 24,
  maxWallClockMs: 600_000,
  maxOutputBytes: 200_000,
  parallelism: 1,
  harnessBackstopMs: 30_000,
  armWallClockMs: Object.freeze(
    Object.fromEntries(R30_TASKS.map((task) => [task.taskId, task.limits.maxWallClockMs])),
  ),
});

/**
 * Das **Budget** des Experiments: eine Zahl, ein Ort.
 *
 * ```
 * armRuns      = blocks × arms                      = 48 × 4   = 192
 * maxRequests  = armRuns × requestsPerArm          = 192 × 16 = 3072
 * expected     = armRuns × expectedRequestsPerArm  ≈ 1382
 * overhead     = 0
 * ```
 *
 * **Kein Aufschlag für Wiederholungen oder Nachläufe.** Ein abgebrochener
 * Request kostet seinen Permit; er wird **nicht** still wiederholt. Eine
 * Budgeterweiterung ist **nicht** Teil dieses Plans — sie wäre ein neuer
 * Plan mit einem neuen Digest und einer neuen menschlichen Freigabe.
 *
 * @type {Readonly<object>}
 */
export const R30_BUDGET = Object.freeze({
  blocks: R30_BLOCKS.length,
  arms: R30_ARM_IDS.length,
  armRuns: R30_BLOCKS.length * R30_ARM_IDS.length,
  requestsPerArm: R30_LIMITS.requestsPerArm,
  maxRequests: R30_BLOCKS.length * R30_ARM_IDS.length * R30_LIMITS.requestsPerArm,
  expectedRequests: Math.round(
    R30_BLOCKS.length * R30_ARM_IDS.length * R30_LIMITS.expectedRequestsPerArm,
  ),
  overheadRequests: 0,
  extensionNote:
    'no automatic extension: a budget beyond maxRequests requires a new plan, a new digest and a '
    + 'new human E3 release',
});

/**
 * Die **Gates** — die R27-Gates, **zeichengleich**.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R30_QUALITY_GATES = R27_QUALITY_GATES;

/**
 * Die **Stop-Regeln** — die R27-Regeln, **zeichengleich**.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R30_STOP_RULES = R27_STOP_RULES;

/**
 * Die **Zielgrößen**.
 *
 * Die primäre Größe ist der **providerseitig bestätigte Gesamttokenverbrauch
 * je erfolgreich gelöster Aufgabe**. „Bestätigt" heißt: die Route hat eine
 * Usage gemeldet, und `reportedTotalTokens` ist die Zahl, die sie gemeldet
 * hat. Eine unbekannte Usage ist `null` — nie 0, nie geschätzt.
 *
 * @type {Readonly<object>}
 */
export const R30_METRICS = Object.freeze({
  primary: Object.freeze({
    id: 'P1',
    name: 'confirmed-total-tokens-per-solved-task',
    unit: 'tokens',
    source: 'provider-reported usage over the MCO transport, per arm, summed over the block',
    rule:
      'a block contributes a value only when the arm solved its task (QG1) and every request of '
      + 'the arm reported its usage (QG2/QG5); otherwise the block is excluded from the paired set '
      + 'and the exclusion is counted',
  }),
  secondary: Object.freeze([
    Object.freeze({ id: 'S1', name: 'input-tokens', source: 'usage.inputTokens' }),
    Object.freeze({ id: 'S2', name: 'output-tokens', source: 'usage.outputTokens' }),
    Object.freeze({ id: 'S3', name: 'cache-read-tokens', source: 'usage.cacheReadTokens' }),
    Object.freeze({ id: 'S4', name: 'cache-creation-tokens', source: 'usage.cacheCreationTokens' }),
    Object.freeze({
      id: 'S5',
      name: 'uncached-input-tokens',
      source: 'inputTokens − cacheReadTokens (a subset, never an addition)',
      note: 'the cache-robust figure the R24/R27 recommend reporting next to the total',
    }),
    Object.freeze({ id: 'S6', name: 'provider-requests', source: 'ledger permits, dispatched' }),
    Object.freeze({ id: 'S7', name: 'tool-calls', source: 'session transcript' }),
    Object.freeze({ id: 'S8', name: 'wall-clock-ms', source: 'harness' }),
    Object.freeze({ id: 'S9', name: 'task-quality', source: 'the frozen R27 checker' }),
    Object.freeze({ id: 'S10', name: 'restore-calls-successes-failures', source: 'arm trace' }),
    Object.freeze({ id: 'S11', name: 'error-rate', source: 'diagnosis counters + harness' }),
    Object.freeze({
      id: 'S12',
      name: 'cost',
      source: 'actual, or symbolically computed from the pin; the route is flat_rate',
      note: 'a flat-rate route reports a structural zero per request, which is not a bill',
    }),
  ]),
});

/**
 * Die **Usage-Semantik** — was jedes Feld bedeutet und was es **nicht** tut.
 *
 * Die Cache-Zahlen sind **Teilmengen** der Input-Tokens, keine Summanden.
 * Wer sie addiert, zählt doppelt. `[QUELLE]`
 * `packages/mco-adapter-omp/src/tk15-benchmark-transport.js:366-414`
 * (`reportedUsageOf`), `scripts/tk14-r25-consumption.mjs` (`isValidUsage`).
 *
 * @type {Readonly<object>}
 */
export const R30_USAGE_SEMANTICS = Object.freeze({
  inputTokens: 'the prompt tokens the route billed (cache read included)',
  outputTokens: 'the completion tokens the route billed',
  cacheReadTokens: 'the part of inputTokens served from the route cache',
  cacheCreationTokens: 'the part of inputTokens written to the route cache',
  reportedTotalTokens: 'the total the route itself reported',
  invariant: 'reportedTotalTokens === inputTokens + outputTokens',
  never: Object.freeze([
    'never sum cacheReadTokens or cacheCreationTokens on top of inputTokens',
    'never treat an absent usage as zero',
    'never infer a usage from a byte count',
    'never accept a usage which violates the invariant',
  ]),
});

/**
 * Die **Gültigkeit** eines Laufs und eines Vergleichs.
 *
 * @type {Readonly<object>}
 */
export const R30_VALIDITY = Object.freeze({
  arm: Object.freeze([
    'the runtime was the pinned 18.22.0 by version and digest, before and after the run',
    'the arm ran in its own workspace, its own agent home, its own store and its own ledger slot',
    'the arm ended with a clean host exit and a written lifecycle report',
    'the treatment of the arm was active: A none, B the plugin loaded, C V1 active, D compression active',
  ]),
  block: Object.freeze([
    'all four arms of the block carry the same task, the same prompt and the same palette request',
    'no arm of the block was interrupted (S2)',
    'the order of the block is the pre-registered order',
  ]),
  study: Object.freeze([
    'the plan digest of the run equals the digest in this module',
    'the ledger policy names the same experiment, approval digest and arm limits',
    'no block was re-run; no request of an interrupted arm was repeated',
    'the share of excluded blocks is at most 10 % of the registered blocks',
    'the request budget was not exceeded and not extended',
  ]),
});

/**
 * Der **Umgang** mit abgebrochenen Requests und unbekannter Usage.
 *
 * @type {Readonly<object>}
 */
export const R30_UNKNOWN_USAGE = Object.freeze({
  states: Object.freeze([
    'provider-confirmed',
    'abandoned-after-response',
    'abandoned-before-response',
    'not-dispatched',
    'unknown-state',
  ]),
  rule:
    'a request without a usable reported usage is never estimated: the block of that arm is '
    + 'excluded from the paired set, and the exclusion is reported with its class',
  interval: 'for an excluded arm the difference is bounded as in R25 §3.3 '
    + '[difference ∈ [A_known − B_known − v·M, A_known − B_known]] with M the largest reported '
    + 'total of the same arm',
  repeat: 'never: an interrupted arm is not silently re-sent; the provider may have billed it',
});

/**
 * Der **statistische Auswertungsplan** — vollständig vor dem Lauf.
 *
 * @type {Readonly<object>}
 */
export const R30_ANALYSIS = Object.freeze({
  unit: 'block',
  design: 'complete blocks of four arms, order balanced over the 24 permutations',
  response: 'log(total confirmed tokens of the arm in the block)',
  estimator: 'median of the paired log-ratios of a contrast, back-transformed to a ratio',
  interval: 'percentile bootstrap over blocks, 10 000 resamples, seed 20261119',
  test: 'Wilcoxon signed-rank over the paired log-ratios, two-sided',
  multiplicity: 'Holm over the four pre-registered contrasts',
  alpha: 0.05,
  power: 0.8,
  contrasts: Object.freeze([
    Object.freeze({ id: 'K1', left: 'C', right: 'A', role: 'primary', question: 'is MCO-V1 effective?' }),
    Object.freeze({ id: 'K2', left: 'D', right: 'A', role: 'secondary', question: 'is MCO today effective?' }),
    Object.freeze({ id: 'K3', left: 'B', right: 'A', role: 'secondary', question: 'is context-mode effective here?' }),
    Object.freeze({ id: 'K4', left: 'C', right: 'D', role: 'secondary', question: 'is the excerpt path better than the compression path?' }),
  ]),
  mde: Object.freeze({
    n: R30_BLOCKS.length,
    sigmaLogRatio: 0.263,
    sigmaSource: 'R24 paired log-ratios (10 pairs) — [MESS] R30 §6.4',
    deltaLog: Number(((2.5 + 0.8416) * 0.263 / Math.sqrt(R30_BLOCKS.length)).toFixed(4)),
    ratio: Number(Math.exp((2.5 + 0.8416) * 0.263 / Math.sqrt(R30_BLOCKS.length)).toFixed(3)),
  }),
  reporting: Object.freeze([
    'both the total tokens and the uncached input tokens are reported for every contrast',
    'the per-task values are reported descriptively and are not pooled into a task claim',
    'every exclusion is named with its class, never silently dropped',
    'no effect claim is made when fewer than 30 of 36 blocks are usable',
    'a non-significant result is reported as "not detected", never as "no effect"',
  ]),
  forbidden: Object.freeze([
    'no peeking at the primary metric before the registered block count is reached',
    'no re-running a block to obtain a nicer number',
    'no post-hoc subgroup that is presented as pre-registered',
    'no citation of the R24 "+4.75 %" figure (R25 §11.3)',
  ]),
});

/**
 * Die **Kontaminationskontrolle** und die **verbleibenden Einflüsse**.
 *
 * @type {Readonly<object>}
 */
export const R30_CONTAMINATION = Object.freeze({
  controlled: Object.freeze([
    'one runtime binary by version and digest, checked before and after every arm',
    'one model, one route, one access model, no fallback',
    'one host mode: print mode with the same flags in every arm',
    'one requested palette per task: every arm names the same built-in tools; only the extension '
    + 'of the arm adds tools, and those bytes are measured',
    'one workspace per arm block cell, outside the repository, freshly materialised',
    'one agent home, one store, one ledger slot per arm block cell',
    'one arm at a time: parallelism 1',
    'the same measurement chain: the MCO transport and ledger in all four arms',
  ]),
  residual: Object.freeze([
    'the provider cache is global and persistent; its state per arm is not observable — that is '
    + 'why the uncached input tokens are reported next to the total',
    'agent nondeterminism is the object of measurement, not a nuisance to remove',
    'the host may append its wall-time notice to a bash result; the notice belongs to the arm and '
    + 'is never stripped',
    'arm B carries a system-prompt payload and nine tools; that is its treatment, not a confound',
    'three tasks are a small task sample: inference is over blocks, not over tasks',
    'the Linux and macOS qualification of the runtime is still open (B-01, B-02)',
  ]),
});

/**
 * Die **Freigabegrenze**. Sie bleibt `null`.
 *
 * @type {null}
 */
export const R30_RELEASE_TRUST_BASIS = null;

/**
 * Die **Palette**, die ein Arm für eine Aufgabe anfordert.
 *
 * Die eingebauten Werkzeuge sind für alle Arme identisch. C und D nennen
 * zusätzlich das Restore-Werkzeug, weil der Host ein Werkzeug, das er beim
 * Bau der Session nicht kennt, in `--tools` **verwirft** — der Name muss
 * also im Aufruf stehen, sobald die Erweiterung ihn registriert.
 *
 * @param {string} taskId die Aufgabe
 * @param {string} armId der Arm
 * @returns {string} die kommagetrennte Palette
 */
export function paletteOf(taskId, armId) {
  const task = taskOf(taskId);
  const base = task.toolPalette;
  const arm = R30_ARMS[armId];
  if (arm === undefined) throw new TypeError(`MCO_R30_ARM_UNKNOWN: ${String(armId)}`);
  if (arm.restoreTool !== true) return base;
  return base.includes('mco_restore_original') ? base : `${base},mco_restore_original`;
}

/**
 * Die **Dateien** einer Aufgabe — für die Materialisierung des Workspace.
 *
 * @param {string} taskId
 * @returns {Readonly<Record<string, string>>}
 */
export function filesOfTask(taskId) {
  return filesOf(taskId);
}

/**
 * Die **Grenzen** einer Aufgabe.
 *
 * @param {string} taskId
 * @returns {object}
 */
export function limitsOfTask(taskId) {
  return taskOf(taskId).limits;
}

/**
 * Der **Prompt** einer Aufgabe.
 *
 * @param {string} taskId
 * @returns {string}
 */
export function promptOfTask(taskId) {
  return taskOf(taskId).prompt;
}

/**
 * Die **Reihenfolge** als eine flache Liste von Arm-Läufen.
 *
 * @param {number} [seed]
 * @returns {readonly Readonly<object>[]}
 */
export function scheduledArmRuns(seed = R30_SEED) {
  const runs = [];
  for (const block of blockOrders(seed)) {
    for (const [position, armId] of block.order.entries()) {
      runs.push(Object.freeze({
        runIndex: runs.length,
        blockId: block.blockId,
        blockIndex: block.index,
        taskId: block.taskId,
        repetition: block.repetition,
        stratum: block.stratum,
        armId,
        position,
        armRunId: `${armId}${block.index}`,
        order: block.order,
      }));
    }
  }
  return Object.freeze(runs);
}

/**
 * Die **Balance** der Reihenfolgen — als Prüfung, nicht als Behauptung.
 *
 * @param {readonly Readonly<object>[]} [blocks]
 * @returns {Readonly<object>}
 */
export function orderBalance(blocks = blockOrders()) {
  const positions = Object.fromEntries(R30_ARM_IDS.map((arm) => [
    arm, Array.from({ length: R30_ARM_IDS.length }, () => 0),
  ]));
  for (const block of blocks) {
    block.order.forEach((arm, position) => { positions[arm][position] += 1; });
  }
  const flat = Object.values(positions).flat();
  return Object.freeze({
    blocks: blocks.length,
    positions,
    balanced: flat.every((count) => count === flat[0]),
    perPosition: flat[0],
    note:
      'a block count divisible by four over the full permutation cycle puts every arm in every '
      + 'position the same number of times',
  });
}

/**
 * Das **Budget** als eine konsistente Zahlenmenge.
 *
 * @param {object} [budget]
 * @returns {Readonly<object>}
 */
export function checkBudgetConsistency(budget = R30_BUDGET) {
  const problems = [];
  if (budget.blocks !== R30_BLOCKS.length) problems.push('blocks differ from the registered blocks');
  if (budget.arms !== R30_ARM_IDS.length) problems.push('arms differ from the registered arms');
  if (budget.armRuns !== budget.blocks * budget.arms) problems.push('armRuns is not blocks × arms');
  if (budget.maxRequests !== budget.armRuns * budget.requestsPerArm) {
    problems.push('maxRequests is not armRuns × requestsPerArm');
  }
  if (!Number.isInteger(budget.requestsPerArm) || budget.requestsPerArm <= 0) {
    problems.push('requestsPerArm is not a positive integer');
  }
  if (budget.overheadRequests !== 0) problems.push('the budget carries an overhead reserve');
  if (budget.expectedRequests > budget.maxRequests) {
    problems.push('the expected consumption exceeds the hard maximum');
  }
  return Object.freeze({
    ok: problems.length === 0,
    problems: Object.freeze(problems),
    maxRequests: budget.maxRequests,
  });
}

/**
 * Das **kanonische** Objekt, dessen Digest die Identität des Experiments ist.
 *
 * Alles, was den Lauf definiert, steht darin; alles, was nur den Lauf
 * beschreibt (Zeitstempel, Pfade, Ergebnisse), steht **nicht** darin.
 *
 * @param {number} [seed]
 * @returns {Readonly<object>}
 */
export function canonicalPlan(seed = R30_SEED) {
  return Object.freeze({
    version: R30_PROTOCOL_VERSION,
    taskSet: R27_TASK_SET_VERSION,
    seed,
    runtime: R30_RUNTIME,
    model: R30_MODEL,
    contextMode: R30_CONTEXT_MODE,
    arms: R30_ARM_IDS.map((armId) => {
      const arm = R30_ARMS[armId];
      return [arm.id, arm.name, arm.treatment, arm.extension, arm.restoreTool, arm.v1];
    }),
    tasks: R30_TASKS.map((task) => [task.taskId, task.stratum, task.prompt]),
    blocks: blockOrders(seed).map((block) => [
      block.blockId, block.taskId, block.repetition, [...block.order],
    ]),
    limits: R30_LIMITS,
    palette: R30_TASKS.flatMap((task) => R30_ARM_IDS.map((armId) => [
      task.taskId, armId, paletteOf(task.taskId, armId),
    ])),
    budget: R30_BUDGET,
    gates: R30_QUALITY_GATES.map((gate) => [gate.id, gate.name, gate.code, gate.rule]),
    stops: R30_STOP_RULES.map((rule) => [rule.id, rule.name, rule.code, rule.rule]),
    metrics: R30_METRICS,
    usageSemantics: R30_USAGE_SEMANTICS,
    validity: R30_VALIDITY,
    unknownUsage: R30_UNKNOWN_USAGE,
    analysis: R30_ANALYSIS,
    contamination: R30_CONTAMINATION,
    releaseTrustBasis: R30_RELEASE_TRUST_BASIS,
  });
}

/**
 * Der **Digest** des Plans.
 *
 * @param {number} [seed]
 * @returns {string}
 */
export function planDigest(seed = R30_SEED) {
  return createHash('sha256')
    .update(JSON.stringify(canonicalPlan(seed)), 'utf8')
    .digest('hex');
}

/**
 * Der **Fingerabdruck** einer Arm-Konfiguration — was der Arm **ist**.
 *
 * @param {string} armId
 * @returns {Readonly<object>}
 */
export function armManifest(armId) {
  const arm = R30_ARMS[armId];
  if (arm === undefined) throw new TypeError(`MCO_R30_ARM_UNKNOWN: ${String(armId)}`);
  const manifest = {
    arm: arm.id,
    name: arm.name,
    treatment: arm.treatment,
    extension: arm.extension,
    restoreTool: arm.restoreTool,
    v1: arm.v1,
    runtime: R30_RUNTIME,
    model: R30_MODEL,
    limits: R30_LIMITS,
    tasks: R30_TASKS.map((task) => ({
      taskId: task.taskId,
      palette: paletteOf(task.taskId, armId),
    })),
    treatmentNote: arm.treatmentNote,
    releaseTrustBasis: R30_RELEASE_TRUST_BASIS,
  };
  return Object.freeze({
    ...manifest,
    digest: createHash('sha256').update(JSON.stringify(manifest), 'utf8').digest('hex'),
  });
}
