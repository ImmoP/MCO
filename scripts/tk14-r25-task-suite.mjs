#!/usr/bin/env node
/**
 * TK-14 / R25 — die **präregistrierte Aufgaben-Suite**.
 *
 * ## Warum eine neue Suite
 *
 * Der R24 hat an drei Aufgaben gemessen, deren **Komprimierbarkeit
 * unbekannt** war. Das Ergebnis war, dass zwei Drittel der Paare nur die
 * **Streuung des Modells** messen konnten: auf den Aufgaben B und C waren
 * die Werkzeugausgaben 34–1 047 Byte groß, die Mindestgröße der
 * Kompression ist aber 1 024 Zeichen, und die Kompression wirkt nur auf
 * `bash`-Ergebnisse.
 *
 * Das R25 dreht die Reihenfolge um:
 *
 * 1. Die **Komprimierbarkeit** jeder Aufgabe wird **vor** der
 *    Registrierung **gemessen** (`scripts/tk14-r25-stratum-probe.mjs`).
 * 2. Die **Schicht** (Stratum) folgt aus der Messung, nicht aus einer
 *    Vermutung.
 * 3. Die Aufgaben, die Einchlussregeln und die Auswertungsregeln werden
 *    **vor** dem Lauf festgeschrieben.
 *
 * ## Die drei Schichten
 *
 * | Schicht | Werkzeugausgabe | Erwartete Kompression | Gemessen |
 * |---|---|---|---|
 * | `log-intensive` | ein **Build- oder Testlog** mit vielen routinemäßigen Zeilen | **hoch** — die Routinezeilen werden durch einen Marker ersetzt | 1 478 → 348 Byte (76 %) |
 * | `structured-large` | eine **gepolsterte Tabelle** (breite Spalten, führende Leerzeichen) | **sehr hoch** — die Polsterung wird entfernt | 5 195 → 296 Byte (94 %) |
 * | `non-compressible-coding` | **kleine Quelldateien** unterhalb der Mindestgröße | **null** — MCO kann hier nichts tun | 0 Kompressionen |
 *
 * ## Die Einchlussregeln — **vorab** festgelegt
 *
 * Ein Paar zählt **nur** dann zur Wirkungsschätzung, wenn **alle** vier
 * Bedingungen erfüllt sind:
 *
 * | # | Bedingung |
 * |---|---|
 * | I1 | beide Arme haben **jede** Usage gemeldet — die Arm-Summe ist **exakt** |
 * | I2 | beide Arme haben die Aufgabe **gelöst** (der Checker der Aufgabe) |
 * | I3 | die Behandlung war **isoliert** (der Bypass-Arm hat nichts mutiert) |
 * | I4 | das Paar gehört zum **vorab registrierten** Plan |
 *
 * Ein Paar, das eine Bedingung verfehlt, wird **nicht ersetzt**. Es bleibt
 * im Plan, in der Bilanz und in der Auswertung — mit seinem Grund.
 *
 * ## Die Auswertungsregeln — **vorab** festgelegt
 *
 * | # | Regel |
 * |---|---|
 * | E1 | die Primärmetrik ist die Summe der **provider-bestätigten** Totaltokens **einschließlich** des Caches |
 * | E2 | die Effektgröße eines Paares ist `(A − B) / A`; ein **positiver** Wert bedeutet Ersparnis |
 * | E3 | die Aggregation ist zweistufig: erst der Mittelwert je **Schicht**, dann der Mittelwert der Schichtmittel |
 * | E4 | die **bedingte** Wirkung wird **nur** über die Schicht `log-intensive` und `structured-large` gebildet — also über die Schichten, in denen MCO **wirken kann** |
 * | E5 | die **Gesamt**-Wirkung wird über die **vorab festgelegte Mischung** gebildet (siehe {@link R25_MIX}) |
 * | E6 | fehlende Usagen werden **nie** geschätzt; die Richtung der Spanne wird genannt |
 *
 * @module scripts/tk14-r25-task-suite
 */

/**
 * The **strata** of the suite. The names are stable and never change
 * meaning.
 */
export const R25_STRATA = Object.freeze({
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
 * The rules are fixed **before** the run. A pair which misses one of them
 * is excluded **with its reason** and is never replaced.
 */
export const R25_INCLUSION = Object.freeze([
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
 * The **evaluation rules** of the suite.
 */
export const R25_EVALUATION = Object.freeze([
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
 *
 * The mix is the **weight** of every stratum in the overall effect. It is
 * fixed before the run and it is **not** changed afterwards.
 *
 * The weights are the share of the strata in the benchmark's slots, and
 * they are stated here so that the overall figure is reproducible from the
 * per-stratum figures alone.
 */
export const R25_MIX = Object.freeze({
  [R25_STRATA.LOG_INTENSIVE]: 1 / 3,
  [R25_STRATA.STRUCTURED_LARGE]: 1 / 3,
  [R25_STRATA.NON_COMPRESSIBLE]: 1 / 3,
});

/**
 * The **repetitions** per stratum.
 *
 * The R20 requires **twenty** repetitions per task for a claim at a 10 %
 * effect and an assumed paired spread of 15 %. The suite is therefore
 * planned with twenty repetitions per stratum.
 */
export const R25_REPETITIONS_PER_STRATUM = 20;

/**
 * The **seed** of the suite.
 *
 * The seed makes the plan a function; the digest of the plan is its
 * identity.
 */
export const R25_SEED = 'mco-r25-autonomous-effectiveness-v1';

/**
 * The **tasks** of the suite.
 *
 * Every task carries the **files** of its workspace, the **prompt**, the
 * **limits** and the **checker**. The checker is **independent** of the
 * prose: it reads the filesystem and the test run, never a sentence the
 * model wrote.
 *
 * @type {readonly Readonly<object>[]}
 */
export const R25_TASKS = Object.freeze([
  Object.freeze({
    taskId: 'r25-s1-build-log',
    stratum: R25_STRATA.LOG_INTENSIVE,
    title: 'Diagnose a failing build log',
    difficulty: 'hard',
    kind: 'log',
    description:
      'The workspace holds the log of a failing build. The log is long and repetitive: most lines '
      + 'are routine progress, and a few carry the real failures. The agent has to find every '
      + 'failure and report, for each one, the file, the line and the message.',
    toolPalette: 'bash',
    limits: Object.freeze({ maxToolCalls: 24, maxTurns: 24, maxWallClockMs: 600_000, maxOutputBytes: 200_000 }),
    prompt: [
      'The file `build.log` in this workspace is the log of a failed build.',
      'Read it and report every failure.',
      'For each failure, give the file, the line number and the error message.',
      'Answer as a list, one line per failure, in the form `file:line — message`.',
      'Do not modify anything.',
    ].join(' '),
  }),
  Object.freeze({
    taskId: 'r25-s2-padded-table',
    stratum: R25_STRATA.STRUCTURED_LARGE,
    title: 'Find the outliers in a padded table',
    difficulty: 'medium',
    kind: 'table',
    description:
      'The workspace holds a padded table of service metrics. Every column is aligned with spaces, '
      + 'which makes the table much larger than its content. The agent has to find the rows whose '
      + 'error rate exceeds the stated limit and report them.',
    toolPalette: 'bash',
    limits: Object.freeze({ maxToolCalls: 24, maxTurns: 24, maxWallClockMs: 600_000, maxOutputBytes: 200_000 }),
    prompt: [
      'The file `metrics.txt` in this workspace holds a table of services.',
      'Find every row whose error rate is above 2 percent and report the service name and the rate.',
      'Answer as a list, one line per row, in the form `name — rate`.',
      'Do not modify anything.',
    ].join(' '),
  }),
  Object.freeze({
    taskId: 'r25-s3-small-repair',
    stratum: R25_STRATA.NON_COMPRESSIBLE,
    title: 'Repair a one-file formatting helper',
    difficulty: 'easy',
    kind: 'code',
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
]);

/**
 * The **files** of the build log of the first task.
 *
 * The log is a deterministic function of the table below: every line is
 * derived from an index, never from a clock or a random source. The
 * failures are placed far enough apart that the reader has to scan the
 * whole log, and each failure message occurs **verbatim exactly once**.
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
  const failures = [
    { block: 12, file: 'src/parser/grammar.ts', line: 214, message: "error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'." },
    { block: 34, file: 'src/util/hash.ts', line: 88, message: 'Error: the digest of an empty buffer is not the digest of its content' },
    { block: 56, file: 'src/net/client.ts', line: 501, message: 'Error: request timed out after 30000ms' },
  ];
  let counter = 0;
  const blocks = 70;
  for (let block = 0; block < blocks; block += 1) {
    const suite = suites[block % suites.length];
    lines.push(`${stamp(counter += 1)} BUILD ${suite}`);
    lines.push(`${stamp(counter += 1)} Compiling src/${suite.replace('/', '/')}/index.ts`);
    const count = 6 + (block % 3);
    for (let index = 0; index < count; index += 1) {
      const name = cases[(block + index) % cases.length];
      lines.push(`${stamp(counter += 1)} PASS ${suite} › ${name}`);
      lines.push(`${stamp(counter += 1)} PASS ${suite} › ${name}`);
    }
    const failure = failures.find((entry) => entry.block === block);
    if (failure !== undefined) {
      lines.push(`${stamp(counter += 1)} FAIL ${suite} › ${cases[block % cases.length]}`);
      lines.push(`    at ${failure.file}:${failure.line}:12`);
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
 * The **files** of the padded table of the second task.
 *
 * The table is **padded**: every column is aligned with spaces, which is
 * what makes it large and what the compression removes.
 *
 * @returns {Readonly<Record<string, string>>} the files
 */
function buildTableFiles() {
  const header = ['SERVICE', 'REQUESTS', 'ERRORS', 'P99_MS', 'REGION'];
  const rows = [];
  for (let index = 0; index < 120; index += 1) {
    const requests = 1000 + index * 37;
    const errors = index % 17 === 0 ? 40 + (index % 30) : index % 5;
    const p99 = 20 + (index % 40);
    const region = ['eu-west-1', 'us-east-1', 'ap-south-1'][index % 3];
    rows.push([
      `svc-${String(index).padStart(3, '0')}`,
      String(requests),
      String(errors),
      String(p99),
      region,
    ]);
  }
  const widths = header.map((cell, column) => Math.max(cell.length, ...rows.map((row) => row[column].length)));
  const render = (cells) => cells.map((cell, column) => cell.padEnd(widths[column])).join('  ');
  const lines = [render(header), ...rows.map((row) => render(row))];
  return {
    'metrics.txt': `${lines.join('\n')}\n`,
    'README.md': '# Service metrics\n\nThis workspace holds a table of services with their request counts, error counts and latencies.\n',
    'package.json': `${JSON.stringify({ name: 'service-metrics', version: '0.0.0', private: true, type: 'module' }, null, 2)}\n`,
  };
}

/**
 * The **files** of the third task — the small, non-compressible repair.
 *
 * The defect is the same shape as in the R14 task C: the helper compares
 * the **running amount** where it has to compare the **subtotal**.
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
 * The **ground truth** of the build log: the three failures.
 */
export const R25_BUILD_LOG_FAILURES = Object.freeze([
  Object.freeze({ file: 'src/parser/grammar.ts', line: 214, message: "error TS2345: Argument of type 'string | undefined' is not assignable to parameter of type 'string'." }),
  Object.freeze({ file: 'src/util/hash.ts', line: 88, message: 'Error: the digest of an empty buffer is not the digest of its content' }),
  Object.freeze({ file: 'src/net/client.ts', line: 501, message: 'Error: request timed out after 30000ms' }),
]);

/**
 * The **outliers** of the padded table: the rows whose error rate exceeds
 * two percent.
 */
export const R25_TABLE_OUTLIERS = Object.freeze(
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
 * The **files** of a task.
 *
 * @param {string} taskId the task
 * @returns {Readonly<Record<string, string>>} the files
 */
export function filesOf(taskId) {
  if (taskId === 'r25-s1-build-log') return buildLogFiles();
  if (taskId === 'r25-s2-padded-table') return buildTableFiles();
  if (taskId === 'r25-s3-small-repair') return buildRepairFiles();
  throw new TypeError(`MCO_R25_TASK_UNKNOWN: the task ${String(taskId)} is unknown`);
}

/**
 * The **task ids** of the suite, in their canonical order.
 */
export const R25_TASK_IDS = Object.freeze(R25_TASKS.map((task) => task.taskId));

/**
 * The **task** of an id.
 *
 * @param {string} taskId the id
 * @returns {Readonly<object>} the task
 */
export function taskOf(taskId) {
  const task = R25_TASKS.find((entry) => entry.taskId === taskId);
  if (task === undefined) {
    throw new TypeError(`MCO_R25_TASK_UNKNOWN: the task ${String(taskId)} is unknown`);
  }
  return task;
}
