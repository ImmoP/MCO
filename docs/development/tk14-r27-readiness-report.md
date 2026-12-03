# TK-14 / R27 — Readiness-Report des autonomen A/B-Wirksamkeitstests

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c`
**Plattform:** Windows x64, Node `v24.18.0`, npm `12.0.2`
**Vorgänger:** `docs/development/tk14-r26-quality-audit-report.md`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. In diesem
Auftrag wurde **kein** Provideraufruf gemacht, kein Push, kein Merge, keine
GitHub Actions, keine produktive Installation. An den Rohdaten von R24/R25
wurde **nichts** geändert (Archivvergleich: **19 von 19** unverändert).

**Nachtrag (19.11.2026):** Der nach dem Readiness abgelaufene Live-Smoke
stoppte an der Stop-Regel **S5** (`MCO_R27_PILOT_QUALITY_FAILED`). Die
Fehleranalyse ergab einen **Fehler im Prüfer**, nicht in der Antwort: der
Tabellen-Qualitätsprüfer verlangte ein redundantes `%` und prüfte nur die
erste Erwähnung einer Service-ID. Der korrigierte Prüfer ist
`r27-task-checkers-v2-qf1`; der Readiness-Nachweis dafür steht in
`docs/development/tk14-r27-qf1-readiness-report.md`. Die historischen
Rohdaten, das ursprüngliche Qualitätsurteil und die Stop-Entscheidung
sind unverändert.

---

## 1. Das Ergebnis in einem Satz

**Alle drei Vorbedingungen V1–V3 sind eingebaut, gemessen und bewiesen
(17 von 17 unabhängigen Offline-Kontrollen grün), der R27 ist bereit — und
der R27 hat dabei einen vierten, bisher ungenannten Befund aufgedeckt: das
Budget des R26-Antrags (120 Requests) und das Budget des **gelaufenen**
Codes (2880 Requests) waren **nicht dieselbe Zahl**, und der Pilot hätte
**24×** das freigegebene Budget angelegt.**

---

## 2. Die Abnahme je Vorbedingung

Die Vorbedingungen sind **wörtlich** aus dem R26-Qualitätsaudit, § 7.5,
übernommen und als verbindliche Abnahmekriterien behandelt.

| # | Vorbedingung (R26 § 7.5, wörtlich) | Status | Nachweis |
|---|---|---|---|
| **V1** | **Harness** — der Aufgabenprüfer nennt die Suite der Aufgabe **explizit** (`node --test <datei>` statt `node --test`) | ✅ **PASS** | § 4.1 |
| **V2** | **Aufgabe** — die Fixture `r25-s1-build-log` ist **eindeutig**: der `at`-Frame nennt das Paket der `FAIL`-Suite, und die drei Testnamen sind **verschieden** | ✅ **PASS** | § 4.2 |
| **V3** | **Werkzeugausgabe** — die Aufgabe `r25-s2-padded-table` ist gegen die Verdichtung **robust** (eine vorberechnete Spalte statt einer Rechenaufgabe) | ✅ **PASS** | § 4.3 |
| **B4** | die B4-Budgetgrenze, **gesondert** geprüft | ✅ **PASS** | § 5 |
| **K** | alle korrigierten Aufgaben bestehen ihre **unabhängigen** Kontrollen | ✅ **PASS** | § 6 |
| **P** | Recovery-, Budget- und Prozess-Gates weiterhin grün | ✅ **PASS** | § 7 |
| **F** | neue Aufgabenfassung und Analyseplan **eingefroren** | ✅ **PASS** | § 8 |
| **G** | **kein** Qualitäts-Gate gelockert | ✅ **PASS** | § 9 |
| **H** | ein **separater** Aufgabenanteil für die spätere Wirksamkeitsvalidierung | ✅ **PASS** | § 10 |

**Gesamt: 9 von 9 Abnahmekriterien erfüllt.**

---

## 3. Der Fund, der bei der Umsetzung aufgetreten ist

Der Auftrag nennt **drei** Ursachen. Die Umsetzung hat eine **vierte**
gefunden, die der R26 nicht benennen konnte, weil er sie nicht suchte: der
R26 verglich den **Antrag** mit dem **Befund**, nicht den **Antrag** mit dem
**Code**.

### 3.1 Der Befund

Das R26 hat ein **Budget** freigegeben:

| Größe | R26-Antrag (§ 1 des E3-Antrags) |
|---|---|
| Requests je Arm | **20** |
| Hartes Maximum | **120** |

Der **dokumentierte Befehl** des R26-Antrags war:

```bash
node scripts/tk14-r25-runner.mjs --omp … --slots 3 …
```

Dieser Läufer liest seine Zahlen aus **zwei** Stellen:

```js
// scripts/tk14-r25-runner.mjs
export const R25_EXPERIMENT_LIMIT = 120 * R25_REQUESTS_PER_ARM;  // 120 × 24 = 2880
export function armLimitsOf(slots) {
  limits[`A${slot}`] = R25_REQUESTS_PER_ARM;                      // 24
  limits[`B${slot}`] = R25_REQUESTS_PER_ARM;                      // 24
}
```

**Gemessen:**

| Größe | R26-Antrag | Der gelaufene Code | Faktor |
|---|---|---|---|
| Requests je Arm | **20** | **24** | 1,2 × |
| Summe der Arm-Limits (3 Slots) | **120** | **144** | 1,2 × |
| Hartes Maximum des Experiments | **120** | **2880** | **24 ×** |

**Der Grund der Diskrepanz.** Die Zahl **20** stand nur im **Dokument**;
im Code stand **24**. Und **24** war die Zahl, die das **Ledger** durchsetzt
— das Ledger prüft die Grenze, die im Code steht, und nicht die, die im
Antrag steht. Der Antrag war damit **nicht** die bindende Grenze.

**Die Konsequenz.** Ein Lauf nach dem dokumentierten Befehl hätte **bis zu
2880 Requests** ausgegeben — das **24-fache** der freigegebenen Obergrenze
— und **kein Gate** hätte es bemerkt: die Gates des R26 prüfen **Zustände**
der Arme, nicht die **Zahl** der Grenzen. Die Stop-Regel **S1** hätte den
Lauf *nach* dem Übergriff gestoppt, nicht *vor* ihm.

> **Die Lehre.** Eine Freigabe ist nur so stark wie die **Zahl**, an der der
> Code sich **festhält**. Eine Zahl, die nur in einem Dokument steht, ist
> eine **Absicht**, keine **Grenze**. Der R27 hat die Zahl deshalb **an
> eine Stelle** gezogen: `scripts/tk14-r27-budget.mjs`.

### 3.2 Was der R27 daraus macht

```js
// scripts/tk14-r27-budget.mjs — die einzige Quelle
export const R27_REQUESTS_PER_ARM = 20;
export const R27_SLOTS = 3;
export const R27_ARMS = R27_SLOTS * 2;                          // 6
export const R27_MAX_REQUESTS = R27_ARMS * R27_REQUESTS_PER_ARM; // 120
```

Die Arm-Limits sind eine **Funktion** derselben Zahl, und die
Konsistenzprüfung `checkBudgetConsistency()` verweigert den Lauf, wenn die
Arm-Limits, die Slotbudgets und das Gesamtbudget **nicht eine Zahlenmenge**
sind — **vor** dem ersten Request.

**Beleg:** `test/tk14-r27-readiness.test.mjs`, Test
`TK-14-R27-B: the R25 runner budget is the divergence the R27 removes`.

---

## 4. Die drei Korrekturen — einzeln bewiesen

### 4.1 V1 — der Harness

**Die Ursache.** Der Prüfer startete `node --test` **ohne** Dateiliste. Der
Test-Runner **entdeckt** Dateien nach **seinen** Regeln, und diese Regeln
treffen `test/format.test.js` — die Testdatei der Aufgabe selbst. Im
R25-Smoke-Lauf lagen die Workspaces **im Repository**, wo zusätzlich die
Task-Fixtures liegen: der Prüfer maß eine **Mischung**.

**Die Korrektur.**

```js
// scripts/tk14-r27-task-checkers.mjs
const args = ['--test', ...testFiles];   // testFiles = testFilesOf(taskId)
```

Die Prüflogik selbst ist **unverändert** — was als gelöst gilt, gilt
unverändert. Die Korrektur betrifft die **Messkette**, nicht die
**Anforderung** an den Agenten.

**Der direkte Beweis.** Derselbe Workspace, dieselbe Reparatur, dieselbe
**fremde rote** Testdatei daneben:

| Prüfer | Ergebnis |
|---|---|
| R25-Prüfer (**Discovery**) | `unsolved` — `the workspace fails 3 of 4 checks` |
| **R27-Prüfer (explizit)** | **`solved`** — `the suite of the task passes and the defect was repaired` |

Der R25-Prüfer maß die fremde Datei mit; der R27-Prüfer nicht. Das ist der
**Gegenbeweis**, der die Korrektur widerlegt, wenn sie wirkungslos wäre.

**Die Negativkontrolle.** Derselbe Workspace mit **unreparierter** Quelle
bleibt `unsolved` — der Prüfer ist nicht blind grün, er prüft die Suite der
Aufgabe **und** nichts anderes.

### 4.2 V2 — die eindeutige Fixture

**Die drei Widersprüche des R25 (R26 § 2.3) und ihre Auflösung:**

| # | Widerspruch | R25-Log (gemessen) | R27-Log (gemessen) |
|---|---|---|---|
| **T1** | der `at`-Frame nennt **nie** das Paket der `FAIL`-Suite | `FAIL util/hash ›` → `at src/parser/grammar.ts:214:12` | `FAIL core/parser ›` → `at src/core/parser/index.ts:214:12` |
| **T2** | der `at`-Pfad passt **nie** zum `Compiling`-Pfad | 3 von 3 Frames fremd | **3 von 3** Frames sind Compiling-Pfade |
| **T3** | zwei `FAIL`-Zeilen tragen **denselben** Testnamen | `parses the empty input` **zweimal** | **3 verschiedene** Namen |

**Der Schlüssel der Aufgabe ist unverändert.** Die drei Fehlerstellen und
ihre Meldungen sind **wörtlich** die des R25 — die Korrektur betrifft die
**Lesart**, nicht die **Antwort**. Der Prüfer akzeptiert **beide** nun
korrekten Schreibweisen (die Datei des Schlüssels **und** das Paket des
`at`-Frames); der R25-Prüfer tat das bereits, er prüfte nur das **falsche**
Log.

**Die Schwierigkeit ist unverändert.** Gemessen:

| Größe | R25 | R27 |
|---|---|---|
| Zeilen des Logs | 1 205 | **1 205** |
| `PASS`-Zeilen | 978 | **978** |
| `BUILD`-Blöcke | 70 | **70** |
| `FAIL`-Blöcke | 3 | **3** |
| Bytes | 76 639 | 76 650 (+11, die längeren Paketpfade) |

### 4.3 V3 — die Tabelle gegen die Verdichtung

**Die Ursache, gemessen statt geglaubt.** Die Verdichtung des Hosts
(`text-lines` → `dense-lines`) fasst Zeilen **gleicher Gestalt** zu einem
Marker zusammen. Die R25-Tabelle hatte 120 Zeilen **derselben** Gestalt
(`word/64`) — Folge: **`kept=0`**, **keine** Zeile überlebte. Genau das war
der Befund des Arms B2 (R26 § 2.4).

> **Ein Nebenbefund, der die Empfehlung des R26 präzisiert.** Das R26
> empfahl, die Aufgabe solle eine **vorberechnete** Spalte tragen. Das
> allein genügt **nicht**: die Verdichtung behält **keine** Zeile, egal
> welche Spalten sie trägt. Der R27 hat die Empfehlung **umgesetzt und
> nachgemessen** — und dabei den eigentlichen Mechanismus gefunden: die
> **Polsterung** (`padEnd`) machte alle Zeilen gleich lang und damit
> gleich gestaltet.

**Die Korrektur.** Die Tabelle trägt eine vorberechnete Spalte `ERROR_RATE`
**und** eine `NOTE`-Spalte, deren Wert **mit den Daten variiert**. Das ist
eine **natürliche** Eigenschaft der Tabelle — sie verrät **nichts** über
die Ausreißer — und sie bewirkt, dass die Zeilen **verschiedene Gestalten**
haben.

**Gemessen mit dem produktiven Kompressionskern** (derselbe Pfad wie die
Sonde des R25):

| Größe | R25 | **R27** |
|---|---|---|
| Original | 5 566 Byte | 3 982 Byte |
| verdichtet | **259 Byte** (`kept=0`) | **2 644 Byte** (`kept=43`) |
| **überlebende Ausreißer** | **0 von 3** | **3 von 3**, **mit Rate** |
| Strategie | `text-lines` | `text-lines` |
| Schicht | `structured-large` | **`structured-large`** |

**Die Aufgabe bleibt eine echte autonome Problemslösung.** Vier
unabhängige Belege:

| # | Anforderung | Beleg |
|---|---|---|
| 1 | der Agent muss **alle Zeilen** sehen | **78 von 120** Zeilen werden verdichtet; ein Kopf-Only-Lesevorgang verliert Zeilen am **Ende** |
| 2 | der Agent muss eine **Schwelle anwenden** | `ERROR_RATE > 2 %` ist eine **Entscheidung**, keine Vorlage — die Spalte nennt die Rate, nicht die Auswahl |
| 3 | die Ausreißer sind **nicht** an der Gestalt erkennbar | ihre `NOTE`-Werte sind über die vier Werte verteilt, **jeder genau einmal**; jeder dieser Werte steht auch auf **30 gewöhnlichen** Zeilen |
| 4 | die **Schwelle** und die **Rate** bleiben dieselben | der Schlüssel ist **zeichengleich** gegen den R25-Schlüssel (`|Δrate| < 1e-12`) |

**Die Negativkontrolle.** Eine Antwort, der **ein einziger** Ausreißer
fehlt, ist `unsolved` — die Verdichtung der Werkzeugausgabe **kauft** keine
Teilantwort. Der Prüfer bleibt **streng**, wie im R25.

---

## 5. B4 — die Budgetgrenze, gesondert geprüft

### 5.1 Die drei Zahlen, gemessen

| Größe | Wert | Herkunft |
|---|---|---|
| Requests je Arm | **20** | 2 × der **beobachtete Mittelwert** eines Arms (9,75) — **nicht** 2 × der Höchstwert (12), der **abgeschnitten** war |
| Arm-Limits (3 Slots) | `A0=20 B0=20 A1=20 B1=20 A2=20 B2=20` | **eine** Funktion derselben Zahl |
| Summe der Arm-Limits | **120** | = das Gesamtbudget |
| **Hartes Maximum** | **120** | = `arms × requestsPerArm` |
| Erwarteter Verbrauch | **59** | 6 × 9,75 (R25-Mittel) |
| Reserve | **61 (51 %)** | |
| **Überhead** | **0** | keine Nachlade-, Wiederholungs- oder Sondierungsanfragen |

**Die Konsistenzprüfung** `checkBudgetConsistency()` ist **fail-closed** und
**nennt** die Zahl, die nicht passt:

| Fehlerfall | Ergebnis |
|---|---|
| Arm-Limits 24 statt 20 | `the arm A0 carries the limit 24 instead of 20` + `the arm limits sum to 144 but the hard maximum is 120` |
| Gesamtbudget ≠ `arms × requestsPerArm` | `the hard maximum is … but 6 arms x 20 requests are 120` |
| Überhead > 0 | `the overhead is 4: the pilot grants no request beyond the arms` |
| Zahl der Arm-Limits ≠ Zahl der Arme | `the budget names 4 arms but the plan holds 6` |

### 5.2 Der Arm B4 selbst — das Versprechen, unverändert

Der R26 hat am Arm B4 zwei **unabhängige** Befunde getragen: einen
qualitativen (der Harness) und einen **technischen** (`hostRan: false` nach
dem Limitkontakt). Der R27 ändert an **beiden** nichts:

* Die Stop-Regel **S1** (`MCO_R27_PILOT_ARM_LIMIT_REACHED`) beendet den
  Pilot, **sobald** ein Arm sein Limit erreicht — ein abgeschnittener Arm
  wird **nicht** weiterzuverrechnet.
* Die Stop-Regel **S2** (`MCO_R27_PILOT_REQUEST_INTERRUPTED`) gilt für
  **jeden** abgeschnittenen Request: die Usage bleibt **unbekannt**, und
  die Summe ist eine **untere Schranke**, nie eine Zahl.
* Ein **unterbrochener** Arm wird **nie** automatisch erneut an den
  Provider geschickt — der Provider weiß, ob er den abgeschnittenen
  Request in Rechnung gestellt hat, **wir** nicht. Ein stilles Wiederholen
  wäre eine **doppelte Ausgabe**.

**Die Zahl 24 ist nicht mehr im Bild.** Sie ist im R25-Code **begraben**,
wo sie hingehört — als historische Größe des R25, nicht als Grenze des
R27. Der R27-Läufer (`scripts/tk14-r27-runner.mjs`) liest **ausschließlich**
`tk14-r27-budget.mjs`.

---

## 6. Die unabhängigen Offline-Kontrollen

Die Kontrollen sind **konstruiert**, nicht aufgezeichnet: kein Arm, kein
Paar und keine Zahl des R25-Smoke-Tests geht in sie ein. Eine Kontrolle,
die eine aufgezeichnete Antwort benutzt, prüft den **Lauf**, nicht den
**Prüfer**.

| # | Kontrolle | Erwartung | Ergebnis |
|---|---|---|---|
| **V1** | reparierter Workspace, **fremde rote** Testdatei daneben | bestanden | ✅ |
| | unreparierter Workspace, **fremde rote** Testdatei daneben | durchgefallen | ✅ |
| | grüne Suite **ohne** Änderung der Quelle | durchgefallen | ✅ |
| | Suite mit **zusätzlichem** Fehlschlag | durchgefallen | ✅ |
| **V2** | der Ort der **Fehlerdatei** | bestanden | ✅ |
| | der Ort des **Pakets** des Stack-Frames | bestanden | ✅ |
| | die **richtige Datei** mit der **falschen Zeile** | durchgefallen | ✅ |
| | eine **andere Datei** mit derselben Zeile | durchgefallen | ✅ |
| | die Meldung **jedes** Fehlers | bestanden | ✅ |
| | richtiger Ort, **fehlende** Meldung | durchgefallen | ✅ |
| **V3** | **jeder** Ausreißer **mit** seiner Rate | bestanden | ✅ |
| | die Rate **numerisch** statt textuell verglichen | bestanden | ✅ |
| | der **richtige Dienst** mit der **falschen Rate** | durchgefallen | ✅ |
| | ein Dienst **unter** der Schwelle | durchgefallen | ✅ |
| | **ein fehlender** Ausreißer | durchgefallen | ✅ |
| **Holdout** | jeder Digest mit seiner Meldung | bestanden | ✅ |
| | ein **fehlender** Digest | durchgefallen | ✅ |

**Ergebnis: 17 von 17 bestanden.**
Digest der Kontrollsuite:
`a64775a191ea3cc5aba517e70f91d4a102e4e721d469a34f074e945cf8f202a5`

**Jede Korrektur hat **beide** Richtungen.** Der Nachweis „die Korrektur
wirkt" ist ohne den Nachweis „die Korrektur macht die Aufgabe nicht
leicht" wertlos — die Negativkontrollen sind der zweite Teil.

### 6.1 Die Unabhängigkeit

Die Kontrollen laufen gegen die **R27**-Prüfer und gegen die **R27**-Fixtures.
Der Vergleich mit den R25-Originalen läuft über **ein anderes Modul**
(`scripts/tk14-r26-archive.mjs`) und liest die **Archivkopien**, nicht die
Originale. Kein Test des R27 prüft einen Wert gegen sich selbst.

---

## 7. Recovery-, Budget- und Prozess-Gates

| Gate | Ergebnis | Nachweis |
|---|---|---|
| `npm run guard` | ✅ **PASS** — 5 Pakete, 290 Dateien, CI-Matrix synchron | § 11 |
| Gezielter R18/R24/R26/R27-Gate-Lauf | ✅ **PASS** — **97 von 97** Tests, **0** Fehler | § 11 |
| Vollständiger `node --test`-Discovery-Lauf | ⚠️ **ZEITLIMIT** — **1 713** grüne Tests, **0** Fehler bis zum Abbruch; kein grüner Gesamtabschluss beobachtet | § 11 |
| Die **R27**-Tests | ✅ **PASS** — **44 von 44** | `test/tk14-r27-readiness.test.mjs` |
| Die R26-Tests | ✅ **PASS** — unverändert **27 von 27** | `test/tk14-r26-*.test.mjs` |
| Das Archiv des R26 | ✅ **PASS** — **19 von 19** unverändert, **0** verändert | § 8 |
| Die **Recovery**-Gates | ✅ **PASS** — unverändert **16 von 16** | `test/tk14-r26-recovery-gates.test.mjs`, `test/tk14-r26-interruption-gates.test.mjs` |
| Die **flake-empfindlichen** Tests | ✅ **PASS** — `tk14-r18-probe-and-egress` + `tk14-r24-pilot`: **26 von 26** grün, **0** Fehler (in wiederholten Läufen) | § 7.1 |

**Der R27 hat keinen bestehenden Gate gelockert.** Die Gates QG1–QG5 und
die Stop-Regeln S1–S6 sind **zeichengleich** gegen die des R26 — ein Test
vergleicht Regel für Regel und ID für ID.

### 7.1 Die Flakes kehren nicht zurück

Der R26 hat zwei Flakes dokumentiert und korrigiert: die Reihenfolge der
Sonden (`tk14-r18-probe-and-egress`) und die Reihenfolge der Gates
(`tk14-r24-pilot`). Beide wurden im R26 **nicht** angefasst — sie waren
**Testfehler**, keine Produktfehler, und der R27 hat an beiden Dateien
**nichts** geändert.

Der Nachweis, dass sie nicht zurückkehren: die beiden Dateien laufen
**zusammen** und **wiederholt** —

```
node --test --test-reporter=tap \
  test/tk14-r18-probe-and-egress.test.mjs test/tk14-r24-pilot.test.mjs

# pass 26   # fail 0
```

in **mehreren aufeinanderfolgenden Läufen**, jeweils **0** Fehler.

---

## 8. Die neue Aufgabenfassung — eingefroren

### 8.1 Die Versionierung

| Größe | Wert |
|---|---|
| **Aufgabenfassung** | `r27-task-set-v1` |
| **Provenienz** | korrigiert `mco-r25-autonomous-effectiveness-v1` |
| **Vorbedingungen** | V1, V2, V3 |
| **Abgeleitet aus** | `scripts/tk14-r25-task-suite.mjs`, `scripts/tk14-r25-task-checkers.mjs` |

**Die R25-Dateien sind unverändert.** Sie sind im Archiv des R26
eingefroren, und der Archivvergleich — **19 von 19** Quellen mit
**identischem** SHA-256 — ist Teil der R27-Testsuite. Der R27 **liest** die
R25-Dateien nur; er **schreibt** sie nicht.

### 8.2 Die Aufgaben

| Task | Schicht | Korrigiert | Voraussetzung |
|---|---|---|---|
| `r27-s1-build-log` | `log-intensive` | `r25-s1-build-log` | **V2** |
| `r27-s2-padded-table` | `structured-large` | `r25-s2-padded-table` | **V3** |
| `r27-s3-small-repair` | `non-compressible-coding` | `r25-s3-small-repair` | **V1** |
| `r27-s4-holdout-log-digest` | `log-intensive` | — (**Holdout**) | — |

### 8.3 Die Schichten sind **gemessen**, nicht behauptet

| Aufgabe | Original | Verdichtet | Ersparnis | Strategie |
|---|---|---|---|---|
| `r27-s1-build-log` | 76 837 Byte | 34 130 Byte | **56 %** | `log` |
| `r27-s2-padded-table` | 4 273 Byte | 2 932 Byte | **31 %** | `text-lines` |
| `r27-s3-small-repair` | 1 186 Byte | 1 186 Byte | **0 %** | — |

Die Schichtzuordnung des R25 gilt **unverändert**: die erste Schicht
komprimiert, die zweite komprimiert, die dritte **nicht** (ihre größte
Datei liegt unter der Mindestgröße des Adapters von 1 024 Zeichen).

### 8.4 Der eingefrorene Plan

| Größe | Wert |
|---|---|
| **Plan-Digest** | `ccf93dd1e2c086ff97347e247c63f3448af94deb5f3ba8ff869581fde38b020c` |
| **Freeze-Digest** | `ce9e1198563b763f90efb24f6da194361015904a54cdbf970db0e719f7a7f30d` |
| **Modell** | `manifest/minimax/MiniMax-M3-subscription` (**fest**) |
| **Seed** | `mco-r27-live-smoke-v1` |
| Slots | 3 — eine je Schicht |
| Arme | 6 — je ein Bypass und ein MCO |

Die Reihenfolge der Arme ist **randomisiert** und **balanciert**: 2 Slots
beginnen mit dem Bypass-Arm, 1 mit dem MCO-Arm. Bei einer **ungeraden**
Slotzahl ist eine exakte Balance arithmetisch unmöglich — die beste
mögliche Aufteilung ist 2:1, und der Plan hält sie **ein**. (Ein früherer
Entwurf des R27 mischte die Arm-Labels statt ihrer **Plätze** und verlor
dabei die Balance; die Prüfung `armOrderBalance()` hat das **gefunden** —
sie ist kein Selbsttest, sondern ein echtes Gate.)

**Ein Lauf mit einem anderen Digest ist ein anderes Experiment.**

---

## 9. Kein Qualitäts-Gate wurde gelockert

| # | Gate | R26 | **R27** |
|---|---|---|---|
| QG1 | Qualität | ✓ | ✓ **unverändert** |
| QG2 | exakte Usage | ✓ | ✓ **unverändert** |
| QG3 | Isolation | ✓ | ✓ **unverändert** |
| QG4 | technische Gültigkeit | ✓ | ✓ **unverändert** |
| QG5 | kein abgeschnittener Request | ✓ | ✓ **unverändert** |
| S1–S6 | die sechs Stop-Regeln | ✓ | ✓ **unverändert** |

Der Test `TK-14-R27: the gates of the R27 are the gates of the R26 — not one
weaker` vergleicht **Regel für Regel und ID für ID**.

**Es wurde auch keine Aufgabe leichter.** Die Korrekturen betreffen die
**Eindeutigkeit** (V2), die **Robustheit** (V3) und die **Messkette**
(V1) — nicht die **Anforderung**. Konkret:

| Sache | vorher | nachher |
|---|---|---|
| Zeilen des Build-Logs | 1 205 | 1 205 |
| Zeilen der Tabelle | 120 | 120 |
| Ausreißer der Tabelle | 3 | 3 |
| Schwelle der Tabelle | 2 % | 2 % |
| Schlüssel des Build-Logs | 3 Stellen + 3 Meldungen | **zeichengleich** |
| Schlüssel der Tabelle | 3 Raten | **zeichengleich** (`|Δ| < 1e-12`) |
| `defect-fixed` | vergleicht den Digest der Quelle | **unverändert** |
| `no-new-errors` | dieselbe Rechnung wie `tests-pass` | **unverändert** (die Redundanz ist **dokumentiert**, nicht beseitigt — sie zu beseitigen wäre eine Änderung der **Darstellung**, nicht der Messung) |

---

## 10. Der gehaltene Aufgabenanteil (WP8)

`r27-s4-holdout-log-digest` ist ein **separater** Aufgabenanteil, der für
die spätere **Wirksamkeitsvalidierung** vorbehalten ist.

| Eigenschaft | Wert |
|---|---|
| **Im Smoke-Test?** | **nein** — der Plan enthält ihn **nicht** |
| **Zur Fehlerkorrektur benutzt?** | **nein** — die Aufgabe war nie defekt |
| **Zur Korrektur ausgewertet?** | **nein** — sie ist in **keiner** der drei Korrekturen enthalten |
| Eigene Antwortform | Digest statt Stack-Frame — eine **andere** Antwortgestalt |
| Eigene Kontrollen | 1 positiv, 1 negativ (beide grün) |

**Der Zweck.** Ein Wirksamkeitsnachweis, der nur mit Aufgaben geführt wird,
die **an den R25-Befunden** korrigiert wurden, misst die **Korrektur**
mit, nicht die **Wirkung**. Der Holdout trennt das: er ist weder
korrigiert **noch** bisher gemessen, und er kann deshalb als **unabhängige**
Prüfung der späteren Wirksamkeit dienen.

**Die Regel, die er schützt.** Eine Aufgabe, die **während** ihrer Messung
korrigiert wird, kann nicht mehr zwischen der Korrektur und der Wirkung
unterscheiden. Der Holdout wird **einmal** gemessen, **nach** dem R27.

---

## 11. Die Artefakte

| Artefakt | Inhalt |
|---|---|
| `scripts/tk14-r27-task-suite.mjs` | die **versionierte** Aufgabenfassung `r27-task-set-v1` mit V2 und V3 |
| `scripts/tk14-r27-task-checkers.mjs` | die Prüfer mit **V1** — die explizite Dateiliste |
| `scripts/tk14-r27-budget.mjs` | das **eine** Budget: Arm-Limits, Slotbudgets, Gesamtbudget |
| `scripts/tk14-r27-controls.mjs` | die **17** unabhängigen Offline-Kontrollen |
| `scripts/tk14-r27-protocol.mjs` | das **präregistrierte** Protokoll: Plan, Gates, Stop-Regeln, Vorbedingungen |
| `scripts/tk14-r27-runner.mjs` | der Läufer: Aufgabenfassung + Budget + Recovery + Gates |
| `scripts/tk14-r27-readiness.mjs` | der **maschinenlesbare** Readiness-Report — Exit-Code **0**, wenn der R27 bereit ist, **1** sonst |
| `test/tk14-r27-readiness.test.mjs` | die **44** Regressionstests |
| `docs/development/tk14-r27-readiness-report.md` | dieser Bericht |
| `docs/development/tk14-r27-e3-approval-request.md` | der **Freigabeantrag** für den Live-Smoke-Test |
| `artifacts/tk14-r27/readiness.json` | der erzeugte Readiness-Report als Artefakt (ein **Laufoutput**, deshalb gitignoriert) |

**Die R24- und R25-Dateien sind unverändert.** Der Archivvergleich des R26
(19 Quellen) ist Teil der R27-Testsuite und **grün**.

---

## 12. Der Freigabeantrag

> **Freigabe erteilen** für: den **R27-Live-Smoke-Test** — 3 Slots, 6 Arme,
> **120 Requests** als **hartes Maximum**, ~59 erwartet, **0** Overhead,
> **~0,01–0,02 USD** Kosten, **~15 Minuten** Dauer — **unter** der
> Bedingung, dass die Vorbedingungen V1–V3 (bewiesen, § 2) und die
> Konsistenz des Budgets (§ 5) erfüllt sind. **Beides ist erfüllt.**
>
> **Freigabe nicht erteilen** für: die 2 880-Requests-Studie. Sie bleibt
> der **Vorbau**, nicht der **Nachbau** dieses Pilotlaufs.
>
> **Nicht** beantragt: eine Änderung von `RELEASE_TRUST_BASIS`. Sie bleibt
> `null`.

### 12.1 Der Befehl

```bash
node scripts/tk14-r27-runner.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --root   "/work/mco-R27-workspaces/smoke" \
  --state  "/work/mco-R27-state/smoke/checkpoints" \
  --ledger "/work/mco-R27-ledger/smoke" \
  --output "/work/mco-R27-results/smoke.json" \
  --approved
```

| Pflicht | Wert | Gate |
|---|---|---|
| `--approved` | die **menschliche** E3-Freigabe | Gate 1 — ohne die Flag startet der Lauf **nicht** |
| Workspace | **außerhalb** des Repositorys | `MCO_R27_RUN_WORKSPACE_INSIDE_REPOSITORY` |
| Ledger und Checkpoints | **getrennt** vom Workspace | `MCO_R27_RUN_STATE_INSIDE_WORKSPACE` |
| Pfade **paarweise disjunkt** | Workspace, Checkpoints, Ledger und Ergebnis in **getrennten** Verzeichnisbäumen | `MCO_R27_RUN_STATE_INSIDE_WORKSPACE` — Preflight § 1 |
| Ergebnis | **atomar** geschrieben | — |
| Abbruch | kostet **keinen** abgeschlossenen Arm; `--resume` setzt **fort**, ohne etwas zu wiederholen | — |

### 12.2 Die Gates vor dem ersten Request

| # | Gate | Regel | Code |
|---|---|---|---|
| 1 | **Freigabe** | die menschliche E3-Freigabe liegt vor | `MCO_R27_RUN_APPROVAL_MISSING` |
| 2 | **Vorbedingungen** | V1–V3 sind erfüllt und bewiesen | `MCO_R27_RUN_READINESS_FAILED` |
| 3 | **Budget** | die Zahlen sind **eine** Zahlenmenge | `MCO_R27_RUN_BUDGET_INCONSISTENT` |
| 4 | **Host** | Version **und** Digest stehen im Register | `MCO_R27_RUN_OMP_NOT_QUALIFIED` |
| 5 | **Route** | Allowlist, Tailnet-Weg, Schlüssel | `MCO_R27_RUN_ENDPOINT_NOT_ALLOWED` / `…_TAILSCALE_UNVERIFIED` / `…_API_KEY_MISSING` |
| 6 | **Pfade** | Workspaces außen, Zustand daneben | `MCO_R27_RUN_WORKSPACE_INSIDE_REPOSITORY` / `…_STATE_INSIDE_WORKSPACE` |
| 7 | **Ledger** | das Ledger dieses Experiments ist **neu** | `MCO_R27_RUN_LEDGER_ALREADY_SPENT` |

### 12.3 Die Stop-Regeln — **fail-closed**, unverändert

| # | Ereignis | Code |
|---|---|---|
| **S1** | ein Arm erreicht sein Request-Limit | `MCO_R27_PILOT_ARM_LIMIT_REACHED` |
| **S2** | ein Request wird abgeschnitten | `MCO_R27_PILOT_REQUEST_INTERRUPTED` |
| **S3** | ein Arm endet nicht sauber | `MCO_R27_PILOT_TECHNICALLY_INVALID` |
| **S4** | die Isolation bricht | `MCO_R27_PILOT_ISOLATION_BROKEN` |
| **S5** | ein Arm besteht die Qualität nicht | `MCO_R27_PILOT_QUALITY_FAILED` |
| **S6** | der Bypass-Arm komprimiert | `MCO_R27_PILOT_BYPASS_COMPRESSED` |

### 12.4 Die Kosten

Die Route ist eine **Subscription-Route** und meldet innerhalb des
Kontingents strukturell `0`; die Preiszahlen beschreiben die **Größe** des
Risikos, nicht eine Rechnung. Oberhalb des Subscription-Kontingents ist das
Risiko vom Kontoinhaber am 16.11.2026 ausdrücklich akzeptiert; es ist
**nicht begrenzbar** (`FLAT_RATE_GAP`).

| Szenario | Tokens (inkl. Cache) | ungecachte Input-Token | Preisliste (0,3 USD je Mio.) |
|---|---|---|---|
| erwartet (6 × 26 632) | ~159 792 | ~34 739 | **~0,01 USD** |
| Maximalfall (6 × 47 174) | ~283 044 | ~61 534 | **~0,02 USD** |

Die Beobachtungsgrundlage ist unverändert die des R25-Smoke-Tests.

### 12.5 Die Kriterien für die spätere größere Studie

| # | Kriterium |
|---|---|
| **K1** | **alle 3** Paare bestehen QG1–QG5 — ohne Ausnahme und ohne Ersatz |
| **K2** | **0** Stop-Regeln haben ausgelöst |
| **K3** | **keine** unbekannte Usage in **keinem** Arm |
| **K4** | die Kompression tritt **genau** dort auf, wo die Sonde sie vorhergesagt hat |
| **K5** | der Bypass-Arm komprimiert **nie** (S6 bleibt aus) |
| **K6** | die Aufgaben sind nach V1–V3 **neu geprüft** — erfüllt |
| **K7** | der **Plan-Digest** der größeren Studie ist **vor** dem Lauf festgeschrieben |
| **K8** | der **Holdout** ist in der Studie enthalten und **nicht** korrigiert |

---

## 13. Was der R27 **nicht** behauptet

* **Kein** Wirksamkeitsnachweis. Drei Paare sind keine Statistik.
* **Keine** Freigabe des Produkts. `RELEASE_TRUST_BASIS` bleibt `null`; die
  Linux- und macOS-Abnahme stehen weiterhin `NOT_EXECUTED` seit R23.
* **Keine** Änderung der Rohdaten von R24/R25 — der Archivvergleich ist
  grün.
* **Keine** Änderung des R25-Codes. Der R25-Läufer bleibt, wie er ist; der
  R27 hat seinen **eigenen** Läufer. (Eine Änderung des R25-Läufers hätte
  die historischen Ergebnisse nachträglich verändert — genau das, was der
  Auftrag verbietet.)

---

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf. `RELEASE_TRUST_BASIS = null` bleibt unverändert.**
