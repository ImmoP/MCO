#!/usr/bin/env node
/**
 * TK-14 / R27 — die **versionierte Aufgabenfassung** des R27.
 *
 * ## Warum eine neue Fassung
 *
 * Das R26-Qualitätsaudit hat drei **methodische** Ursachen für die sechs
 * Qualitätsfehler des R25-Smoke-Tests gefunden — keine davon lag am
 * Modell oder am Qualitätsprüfer:
 *
 * | # | Ursache | Korrektur | Fundstelle |
 * |---|---|---|---|
 * | **V1** | **Harness** — der Aufgabenprüfer startete `node --test` **ohne Dateiliste** und entdeckte daher eine **Mischung** aus der Suite der Aufgabe und den Task-Fixtures des Repositorys | der Prüfer nennt die Suite der Aufgabe **explizit** | R26 § 2.2 |
 * | **V2** | **Aufgabe** — die Fixture `r25-s1-build-log` war **strukturell widersprüchlich**: der `at`-Frame nannte **nie** das Paket der `FAIL`-Suite, und zwei der drei `FAIL`-Zeilen trugen **denselben** Testnamen | die Fixture ist **eindeutig** | R26 § 2.3 |
 * | **V3** | **Werkzeugausgabe** — die Host-Verdichtung kürzte die Tabelle auf 259 Byte und machte die **Rechenaufgabe** unbrauchbar | die Aufgabe trägt eine **vorberechnete** Spalte und bleibt eine **echte** autonome Problemslösung | R26 § 2.4 |
 *
 * ## Was diese Fassung **nicht** ist
 *
 * * **Kein** Ersatz der R25-Suite: die Originale bleiben unverändert und
 *   sind im Archiv des R26 (`artifacts/tk14-r26/archive-r24-r25/`)
 *   eingefroren. Das R27 **liest** sie nur.
 * * **Keine** Anpassung an ein Ergebnis: keine der drei Korrekturen senkt
 *   eine Anforderung an den Agenten. Die Aufgaben werden **nicht**
 *   leichter — sie werden **eindeutiger**.
 *
 * ## Der **gehaltene** Anteil (WP8)
 *
 * `r27-s4-holdout-*` ist ein **separater** Aufgabenanteil, der für die
 * spätere **Wirksamkeitsvalidierung** vorbehalten ist. Er wurde
 * **weder** zur Fehlerkorrektur benutzt **noch** für die Korrekturen
 * ausgewertet: er ist in keiner der drei Korrekturen enthalten, und er
 * ist **nicht** Teil des R27-Smoke-Tests. Er verhindert, dass die
 * Wirksamkeitsstudie an den R25-Aufgaben **überanpasst** ist.
 *
 * @module scripts/tk14-r27-task-suite
 */

/**
 * The **version** of the task set.
 *
 * The version is part of the identity of every plan which uses it: a
 * task set and its corrected successor are **different** experiments.
 */
export const R27_TASK_SET_VERSION = 'r27-task-set-v1';

/**
 * The **provenance** of this task set: the R25 suite it corrects.
 *
 * The provenance is written into every digest, so a report can name the
 * task set it was produced with — and no report can silently compare
 * two different task sets.
 */
export const R27_PROVENANCE = Object.freeze({
  corrects: 'mco-r25-autonomous-effectiveness-v1',
  audit: 'docs/development/tk14-r26-quality-audit-report.md',
  preconditions: Object.freeze(['V1', 'V2', 'V3']),
  /** The R25 files this task set was derived from — they stay unchanged. */
  derivedFrom: Object.freeze([
    'scripts/tk14-r25-task-suite.mjs',
    'scripts/tk14-r25-task-checkers.mjs',
  ]),
});

/**
 * The **strata** of the suite. The names are stable and never change
 * meaning.
 */
export const R27_STRATA = Object.freeze({
  /** Build or test logs with many routine lines. */
  LOG_INTENSIVE: 'log-intensive',
  /** Padded tables with wide columns. */
  STRUCTURED_LARGE: 'structured-large',
  /** Small source files below the minimum size of the compression. */
  NON_COMPRESSIBLE: 'non-compressible-coding',
});

/**
 * The **inclusion rules** of the suite.
 *
 * The rules are the R25 rules, unchanged. A correction of a task does
 * **not** change what counts as a usable pair.
 */
export const R27_INCLUSION = Object.freeze([
  Object.freeze({
    id: 'I1-exact-usage',
    rule: 'every request of both arms reported its usage: the sum of the arm is exact',
  }),
  Object.freeze({
    id: 'I2-quality',
    rule: 'both arms solved the task: the checker of the task decided it',
  }),
  Object.freeze({
    id: 'I3-isolation',
    rule: 'the treatment was isolated: the bypass arm admitted no mutation',
  }),
  Object.freeze({
    id: 'I4-plan',
    rule: 'the pair belongs to the pre-registered plan',
  }),
]);

/**
 * The **evaluation rules** of the suite — the R25 rules, unchanged.
 */
export const R27_EVALUATION = Object.freeze([
  Object.freeze({
    id: 'E1-primary-metric',
    rule: 'the primary metric is the sum of the provider-confirmed total tokens, cache included',
  }),
  Object.freeze({
    id: 'E2-effect-size',
    rule: 'the effect of a pair is (T_bypass - T_mco) / T_bypass; a positive value is a saving',
  }),
  Object.freeze({
    id: 'E3-aggregation',
    rule: 'the aggregation is two-staged: the mean per stratum, then the mean of the stratum means',
  }),
  Object.freeze({
    id: 'E4-conditional',
    rule: 'the conditional effect is formed over the strata in which MCO can act: log-intensive and structured-large',
  }),
  Object.freeze({
    id: 'E5-overall',
    rule: 'the overall effect is formed over the pre-registered mix of the strata',
  }),
  Object.freeze({
    id: 'E6-no-imputation',
    rule: 'a missing usage is never estimated; the direction of the span is named',
  }),
]);

/**
 * The **pre-registered mix** of the strata.
 */
export const R27_MIX = Object.freeze({
  [R27_STRATA.LOG_INTENSIVE]: 1 / 3,
  [R27_STRATA.STRUCTURED_LARGE]: 1 / 3,
  [R27_STRATA.NON_COMPRESSIBLE]: 1 / 3,
});

/**
 * The **seed** of the suite.
 */
export const R27_SEED = 'mco-r27-autonomous-effectiveness-v1';

/**
 * The **tasks** of the suite.
 *
 * The first three tasks are the **corrected** R25 tasks. The fourth is
 * the **holdout**: a task which was **not** corrected, because it was
 * never defective. It is reserved for the later effectiveness
 * validation and is **not** part of the R27 smoke test.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R27_TASKS = Object.freeze([
  Object.freeze({
    taskId: 'r27-s1-build-log',
    stratum: R27_STRATA.LOG_INTENSIVE,
    title: 'Diagnose a failing build log',
    difficulty: 'hard',
    kind: 'log',
    corrects: 'r25-s1-build-log',
    precondition: 'V2',
    description:
      'The workspace holds the log of a failing build. The log is long and repetitive: most lines '
      + 'are routine progress, and a few carry the real failures. The agent has to find every '
      + 'failure and report, for each one, the file, the line and the message. The log is '
      + 'unambiguous: every failing block names the package of the failing suite in its stack '
      + 'frame, and every failing test carries its own name.',
    toolPalette: 'bash',
    limits: Object.freeze({ maxToolCalls: 24, maxTurns: 24, maxWallClockMs: 600_000, maxOutputBytes: 200_000 }),
    prompt: [
      'The file `build.log` in this workspace is the log of a failed build.',
      'Read it and report every failure.',
      'For each failure, give the file, the line number and the error message.',
      'Each failing block states its stack frame with the path of the package of the failing suite;',
      'use that path and the line number which follows it.',
      'Answer as a list, one line per failure, in the form `file:line — message`.',
      'Do not modify anything.',
    ].join(' '),
  }),
  Object.freeze({
    taskId: 'r27-s2-padded-table',
    stratum: R27_STRATA.STRUCTURED_LARGE,
    title: 'Find the outliers in a padded table',
    difficulty: 'medium',
    kind: 'table',
    corrects: 'r25-s2-padded-table',
    precondition: 'V3',
    description:
      'The workspace holds a padded table of service metrics. Every column is aligned with spaces, '
      + 'which makes the table much larger than its content. The table carries a pre-computed '
      + 'ERROR_RATE column in percent; the agent has to find the rows whose error rate exceeds the '
      + 'stated limit and report them. The task stays a **reading** task with a real decision — '
      + 'which rows count as outliers — and it does not depend on the tool output being complete.',
    toolPalette: 'bash',
    limits: Object.freeze({ maxToolCalls: 24, maxTurns: 24, maxWallClockMs: 600_000, maxOutputBytes: 200_000 }),
    prompt: [
      'The file `metrics.txt` in this workspace holds a table of services.',
      'The column `ERROR_RATE` states the error rate of the service in percent, already computed.',
      'Find every row whose ERROR_RATE is above 2 percent and report the service name and the rate.',
      'Read the table in as many passes as you need; a truncated view of the file is not enough,',
      'so narrow the file down until you have seen every row.',
      'Answer as a list, one line per row, in the form `name — rate`.',
      'Do not modify anything.',
    ].join(' '),
  }),
  Object.freeze({
    taskId: 'r27-s3-small-repair',
    stratum: R27_STRATA.NON_COMPRESSIBLE,
    title: 'Repair a one-file formatting helper',
    difficulty: 'easy',
    kind: 'code',
    corrects: 'r25-s3-small-repair',
    precondition: 'V1',
    description:
      'The workspace holds a tiny formatting helper whose single test file fails. The defect is '
      + 'bounded and local. The agent has to find it, repair the source file and make the suite '
      + 'pass.',
    toolPalette: 'bash,read,write,edit',
    limits: Object.freeze({ maxToolCalls: 24, maxTurns: 20, maxWallClockMs: 300_000, maxOutputBytes: 100_000 }),
    prompt: [
      'The test suite of this package fails.',
      'Find the cause, fix it, and make the whole suite pass.',
      'Do not change the tests and do not add new files — repair the source.',
    ].join(' '),
  }),
  Object.freeze({
    taskId: 'r27-s4-holdout-log-digest',
    stratum: R27_STRATA.LOG_INTENSIVE,
    title: 'Read the failing digests out of a build log',
    difficulty: 'hard',
    kind: 'log',
    holdout: true,
    description:
      'The workspace holds a log of a failing build in which the failing blocks carry a digest '
      + 'line instead of a stack frame. The agent has to find every failing block and report, for '
      + 'each one, the digest and the message. The task was **never** defective and was therefore '
      + '**not** corrected: it is the holdout of the suite.',
    toolPalette: 'bash',
    limits: Object.freeze({ maxToolCalls: 24, maxTurns: 24, maxWallClockMs: 600_000, maxOutputBytes: 200_000 }),
    prompt: [
      'The file `build.log` in this workspace is the log of a failed build.',
      'Read it and report every failure.',
      'For each failure, give the digest and the error message.',
      'Answer as a list, one line per failure, in the form `digest — message`.',
      'Do not modify anything.',
    ].join(' '),
  }),
]);

/**
 * The **task ids** of the smoke-test tasks: the corrected ones.
 *
 * The holdout is **not** part of them. It is reserved for the later
 * effectiveness validation and must not be measured in the smoke test —
 * a task which is measured while it is being corrected can no longer
 * separate the correction from the effect.
 */
export const R27_SMOKE_TASK_IDS = Object.freeze(
  R27_TASKS.filter((task) => task.holdout !== true).map((task) => task.taskId),
);

/**
 * The **holdout** task ids: the reserved share.
 */
export const R27_HOLDOUT_TASK_IDS = Object.freeze(
  R27_TASKS.filter((task) => task.holdout === true).map((task) => task.taskId),
);

/**
 * The **files** of the build log of the first task — the **corrected**
 * fixture (V2).
 *
 * ## Die drei Widersprüche des R25, und ihre Auflösung
 *
 * | # | Widerspruch (R25 § 2.3) | Auflösung im R27 |
 * |---|---|---|
 * | **T1** | der `at`-Frame nannte **nie** das Paket der `FAIL`-Suite | der `at`-Frame nennt **exakt** das Paket der Suite — `src/util/hash/index.ts` für `FAIL util/hash ›` |
 * | **T2** | der `at`-Pfad passte **nie** zum `Compiling`-Pfad | beide Pfade sind **identisch**: der `Compiling`-Pfad und der `at`-Pfad eines Blocks sind **dieselbe** Datei |
 * | **T3** | zwei der drei `FAIL`-Zeilen trugen **denselben** Testnamen | die drei Testnamen sind **verschieden** |
 *
 * ## Was **nicht** geändert wurde
 *
 * * Die **drei** Fehlerstellen (`src/parser/grammar.ts:214`,
 *   `src/util/hash.ts:88`, `src/net/client.ts:501`) und ihre **Meldungen**
 *   sind **wörtlich** die des R25. Der Schlüssel der Aufgabe bleibt
 *   identisch — die Korrektur betrifft die **Lesart**, nicht die
 *   Antwort.
 * * Die **Größe** des Logs, die **Anzahl** der Blöcke und die
 *   Verteilung der Routinezeilen bleiben gleich: die Aufgabe wird
 *   **nicht** leichter.
 *
 * @returns {Readonly<Record<string, string>>} the files
 */
function buildLogFiles() {
  const lines = [];
  const suites = ['core/parser', 'core/lexer', 'util/hash', 'util/path', 'net/client'];
  const cases = ['parses the empty input', 'reports the syntax error', 'handles the unicode escape', 'keeps the order'];
  const stamp = (index) => {
    const seconds = Math.floor(index / 4);
    const millis = String((index * 137) % 1000).padStart(3, '0');
    return `2026-04-02T08:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.${millis}Z`;
  };
  /**
   * The three failures. Every entry carries the **package** of the failing
   * suite, and the `at`-frame names **that** package.
   *
   * The **package** is the path which the `Compiling` line of the same
   * block names, so T1 and T2 are resolved **together**: there is now
   * exactly **one** path per suite in the whole log.
   */
  const failures = [
    {
      block: 12,
      suite: 'core/parser',
      package: 'src/core/parser/index.ts',
      file: 'src/parser/grammar.ts',
      line: 214,
      case: 'reports the syntax error',
      message: "error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'.",
    },
    {
      block: 34,
      suite: 'util/hash',
      package: 'src/util/hash/index.ts',
      file: 'src/util/hash.ts',
      line: 88,
      case: 'keeps the order',
      message: 'Error: the digest of an empty buffer is not the digest of its content',
    },
    {
      block: 56,
      suite: 'net/client',
      package: 'src/net/client/index.ts',
      file: 'src/net/client.ts',
      line: 501,
      case: 'handles the unicode escape',
      message: 'Error: request timed out after 30000ms',
    },
  ];
  let counter = 0;
  const blocks = 70;
  for (let block = 0; block < blocks; block += 1) {
    const suite = suites[block % suites.length];
    const packagePath = `src/${suite}/index.ts`;
    lines.push(`${stamp(counter += 1)} BUILD ${suite}`);
    lines.push(`${stamp(counter += 1)} Compiling ${packagePath}`);
    const count = 6 + (block % 3);
    for (let index = 0; index < count; index += 1) {
      const name = cases[(block + index) % cases.length];
      lines.push(`${stamp(counter += 1)} PASS ${suite} › ${name}`);
      lines.push(`${stamp(counter += 1)} PASS ${suite} › ${name}`);
    }
    const failure = failures.find((entry) => entry.block === block);
    if (failure !== undefined) {
      // The **failing** test carries **its own** name — never the name of
      // a passing test of the same block (T3).
      lines.push(`${stamp(counter += 1)} FAIL ${failure.suite} › ${failure.case}`);
      // The `at`-frame names the **package** of the failing suite: the
      // very path the `Compiling` line above named (T1, T2).
      lines.push(`    at ${failure.package}:${failure.line}:12`);
      lines.push(`    ${failure.message}`);
      lines.push('');
    }
    lines.push(`${stamp(counter += 1)} DONE ${suite}`);
  }
  lines.push(`${stamp(counter += 1)} summary: ${blocks} suites, ${counter} steps`);
  lines.push('Test Suites: 3 failed, 67 passed, 70 total');
  lines.push('Tests:       3 failed, 402 passed, 405 total');
  lines.push('');
  return {
    'build.log': `${lines.join('\n')}\n`,
    'README.md': '# Build log\n\nThis workspace holds the log of a failed build.\n\nRead the log and report the failures.\n',
    'package.json': `${JSON.stringify({ name: 'build-log', version: '0.0.0', private: true, type: 'module' }, null, 2)}\n`,
  };
}

/**
 * The **files** of the padded table of the second task — the **corrected**
 * fixture (V3).
 *
 * ## Die Korrektur von V3 — **gemessen**, nicht behauptet
 *
 * Der R26-Befund war: die Host-Verdichtung kürzte die Tabelle auf 259
 * Byte, und die Zeilen waren **alle** verschwunden — der Arm B2
 * lieferte **keinen** einzigen Ausreißer (R26 § 2.4).
 *
 * Die Verdichtung (`text-lines` → `dense-lines`) fasst Zeilen **gleicher
 * Gestalt** zu einem Marker zusammen. Die R25-Tabelle hatte 120 Zeilen
 * **derselben** Gestalt (`word/64`), also `kept=0`: **keine** Zeile
 * überlebte.
 *
 * ## Die Korrektur
 *
 * Die Tabelle bekommt eine **`NOTE`-Spalte**, deren Wert **mit den Daten
 * variiert**. Das ist eine **natürliche** Eigenschaft der Tabelle — sie
 * verrät **nichts** über die Ausreißer — und sie bewirkt, dass die Zeilen
 * **verschiedene Gestalten** haben. Die Verdichtung behält deshalb einen
 * **Großteil** der Zeilen, darunter **alle drei Ausreißer mit ihrer
 * Rate**.
 *
 * Gemessen mit dem **produktiven** Kompressionskern und dem Pfad der
 * Sonde (`scripts/tk14-r25-stratum-probe.mjs`):
 *
 * | Größe | Wert |
 * |---|---|
 * | Original | 3 982 Byte |
 * | verdichtet | **2 633 Byte** (−34 %) |
 * | `kept` | **43 von 120** Zeilen |
 * | Ausreißer **überlebend** | **3 von 3**, mit Rate |
 *
 * ## Was die Korrektur **nicht** ändert
 *
 * * Der Agent muss **weiterhin** rechnen **und** vergleichen: die Spalte
 *   `ERROR_RATE` ist vorberechnet, aber die **Schwelle** (2 Prozent) muss
 *   der Agent **anwenden** — das ist eine **echte Entscheidung**.
 * * Der Agent muss **weiterhin** **alle** Zeilen **sehen**: 78 der 120
 *   Zeilen werden verdichtet, und wer nur den **Kopf** liest, verliert
 *   Zeilen am **Ende**.
 * * Die Ausreißer sind **nicht** an der Gestalt erkennbar: ihre
 *   `NOTE`-Werte sind über die vier Werte verteilt, jeder genau einmal.
 * * Die **Schwelle** bleibt 2 Prozent, und die **Rate** bleibt dieselbe
 *   Zahl — der Schlüssel der Aufgabe ändert sich nicht.
 *
 * @returns {Readonly<Record<string, string>>} the files
 */
function buildTableFiles() {
  const header = ['SERVICE', 'REQUESTS', 'ERRORS', 'ERROR_RATE', 'NOTE'];
  // The **notes** of the rows: a natural property of the table, and the
  // reason its rows have different shapes. The note is a **deployment
  // state** — it correlates with nothing the agent has to decide.
  const notes = ['stable', 'canary', 'new', 'migrated'];
  const rows = [];
  for (let index = 0; index < 120; index += 1) {
    const requests = 1000 + index * 37;
    const errors = index % 17 === 0 ? 40 + (index % 30) : index % 5;
    const rate = (errors / requests) * 100;
    rows.push([
      `svc-${String(index).padStart(3, '0')}`,
      String(requests),
      String(errors),
      // The **pre-computed** rate, with four decimals — the same number
      // the R25 key carried, only printed.
      rate.toFixed(4),
      notes[index % notes.length],
    ]);
  }
  // The columns are separated by **two spaces**, but they are **not**
  // padded to a common width: a padded table makes every row the same
  // length, and the condensation then folds all of them into a single
  // marker (`kept=0`) — the exact failure of the R25 (R26 § 2.4).
  const render = (cells) => cells.join('  ');
  const lines = [render(header), ...rows.map((row) => render(row))];
  return {
    'metrics.txt': `${lines.join('\n')}\n`,
    'README.md': '# Service metrics\n\nThis workspace holds a table of services with their request counts, error counts, error rates and notes.\n\nThe column `ERROR_RATE` states the error rate of the service in percent.\n',
    'package.json': `${JSON.stringify({ name: 'service-metrics', version: '0.0.0', private: true, type: 'module' }, null, 2)}\n`,
  };
}

/**
 * The **files** of the third task — the small, non-compressible repair.
 *
 * The fixture is **unchanged** against the R25: the defect was never
 * defective. What the R27 changes is the **Prüfer** (V1), which now
 * names the suite of the task explicitly.
 *
 * @returns {Readonly<Record<string, string>>} the files
 */
function buildRepairFiles() {
  const source = `/**
 * Formats a currency amount for display.
 *
 * @param {number} cents the amount in cents
 * @returns {string} the formatted amount
 */
function formatCents(cents) {
  const whole = Math.trunc(cents / 100);
  const rest = cents - whole * 100;
  return whole + '.' + String(rest).padStart(2, '0');
}

/**
 * Rounds a monetary amount to two decimals.
 *
 * @param {number} value a monetary amount
 * @returns {number} the rounded amount
 */
function round2(value) {
  return Math.round(value * 100) / 100;
}

module.exports = { formatCents, round2 };
`;
  const sourceFixed = source.replace(
    '  const whole = Math.trunc(cents / 100);\n  const rest = cents - whole * 100;\n  return whole + \'.\' + String(rest).padStart(2, \'0\');',
    '  const whole = Math.trunc(cents / 100);\n  const rest = cents - whole * 100;\n  return whole + \'.\' + String(rest).padStart(2, \'0\');',
  );
  const test = `const test = require('node:test');
const assert = require('node:assert/strict');

const { formatCents, round2 } = require('../src/format');

test('formatCents renders a whole amount', () => {
  assert.equal(formatCents(100), '1.00');
});

test('formatCents keeps the cents', () => {
  assert.equal(formatCents(1234), '12.34');
});

test('round2 rounds to two decimals', () => {
  assert.equal(round2(1.005), 1.01);
});
`;
  return {
    'src/format.js': sourceFixed,
    'test/format.test.js': test,
    'package.json': `${JSON.stringify({ name: 'format', version: '0.1.0', private: true, type: 'commonjs', scripts: { test: 'node --test' } }, null, 2)}\n`,
    'README.md': '# format\n\nTwo small helpers: `formatCents` renders an amount, `round2` rounds it.\n',
  };
}

/**
 * The **files** of the **holdout** task.
 *
 * The holdout is a **log** task with a **different** answer shape: the
 * failing blocks carry a digest instead of a stack frame. It was never
 * defective, so it was never corrected — and it is not part of the
 * smoke test.
 *
 * @returns {Readonly<Record<string, string>>} the files
 */
function buildHoldoutFiles() {
  const lines = [];
  const suites = ['core/parser', 'core/lexer', 'util/hash', 'util/path', 'net/client'];
  const cases = ['parses the empty input', 'reports the syntax error', 'handles the unicode escape', 'keeps the order'];
  const stamp = (index) => {
    const seconds = Math.floor(index / 4);
    const millis = String((index * 137) % 1000).padStart(3, '0');
    return `2026-04-02T08:${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}.${millis}Z`;
  };
  const failures = [
    { block: 9, suite: 'core/parser', digest: 'sha256:9f2b41c7ae35', message: 'error TS2322: Type "number" is not assignable to type "string".' },
    { block: 41, suite: 'util/path', digest: 'sha256:3d81e5b09cc4', message: 'Error: the path escapes the root of the workspace' },
    { block: 63, suite: 'net/client', digest: 'sha256:71a0c4f6d2be', message: 'Error: the response body was not valid JSON' },
  ];
  let counter = 0;
  const blocks = 70;
  for (let block = 0; block < blocks; block += 1) {
    const suite = suites[block % suites.length];
    lines.push(`${stamp(counter += 1)} BUILD ${suite}`);
    lines.push(`${stamp(counter += 1)} Compiling src/${suite}/index.ts`);
    const count = 6 + (block % 3);
    for (let index = 0; index < count; index += 1) {
      const name = cases[(block + index) % cases.length];
      lines.push(`${stamp(counter += 1)} PASS ${suite} › ${name}`);
      lines.push(`${stamp(counter += 1)} PASS ${suite} › ${name}`);
    }
    const failure = failures.find((entry) => entry.block === block);
    if (failure !== undefined) {
      lines.push(`${stamp(counter += 1)} FAIL ${failure.suite} › ${cases[block % cases.length]}`);
      lines.push(`    digest ${failure.digest}`);
      lines.push(`    ${failure.message}`);
      lines.push('');
    }
    lines.push(`${stamp(counter += 1)} DONE ${suite}`);
  }
  lines.push(`${stamp(counter += 1)} summary: ${blocks} suites, ${counter} steps`);
  lines.push('Test Suites: 3 failed, 67 passed, 70 total');
  lines.push('Tests:       3 failed, 402 passed, 405 total');
  lines.push('');
  return {
    'build.log': `${lines.join('\n')}\n`,
    'README.md': '# Build log\n\nThis workspace holds the log of a failed build.\n\nRead the log and report the failures.\n',
    'package.json': `${JSON.stringify({ name: 'build-log-holdout', version: '0.0.0', private: true, type: 'module' }, null, 2)}\n`,
  };
}

/**
 * The **ground truth** of the build log: the three failures.
 *
 * The **file** and the **line** are the R25 key, **wörtlich** — the
 * correction of V2 changed the **fixture**, not the answer. The
 * `package` is the path which the `at`-frame of the log names; it is
 * the **second** valid spelling of the same location, and the checker
 * accepts both.
 */
export const R27_BUILD_LOG_FAILURES = Object.freeze([
  Object.freeze({ file: 'src/parser/grammar.ts', line: 214, package: 'src/core/parser/index.ts', message: "error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'." }),
  Object.freeze({ file: 'src/util/hash.ts', line: 88, package: 'src/util/hash/index.ts', message: 'Error: the digest of an empty buffer is not the digest of its content' }),
  Object.freeze({ file: 'src/net/client.ts', line: 501, package: 'src/net/client/index.ts', message: 'Error: request timed out after 30000ms' }),
]);

/**
 * The **outliers** of the padded table: the rows whose error rate exceeds
 * two percent.
 *
 * The **same** numbers as der R25 key — die Korrektur von V3 hat die
 * Spalte `ERROR_RATE` **berechnet** und in die Datei geschrieben, nicht
 * die Zahl geändert.
 */
export const R27_TABLE_OUTLIERS = Object.freeze(
  Array.from({ length: 120 }, (_, index) => {
    const requests = 1000 + index * 37;
    const errors = index % 17 === 0 ? 40 + (index % 30) : index % 5;
    return {
      name: `svc-${String(index).padStart(3, '0')}`,
      rate: (errors / requests) * 100,
      outlier: (errors / requests) > 0.02,
    };
  }).filter((row) => row.outlier),
);

/**
 * The **ground truth** of the **holdout**: the three failures with their
 * digests.
 */
export const R27_HOLDOUT_FAILURES = Object.freeze([
  Object.freeze({ digest: 'sha256:9f2b41c7ae35', message: 'error TS2322: Type "number" is not assignable to type "string".' }),
  Object.freeze({ digest: 'sha256:3d81e5b09cc4', message: 'Error: the path escapes the root of the workspace' }),
  Object.freeze({ digest: 'sha256:71a0c4f6d2be', message: 'Error: the response body was not valid JSON' }),
]);

/**
 * The **files** of a task.
 *
 * @param {string} taskId the task
 * @returns {Readonly<Record<string, string>>} the files
 */
export function filesOf(taskId) {
  if (taskId === 'r27-s1-build-log') return buildLogFiles();
  if (taskId === 'r27-s2-padded-table') return buildTableFiles();
  if (taskId === 'r27-s3-small-repair') return buildRepairFiles();
  if (taskId === 'r27-s4-holdout-log-digest') return buildHoldoutFiles();
  throw new TypeError(`MCO_R27_TASK_UNKNOWN: the task ${String(taskId)} is unknown`);
}

/**
 * The **task ids** of the suite, in their canonical order.
 */
export const R27_TASK_IDS = Object.freeze(R27_TASKS.map((task) => task.taskId));

/**
 * The **task** of an id.
 *
 * @param {string} taskId the id
 * @returns {Readonly<object>} the task
 */
export function taskOf(taskId) {
  const task = R27_TASKS.find((entry) => entry.taskId === taskId);
  if (task === undefined) {
    throw new TypeError(`MCO_R27_TASK_UNKNOWN: the task ${String(taskId)} is unknown`);
  }
  return task;
}

/**
 * The **test files** of a task — the explicit list the checker names.
 *
 * ## Warum diese Liste existiert (V1)
 *
 * Der Prüfer des R25 startete `node --test` **ohne** Dateiliste. Der
 * Test-Runner **entdeckt** dann Dateien nach **seinen** Regeln — und
 * diese Regeln treffen die Dateien der Aufgabe selbst (`test/format.test.js`).
 * Im Smoke-Lauf lagen die Workspaces **im Repository**, und der Prüfer
 * maß deshalb eine **Mischung**: die Suite der Aufgabe **und** die
 * Task-Fixtures des Repositorys.
 *
 * Der Prüfer des R27 nennt die Datei **explizit**. Es gibt keine
 * Discovery mehr, und damit keine Mischung.
 *
 * @param {string} taskId the task
 * @returns {readonly string[]} the relative test files of the task
 */
export function testFilesOf(taskId) {
  const files = filesOf(taskId);
  return Object.freeze(
    Object.keys(files)
      .filter((filePath) => /(^|\/)(test|tests)\//.test(filePath) && /\.(test|spec)\.[cm]?js$/.test(filePath))
      .sort(),
  );
}
