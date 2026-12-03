/**
 * TK-14/R45 — die Fixture des Laufs: eine **Aufnahme** der R44-Fixture.
 *
 * ## Warum das eine eigene Datei ist
 *
 * Der Live-Runner holt die Fixture **statisch**, und das Modul darf
 * **nichts** aus dem Repository importieren, das zur Laufzeit ausgewertet
 * wird. Ein Zyklus über eine zur Laufzeit ausgewertete Datei endet mit
 * Exit-Code `13` (`unsettled top-level await`).
 *
 * ## Warum die Fixture **dieselbe** ist
 *
 * R45 misst **denselben** Testfall wie R44: die Datei `metrics.txt` mit
 * **5986 Byte**, **180** Dienstzeilen und **365** Fehlern insgesamt.
 *
 * Der Testfall ist die **eine** Konstante dieses Laufs. Eine eigene
 * Fixture — auch eine byte-gleiche Kopie — wäre ein **anderer**
 * Testfall: der Vergleich zwischen Arm A und Arm B wäre dann nicht mehr
 * der Vergleich zweier **MCO-Konfigurationen** auf **demselben**
 * Eingang, sondern der Vergleich zweier **Aufgaben**. Die Aufnahme
 * hält den Byte-Stand **eindeutig**: es gibt genau eine Quelle.
 *
 * Die Quelle bleibt unangetastet: `scripts/tk14-r44-fixture.mjs` gehört
 * zum **verbrauchten** Release R44-v1 und wird **nur gelesen**.
 *
 * ### Die Zahlen
 *
 * | Größe | Wert |
 * |---|---|
 * | Bytes | 5986 |
 * | Zeilen | 181 (Kopfzeile + 180 Dienste) |
 * | Dienste | 180 |
 * | Fehler gesamt | 365 |
 *
 * Die Fehlersumme ist **365** (`svc-003` trägt 41, `svc-017` trägt 58, die
 * übrigen 178 tragen `index % 4`). Der Kommentar `1791` in der
 * R44-Fixture ist **veraltet** und nicht die gemessene Zahl.
 *
 * ### Der Unterschied zu R44
 *
 * R44 hat die **selektive** Kompression gemessen: das veröffentlichte
 * Frame trug **nur** einen Ausschnitt, der Restore war **notwendig**.
 *
 * R45 misst die **taskbewusste Aggregation**: das veröffentlichte
 * Aggregat trägt **beide** gefragten Zahlen (`Records: 180`,
 * `Sum(ERRORS): 365`) — der Restore ist damit **nicht** notwendig, und
 * **null** Restore-Aufrufe sind der erwartete Ausgang.
 *
 * @module scripts/tk14-r45-fixture
 */

import {
  R44_EXPECTED_ERROR_TOTAL,
  R44_EXPECTED_SERVICE_COUNT,
  R44_TASK,
  fixtureText,
} from './tk14-r44-fixture.mjs';

/**
 * Die Fixture des Laufs: **5986 Byte**, 181 Zeilen (Kopfzeile + 180
 * Dienste).
 *
 * Sie ist **byte-gleich** zur R44-Fixture — dieselbe Datei, dieselben
 * Bytes. R45 ändert **nichts** an der Aufgabe.
 *
 * @returns {string}
 */
export { fixtureText };

/**
 * Die **Antwort**, die die Aufgabe in beiden Armen eindeutig macht: die
 * Zahl der gelisteten Dienste.
 *
 * Sie ist eine **Ganzzahl über die ganze Datei** — sie lässt sich aus
 * **keinem** Ausschnitt ableiten, auch nicht aus dem Aggregat: das
 * Aggregat **nennt** sie (`Records: 180`), aber es **berechnet** sie aus
 * derselben Datei. Genau darin liegt der Unterschied zu R44.
 *
 * @type {number}
 */
export const R45_EXPECTED_SERVICE_COUNT = R44_EXPECTED_SERVICE_COUNT;

/**
 * Die **Antwort**, die die Aufgabe in beiden Armen eindeutig macht: die
 * Summe der Fehler über alle Dienste.
 *
 * @type {number}
 */
export const R45_EXPECTED_ERROR_TOTAL = R44_EXPECTED_ERROR_TOTAL;

/**
 * Die Aufgabe. **Gleiche Aufgabe, gleiche Bytes, gleiches Modell** in
 * beiden Armen — der einzige Unterschied ist die MCO-Konfiguration.
 *
 * Die Aufgabe verlangt **zwei** Zahlen über die ganze Datei:
 *
 * 1. die Zahl der gelisteten Dienste (`180`), und
 * 2. die Summe der Fehler über alle Dienste (`365`).
 *
 * In R44 musste Arm B das Original **wiederherstellen**, um sie zu
 * bestimmen. In R45 trägt das **Aggregat** beide Zahlen — der Restore ist
 * **nicht** notwendig, und ein Restore-Turn wäre ein **zusätzlicher**
 * Request ohne Nutzen.
 *
 * @type {Readonly<object>}
 */
export const R45_TASK = Object.freeze({
  ...R44_TASK,
  id: 'r45-task-aware-aggregation-net-token',
});
