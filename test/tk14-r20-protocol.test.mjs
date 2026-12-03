/**
 * TK-14 / R20 — die **Zusicherungen des Auswertungsprotokolls**.
 *
 * Diese Tests prüfen die Rechenwege, welche die Live-Evaluation tragen:
 * die Randomisierung des Plans, die Verbrauchsmessung einer Arme, die
 * Grenzen einer unvollständigen Messung, die Verbrauchsbilanz und die
 * statistische Auswertung.
 *
 * Sie prüfen **keine** Tokenwirksamkeit: es gibt hier keinen Provider und
 * keinen Host. Die Zahlen der Fixtures sind erfunden und dienen der
 * Mechanik der Auswertung.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R20_ARMS,
  R20_STATISTICS,
  aggregateEffects,
  boundsOfCell,
  buildPlan,
  consumptionBalanceOf,
  measureArm,
  minimumDetectableEffect,
  normalCdf,
  normalQuantile,
  requiredRepetitions,
  sampleSizeTable,
} from '../scripts/tk14-r20-protocol.mjs';

/**
 * A usage which fits the route dialect of the protocol.
 *
 * @param {number} input the input tokens
 * @param {number} output the output tokens
 * @param {number|null} [cacheRead] the cache read tokens
 * @returns {object} the usage
 */
const usage = (input, output, cacheRead = null) => ({
  inputTokens: input,
  outputTokens: output,
  reportedTotalTokens: input + output,
  cacheReadTokens: cacheRead,
  cacheCreationTokens: null,
});

/**
 * One settled attempt.
 *
 * @param {number} total the reported total tokens
 * @returns {object} the attempt
 */
const settled = (total) => ({
  index: 0,
  outcome: 'ok',
  dispatched: true,
  spent: true,
  usage: usage(total, 0),
});

/**
 * One attempt which left the machine without reporting a usage.
 *
 * @returns {object} the attempt
 */
const withoutUsage = () => ({
  index: 0,
  outcome: 'abandoned',
  dispatched: true,
  spent: true,
  usage: null,
});

/**
 * One arm which never left the machine.
 *
 * @returns {object} the attempt
 */
const notDispatched = () => ({
  index: 0,
  outcome: 'aborted',
  dispatched: false,
  spent: true,
  usage: null,
});

test('TK-14-R20: der Plan ist eine Funktion des Saatwerts', () => {
  const first = buildPlan({ repetitions: 4 });
  const second = buildPlan({ repetitions: 4 });
  assert.equal(first.digest, second.digest);
  assert.deepEqual(first.cells, second.cells);
  const other = buildPlan({ repetitions: 4, seed: 'ein-anderer-saatwert' });
  assert.notEqual(other.digest, first.digest);
});

test('TK-14-R20: der Plan balanciert die Armreihenfolge je Aufgabe', () => {
  const plan = buildPlan({ repetitions: 6 });
  for (const taskId of plan.tasks) {
    const cells = plan.cells.filter((cell) => cell.taskId === taskId);
    assert.equal(cells.length, 6);
    const first = cells.filter((cell) => cell.order[0] === R20_ARMS.BYPASS).length;
    assert.equal(first, 3, `the task ${taskId} must start as often with A as with B`);
  }
});

test('TK-14-R20: der Plan bucht beide Arme und ein Budget je Slot', () => {
  const plan = buildPlan({ repetitions: 2 });
  assert.equal(plan.cells.length, plan.tasks.length * 2);
  assert.equal(plan.budget.arms, plan.cells.length * 2);
  assert.equal(plan.budget.maxRequests, plan.budget.arms * plan.budget.requestsPerArm);
  assert.equal(plan.budget.overheadRequests, 0);
});

test('TK-14-R20: der Plan trägt die Fixtures, das Modell und die Abbruchregel', () => {
  const plan = buildPlan({ repetitions: 2 });
  for (const fixture of plan.fixtures) {
    assert.ok(fixture.snapshot.manifestSha256.length === 64);
    assert.equal(fixture.promptSha256.length, 64);
    assert.ok(fixture.tools.includes('mco_restore_original'),
      'both arms must see the same tool palette');
  }
  assert.equal(plan.model.stream, false);
  assert.ok(plan.stop.includes('no-replacement'));
});

test('TK-14-R20: eine Arme mit vollständiger Usage hat eine exakte Summe', () => {
  const measured = measureArm([settled(100), settled(250)]);
  assert.equal(measured.confidence.sumIsExact, true);
  assert.equal(measured.tokens.total, 350);
  assert.equal(measured.tokens.lowerBound, null);
  assert.equal(measured.requests.dispatched, 2);
});

test('TK-14-R20: eine abgefahrene Anfrage ohne Usage macht die Summe zur Schranke', () => {
  const measured = measureArm([settled(100), withoutUsage()]);
  assert.equal(measured.confidence.sumIsExact, false);
  assert.equal(measured.confidence.sumIsLowerBound, true);
  assert.equal(measured.tokens.total, null);
  assert.equal(measured.tokens.lowerBound, 100);
  assert.equal(measured.requests.withoutUsage, 1);
});

test('TK-14-R20: eine nicht abgefahrene Anfrage ist keine Lücke', () => {
  const measured = measureArm([settled(100), notDispatched()]);
  assert.equal(measured.confidence.sumIsExact, true);
  assert.equal(measured.tokens.total, 100);
});

test('TK-14-R20: eine unvollständige Historie macht die Summe unbestimmt', () => {
  const measured = measureArm([settled(100)], { historyComplete: false });
  assert.equal(measured.confidence.unknownHistory, 1);
  assert.equal(measured.tokens.total, null);
  assert.equal(measured.tokens.lowerBound, null);
});

test('TK-14-R20: eine unbrauchbare Usage wird zu keiner Usage', () => {
  const broken = { ...settled(100), usage: { inputTokens: 100, outputTokens: 0, reportedTotalTokens: 999 } };
  const measured = measureArm([broken]);
  assert.equal(measured.confidence.sumIsExact, false);
  assert.equal(measured.tokens.total, null);
});

test('TK-14-R20: eine Lücke im Bypass-Arm belegt eine untere Schranke', () => {
  const cell = {
    arms: {
      A: { confidence: measureArm([settled(100), withoutUsage()]).confidence,
        tokens: measureArm([settled(100), withoutUsage()]).tokens },
      B: { confidence: measureArm([settled(40)]).confidence,
        tokens: measureArm([settled(40)]).tokens },
    },
  };
  const bounds = boundsOfCell(cell);
  assert.equal(bounds.exact, null);
  assert.equal(bounds.lower, 60);
  assert.equal(bounds.upper, '+Infinity');
});

test('TK-14-R20: eine Lücke im MCO-Arm belegt eine obere Schranke', () => {
  const armA = measureArm([settled(100)]);
  const armB = measureArm([settled(40), withoutUsage()]);
  const bounds = boundsOfCell({ arms: { A: armA, B: armB } });
  assert.equal(bounds.exact, null);
  assert.equal(bounds.lower, '-Infinity');
  assert.equal(bounds.upper, 60);
});

test('TK-14-R20: Lücken in beidenarmen ergeben eine unbeschränkte Differenz', () => {
  const armA = measureArm([settled(100), withoutUsage()]);
  const armB = measureArm([settled(40), withoutUsage()]);
  const bounds = boundsOfCell({ arms: { A: armA, B: armB } });
  assert.equal(bounds.exact, null);
  assert.equal(bounds.lower, '-Infinity');
  assert.equal(bounds.upper, '+Infinity');
});

test('TK-14-R20: eine unbekannte Historie ergibt gar keine Schranke', () => {
  const armA = measureArm([settled(100)], { historyComplete: false });
  const armB = measureArm([settled(40)]);
  const bounds = boundsOfCell({ arms: { A: armA, B: armB } });
  assert.deepEqual(bounds, { exact: null, lower: null, upper: null });
});

test('TK-14-R20: die Verbrauchsbilanz zählt auch die gescheiterten Arme', () => {
  const cells = [
    { arms: { A: { ...measureArm([settled(100)]), status: 'completed', quality: { status: 'solved' } },
      B: { ...measureArm([settled(60)]), status: 'completed', quality: { status: 'solved' } } } },
    { arms: { A: { ...measureArm([settled(80)]), status: 'aborted', quality: { status: 'unsolved' } },
      B: { ...measureArm([settled(90)]), status: 'completed', quality: { status: 'solved' } } } },
  ];
  const balance = consumptionBalanceOf(cells);
  assert.equal(balance.arms.A.slots, 2);
  assert.equal(balance.arms.A.total, 180);
  assert.equal(balance.arms.A.failedArms, 1);
  assert.equal(balance.arms.B.total, 150);
  assert.equal(balance.total, 330);
});

test('TK-14-R20: eine unvollständige Bilanz bleibt eine Schranke', () => {
  const cells = [
    { arms: { A: measureArm([settled(100)]), B: measureArm([settled(60), withoutUsage()]) } },
  ];
  const balance = consumptionBalanceOf(cells);
  assert.equal(balance.total, null);
  assert.equal(balance.lowerBound, 160);
  assert.equal(balance.arms.B.total, null);
});

/**
 * Builds a run of complete cells.
 *
 * @param {object} plan the plan of the run
 * @param {number} [saving] the relative saving of the MCO arm
 * @returns {object[]} the cells
 */
const completeCells = (plan, saving = 0.2) => plan.cells.map((cell) => {
  const baseline = 1000;
  const total = Math.round(baseline * (1 - saving));
  const arm = (tokens, status = 'completed') => ({
    ...measureArm([settled(tokens)]),
    status,
    quality: { status: 'solved' },
  });
  return { taskId: cell.taskId, repetition: cell.repetition, order: cell.order,
    arms: { A: arm(baseline), B: arm(total) } };
});

test('TK-14-R20: eine vollständige Auswertung liefert Schätzung und Intervall', () => {
  const plan = buildPlan({ repetitions: 4 });
  const analysis = aggregateEffects({ cells: completeCells(plan), plan, resamples: 200 });
  assert.equal(analysis.complete, true);
  assert.equal(analysis.enough, true);
  assert.ok(Math.abs(analysis.estimate - 0.2) < 1e-9);
  assert.ok(analysis.interval.lower > 0);
  assert.ok(analysis.interval.upper >= analysis.interval.lower);
  assert.equal(analysis.qualityGate.passed, true);
  assert.equal(analysis.canClaimBenefit, true);
});

test('TK-14-R20: eine fehlende Messung erzeugt keine Schätzung und keine Imputation', () => {
  const plan = buildPlan({ repetitions: 4 });
  const cells = completeCells(plan);
  cells[0].arms.B = { ...measureArm([settled(500), withoutUsage()]), status: 'completed',
    quality: { status: 'solved' } };
  const analysis = aggregateEffects({ cells, plan, resamples: 200 });
  assert.equal(analysis.complete, false);
  assert.equal(analysis.estimate, null);
  assert.equal(analysis.interval, null);
  assert.equal(analysis.canClaimBenefit, false);
  assert.equal(analysis.completeCase.descriptiveOnly, true);
  assert.equal(analysis.balance.arms.B.total, null);
});

test('TK-14-R20: eine Qualitätsabweichung verhindert die Nutzenbehauptung', () => {
  const plan = buildPlan({ repetitions: 4 });
  const cells = completeCells(plan);
  cells[1].arms.B = { ...cells[1].arms.B, quality: { status: 'unsolved' } };
  const analysis = aggregateEffects({ cells, plan, resamples: 200 });
  assert.equal(analysis.qualityGate.passed, false);
  assert.equal(analysis.canClaimBenefit, false);
  assert.equal(analysis.balance.arms.B.failedArms, 1);
});

test('TK-14-R20: eine abweichende Armreihenfolge wird abgewiesen', () => {
  const plan = buildPlan({ repetitions: 2 });
  const cells = completeCells(plan);
  cells[0].order = [R20_ARMS.MCO, R20_ARMS.BYPASS];
  assert.throws(() => aggregateEffects({ cells, plan, resamples: 20 }),
    /pre-registration/);
});

test('TK-14-R20: eine unerwartete Zelle wird abgewiesen', () => {
  const plan = buildPlan({ repetitions: 2 });
  const cells = completeCells(plan);
  cells.push({ taskId: 'tk14-r14-c-small-bugfix', repetition: 99, order: ['A', 'B'], arms: {} });
  assert.throws(() => aggregateEffects({ cells, plan, resamples: 20 }), /unexpected or duplicate/);
});

test('TK-14-R20: die Normalfunktion und ihre Umkehrung sind genau', () => {
  assert.ok(Math.abs(normalCdf(0) - 0.5) < 1e-12);
  assert.ok(Math.abs(normalCdf(1.959963985) - 0.975) < 1e-9);
  assert.ok(Math.abs(normalQuantile(0.975) - 1.959963984540054) < 1e-10);
  assert.ok(Math.abs(normalQuantile(0.8) - 0.8416212335729143) < 1e-10);
  assert.ok(Math.abs(normalCdf(normalQuantile(0.975)) - 0.975) < 1e-12);
});

test('TK-14-R20: die Stichprobengröße folgt der gepaarten Regel', () => {
  const small = requiredRepetitions({ sd: 1800, effect: 1800 });
  const large = requiredRepetitions({ sd: 3600, effect: 1800 });
  assert.equal(small.n, 8);
  assert.equal(large.n, 32);
  assert.ok(large.n > small.n);
  const power = requiredRepetitions({ sd: 1800, effect: 1800, power: 0.9 });
  assert.ok(power.n > small.n, 'more power needs more repetitions');
});

test('TK-14-R20: die Macht wächst mit der Zahl der Wiederholungen', () => {
  const low = requiredRepetitions({ sd: 3600, effect: 1800 });
  assert.ok(minimumDetectableEffect({ n: low.n, sd: 3600 }) < 3600);
  const high = requiredRepetitions({ sd: 3600, effect: 1800 });
  assert.ok(high.n >= low.n);
  const table = sampleSizeTable();
  assert.equal(table.rows.length, 5);
  assert.ok(table.rows[0].n['0.1'] < table.rows[4].n['0.1'],
    'a larger spread needs more repetitions');
  assert.equal(R20_STATISTICS.minimumRelevantEffect, 0.1);
});
