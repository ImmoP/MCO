/**
 * TK-14/R45 — die Tests der **Erfolgsmessung** (Netto-Tokenwirkung).
 *
 * Die Messung hat **drei** eigene Zusagen, die hier einzeln geprüft werden:
 *
 * 1. `null` ist **nie** `0` — eine fehlende Angabe bleibt eine fehlende
 *    Angabe und wird **nicht** zu einer Null.
 * 2. Die Summe ist **über alle** Requests gebildet — der Restore-Turn und
 *    die **zusätzlichen** Werkzeugaufrufe sind **darin** und werden
 *    **nicht** herausgerechnet.
 * 3. Es wird **keine** Geldumrechnung behauptet.
 */

import assert from 'node:assert/strict';
import test from 'node:test';

import {
  R45_PRESENCE_CLASSES,
  R45_SUCCESS_CONTRACT,
  R45_TOKEN_CATEGORIES,
  armTokenTotals,
  categoryTotal,
  forwardedEntries,
  netTokenEffect,
} from '../scripts/tk14-r45-net-token.mjs';

/**
 * Baut einen Arm aus Usage-Einträgen.
 *
 * @param {Array<object>} entries
 * @returns {object}
 */
function armOf(entries) {
  return { usage: { requests: entries } };
}

/**
 * Ein **weitergeleiteter** Eintrag mit bekannten Werten.
 *
 * @param {object} [values]
 * @returns {object}
 */
function forwarded(values = {}) {
  return {
    forwarded: true,
    classification: 'COMPLETE',
    guard: {
      inputTokens: 100,
      outputTokens: 10,
      cacheReadTokens: 0,
      cacheWriteTokens: 0,
      ...values,
    },
  };
}

test('R45/NT/1: ein nicht weitergeleiteter Request gehört **nicht** in die Summe', () => {
  const arm = armOf([
    forwarded(),
    { forwarded: false, classification: 'NOT_FORWARDED', guard: null },
  ]);
  assert.equal(forwardedEntries(arm).length, 1,
    'nur der weitergeleitete Request zählt');
  const input = categoryTotal(arm, 'inputTokens');
  assert.equal(input.total, 100, 'der verweigerte Request trägt nichts bei');
  assert.equal(input.missingRequests, 0, 'ein verweigerter Request ist keine Lücke');
});

test('R45/NT/2: die Summe läuft über **alle** Requests — der Restore-Turn ist **darin**', () => {
  const arm = armOf([
    forwarded({ inputTokens: 100, outputTokens: 5 }),
    // Der Restore-Turn: ein **zweiter** Request mit eigener Nutzlast.
    forwarded({ inputTokens: 800, outputTokens: 20 }),
    // Der Antwort-Turn.
    forwarded({ inputTokens: 900, outputTokens: 30 }),
  ]);
  const input = categoryTotal(arm, 'inputTokens');
  assert.equal(input.total, 1800, 'alle drei Requests summieren sich');
  assert.equal(input.measuredRequests, 3, 'alle drei Requests trugen einen Wert');
  assert.equal(input.complete, true, 'die Summe ist vollständig');

  const totals = armTokenTotals(arm);
  assert.equal(totals.forwardedRequests, 3, 'der Arm hat drei weitergeleitete Requests');
  assert.equal(totals.categories.inputTokens.total, 1800);
  assert.equal(totals.totalIsComplete, true, 'alle vier Kategorien sind vollständig');
  assert.equal(typeof totals.total, 'number', 'die Gesamtsumme ist eine Zahl');
});

test('R45/NT/3: `null` ist **nie** `0` — eine fehlende Angabe bleibt `null`', () => {
  const arm = armOf([
    forwarded({ cacheWriteTokens: null }),
  ]);
  const cacheWrite = categoryTotal(arm, 'cacheWriteTokens');
  assert.equal(cacheWrite.measuredRequests, 0, 'der Wert wurde nicht gemessen');
  assert.equal(cacheWrite.missingRequests, 1, 'der Request meldete das Feld nicht');
  assert.equal(cacheWrite.presence, 'UNKNOWN',
    'eine Kategorie ohne Messung ist UNKNOWN, nicht COMPLETE');

  // Und der **Gesamt**fall: eine Kategorie ohne Messung macht die
  // Gesamtsumme `null` — sie wird **nicht** zu 0.
  const totals = armTokenTotals(arm);
  assert.equal(totals.total, null, 'die Gesamtsumme ist null, nicht 0');
  assert.equal(totals.totalIsComplete, false, 'die Summe ist unvollständig');
  assert.equal(totals.presence, 'PARTIAL', 'der Arm ist PARTIAL');
});

test('R45/NT/4: ein Request ohne den Wert macht die Kategorie `PARTIAL`', () => {
  const arm = armOf([
    forwarded({ inputTokens: 100 }),
    { forwarded: true, classification: 'PARTIAL', guard: { inputTokens: null } },
  ]);
  const input = categoryTotal(arm, 'inputTokens');
  assert.equal(input.measuredRequests, 1, 'ein Request trug einen Wert');
  assert.equal(input.missingRequests, 1, 'ein Request trug keinen');
  assert.equal(input.complete, false, 'die Summe ist unvollständig');
  assert.equal(input.presence, 'PARTIAL', 'ein fehlender Wert ergibt PARTIAL');
});

test('R45/NT/5: `UNKNOWN` (die Quellen weichen ab) schlägt `PARTIAL`', () => {
  const arm = armOf([
    forwarded({ inputTokens: 100 }),
    { forwarded: true, classification: 'UNKNOWN', guard: { inputTokens: 250 } },
  ]);
  const input = categoryTotal(arm, 'inputTokens');
  assert.equal(input.mismatchedRequests, 1, 'der abweichende Request ist gezählt');
  assert.equal(input.presence, 'UNKNOWN', 'eine Abweichung ist UNKNOWN');
});

test('R45/NT/6: ein Arm **ohne** weitergeleitete Requests ist `UNKNOWN`', () => {
  const arm = armOf([{ forwarded: false, classification: 'NOT_FORWARDED', guard: null }]);
  const totals = armTokenTotals(arm);
  assert.equal(totals.total, null, 'ohne Request gibt es keine Summe');
  assert.equal(totals.presence, 'UNKNOWN', 'der Arm weiß nichts');
  assert.equal(totals.forwardedRequests, 0);
});

test('R45/NT/7: der Netto-Effekt misst **alle** Kategorien und rechnet **nichts** heraus', () => {
  const a = armOf([forwarded({ inputTokens: 100, outputTokens: 10 })]);
  const b = armOf([
    forwarded({ inputTokens: 100, outputTokens: 5 }),
    // Der Restore-Turn: **mehr** Nutzlast **und** **mehr** Ausgabe.
    forwarded({ inputTokens: 800, outputTokens: 20 }),
    forwarded({ inputTokens: 900, outputTokens: 30 }),
  ]);
  const effect = netTokenEffect(a, b);
  assert.equal(effect.armA.total, 110, 'Arm A: 100 + 10');
  assert.equal(effect.armB.total, 1855, 'Arm B: 100 + 5 + 800 + 20 + 900 + 30');
  // Die **Netto**-Wirkung ist **positiv**: der Restore hat den Arm
  // **teurer** gemacht. Genau das muss der Report sagen.
  assert.equal(effect.perCategory.inputTokens.delta, 1700,
    'der Restore-Turn **und** der Antwort-Turn zählen **in** der Differenz');
  assert.equal(effect.perCategory.outputTokens.delta, 45,
    'auch die Ausgabetoken zählen **in** der Differenz');
});

test('R45/NT/8: ohne vollständige Usage ist der Effekt `UNKNOWN` — nicht `0`', () => {
  const a = armOf([forwarded({ inputTokens: 100 })]);
  const b = armOf([
    forwarded({ inputTokens: 100 }),
    { forwarded: true, classification: 'PARTIAL', guard: { inputTokens: null } },
  ]);
  const effect = netTokenEffect(a, b);
  assert.equal(effect.usageCompleteBothArms, false, 'die Usage ist nicht vollständig');
  assert.equal(effect.classification, 'UNKNOWN', 'der Vergleich ist UNKNOWN');
  assert.equal(effect.comparable, false, 'er ist nicht vergleichbar');
  assert.equal(effect.observedTotalDelta, null, 'ohne vollständige Usage gibt es keine Zahl');
  assert.equal(effect.perCategory.inputTokens.delta, null,
    'eine Differenz aus unvollständigen Zahlen ist keine Differenz');
  assert.ok(effect.note !== null && effect.note.length > 0, 'der Befund wird **nannt**');
});

test('R45/NT/9: ein Confound-Blocker macht den Effekt `NOT_COMPARABLE`, nicht `UNKNOWN`', () => {
  const a = armOf([forwarded({ inputTokens: 100 })]);
  const b = armOf([forwarded({ inputTokens: 200 })]);
  const effect = netTokenEffect(a, b, { blockers: ['the tool schemas differ'] });
  assert.equal(effect.classification, 'NOT_COMPARABLE', 'die Nutzlast ist vollständig, aber blockiert');
  assert.equal(effect.observedTotalDelta, 100,
    'die **beobachtete** Differenz steht trotzdem da');
  assert.equal(effect.comparable, false, 'sie ist nur keine kausale Aussage');
  assert.ok(effect.note.includes('the tool schemas differ'), 'der Blocker wird genannt');
});

test('R45/NT/10: es wird **keine** Geldumrechnung behauptet', () => {
  const a = armOf([forwarded({ inputTokens: 100 })]);
  const b = armOf([forwarded({ inputTokens: 50 })]);
  const effect = netTokenEffect(a, b);
  assert.equal(effect.monetaryValue, null, 'es gibt keinen Geldbetrag');
  assert.ok(effect.monetaryNote.includes('cannot be weighted robustly'),
    'der Grund ist genannt');
});

test('R45/NT/11: der Erfolgsvertrag ist **hart** — jede Bedingung ist benannt', () => {
  assert.equal(R45_SUCCESS_CONTRACT.bothArmsSolved, true, 'beide Arme müssen lösen');
  assert.equal(R45_SUCCESS_CONTRACT.aggregatePublishedInArmB, true,
    'das Aggregat muss in Arm B veröffentlicht worden sein');
  assert.equal(R45_SUCCESS_CONTRACT.aggregateStatesTheCounts, true,
    'das Aggregat muss beide gefragten Zahlen nennen');
  assert.equal(R45_SUCCESS_CONTRACT.noRestoreCalled, true,
    'in keinem Arm darf ein Restore-Turn stattgefunden haben');
  assert.equal(R45_SUCCESS_CONTRACT.allRequestsCaptured, true, 'alle Requests müssen erfasst sein');
  assert.equal(R45_SUCCESS_CONTRACT.usageCompleteBothArms, true, 'die Usage muss vollständig sein');
  assert.equal(R45_SUCCESS_CONTRACT.budgetNotExhausted, true, 'das Budget darf nicht leer sein');
  assert.equal(R45_SUCCESS_CONTRACT.repeatNever, true, 'keine Wiederholung');
  assert.equal(R45_SUCCESS_CONTRACT.automaticRetries, false, 'kein automatischer Retry');
  assert.equal(R45_SUCCESS_CONTRACT.modelFallback, false, 'kein Modellwechsel');
  assert.equal(R45_SUCCESS_CONTRACT.additionalToolCallsAreNotRemoved, true,
    'die zusätzlichen Calls werden **nicht** herausgerechnet');
  assert.equal(R45_SUCCESS_CONTRACT.restoreSchemaOverheadIsIncluded, true,
    'der Schema-Overhead zählt **in** die Bilanz');
  assert.equal(R45_SUCCESS_CONTRACT.noMonetaryClaimWithoutRobustWeighting, true,
    'keine Geldbehauptung ohne robuste Gewichtung');
  // R45 verlangt das **Gegenteil** von R44: das Aggregat beantwortet die
  // Aufgabe, also darf **kein** Restore stattfinden.
  assert.equal(R45_SUCCESS_CONTRACT.restoreDeliveredCompleteOriginal, undefined,
    'der R44-Vertrag (Restore **muss** liefern) gilt in R45 **nicht**');
});

test('R45/NT/12: die Kategorien und Anwesenheitsklassen sind die **vier** des Providers', () => {
  assert.deepEqual(R45_TOKEN_CATEGORIES.map((c) => c.key),
    ['inputTokens', 'outputTokens', 'cacheReadTokens', 'cacheWriteTokens'],
    'die vier Kategorien');
  assert.deepEqual([...R45_PRESENCE_CLASSES], ['COMPLETE', 'PARTIAL', 'UNKNOWN'],
    'die drei Anwesenheitsklassen');
});
