/**
 * TK-14/R42 — die **Offline-Nachrechnung** des Netto-Effekts.
 *
 * ## Wozu dieser Test da ist
 *
 * Der Live-Lauf vom 22.11.2026 hat zwei **nicht vergleichbare** Arme
 * gefahren. Aus einem solchen Lauf darf **keine** kausale Token-Aussage
 * folgen. Aber die Rechnung, **welche** Tokenpositionen **MCO** zuzurechnen
 * sind und welche dem **Modellverhalten** geschuldet sind, ist **offline**
 * möglich — sie liest **nur** die Guard-Journals.
 *
 * Der Test prüft die **Ehrlichkeit** dieser Rechnung:
 *
 * - jede Position wird **genannt** und einer **Zurechnung** zugeordnet;
 * - ein Posten **ohne** Tokenwert wird **nicht** zu `0`;
 * - die Netto-Zahl ist die **Summe** der Positionen;
 * - die Rechnung erfindet **keine** Usage-Werte.
 *
 * ## Die Regeln
 *
 * - **Kein Netz, kein Provider, kein Host.** Der Test liest Dateien.
 * - Der Test **schreibt** nichts — die Nachrechnung ist **lesend**.
 *
 * @module test/tk14-r42-offline-net-effect.test
 */

import test from 'node:test';
import assert from 'node:assert/strict';

import { netEffectOf } from '../scripts/tk14-r40-offline-net-effect.mjs';

/** Der Lauf, den der Test prüft — der **einzige** Live-Lauf im Repository. */
const RUN_ID = '2026-11-22T13-25-32-893Z-27052-2053076c';

test('R42/10: die Nachrechnung benennt **jede** Position und ihre Zurechnung', () => {
  const result = netEffectOf(RUN_ID);

  assert.ok(Array.isArray(result.positions), 'die Positionen sind eine Liste');
  assert.ok(result.positions.length >= 3, 'es gibt mehr als eine Position');

  for (const entry of result.positions) {
    assert.equal(typeof entry.position, 'string', 'die Position hat einen Namen');
    assert.ok(
      entry.owner === 'MCO' || entry.owner === 'Modellverhalten',
      `die Zurechnung ist benannt: ${entry.owner}`,
    );
    assert.equal(typeof entry.note, 'string', 'die Position nennt ihren Grund');
  }
});

test('R42/11: ein Posten **ohne** Tokenwert wird **nicht** zu `0` — er nennt seine Byte', () => {
  const result = netEffectOf(RUN_ID);

  const schema = result.positions.find((entry) => entry.position === 'restore-tool-schema');
  assert.ok(schema !== undefined, 'die Schema-Kosten stehen als eigener Posten da');
  assert.equal(schema.owner, 'MCO', 'die Schema-Kosten sind MCO zuzurechnen');
  assert.equal(schema.deltaTokens, null,
    'es gibt **keine** gemessene Byte-Token-Relation — der Tokenwert bleibt `null`');
  assert.equal(typeof schema.deltaBytes, 'number', 'die Byte sind gemessen');
  assert.ok(schema.deltaBytes > 0, 'die Byte sind positiv');
});

test('R42/12: die **MCO**-Summe zählt nur die Positionen **mit** Tokenwert', () => {
  const result = netEffectOf(RUN_ID);

  const measured = result.positions
    .filter((entry) => entry.owner === 'MCO')
    .filter((entry) => typeof entry.deltaTokens === 'number');
  const sum = measured.reduce((total, entry) => total + entry.deltaTokens, 0);
  assert.equal(result.net.mcoAttributable, sum,
    'die MCO-Summe ist die Summe der **gemessenen** MCO-Positionen');
  assert.ok(result.net.mcoByteOnlyPositions >= 1,
    'der Schema-Posten wird **nicht** in die Token-Summe geschmuggelt');
});

test('R42/13: der **Effekt-Fenster**-Posten ist eine **Ersparnis**', () => {
  const result = netEffectOf(RUN_ID);

  const window = result.positions.find((entry) => entry.position === 'effect-window');
  assert.ok(window !== undefined, 'das Effekt-Fenster steht da');
  assert.equal(window.owner, 'MCO', 'das Effekt-Fenster ist MCO zuzurechnen');
  assert.ok(window.deltaTokens < 0,
    `das Effekt-Fenster **spart** Tokens: ${window.deltaTokens}`);
});

test('R42/14: der **Extra-Request** ist **Modellverhalten**, nicht MCO', () => {
  const result = netEffectOf(RUN_ID);

  const extra = result.positions.find((entry) => entry.position === 'extra-request');
  assert.ok(extra !== undefined, 'der Extra-Request steht da');
  assert.equal(extra.owner, 'Modellverhalten',
    'ein zusätzlicher Request ist **Modellverhalten**');
  assert.ok(extra.deltaTokens > 0, 'der Extra-Request kostet Tokens');
  assert.equal(result.arms.B.forwarded, result.arms.A.forwarded + 1,
    'Arm B brauchte **einen** Request mehr');
});

test('R42/15: die Arme sind **nicht vergleichbar** — die Nachrechnung behauptet es nicht anders', () => {
  const result = netEffectOf(RUN_ID);

  assert.equal(result.comparable, false,
    'die Arme tragen unterschiedliche Werkzeuge und Werkzeugaufrufzahlen');
  assert.ok(Array.isArray(result.blockers) && result.blockers.length > 0,
    'die Gründe sind benannt');
});

test('R42/16: die Netto-Zahl ist die Summe der **beiden** Arme — und sie ist ein **Verlust**', () => {
  const result = netEffectOf(RUN_ID);

  assert.equal(result.net.armATotal, 12416, 'Arm A: 12416 Token');
  assert.equal(result.net.armBTotal, 16263, 'Arm B: 16263 Token');
  assert.equal(result.net.deltaTokens, result.net.armBTotal - result.net.armATotal,
    'die Netto-Zahl ist die Differenz der Arm-Summen');
  assert.ok(result.net.deltaTokens > 0,
    'der Lauf als Ganzes ist ein **Verlust** — die Ursache ist der Extra-Request');
});
