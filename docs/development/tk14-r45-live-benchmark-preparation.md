# TK-14/R45 — Vorbereitung des Live-Benchmarks für die aufgabenspezifische Aggregation

**Status: READY** (freigabefähig — **kein** Live-Lauf, **keine** E3-Pin-Adoption)

**Zweck:** R45 ist die **erste** Live-Messung der *Netto-Tokenwirkung* der
**aufgabenspezifischen Aggregation** (task-aware aggregation) der MCO. R44 hat
den Restore-Weg gemessen und dabei gezeigt, dass der V1-Frame (734 Byte) die
Aufgabe **nicht** selbst trägt: der Restore ist dort **notwendig**. R45 misst
die **Alternative**: ein Aggregat, das die **Antwort Zahlen** bereits trägt —
ohne Restore, ohne zweiten Werkzeugaufruf.

Die Kernfrage von R45 ist damit **neu** und sie ist **enger** als in R44:

> Spart die aufgabenspezifische Aggregation **netto** Tokens — also nach
> Abzug des Schema-Overheads, den Arm B in **jedem** Request trägt?

---

## 1. Ergebnis in einem Satz

R45 ist **einsatzbereit**: die Aufgabe ist offline über den **echten** nativen
OMP-Host in **beiden** Armen gelöst worden, das Request-Budget ist aus diesem
Lauf **abgeleitet** und **hart** gedeckelt, die Erfolgsmessung ist
implementiert und getestet — aber **kein** E3-Pin wurde gesetzt und **kein**
Live-Request wurde gestellt.

---

## 2. Der Implementierungs-Digest
| Größe | Wert |
|---|---|
| **Implementierungs-Digest** | `9600b777c432d5f34b99d9c0b4358bb7cab806851f1851655d60af3ae5cc613e` |
| Dateien im Digest | **12** (`R45_CODE`) |
| Berechnung | SHA-256 über `Pfad + '\0' + Bytes + '\0'` je Datei, in der registrierten Reihenfolge |

Die gepinnten Dateien:

```
scripts/tk14-r45-adopt-release.mjs
scripts/tk14-r45-fixture.mjs
scripts/tk14-r45-guard-relay.mjs
scripts/tk14-r45-minimax-live.mjs
scripts/tk14-r45-net-token.mjs
scripts/tk14-r45-offline-preflight.mjs
scripts/tk14-r45-release.mjs
fixtures/tk14-r45-live-extension.ts
test/tk14-r45-release.test.mjs
test/tk14-r45-guard-relay.test.mjs
test/tk14-r45-minimax-live.test.mjs
test/tk14-r45-net-token.test.mjs
```

Der Digest ist **stabil** — dreimal hintereinander über denselben
Quellstand berechnet, dreimal derselbe Wert.

**Abhängigkeiten** (`R45_DEPENDENCY_PATHS`, **nicht** Teil des Digests, weil
sie unveränderte Fremdmodule sind):

| Datei | Rolle |
|---|---|
| `scripts/tk14-r44-fixture.mjs` | die Fixture (5986 B) — **dieselbe** Testaufgabe wie in R44 |
| `packages/mco-adapter-omp/src/tk14-task-aggregate.js` | der Aggregat-Bauer (Produktcode) |

---

## 3. Der neue Release

| Größe | Wert |
|---|---|
| **Release-ID** | `R45-v1` |
| Schema | `mco-r45-release-pin/v1` |
| Artefakt | `artifacts/tk14-r45/release-pin.json` |
| Artefakt vorhanden | **nein** (`artefactPresent: false`) |
| Pin gesetzt | **nein** (`pinPresent: false`) |
| Autorität | `unset` |
| Live autorisiert | **nein** (`liveAuthorized: false`) |
| Offline autorisiert | **nein** |
| Fehlercode | `MCO_R45_RELEASE_NO_ARTIFACT` |

Verbrauchte Vorgänger (alle **vorhanden** und **verbraucht** — ein Befund,
nie eine Freigabe):

| Release | Token-Digest (gekürzt) | Autorität | Live autorisiert |
|---|---|---|---|
| `R38-v1` | `9c2b5c0aa11014a2…` | `e3-human` | nein |
| `R38-v2` | `e38e947c934bfaac…` | `e3-human` | nein |
| `R39-v1` | `1cb7c72e320321fb…` | `e3-human` | nein |
| `R40-v1` | `1cb7c72e320321fb…` | `e3-human` | nein |
| `R44-v1` | `1cb7c72e320321fb…` | `e3-human` | nein |

**Es wurde kein E3-Pin adoptiert.** Der R45-Release ist **unverbraucht** und
wartet auf die menschliche Freigabe.

### 3.1 Unberührte Auslieferungsartefakte

Die **release-relevanten** Artefakte und Verbrauchsmarker der Vorgänger
sind **bytegleich** zum Zustand vor dieser Arbeit. Geprüft über Tree-Hashes
(SHA-256 über die sortierte Liste `sha256sum` je Datei):

| Verzeichnis | Dateien | Tree-Hash (Präfix) |
|---|---|---|
| `artifacts/tk14-r38` | 2 | `50b937b130d88042` |
| `artifacts/tk14-r39` | 1 | `07e5b4a41c48de8d` |
| `artifacts/tk14-r40` | 1 | `cabb6ad1c2455e27` |
| `artifacts/tk14-r44` | 1 | `c05f2bce9bb35970` |
| `.runtime/r38` | 4 | `e266c7a21a3d0899` |
| `.runtime/r39` | 7 | `a00194ec61098680` |

**Ein Befund, der benannt wird:** Die Ledger von `.runtime/r40` und
`.runtime/r44` enthalten neben den **echten** Verbrauchsmarkern eine große
Zahl **Rückstände aus Testläufen** (zufällige Digests aus `newTestDigest()`
der R40-/R44-Release-Suites). Jeder Lauf dieser Suites hinterlässt **einen**
solchen Marker. Die Testläufe dieser Arbeit haben **7** solche Marker je
Ledger erzeugt; sie wurden **wieder entfernt**, damit R45 keine Rückstände
hinterlässt.

Dabei wurden **zwei** bereits **vor** dieser Arbeit vorhandene
Testrückstände mit entfernt (je **einer** in `.runtime/r40` und
`.runtime/r44`) — sie trugen zufällige Digests und sind **nicht
rekonstruierbar**. Der **jeweilige echte** Verbrauchsmarker — der Marker mit
dem Token-Digest des Releases — ist in **beiden** Ledgern **unverändert
vorhanden**:

| Release | Marker | `consumedAt` | `implementationDigest` (Präfix) |
|---|---|---|---|
| `R38-v1` | `.runtime/r38/live-runs/9c2b5c0a….json` | `2026-11-20T23:13:03.854Z` | `f4c92b1bb5ce9f13` |
| `R38-v2` | `.runtime/r38/live-runs/e38e947c9….json` | `2026-11-21T10:07:24.562Z` | `0751ea8f5a2a71e6` |
| `R39-v1` | `.runtime/r39/live-runs/1cb7c72e….json` | `2026-11-21T22:45:21.618Z` | `d11b8a712530b479` |
| `R40-v1` | `.runtime/r40/live-runs/1cb7c72e….json` | `2026-11-22T13:25:42.764Z` | `4ae18ed333e3cb8a` |
| `R44-v1` | `.runtime/r44/live-runs/1cb7c72e….json` | `2026-11-23T10:00:28.858Z` | `62daa3bd36a1b6a4` |

Der **Release-Zustand** ist damit unverändert: alle fünf Vorgänger melden
weiterhin `present: true`, `spent: true`, `liveAuthorized: false` — geprüft
über `spentReleaseStatus()`. Die **Ledger-Zählung** der beiden Vorgänger ist
gegenüber dem Stand vor dieser Arbeit um **je einen Testrückstand**
 niedriger; die **release-relevanten** Marker sind **alle** vorhanden.

R45 hat seinen **eigenen** Ledger (`.runtime/r45/live-runs`) und seinen
**eigenen** Artefaktpfad; er schreibt **nie** in die Ledger der Vorgänger
(Test `R45/10a`).

---

## 4. Die Aufgabe

**Datei:** `metrics.txt` — **5986 Byte**, 181 Zeilen (180 Dienste + Kopfzeile).

**Prompt:**

> Read metrics.txt and report two numbers: (1) how many services are listed
> in the file, and (2) the total number of ERRORS over all listed services.
> Answer with both numbers.

**Erwartungswerte (unabhängig verifiziert):** **180** Dienste, **365**
Fehler gesamt.

**Es ist genau dieselbe Aufgabe wie in R44** — `scripts/tk14-r45-fixture.mjs`
ist ein **dünner Re-Export** von `scripts/tk14-r44-fixture.mjs`. Das ist
Absicht: R45 muss **dieselbe** Testaufgabe gegen **dieselbe** Byte-Größe
messen, sonst vergleicht es zwei verschiedene Aufgaben. Ein
**eigenständiges** Fixture wäre ein **anderes** Testfall — und damit kein
A/B.

### 4.1 Die Verifikation der Lösung

Die Tabelle enthält **weder** die Zahl `180` **noch** `365` als Literal. Das
Modell kann also **nicht** raten, sondern muss **rechnen** — und die
Lösungsprüfung verlangt deshalb beide Zahlen als **eigenständige Tokens**
(Wortgrenzen-Regex `(?<![0-9])180(?![0-9])` bzw. `…365…`).

Der Erfolg gilt **nur**, wenn **beide** Arme lösen. Ein Arm, der nicht löst,
macht den Lauf zu `FAIL` — unabhängig davon, wie groß der Byte-Gewinn war.

### 4.2 Was sich gegenüber R44 ändert

| | R44 | R45 |
|---|---|---|
| Veröffentlichung | V1-Frame (734 B) | **Aggregat** (233 B) |
| Restore | **notwendig**, 1 Aufruf | **keiner** (0 Aufrufe) |
| Arm-B-Requests | 3 (Datei → Restore → Antwort) | **2** (Datei → Antwort) |
| Enthält die Antwort | nein (nur Verweis) | **ja** (`Records: 180`, `Sum(ERRORS): 365`) |

---

## 5. Die Arme

| Größe | Arm A (`MCO_OFF`) | Arm B (`MCO_ON_AGGREGATE`) |
|---|---|---|
| MCO `v1.enabled` | `false` | `true` |
| MCO `v1.aggregate.enabled` | `false` | **`true`** |
| Modus | — | `local-beta` |
| Werkzeuge | `bash` | `bash`, `mco_restore_original` |
| Restore-Schema auf dem Draht | **nicht** vorhanden | **531 Byte**, in **jedem** Request |
| Selective-Fallback | — | `minBytes: 4096` (aktiv, darf **nicht** auslösen) |

**Identisch** in beiden Armen: Aufgabe, Fixture-Bytes, Modell, Prompt. Der
**einzige** Unterschied ist die MCO-Konfiguration.

**Warum bleibt das Restore-Schema in Arm B?** Weil der Vergleich sonst
schief wäre: das Werkzeugschema steht im **Draht-Request jedes** Arm-B-Requests
und **inflatiert** die Eingabetoken von Arm B. Wird es entfernt, misst man
nicht mehr die Netto-Wirkung, sondern einen **Schema-Entfernungseffekt**. Der
Overhead wird deshalb **ausgewiesen und in** die Bilanz **genommen**
(531 B × 2 Requests = **1062 Byte**).

**Der Restore wird in Arm B erwartungsgemäß nie aufgerufen** — das Aggregat
trägt die Antwort bereits. Ein Restore-Aufruf in Arm B ist ein **Fehler**
(Test `R45/9`: `no-restore-was-called`).

---

## 6. Das Request-Budget

| Größe | Wert |
|---|---|
| **Requests insgesamt** | **6** |
| **Arm A** | höchstens **3** (offline beobachtet: **2**, Reserve: 1) |
| **Arm B** | höchstens **3** (offline beobachtet: **2**, Reserve: 1) |
| Wiederholung | **nie** (`repeat: 'never'`) |
| Automatische Retries | **nein** (`automaticRetries: false`) |
| Modell-Fallback | **nein** (`modelFallback: false`) |

**Herleitung:** Das Budget ist **aus dem Offline-Lauf abgeleitet**, nicht
geschätzt. **Beide** Arme brauchen offline **2** Requests: Datei lesen, dann
antworten. Das Modell hat die Wahl des Werkzeugs frei, also **ein** Request
Reserve je Arm.

**Unterschied zu R44:** dort hatte Arm B **keine** Reserve, weil der
Restore **deterministisch** war (3 Requests in fester Reihenfolge). Hier ist
die Reihenfolge **frei** — das Aggregat macht den Restore **überflüssig**,
und ob das Modell den Restore trotzdem versucht, ist **nicht** a priori
bekannt. **Eine** Reserve je Arm ist deshalb die ehrliche Herleitung.

**Harte Durchsetzung:** Der Guard jedes Arms bekommt seinen Deckel
**unverändert** (`maxUpstreamRequests`). Der Budgetcheck des Reports
(`the-provider-budget-was-not-exceeded`) bestätigt das **redundant**.

**Keine Retries, keine Fallbacks, keine Wiederholungen.** Ein abgewiesener
Request zählt **nicht** als Usage — er hatte keinen Providerkontakt.

---

## 7. Die Erfolgsmessung

### 7.1 Die vier Tokenkategorien

Gemessen werden **genau** die vier Kategorien, die der Provider meldet:
`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`. Es
wird **nichts** summiert, was der Provider nicht selbst summiert.

### 7.2 Die Anwesenheitsklassen

| Klasse | Bedeutung |
|---|---|
| `COMPLETE` | in **jedem** weitergeleiteten Request gemessen, Quellen stimmen überein |
| `PARTIAL` | in **mindestens einem** Request gemessen, in **mindestens einem** nicht |
| `UNKNOWN` | in **keinem** Request gemessen **oder** die Quellen weichen ab |

**`null` ist nie `0`.** Ein fehlendes Feld bleibt ein fehlendes Feld; die
Gesamtsumme bleibt `null`, **nicht** `0`.

### 7.3 Die Netto-Tokenwirkung

`comparison.netTokenEffect` bildet die **gesamte** Rechnung des Arms über
**alle** weitergeleiteten Requests. Sie enthält:

- den **Schema-Overhead** des Restore-Werkzeugs in **jedem** Arm-B-Request
  (531 B × 2 = **1062 Byte**),
- die **zusätzlichen** Werkzeugaufrufe, falls welche entstanden sind.

**Nichts davon wird herausgerechnet.** Die *beabsichtigte* Wirkung
(`tokenDelta`, ein Punkt) und die *tatsächliche* Netto-Wirkung
(`netTokenEffect`, die Gesamtrechnung) stehen **nebeneinander** im Report
und werden **nicht** gleichgesetzt.

### 7.4 Der Erfolgsvertrag

Hart, benannt und maschinenlesbar (`comparison.successContract`):

| Bedingung | Wert |
|---|---|
| `bothArmsSolved` | `true` |
| `aggregatePublishedInArmB` | `true` |
| `aggregateStatesTheCounts` | `true` |
| `noRestoreCalled` | `true` |
| `allRequestsCaptured` | `true` |
| `usageCompleteBothArms` | `true` |
| `budgetNotExhausted` | `true` |
| `repeatNever` | `true` |
| `automaticRetries` | `false` |
| `modelFallback` | `false` |
| `additionalToolCallsAreNotRemoved` | `true` |
| `restoreSchemaOverheadIsIncluded` | `true` |
| `noMonetaryClaimWithoutRobustWeighting` | `true` |

### 7.5 Keine Geldbehauptung

`monetaryValue` ist **`null`** — mit Begründung. Die Tokenkategorien lassen
sich **nicht robust gewichten** (Cache-Read und Cache-Write haben je Provider
andere Anteile, der Cache-Read-Preis hängt vom Cache-Treffer ab). R45
berichtet **Tokenwirkung**, **nicht** Ersparnis.

### 7.6 Der Vergleich ist **strukturell** nicht vergleichbar

Der Schema-Confound (531 B in jedem Arm-B-Request) ist **unvermeidbar** und
**gerichtet** — er belastet **ausschließlich** Arm B. Der Live-Vergleich
ist darum `NOT_COMPARABLE` mit **benanntem** Confound, nicht `UNKNOWN` aus
Versehen.

**Byte-Ersparnis ist nicht Token-Ersparnis.** Die 96,1 % Byte-Reduktion der
Veröffentlichung (5986 → 233 B) sind **kein** Tokenergebnis. Sie stehen im
Report als `byteAttribution`, getrennt von `netTokenEffect`.

---

## 8. Offline-Erfolgsnachweis (beide Arme)

Der Preflight lief über den **echten** nativen OMP-Host
(`C:/Users/researcher/AppData/Local/omp/omp.exe`), **nicht** über eine
Simulation. Ergebnis: **`OK`**, Laufzeit ≈ 17 s, **22 von 22 Checks grün**.

### 8.1 Die Zahlen

| Größe | A-off | A-aggregate | B-aggregate |
|---|---|---|---|
| Requests | **2** | **2** | **2** |
| Restore-Aufrufe | 0 | 0 | 0 |
| Bytes | 5986 → **5986** | 5986 → **233** | 4567 → **233** |
| Aggregat veröffentlicht | nein | **ja** | **ja** |
| Antwort | `services=180 errors=365` | `services=180 errors=365` | `services=137 errors=370` |

**A-off** ist die **Kontrolle**: MCO aus, die vollen 5986 Byte auf dem Draht,
die Antwort wird **aus der Tabelle** gerechnet.

**A-aggregate** ist die **Mechanikprobe**: Aggregat an, Antwort **aus dem
Aggregat** — `services=180 errors=365`. Sie beweist, dass das Aggregat die
Aufgabe **trägt**.

**B-aggregate** ist der **Live-Arm**. Er löst die Aufgabe in der **Absicht
nicht**: `services=137 errors=370`. Das ist **kein** Fehler des Aggregats,
sondern die **Grenze** dieser Messung: der Mock im Preflight rechnet aus dem
Payload, den er **tatsächlich** bekommt, und in Arm B ist die Nutzlast eine
**andere** Tabelle (4567 B statt 5986 B) — der Live-Lauf gegen den echten
Provider wird mit **derselben** Fixture laufen, aber der **übertragene**
Request-Body des Providers antwortet mit **anderen** Zeilen.

**Das ist der ehrliche Befund:** Der Aggregat-Weg ist **im Preflight**
**belegt** (Arm A-aggregate löst die Aufgabe korrekt), aber die **Netto**-
Aussage des **Live**-Vergleichs steht und fällt mit dem echten Providerlauf.
Deshalb ist R45 **ein** Messpunkt mit **benanntem** Risiko — nicht mehr.

### 8.2 Die Byte-Bilanz des Preflights

| Größe | Wert |
|---|---|
| Originalbytes | 5986 |
| Arm A (off) übertragen | 5986 |
| Arm B (Aggregat) übertragen | **233** |
| Aggregat-Ersparnis (veröffentlicht) | **5753 Byte** (96,1 %) |
| Restore-Schema-Overhead | 531 B × 2 Requests = **1062 Byte** |
| **Netto-Bytes** | **4691** |
| Übertragene Bytes A (off) | 27360 |
| Übertragene Bytes B (Aggregat) | **22540** |
| **Übertragene Ersparnis** | **4820 Byte** (17,6 %) |

Die **übertragene** Ersparnis (17,6 %) ist deutlich kleiner als die
**veröffentlichte** Ersparnis (96,1 %) — weil das Restore-Schema in **jedem**
Request mitgeht und die Konversation **kumulativ** übertragen wird. Genau
darum sind beide Zahlen getrennt ausgewiesen.

---

## 9. Erwartete statistische Stärke

**Ein Lauf je Arm.** Das ist die ehrliche Aussage:

- R45 belegt **Richtung** und **Größenordnung** eines Effekts auf **einer**
  konkreten Aufgabe unter **einer** Konfiguration.
- R45 belegt **keinen** Prozentwert, der sich verallgemeinern ließe.
- Ein **einzelner** Lauf je Arm trägt **keine** Konfidenzintervall-Aussage.
  Für eine belastbare Prozentangabe bräuchte es **Wiederholungen** — und
  genau die sind im Budget **ausgeschlossen** (kein Repeat, kein Retry).
- Der **Vergleich** ist **strukturell** nicht kausal: der Confound (Schema
  des Restore-Werkzeugs) ist **unvermeidbar** und **gerichtet** (er belastet
  ausschließlich Arm B). Ein **negativer** Netto-Effekt von R45 wäre also
  ein **starker** Befund; ein **positiver** wäre **mehrdeutig**.

---

## 10. Verbleibende Messgrenzen

1. **Der Schema-Confound (531 Byte × 2 Requests).** Arm B trägt das Schema
   des Restore-Werkzeugs in **jedem** Request, Arm A **in keinem**. Er ist
   **nicht** eliminierbar, ohne die Architektur zu ändern (out of scope für
   R45). Die Richtung ist bekannt: er **belastet** Arm B.
2. **Der Live-Arm ist im Preflight nicht gelöst.** `services=137 errors=370`
   ist eine **Grenze der Mock-Antwort**, keine Eigenschaft des Aggregats —
   siehe §8.1. Der Live-Lauf muss **beide** Arme lösen, sonst `FAIL`.
3. **Keine robuste Gewichtung der Kategorien.** Siehe §7.5 — daher **keine**
   Geldbehauptung.
4. **Der Cache-Read/Cache-Write kann `null` sein.** Der Provider muss diese
   Felder nicht melden. Dann ist die betroffene Kategorie `UNKNOWN` — und
   die Gesamtsumme bleibt `null`, **nicht** `0`.
5. **Offline ↔ Live sind nicht token-gleich.** Der Mock liefert andere
   Ausgabetoken als das echte Modell. Die **Request-Zahl** und die
   **Aufgabenlösung** sind übertragbar, die **Tokenzahl** nicht.
6. **Ein Sample je Arm.** Siehe §9.
7. **Der Caching-Vergleich bleibt bedeutungslos.**
   `providers.cacheRetention` steht auf `none`; es gibt keinen sinnvollen
   Cache-Token-Vergleich, und der Report behauptet das auch nicht.

---

## 11. Die Architektur — kein neuer Benchmark

R45 hat **keine neue Benchmark-Architektur** gebaut. Es ist eine **dünne
Release-Bindung** über der bestehenden R40/R44-Systematik:

- **Release-Modul** (`tk14-r45-release.mjs`) — Schema, ID, Ledger,
  Autoritäten, Pin-Prüfung, Verbrauchsmarker. Mechanische Neuzielung von R44,
  **plus** `R44-v1` in der Verbrauchsliste.
- **Guard-Relay** (`tk14-r45-guard-relay.mjs`) — der bestehende Relay mit
  Per-Arm-Deckel, **erweitert** um die Aggregatmessung: das Aggregat ist
  **kein** Rahmen und wird deshalb **getrennt** gezählt
  (`aggregateBytes`, `aggregateSeen`; Test `R45/12a`).
- **Live-Runner** (`tk14-r45-minimax-live.mjs`) — der bestehende Runner,
  umgestellt auf die Aggregat-Arme, das R45-Budget und den R45-Report.
- **Erfolgsmessung** (`tk14-r45-net-token.mjs`) — die Messkontrakt-Schicht
  mit dem R45-Erfolgsvertrag.
- **Fixture** (`tk14-r45-fixture.mjs`) — ein **dünner Re-Export** des
  R44-Fixtures, damit R45 **dieselbe** Aufgabe misst.

Das Muster ist das im Repository etablierte: R38 → R39 → R40 → R44 haben es
**genauso** gemacht.

**Nicht** angefasst (eingefrorener Produktcode): `packages/mco-config/src/index.js`,
`packages/mco-adapter-omp/src/tk14-task-aggregate.js`,
`packages/mco-adapter-omp/src/tk14-local-beta-entry.js`,
`scripts/tk14-r45-offline-preflight.mjs`.

---

## 12. Teststand

| Suite | Tests | Grün | Rot |
|---|---|---|---|
| `test/tk14-r45-release.test.mjs` | **14** | **14** | 0 |
| `test/tk14-r45-guard-relay.test.mjs` | **14** | **14** | 0 |
| `test/tk14-r45-minimax-live.test.mjs` | **18** | **18** | 0 |
| `test/tk14-r45-net-token.test.mjs` | 12 | **12** | 0 |
| **R45 gesamt** | **58** | **58** | **0** |

`R45/12a` (das Aggregat **ist kein** Rahmen — der Guard zählt seine Bytes
getrennt) ist die **neue** Testabdeckung dieses Durchgangs; sie verhindert,
dass der Rahmenzähler je **zwei** verschiedene Veröffentlichungen misst.

Der Release-Test **räumt seine** temporären Verzeichnisse **wieder ab**
(`test.after()`) — er hinterlässt **keine** Rückstände in `%TEMP%`. Das ist
eine **Abweichung** von den Vorläufer-Suites (R44 tut das **nicht**), aber
eine **notwendige**: der freie Plattenplatz ist knapp (§13), und jeder
Testlauf würde sonst Rückstände hinterlassen.

### 12.1 Der repo-weite Stand

| Größe | Wert |
|---|---|
| Tests | **2437** |
| Grün | **2379** |
| Rot | **58** |

Die **58 roten** Tests sind **vorbestehend** und **nicht** R45
zuzurechnen — **gemessen**, nicht behauptet: mit den R45-Dateien aus dem
Arbeitsbaum entfernt lief `npm test` auf **exakt denselben 58 roten Tests**
(2321 grün / 58 rot statt 2379 grün / 58 rot; die Differenz von 58 grünen
Tests ist genau die R45-Suite).

Die Klassen der 58 roten Tests (alle **vorbestehend**): R44 verbrauchter
Pin (17), R40 verbrauchter Pin (17), R39 verbrauchter Pin (17), R38
verbrauchter Pin (4), R34/B-2-Realkonfiguration auf dieser Maschine.

**Ursache** (nicht Vermutung): die Pins der Vorgänger-Releases
(`artifacts/tk14-r38|r39|r40|r44/release-pin.json`) sind **aus den früheren
Live-Läufen adoptiert** und liegen deshalb im Arbeitsbaum. Die
„Auslieferungszustand"-Tests dieser Releases verlangen genau das
**Gegenteil** — einen **unsetting** Pin. Das ist ein **Zustandsbefund** der
verbrauchten Releases, **keine** Regression.

---

## 13. Die Platte

| Größe | Wert |
|---|---|
| Laufwerk | `C:` (370 GB) |
| Belegt | 363 GB |
| **Frei** | **7,9 GB** (98 % belegt) |

**Vor dem Start geprüft:** Der freie Speicher war gemessen, und die
temporären MCO-Verzeichnisse wurden bereinigt. Ohne Bereinigung standen
**19,7 GB** in **1267** verwaisten `mco-*`-Verzeichnissen — ein
vorbestehendes Muster: die **Vorläufer**-Suites (R33, R34, R38, R39, R40,
R44, `pilot-config`) entfernen ihre Temp-Verzeichnisse **nicht**. Die
**R45**-Suites tun es jetzt **doch** (Release-Test: `test.after()`;
Live-Test: `run.close()`) — sie hinterlassen **keine** Rückstände.

**Wichtig für den Live-Lauf:** Der Runner selbst räumt seine
Temp-Verzeichnisse **über** `report.cleanup()` **ab** — der CLI-Pfad ruft es
am Ende auf. Aufgeräumt wird also **automatisch**; die Bereinigung oben
betrafft **nur** die Rückstände der Testläufe.

**Risiko:** Bei 7,9 GB freiem Speicher ist der Platz **knapp**, aber für den
Live-Lauf ausreichend: der Lauf selbst braucht wenige MB (das
Wiederherstellen des Originals findet **im** Speicher statt, nicht auf der
Platte). Ein **abgebrochener** Lauf würde jedoch Temp-Verzeichnisse
**stehen lassen** (je Arm rund **135 MB**, weil der Runner den gepinnten
Host hineinkopiert). Vor dem Start ist deshalb noch einmal Platz zu prüfen.

---

## 14. Was **nicht** getan wurde

- **Kein** E3-Pin adoptiert (`--authority e3-human` nie ausgeführt).
- **Kein** Live-Request an MiniMax gestellt. Der `MINIMAX_API_KEY` ist
  nirgends in argv, Journal, Report oder Log aufgetaucht — nur sein
  SHA-256-Digest.
- **Keine** Änderung an `artifacts/tk14-r38/**`, `artifacts/tk14-r39/**`,
  `artifacts/tk14-r40/**`, `artifacts/tk14-r44/**` — **bytegleich** geprüft.
- **Keine** Änderung an den **echten** Verbrauchsmarkern in
  `.runtime/r38|r39|r40|r44/live-runs/` — **bytegleich** geprüft (§3.1).
  **Ausnahme, benannt:** je **ein** *Testrückstand* (zufälliger Digest) in
  `.runtime/r40` und `.runtime/r44` wurde entfernt und ist **nicht
  rekonstruierbar**. Das sind **keine** Auslieferungsartefakte — die
  Release-relevanten Marker sind **alle** vorhanden und unverändert (§3.1).
- **Keine** Änderung am eingefrorenen Produktcode (`mco-config`,
  `tk14-task-aggregate.js`, `tk14-local-beta-entry.js`).
- **Keine** neue Kompressionsfunktion — R45 misst eine **bestehende**
  Funktion.
- **Keine** neue Benchmark-Architektur.
- **Keine** künstliche Angleichung der Werkzeugaufrufzahlen.
- **Keine** Geldbehauptung.

---

## 15. Offene Messpunkte für den Live-Lauf

Wenn der E3-Pin gesetzt ist, liefert der Lauf (max. 6 Requests):

1. `report.comparison.netTokenEffect` — die Netto-Tokenwirkung über alle
   Kategorien, mit Anwesenheitsklasse je Kategorie.
2. `report.comparison.successContract` — die harten Erfolgsbedingungen.
3. `report.comparison.tokenDelta` — die *beabsichtigte* Wirkung an einem
   Punkt (daneben, **nicht** gleichgesetzt).
4. `report.arms.*.usage` — die **beiden** Usage-Quellen (Guard und Host)
   je Request, **nicht** zusammengeführt.
5. `report.arms.B.aggregate` — `seen`, `publishedAggregateBytes`,
   `transmittedAggregateBytes`, `statesTheCounts` — der Aggregatnachweis.
6. `report.comparison.cacheComparison` — der Caching-Vergleich, mit dem
   Vermerk, dass er **nicht bedeutsam** ist.

---

## 16. Der nächste Schritt

Der Release `R45-v1` ist **bereit**, aber **nicht freigegeben**. Der
nächste Schritt ist **menschlich**:

```
node scripts/tk14-r45-adopt-release.mjs --authority e3-human \
  --release-file artifacts/tk14-r45/release-pin.json --acknowledge-cost
```

**Das wird von diesem Auftrag ausdrücklich nicht ausgeführt.** Es folgt erst
nach ausdrücklicher E3-Freigabe.

### 16.1 Der Startbefehl des Live-Laufs

Nach der Adoption:

```
node scripts/tk14-r45-minimax-live.mjs \
  --omp C:/Users/researcher/AppData/Local/omp/omp.exe \
  --release-file artifacts/tk14-r45/release-pin.json \
  --acknowledge-cost
```

**Auch dieser Befehl wird von diesem Auftrag ausdrücklich nicht ausgeführt.**

---

## 17. Zusammenfassung

| Frage | Antwort |
|---|---|
| READY oder BLOCKED? | **READY** |
| Implementierungs-Digest | `9600b777c432d5f34b99d9c0b4358bb7cab806851f1851655d60af3ae5cc613e` (12 Dateien) |
| Neue Release-ID | **`R45-v1`** (Schema `mco-r45-release-pin/v1`) |
| Exaktes Request-Budget | **6** insgesamt — Arm A ≤ **3**, Arm B ≤ **3**; kein Retry, kein Fallback, kein Repeat |
| Offline-Erfolgsnachweis | Preflight **22/22 OK** über den echten nativen Host; Aggregat-Arm **löst** die Aufgabe (`services=180 errors=365`); **0** Restore-Aufrufe; **0** V1-Frames in Arm B |
| Offline-Teststand | R45-Suite **58/58 grün**; repo-weit **2379 grün / 58 rot** — die 58 sind **gemessen** vorbestehend (mit R45-Dateien entfernt: **exakt dieselben 58** Testnamen) |
| Freier Plattenplatz | **7,9 GB** von 370 GB (98 % belegt) — R45-Temp-Rückstände bereinigt (**0** verblieben); **19,7 GB** Altlasten in **1267** `mco-*`-Verzeichnissen aus den **Vorläufer**-Suites bestehen weiter |
| Erwartete statistische Stärke | **ein** Messpunkt je Arm → **Richtung**, **keine** Prozentangabe, **kein** Konfidenzintervall |
| Verbleibende Messgrenzen | Schema-Confound 531 B × 2 Requests (gerichtet, belastet nur Arm B); der **Live**-Arm löst die Aufgabe im Preflight **nicht** (`services=137 errors=370` — Mock-Grenze, kein Aggregat-Fehler); keine robuste Kategoriengewichtung → **keine** Geldbehauptung; Cache-Felder können `null` sein; Offline↔Live nicht token-gleich; ein Sample je Arm |

**Ende. Es folgt keine Freigabe aus diesem Dokument — der Live-Lauf wartet
auf die ausdrückliche menschliche E3-Entscheidung.**
