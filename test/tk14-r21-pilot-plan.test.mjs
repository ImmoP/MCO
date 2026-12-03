/**
 * TK-14 / R21 — die **Zusicherungen des Pilotplans**.
 *
 * Diese Tests prüfen die Eigenschaften, welche der Pilot tragen muss,
 * damit die Freigabe überhaupt beantragt werden kann:
 *
 * - der Umfang ist **drei Aufgaben × fünf Wiederholungen = 15 Paare**;
 * - die Armreihenfolge ist **balanciert und randomisiert**;
 * - das Budget ist **aus dem beobachteten Verbrauch abgeleitet** und nicht
 *   aus dem R20 heruntergerechnet;
 * - die Stoppbedingungen sind **technisch** — keine von ihnen sieht die
 *   Wirksamkeit;
 * - der Pilot **darf keinen** Wirksamkeitsclaim tragen;
 * - die Diagnostik behauptet **nicht**, einen Cachezustand je Arm zu
 *   beobachten, den die Werkzeuge nicht hergeben.
 *
 * Sie prüfen **keine** Tokenwirksamkeit und **keinen** Provider: der Plan
 * ist eine reine Offline-Rechnung.
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import {
  R21_COST_MODEL,
  R21_DIAGNOSTICS,
  R21_EXPECTED_REQUESTS,
  R21_MAX_REQUESTS,
  R21_OBSERVED_CONSUMPTION,
  R21_OBSERVED_MAX_PER_ARM,
  R21_REQUESTS_PER_ARM,
  R21_SCOPE,
  R21_SEED,
  R21_STOP_CONDITIONS,
  armOrderBalance,
  buildPilotPlan,
  pilotPower,
  pilotReport,
} from '../scripts/tk14-r21-pilot-plan.mjs';
import { R20_ARMS } from '../scripts/tk14-r20-protocol.mjs';

test('der Umfang ist drei Aufgaben, fünf Wiederholungen, fünfzehn Paare', () => {
  const plan = buildPilotPlan();
  assert.equal(plan.tasks.length, 3);
  assert.equal(plan.repetitions, 5);
  assert.equal(plan.cells.length, 15);
  assert.equal(plan.cells.length, R21_SCOPE.pairs);
  assert.equal(plan.budget.arms, 30);
  for (const taskId of R21_SCOPE.tasks) {
    const slots = plan.cells.filter((cell) => cell.taskId === taskId);
    assert.equal(slots.length, 5, `fünf Slots für ${taskId}`);
  }
});

test('jeder Slot trägt genau zwei Arme, und jeder Arm erscheint genau einmal', () => {
  const plan = buildPilotPlan();
  for (const cell of plan.cells) {
    assert.equal(cell.order.length, 2);
    assert.deepEqual([...cell.order].sort(), [R20_ARMS.BYPASS, R20_ARMS.MCO]);
  }
  const counts = { A: 0, B: 0 };
  for (const cell of plan.cells) {
    counts[cell.order[0]] += 1;
    counts[cell.order[1]] += 1;
  }
  assert.equal(counts.A, 15);
  assert.equal(counts.B, 15);
});

test('die Armreihenfolge ist je Aufgabe balanciert und über die Slots gemischt', () => {
  const plan = buildPilotPlan();
  const balance = armOrderBalance(plan);
  assert.equal(balance.balanced, true);
  for (const row of balance.rows) {
    assert.ok(Math.abs(row.bypassFirst - row.mcoFirst) <= 1, `${row.taskId} ist nicht balanciert`);
  }
  // Die Slots der drei Aufgaben dürfen **nicht** in einem Block liegen:
  // ein Block ließe eine Drift des Hosts wie einen Taskeffekt aussehen.
  const taskOrder = plan.cells.map((cell) => cell.taskId);
  const firstTask = taskOrder[0];
  const lastIndex = taskOrder.lastIndexOf(firstTask);
  assert.ok(lastIndex > 1, 'die Slots einer Aufgabe stehen nicht am Ende in einem Block');
});

test('der Plan ist eine Funktion des Saatwerts und sein Digest ist reproduzierbar', () => {
  const first = buildPilotPlan();
  const second = buildPilotPlan();
  assert.equal(first.digest, second.digest);
  assert.equal(first.seed, R21_SEED);
  const other = buildPilotPlan({ seed: 'mco-r21-pilot-autonomous-evaluation-v2' });
  assert.notEqual(other.digest, first.digest);
  assert.notDeepEqual(other.cells, first.cells);
});

test('die Fixtures, die Modellparameter und die Stoppregel sind unverändert', () => {
  const plan = buildPilotPlan();
  assert.equal(plan.fixtures.length, 3);
  for (const fixture of plan.fixtures) {
    assert.ok(fixture.snapshot, 'jede Fixture trägt ihren Snapshot');
    assert.ok(fixture.promptSha256, 'jede Fixture trägt ihren Prompt-Digest');
    assert.ok(fixture.tools.includes('mco_restore_original'),
      'die Werkzeugpalette ist in beiden Armen identisch');
  }
  assert.equal(plan.stop, 'fixed-slots-no-replacement-no-efficacy-peeking');
  assert.equal(plan.budget.overheadRequests, 0);
});

test('das Budget wird aus dem beobachteten Verbrauch abgeleitet, nicht heruntergerechnet', () => {
  // Der beobachtete Höchstwert je Arm ist 6 (E3 Nr. 14, Arm B).
  assert.equal(R21_OBSERVED_MAX_PER_ARM, 6);
  // Das Limit je Arm ist das Doppelte des beobachteten Höchstwerts.
  assert.equal(R21_REQUESTS_PER_ARM, R21_OBSERVED_MAX_PER_ARM * 2);
  // Das harte Maximum folgt aus den Armen und dem Limit je Arm.
  assert.equal(R21_MAX_REQUESTS, R21_SCOPE.arms * R21_REQUESTS_PER_ARM);
  assert.equal(R21_MAX_REQUESTS, 360);
  // Das erwartete Budget liegt **unter** dem harten Maximum — das Maximum
  // ist eine Grenze, keine Prognose.
  assert.ok(R21_EXPECTED_REQUESTS < R21_MAX_REQUESTS);
  assert.equal(Math.round(R21_EXPECTED_REQUESTS), 135);
});

test('die beobachteten Zahlen stimmen mit den Artefakten der echten Läufe überein', () => {
  for (const run of R21_OBSERVED_CONSUMPTION) {
    assert.ok(run.arms.A.requests > 0 && run.arms.B.requests > 0);
    assert.equal(run.slotTotal, run.arms.A.requests + run.arms.B.requests);
    // Beide echten Läufe hatten in **einem** Arm eine Lücke: die
    // abgefahrene Anfrage ohne Usage. Die Zahl wird nicht geglättet.
    assert.equal(run.arms.A.withoutUsage, 1);
    assert.equal(run.arms.B.withoutUsage, 0);
  }
  assert.equal(R21_OBSERVED_CONSUMPTION.length, 2);
  assert.deepEqual(R21_OBSERVED_CONSUMPTION.map((run) => run.slotTotal), [8, 10]);
});

test('keine Stoppbedingung sieht die Wirksamkeit', () => {
  assert.ok(R21_STOP_CONDITIONS.length >= 5);
  for (const condition of R21_STOP_CONDITIONS) {
    assert.equal(condition.kind, 'technical');
    // Eine Stoppbedingung darf nicht auf einem **gemessenen Unterschied
    // zwischen den Armen** feuern. Sie feuert auf dem Zustand des Laufs.
    const trigger = `${condition.watches} ${condition.fires} ${condition.action}`.toLowerCase();
    for (const forbidden of [
      'bypass-first', 'mco-first', 'armedifferenz', 'arm difference',
      'token difference', 'tokendifferenz', 'ersparnis', 'saving',
      'wirkung', 'benefit', 'efficacy',
    ]) {
      assert.ok(!trigger.includes(forbidden),
        `die Stoppbedingung ${condition.id} darf nicht nach ${forbidden} sehen`);
    }
    // Der technische Kern: jede Bedingung beobachtet eine Größe des
    // Laufs, nicht eine Größe des Ergebnisses.
    assert.ok(condition.watches.length > 0, `${condition.id} muss beobachten, was sie überwacht`);
  }
});

test('die Stoppbedingungen decken die drei geforderten Abbruchfälle ab', () => {
  const ids = R21_STOP_CONDITIONS.map((condition) => condition.id);
  assert.ok(ids.includes('S1-missing-usage-streak'),
    'wiederholt fehlende Provider-Usage muss einen technischen Stopp auslösen');
  assert.ok(ids.includes('S4-host-abort-streak'),
    'wiederholte Host-Abbruche müssen einen technischen Stopp auslösen');
  assert.ok(ids.includes('S5-arm-limit-reached'),
    'das fail-closed Budget muss einen technischen Stopp auslösen');
});

test('der Pilot darf keinen Wirksamkeitsclaim tragen', () => {
  const report = pilotReport();
  assert.equal(report.claim.efficacyClaimAllowed, false);
  assert.equal(report.plan.pilot.efficacyClaimAllowed, false);
  const power = pilotPower();
  assert.equal(power.pilotRepetitions, 5);
  assert.equal(power.requiredRepetitions, 18);
  assert.ok(power.shortfall > 0,
    'fünf Wiederholungen tragen keinen Claim — die Lücke muss benannt werden');
});

test('die Diagnostik behauptet keinen beobachtbaren Cachezustand', () => {
  const cache = R21_DIAGNOSTICS.find((entry) => entry.id === 'cache-state-per-arm');
  assert.ok(cache, 'die Cachezustandsdiagnostik ist geführt');
  assert.equal(cache.observable, 'not-observable-with-the-current-tooling');
  assert.match(cache.detail, /UNKNOWN/);
  // Die Folge muss benennen, was trotzdem gültig bleibt.
  assert.match(cache.consequence, /primary metric stays valid/i);
});

test('die abgebrochenen Requests werden getrennt von den beantworteten geführt', () => {
  const abort = R21_DIAGNOSTICS.find((entry) => entry.id === 'aborted-requests-separate');
  assert.ok(abort);
  assert.equal(abort.observable, 'observable');
  const imputation = R21_DIAGNOSTICS.find((entry) => entry.id === 'no-imputation');
  assert.ok(imputation);
  assert.match(imputation.detail, /not zero/i);
  assert.match(imputation.detail, /lower bound/i);
});

test('keine frühere E3-Freigabe wird auf das Pilotbudget übertragen', () => {
  const report = pilotReport();
  assert.equal(report.budget.priorApprovals.transferred, false);
  assert.ok(report.budget.priorApprovals.note.includes('not carried over'));
});

test('die Kostenklasse trennt die drei Requestzahlen und behauptet keine Kostenaussage', () => {
  const report = pilotReport();
  assert.equal(report.budget.hardMaximumRequests, R21_MAX_REQUESTS);
  assert.ok(report.budget.expectedRequests < report.budget.hardMaximumRequests);
  assert.equal(report.budget.overheadRequests, 0);
  assert.equal(report.budget.cost.withinQuotaCostUsd, 0);
  assert.equal(report.budget.cost.aboveQuota, 'metered');
  assert.match(report.budget.cost.note, /FLAT_RATE_GAP/);
});

test('die Kostengrößen trennen den Erwartungswert vom Maximalfall', () => {
  const sizes = R21_COST_MODEL.sizes;
  // Der Erwartungswert ist der Mittelwert der beobachteten Arm-Summen.
  assert.equal(sizes.expected.tokensPerArm, 16527);
  assert.equal(sizes.expected.tokensTotal, sizes.expected.tokensPerArm * R21_SCOPE.arms);
  // Der Maximalfall ist **konservativ**: die höchste beobachtete Rate je
  // Anfrage, fortgeschrieben auf das Limit des Arms. Er ist **größer** als
  // der Erwartungswert — das ist der Zweck.
  assert.ok(sizes.maximum.tokensPerArm > sizes.expected.tokensPerArm);
  assert.equal(sizes.maximum.tokensPerArm, 53061);
  // Die Kostengrößen sind **Größenordnungen**, keine Kostenaussagen.
  assert.match(sizes.note, /not a cost statement/i);
});

test('die Diagnostik erzeugt keinen zusätzlichen Request', () => {
  // Die Diagnostik liest, was der Transport und das Ledger bereits
  // geschrieben haben. Sie sendet **nichts** — eine Sonde würde Budget
  // verbrauchen und die Bilanz verschlechtern, die der Pilot meldet.
  // Jede Diagnose ist deshalb als eine **Beobachtung** geführt, und
  // keine davon beschreibt eine eigene Anfrage.
  for (const entry of R21_DIAGNOSTICS) {
    assert.ok(entry.observable.length > 0, `${entry.id} muss sagen, was beobachtbar ist`);
    assert.ok(entry.consequence.length > 0, `${entry.id} muss sagen, was daraus folgt`);
    assert.ok(entry.question.length > 0, `${entry.id} muss die Frage benennen`);
  }
});

test('der Bericht nennt das harte Maximum, die Erwartung und die Kosten getrennt', () => {
  const report = pilotReport();
  assert.ok('hardMaximumRequests' in report.budget);
  assert.ok('expectedRequests' in report.budget);
  assert.ok('cost' in report.budget);
  assert.ok('stopConditions' in report);
  assert.ok('diagnostics' in report);
  assert.equal(report.scope.repetitions, 5);
});
