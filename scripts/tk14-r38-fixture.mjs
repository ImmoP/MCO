/**
 * TK-14/R38 — die Fixture des Laufs, in einem **Blattmodul**.
 *
 * ## Warum das eine eigene Datei ist
 *
 * In R37 lag `fixtureText()` in `scripts/tk14-r37-rehearsal.mjs`, und der
 * Live-Runner holte sie **dynamisch** aus genau diesem Modul — während
 * `tk14-r37-rehearsal.mjs` den Live-Runner **statisch** importiert. Das ist
 * ein Zyklus über eine Datei, die zur Laufzeit noch ausgewertet wird:
 * der Live-Runner wartet in seinem Top-Level-`await` auf ein Modul, das
 * auf den Live-Runner wartet. Node beendet einen solchen Prozess mit
 * `13` (`unsettled top-level await`), sobald die Ereignisschleife leer ist
 * — oder gar nicht, wenn ein Handle sie offen hält.
 *
 * Dieses Modul importiert **nichts** aus dem Repository. Beide Seiten
 * dürfen es statisch importieren, ohne einen Zyklus zu erzeugen.
 *
 * @module scripts/tk14-r38-fixture
 */

/**
 * Die Fixture des Laufs. **Byte-gleich** zu R36 und R37: die drei Läufe
 * stellen dieselbe Aufgabe auf dieselben Bytes, sonst wären ihre Berichte
 * nicht vergleichbar.
 *
 * Die Größe liegt über `MCO_V1_MIN_BYTES`, und die beiden Ausreißer
 * (`svc-003`, `svc-017`) stehen im Ausschnitt. Sie ist **eingefroren**:
 * R36 und R37 tragen dieselben Bytes, und deren Digests sind
 * Freigabe-Artefakte.
 *
 * @returns {string}
 */
export function fixtureText() {
  const lines = [
    'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
    ...Array.from({ length: 60 }, (_, index) => {
      const id = `svc-${String(index).padStart(3, '0')}`;
      const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
      const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
      return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Die Aufgabe. Dieselbe wie in R36/R37.
 *
 * @type {Readonly<object>}
 */
export const R38_TASK = Object.freeze({
  id: 'r38-live-tool-calling',
  file: 'metrics.txt',
  prompt: 'Read metrics.txt and name every service whose ERROR_RATE is above 2 percent.',
});
