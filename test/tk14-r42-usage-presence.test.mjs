/**
 * TK-14/R42 — die **Präsenz** der Usage-Felder (Fix 3 des R40-Berichts).
 *
 * ## Das Problem
 *
 * Der Guard liest den Usage-Block des Providers. Ein Feld, das der Provider
 * **nicht** meldet, ist im Guard `null`. Das Host-Journal meldet für
 * dasselbe Feld trotzdem eine Zahl — häufig `0`, weil der Host den Zähler
 * kennt, der Provider ihn aber nicht meldet.
 *
 * R40 hat diese beiden Werte als **Widerspruch** behandelt:
 * `null` (Guard) gegen `0` (Journal) ⇒ „the two sources disagree". Damit
 * wurde **jeder** Request `UNKNOWN` — auch dann, wenn Eingang, Ausgang und
 * Cache-Read sich **exakt** deckten. Die Folge war ein `tokenDelta: null`
 * für den gesamten Lauf, obwohl die Eingabetoken in **beiden** Armen
 * vollständig gemessen waren.
 *
 * ## Die Korrektur
 *
 * Der Guard meldet je Feld zusätzlich die **Präsenz** (`present`):
 *
 * - `true` ⇒ der Provider **hat** das Feld gemeldet. Der Wert ist eine
 *   **gemessene** Zahl — auch `0`.
 * - `null` ⇒ der Provider hat das Feld **nicht** gemeldet.
 *
 * Damit sind drei Fälle unterscheidbar:
 *
 * | Guard | Journal | Ergebnis |
 * |---|---|---|
 * | Wert | Wert | **gleich** oder **Widerspruch** |
 * | keiner | keiner | gleich (`null` gegen `null`) |
 * | keiner | Wert | **unbestimmt** — kein Widerspruch, nicht vergleichbar |
 *
 * Der dritte Fall ist `PARTIAL`: die vergleichbaren Kategorien stimmen, die
 * unbestimmte wird **namentlich** geführt und **nicht** zu `0` gemacht.
 *
 * ## Die Regeln
 *
 * - **Kein Netz.** Der Test ruft den Klassifizierer **direkt** auf — kein
 *   Provider, kein Socket, kein Host.
 * - Ein fehlender Wert wird **nie** zu `0` und **nie** stillschweigend
 *   übergangen.
 *
 * @module test/tk14-r42-usage-presence.test
 */
import {
  classifyRequestUsage,
  compareArmPayload,
  payloadIsComplete,
} from '../scripts/tk14-r40-minimax-live.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';


/**
 * Ein Guard-Record, wie der Guard ihn im Journal ablegt.
 *
 * @param {object} overrides
 * @returns {object}
 */
function guardRecord(overrides = {}) {
  const {
    inputTokens = 100,
    outputTokens = 10,
    cacheReadTokens = 0,
    cacheWriteTokens = 0,
    present = {},
    known = true,
  } = overrides;
  return {
    forwarded: true,
    usage: {
      known,
      inputTokens,
      outputTokens,
      cacheReadTokens,
      cacheWriteTokens,
      sources: {
        inputTokens: 'message_delta',
        outputTokens: 'message_delta',
        cacheReadTokens: 'message_delta',
        cacheWriteTokens: 'message_delta',
      },
      present: {
        inputTokens: present.inputTokens ?? (inputTokens === null ? null : true),
        outputTokens: present.outputTokens ?? (outputTokens === null ? null : true),
        cacheReadTokens: present.cacheReadTokens ?? (cacheReadTokens === null ? null : true),
        cacheWriteTokens: present.cacheWriteTokens ?? (cacheWriteTokens === null ? null : true),
      },
    },
  };
}

/**
 * Die Usage des Host-Journals.
 *
 * @param {object} overrides
 * @returns {object}
 */
function sessionUsage(overrides = {}) {
  return {
    input: 100,
    output: 10,
    cacheRead: 0,
    cacheWrite: 0,
    totalTokens: 110,
    ...overrides,
  };
}

// ------------------------------------ 1: der Kern — `null` ist nicht `0`

test('R42/1: ein vom Provider **nicht** gemeldetes Feld ist **unbestimmt** — kein Widerspruch, keine Zustimmung', () => {
  const result = classifyRequestUsage(
    guardRecord({
      cacheWriteTokens: null,
      cacheReadTokens: null,
      present: { cacheWriteTokens: null, cacheReadTokens: null },
    }),
    sessionUsage({ cacheWrite: 0, cacheRead: 0 }),
  );

  // Die Kategorie ist **unbestimmt**: `null` ist weder `true` noch `false`.
  const byCategory = new Map(result.comparison.categories.map((entry) => [entry.category, entry]));
  const cacheWrite = byCategory.get('cacheWrite');
  assert.equal(cacheWrite.agreed, null,
    'an unreported field is undetermined — not agreed and not disagreed');
  assert.equal(cacheWrite.comparable, false,
    'an unreported field is not comparable');
  assert.equal(cacheWrite.guard, null, 'the guard measured no value');
  assert.equal(cacheWrite.session, 0, 'the session journal reports a measured zero');
  assert.equal(cacheWrite.guardPresent, null,
    'the guard reports that the provider never sent the field');

  // Die **vergleichbaren** Kategorien stimmen.
  assert.equal(byCategory.get('input').agreed, true, 'the input agrees');
  assert.equal(byCategory.get('output').agreed, true, 'the output agrees');

  // Und es ist **kein** Widerspruch.
  assert.deepEqual(result.comparison.disagreements, [],
    'an unreported field is not a disagreement');
  assert.equal(result.classification, 'PARTIAL',
    'the request is PARTIAL — not UNKNOWN and not COMPLETE');
  assert.ok(result.comparison.undetermined.includes('cacheWrite'),
    `the undetermined categories must name the cacheWrite: ${result.comparison.undetermined.join(', ')}`);
  assert.match(result.reason, /cacheWrite/i,
    `the reason must name the undetermined category: ${result.reason}`);
});

test('R42/2: ein gemessener **Nullwert** des Providers ist ein **Wert** — er wird verglichen, nicht unbestimmt', () => {
  // Der Provider **hat** `cache_creation_input_tokens: 0` gemeldet: das ist
  // ein **gemessener** Nullwert, kein fehlendes Feld. Das Journal meldet
  // ebenfalls `0` ⇒ die Kategorie **stimmt**.
  const result = classifyRequestUsage(
    guardRecord({ cacheWriteTokens: 0, present: { cacheWriteTokens: true } }),
    sessionUsage({ cacheWrite: 0 }),
  );

  const byCategory = new Map(result.comparison.categories.map((entry) => [entry.category, entry]));
  assert.equal(byCategory.get('cacheWrite').agreed, true,
    'a measured zero agrees with a measured zero');
  assert.equal(byCategory.get('cacheWrite').comparable, true,
    'a measured zero is comparable');
  assert.equal(byCategory.get('cacheWrite').guardPresent, true,
    'the guard reports that the provider sent the field');
  assert.equal(result.classification, 'COMPLETE',
    'all four categories agree — the request is COMPLETE');
  assert.equal(result.comparison.undetermined, undefined,
    'nothing is undetermined');
});

test('R42/3: ein **echter** Widerspruch bleibt ein Widerspruch — zwei gemessene Werte, die sich unterscheiden', () => {
  // Beide Seiten haben den Wert, und die Werte unterscheiden sich: das
  // ist der Fall, den der Vergleich **überhaupt** melden soll. Die
  // Präsenz-Logik darf ihn **nicht** verschlucken.
  const result = classifyRequestUsage(
    guardRecord({ cacheWriteTokens: 7, present: { cacheWriteTokens: true } }),
    sessionUsage({ cacheWrite: 0 }),
  );

  const byCategory = new Map(result.comparison.categories.map((entry) => [entry.category, entry]));
  assert.equal(byCategory.get('cacheWrite').agreed, false,
    'two measured values that differ disagree');
  assert.equal(byCategory.get('cacheWrite').comparable, true,
    'two measured values are comparable');
  assert.equal(result.classification, 'UNKNOWN',
    'a real disagreement makes the request UNKNOWN');
  assert.ok(result.comparison.disagreements.some((entry) => /cacheWrite/i.test(entry)),
    `the disagreement must name the cacheWrite: ${result.comparison.disagreements.join(', ')}`);
});

test('R42/4: **beide** Seiten ohne Wert ist **gleich** — nicht unbestimmt', () => {
  // `null` gegen `null`: die Kategorie wurde auf **beiden** Seiten nicht
  // gemessen. Es liegt **kein** Widerspruch vor, und es liegt auch kein
  // unbestimmter Wert vor — es gibt schlicht keinen Wert.
  const result = classifyRequestUsage(
    guardRecord({
      cacheWriteTokens: null,
      cacheReadTokens: null,
      present: { cacheWriteTokens: null, cacheReadTokens: null },
    }),
    sessionUsage({ cacheWrite: null, cacheRead: null }),
  );

  const byCategory = new Map(result.comparison.categories.map((entry) => [entry.category, entry]));
  assert.equal(byCategory.get('cacheWrite').agreed, true,
    'null against null agrees');
  assert.equal(byCategory.get('cacheWrite').comparable, true,
    'null against null is comparable');
  assert.equal(result.classification, 'COMPLETE',
    'nothing disagrees and nothing is undetermined');
});

// --------------------------- 2: der fehlende Wert wird nicht zu 0 gemacht

test('R42/5: der fehlende Wert bleibt `null` — er wird **nicht** zu `0` und **nicht** weggelassen', () => {
  const result = classifyRequestUsage(
    guardRecord({ cacheWriteTokens: null, present: { cacheWriteTokens: null } }),
    sessionUsage({ cacheWrite: 0 }),
  );

  // Der **Wert** bleibt `null` …
  assert.equal(result.guard.cacheWriteTokens, null,
    'the guard value stays null — it is never coerced to 0');
  // … und die **Kategorie** wird **vollständig** ausgewiesen, mit einer
  // **benannten** Begründung.
  const cacheWrite = result.comparison.categories.find((entry) => entry.category === 'cacheWrite');
  assert.ok(cacheWrite !== undefined, 'the category must be present in the report');
  assert.equal(typeof cacheWrite.note, 'string', 'the category must carry a note');
  assert.match(cacheWrite.note, /provider/i,
    `the note must name the cause: ${cacheWrite.note}`);
});

// ------------------------------------- 3: der nicht weitergeleitete Request

test('R42/6: ein **nicht weitergeleiteter** Request bleibt `NOT_FORWARDED` — er ist keine Usage-Lücke', () => {
  const result = classifyRequestUsage(
    { forwarded: false, refusal: 'MCO_R40_BUDGET_EXHAUSTED', usage: null },
    null,
  );
  assert.equal(result.classification, 'NOT_FORWARDED',
    'a refused request is NOT_FORWARDED');
  assert.equal(result.guard, null, 'a refused request carries no guard usage');
  assert.equal(result.session, null, 'a refused request carries no session usage');
  assert.match(result.reason, /refused|refused|not forwarded/i,
    `the refusal must be named: ${result.reason}`);
});

// ------------------------------------ 4: der Nutzlast-Kandidat (Fix 5)

test('R42/7: der Nutzlast-Kandidat ist das Ergebnis, das die Fixture **liest** — nicht das größte', () => {
  const payload = 'FIXTURE\nzeile zwei\n';
  const toolResults = [
    // Das Modell liest die Fixture: das Ergebnis **ist** die Fixture.
    { toolName: 'bash', text: payload, bytes: payload.length },
    // Danach laufen **weitere**, **kleinere** Befehle.
    { toolName: 'bash', text: 'total 12\n', bytes: 10 },
    { toolName: 'bash', text: 'README.md\n', bytes: 10 },
  ];

  const comparison = compareArmPayload(toolResults, payload);
  assert.notEqual(comparison.status, 'not_measurable',
    'the fixture was read — the comparison must be possible');
  assert.ok(comparison.status === 'identical'
    || comparison.status === 'payload_plus_wall_time_notice',
    `the payload comparison must recognise the complete payload: ${comparison.status}`);
  assert.equal(comparison.toolName, 'bash');
});

test('R42/8: trägt **kein** Ergebnis die Fixture, ist der Vergleich **nicht messbar** — er wird nicht geraten', () => {
  const payload = 'FIXTURE\nzeile zwei\n';
  const toolResults = [
    { toolName: 'bash', text: 'ls\nREADME.md\npackage.json\n', bytes: 30 },
    { toolName: 'bash', text: 'grep -r foo .\n', bytes: 14 },
  ];

  const comparison = compareArmPayload(toolResults, payload);
  assert.equal(comparison.status, 'not_measurable',
    'without a result carrying the fixture the comparison is not measurable');
  assert.match(comparison.reason, /fixture/i,
    `the reason must name the cause: ${comparison.reason}`);
  assert.equal(comparison.toolName, null);
});

test('R42/9: der Host-Zeitvermerk ändert den **Zustand**, nicht die **Vollständigkeit** der Nutzlast', () => {
  const payload = 'FIXTURE\nzeile zwei\n';
  const toolResults = [
    { toolName: 'bash', text: `${payload}\n\nWall time: 1.23 seconds`, bytes: 60 },
  ];

  const comparison = compareArmPayload(toolResults, payload);
  assert.equal(comparison.status, 'payload_plus_wall_time_notice',
    "the host's wall-time notice is named, not silently stripped");
  assert.equal(payloadIsComplete(comparison), true,
    'the payload is complete despite the notice');
});
