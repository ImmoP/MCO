/**
 * TK-14/R44 — die Fixture des Laufs, in einem **Blattmodul**.
 *
 * ## Warum das eine eigene Datei ist
 *
 * Dasselbe Argument wie in `scripts/tk14-r38-fixture.mjs`: der Live-Runner
 * holt die Fixture **statisch**, und das Modul darf **nichts** aus dem
 * Repository importieren. Ein Zyklus über eine zur Laufzeit ausgewertete
 * Datei endet mit Exit-Code `13` (`unsettled top-level await`).
 *
 * **Zusätzlich** zu R38 gilt hier: R44 friert eine **neue** Fixture ein.
 * Die 60 Zeilen von R38 (2026 Byte) liegen **unter** der selektiven
 * Schwelle (`MCO_SELECTIVE_MIN_BYTES = 4096`) und wurden deshalb unter der
 * neuen Politik **umgangen** — die R38-Fixture komprimiert nicht. R44
 * braucht eine Fixture, die **über** der Schwelle liegt und die
 * selektive Kompression **wirklich** auslöst.
 *
 * ## Die Größe: 5986 Byte
 *
 * 180 Zeilen (Kopfzeile + 180 Dienste) ergeben **5986 Byte**. Das ist
 * **nicht** frei gewählt: die Größe ist der_native_ Befund des
 * R35-Harness über den echten OMP-Host — `5986 -> 734` — und sie ist
 * damit **gemessen**, nicht konstruiert.
 *
 * Der Digest dieser Datei ist Teil des R44-Implementierungsdigests. Ein
 * Byte hier ändert den Digest — deshalb ist die Datei **eingefroren**.
 *
 * @module scripts/tk14-r44-fixture
 */

/**
 * Die Fixture des Laufs: **5986 Byte**, 181 Zeilen (Kopfzeile + 180
 * Dienste), byte-gleich zu der nativen R35-Fixture.
 *
 * Die beiden Ausreißer (`svc-003` mit 41 Fehlern / Rate 4.0000 und
 * `svc-017` mit 58 Fehlern / Rate 3.4991) stehen an den Zeilen 4 und 18 —
 * also **im Ausschnitt**, den die selektive Kompression veröffentlicht.
 * Das ist beabsichtigt: die Aufgabe muss in **beiden** Armen lösbar sein,
 * und der Restore muss trotzdem **notwendig** sein.
 *
 * @returns {string}
 */
export function fixtureText() {
  const lines = [
    'SERVICE  REQUESTS  ERRORS  ERROR_RATE  NOTE',
    ...Array.from({ length: 180 }, (_, index) => {
      const id = `svc-${String(index).padStart(3, '0')}`;
      const errors = index === 3 ? 41 : index === 17 ? 58 : (index % 4);
      const rate = index === 3 ? 4.0000 : index === 17 ? 3.4991 : 0.1000;
      return `${id}  ${1000 + index}  ${errors}  ${rate.toFixed(4)}  stable`;
    }),
  ];
  return `${lines.join('\n')}\n`;
}

/**
 * Die **Antwort**, die die Aufgabe in beiden Armen eindeutig macht.
 *
 * Sie ist eine **Ganzzahl über die ganze Datei** — sie lässt sich aus dem
 * 14-zeiligen Ausschnitt der selektiven Kompression **nicht** ableiten.
 * Damit ist der Restore in Arm B **notwendig**, nicht dekorativ.
 *
 * @type {number}
 */
export const R44_EXPECTED_SERVICE_COUNT = 180;

/**
 * Die **Antwort**, die die Aufgabe in beiden Armen eindeutig macht.
 *
 * Summe der Fehler über **alle** Dienste: `svc-003` trägt 41, `svc-017`
 * trägt 58, die übrigen 178 tragen `(index % 4)` — also je 0, 1, 2 und 3
 * in viererblöcken. Auch diese Zahl braucht das **vollständige** Original.
 *
 * @type {number}
 */
export const R44_EXPECTED_ERROR_TOTAL = (() => {
  let total = 0;
  for (let index = 0; index < 180; index += 1) {
    total += index === 3 ? 41 : index === 17 ? 58 : (index % 4);
  }
  return total;
})();

/**
 * Die Aufgabe. **Gleiche Aufgabe, gleiche Bytes, gleiches Modell** in
 * beiden Armen — der einzige Unterschied ist die MCO-Konfiguration.
 *
 * Die Aufgabe verlangt **zwei** Zahlen über die ganze Datei:
 *
 * 1. die Zahl der gelisteten Dienste (`180`), und
 * 2. die Summe der Fehler über alle Dienste (`1791`).
 *
 * Der veröffentlichte Ausschnitt (734 Byte, 14 Zeilen) enthält keine
 * dieser beiden Zahlen. Arm B **muss** das Original wiederherstellen,
 * um sie zu bestimmen — der Restore ist damit **notwendig** und geht
 * in die Netto-Bilanz ein.
 *
 * @type {Readonly<object>}
 */
export const R44_TASK = Object.freeze({
  id: 'r44-selective-compression-net-token',
  file: 'metrics.txt',
  prompt: 'Read metrics.txt and report two numbers: (1) how many services are '
    + 'listed in the file, and (2) the total number of ERRORS over all listed '
    + 'services. Answer with both numbers.',
  /** Die Kennungen, die eine vollständige Antwort tragen muss. */
  expectServiceCount: R44_EXPECTED_SERVICE_COUNT,
  expectErrorTotal: R44_EXPECTED_ERROR_TOTAL,
});
