# TK-14/R44 — Vorbereitung des Live-Benchmarks für die Netto-Tokenwirkung

**Status: READY** (freigabefähig — **kein** Live-Lauf, **keine** E3-Pin-Adoption)

**Zweck:** R44 ist die **erste** Live-Messung der *Netto-Tokenwirkung* der MCO
Selective Compression auf einer **vollständig gelösten** Aufgabe. R43 hat den
Compressions-Nutzen **offline** nachgewiesen; R40 hat einen Live-Lauf
**ohne** Vergleichbarkeit geführt (`comparable: false`). R44 schließt die
Lücke: dieselbe Aufgabe, **beide** Arme, und eine Messung, die den
Restore-Turn, den Schema-Overhead und die **zusätzlichen** Werkzeugaufrufe
**in** der Bilanz lässt.

---

## 1. Ergebnis in einem Satz

R44 ist **einsatzbereit**: die Aufgabe ist offline über den **echten** nativen
OMP-Host in **beiden** Armen gelöst worden, das Request-Budget ist aus
diesem Lauf **abgeleitet** und **hart** gedeckelt, die Erfolgsmessung ist
implementiert und getestet — aber **kein** E3-Pin wurde gesetzt und **kein**
Live-Request wurde gestellt.

---

## 2. Der Implementierungs-Digest

| Größe | Wert |
|---|---|
| **Implementierungs-Digest** | `62daa3bd36a1b6a47b96367f0cc487f95125b996b8999ded43c4dd8d425fcccf` |
| Dateien im Digest | **12** (`R44_CODE`) |
| Berechnung | SHA-256 über `Pfad + '\0' + Bytes + '\0'` je Datei, in der registrierten Reihenfolge |

Die gepinnten Dateien:

```
scripts/tk14-r44-adopt-release.mjs
scripts/tk14-r44-fixture.mjs
scripts/tk14-r44-guard-relay.mjs
scripts/tk14-r44-minimax-live.mjs
scripts/tk14-r44-net-token.mjs
scripts/tk14-r44-offline-preflight.mjs
scripts/tk14-r44-release.mjs
fixtures/tk14-r44-live-extension.ts
test/tk14-r44-release.test.mjs
test/tk14-r44-guard-relay.test.mjs
test/tk14-r44-minimax-live.test.mjs
test/tk14-r44-net-token.test.mjs
```

Der Digest ist **stabil** (Test `R44/15` prüft das) und deckt **genau** die
R44-Dateien. Er bindet den Release an **diese** Implementierung.

---

## 3. Der neue Release

| Größe | Wert |
|---|---|
| **Release-ID** | `R44-v1` |
| Schema | `mco-r44-release-pin/v1` |
| Artefakt | `artifacts/tk14-r44/release-pin.json` |
| Artefakt vorhanden | **nein** (`artefactPresent: false`) |
| Pin gesetzt | **nein** (`pinPresent: false`) |
| Autorität | `unset` |
| Live autorisiert | **nein** (`liveAuthorized: false`) |
| Offline autorisiert | **nein** |

Verbrauchte Vorgänger (alle **vorhanden** und **verbraucht** — ein Befund,
nie eine Freigabe):

| Release | Token-Digest (gekürzt) | Autorität | Live autorisiert |
|---|---|---|---|
| `R38-v1` | `9c2b5c0aa11014a2…` | `e3-human` | nein |
| `R38-v2` | `e38e947c934bfaac…` | `e3-human` | nein |
| `R39-v1` | `1cb7c72e320321fb…` | `e3-human` | nein |
| `R40-v1` | `1cb7c72e320321fb…` | `e3-human` | nein |

**Es wurde kein E3-Pin adoptiert.** Der R44-Release ist **unverbraucht** und
wartet auf die menschliche Freigabe.

### 3.1 Unberührte Auslieferungsartefakte

R39/R40/R38-Pins und **alle** Verbrauchsmarker sind bytegleich zum
eingecheckten Zustand — geprüft über `git status --porcelain artifacts/
.runtime/` (**leer**). R44 hat seine **eigenen** Ledger
(`.runtime/r44/live-runs`) und seine **eigenen** Artefaktpfad; es schreibt
**nie** in die Ledger der Vorgänger (Test `R44/14`).

---

## 4. Die Aufgabe

**Datei:** `metrics.txt` — **5986 Byte**, 181 Zeilen (180 Dienste + Kopfzeile).

**Prompt:**

> Read metrics.txt and report two numbers: (1) how many services are listed
> in the file, and (2) the total number of ERRORS over all listed services.
> Answer with both numbers.

**Erwartungswerte (unabhängig verifiziert):** **180** Dienste, **365**
Fehler gesamt.

### 4.1 Warum der Restore **notwendig** ist

Die veröffentlichte Frame umfasst **14 der 181 Zeilen** (734 Byte). Sie
enthält **weder** die Zahl 180 **noch** 365 als Literal — die Aufgabe
zwingt das Modell also zu einem Restore. Der Restore ist damit **keine
Künstlichkeit**, sondern eine **Vorbedingung** der Lösung, und er zählt
deshalb **in** der Netto-Bilanz.

### 4.2 Kein erzwungener Ausgleich der Werkzeugaufrufe

Die Werkzeugaufrufzahlen der Arme sind **nicht** angeglichen worden. Arm A
braucht **einen** Aufruf, Arm B **drei** (Frame, Restore, Antwort). Der
Restore-Aufruf ist **notwendig** und gehört **in** die Bilanz. Eine
künstliche Angleichung hätte die Messung **verfälscht** — genau das war
nicht gewollt.

---

## 5. Das Request-Budget

| Größe | Wert |
|---|---|
| **Requests insgesamt** | **6** |
| **Arm A** | höchstens **3** (offline beobachtet: **2**, Reserve: 1) |
| **Arm B** | höchstens **3** (offline beobachtet: **3**, Reserve: **0**) |
| Wiederholung | **nie** (`repeat: 'never'`) |
| Automatische Retries | **nein** (`automaticRetries: false`) |
| Modell-Fallback | **nein** (`modelFallback: false`) |

**Herleitung:** Das Budget ist **aus dem Offline-Lauf abgeleitet**, nicht
geschätzt. Arm A brauchte offline 2 Requests (Datei lesen, antworten) — das
Modell hat die Wahl des Werkzeugs frei, also **ein** Request Reserve. Arm B
brauchte offline **exakt 3** Requests in **deterministischer** Reihenfolge
(Frame → Restore → Antwort) — das ist **kein** Zufall, sondern die Struktur
der Aufgabe, also **keine** Reserve.

**Harte Durchsetzung:** Der Guard jedes Arms bekommt seinen Deckel
**unverändert** (`maxUpstreamRequests`). Der Budgetcheck des Reports
(`the-provider-budget-was-not-exceeded`) bestätigt das **redundant**, und
der Test `R44/2` prüft beide Wege.

**Keine Retries, keine Fallbacks, keine Wiederholungen.** Ein abgewiesener
Request zählt **nicht** als Usage — er hatte keinen Providerkontakt
(Test `R44/3`).

---

## 6. Die Erfolgsmessung

### 6.1 Die vier Tokenkategorien

Gemessen werden **genau** die vier Kategorien, die der Provider meldet:
`inputTokens`, `outputTokens`, `cacheReadTokens`, `cacheWriteTokens`. Es
wird **nichts** summiert, was der Provider nicht selbst summiert.

### 6.2 Die Anwesenheitsklassen

| Klasse | Bedeutung |
|---|---|
| `COMPLETE` | in **jedem** weitergeleiteten Request gemessen, Quellen stimmen überein |
| `PARTIAL` | in **mindestens einem** Request gemessen, in **mindestens einem** nicht |
| `UNKNOWN` | in **keinem** Request gemessen **oder** die Quellen weichen ab |

**`null` ist nie `0`.** Eine fehlende Angabe bleibt eine fehlende Angabe
(Test `R44/NT/3`). Eine Kategorie, in der **kein** Request einen Wert
lieferte, ist `UNKNOWN` — **nicht** `PARTIAL` und **nicht** `0`.

### 6.3 Die Netto-Tokenwirkung

`comparison.netTokenEffect` bildet die **gesamte** Rechnung des Arms über
**alle** weitergeleiteten Requests. Sie enthält:

- den **Restore-Turn** (die vollständigen 5986 Byte gehen zurück),
- den **Schema-Overhead** des Restore-Werkzeugs in **jedem** Arm-B-Request,
- die **zusätzlichen** Werkzeugaufrufe.

**Nichts davon wird herausgerechnet.** Das ist der Kern der Messung: die
*beabsichtigte* Wirkung (`tokenDelta`, ein Punkt) und die *tatsächliche*
Netto-Wirkung (`netTokenEffect`, die Gesamtrechnung) stehen **nebeneinander**
im Report und werden **nicht** gleichgesetzt.

### 6.4 Der Erfolgsvertrag

Hart, benannt und maschinenlesbar (`comparison.successContract`):

| Bedingung | Wert |
|---|---|
| `bothArmsSolved` | `true` |
| `allRequestsCaptured` | `true` |
| `usageCompleteBothArms` | `true` |
| `restoreDeliveredCompleteOriginal` | `true` |
| `budgetNotExhausted` | `true` |
| `repeatNever` | `true` |
| `automaticRetries` | `false` |
| `modelFallback` | `false` |
| `additionalToolCallsAreNotRemoved` | `true` |
| `restoreSchemaOverheadIsIncluded` | `true` |
| `noMonetaryClaimWithoutRobustWeighting` | `true` |

### 6.5 Keine Geldbehauptung

`monetaryValue` ist **`null`** — mit Begründung. Der R40-Weg nutzt
`accessModel: 'subscription'`: Listenpreise wären nur ein **hypothetischer
Gegenwert**, **keine** Abrechnungsgröße. Die Tokenkategorien lassen sich
**nicht robust gewichten** (Cache-Read und Cache-Write haben je Provider
andere Anteile, der Cache-Read-Preis hängt vom Cache-Treffer ab). Deshalb
berichtet R44 **Tokenwirkung**, **nicht** Ersparnis.

---

## 7. Offline-Erfolgsnachweis (beide Arme)

Der Preflight lief über den **echten** nativen OMP-Host
(`C:/Users/researcher/AppData/Local/omp/omp.exe`), **nicht** über eine
Simulation. Ergebnis: **`ok: true`**, Exit 0, Laufzeit ≈ 17 s,
**deterministisch über wiederholte Läufe**.

| Check | Ergebnis |
|---|---|
| `arm-a-solved-the-task` | **ok** |
| `arm-b-solved-the-task` | **ok** |
| `arm-a-passed-its-checks` | **ok** (0 fehlgeschlagene Checks) |
| `arm-b-passed-its-checks` | **ok** (0 fehlgeschlagene Checks) |
| `the-restore-delivered-the-complete-original` | **ok** — 5986 von 5986 Byte, **byteidentisch** |

### 7.1 Die Zahlen

| Größe | Arm A (MCO aus) | Arm B (MCO an) |
|---|---|---|
| Requests | **2** | **3** |
| Werkzeugaufrufe | **1** | **3** |
| Restore-Aufrufe | **0** | **1** |
| Veröffentlichte Bytes | 5986 | **734** |
| Wiederhergestellte Bytes | — | **5986** (byteidentisch) |
| Antwort | `services=180 errors=365` | `services=180 errors=365` |
| Restore-Schema auf dem Draht | **nicht** vorhanden | **531 Byte**, in **3 von 3** Requests |

**Der Frame:** 5986 → 734 Byte. Die **dem Frame zuschreibbare Reduktion**
beträgt **5252 Byte** (die einmal veröffentlichte Frame — die *übertragene*
Frame ist eine Protokolleigenschaft und **nicht** die Reduktion).

**Die Aufgabentreue:** Beide Arme haben **nicht** geraten, sondern gerechnet
— die Datei enthält weder „180" noch „365" als Literal. Der Restore in Arm B
ist damit **notwendig** und nicht **behauptet**: das Mock-Modell **berechnet**
die Antwort aus der Nutzlast, die es **tatsächlich** erhalten hat, und
liefert `null`, wenn die Zeilenzahl nicht stimmt.

---

## 8. Erwartete statistische Stärke

**Ein Lauf je Arm.** Das ist die ehrliche Aussage:

- R44 belegt **Richtung** und **Größenordnung** eines Effekts auf **einer**
  konkreten Aufgabe unter **einer** Konfiguration.
- R44 belegt **keinen** Prozentwert, der sich verallgemeinern ließe.
- Ein **einzelner** Lauf je Arm trägt **keine** Konfidenzintervall-Aussage.
  Für eine belastbare Prozentangabe bräuchte es **Wiederholungen** — und
  genau die sind im Budget **ausgeschlossen** (kein Repeat, kein Retry).
- Der **Vergleich** ist **strukturell** nicht kausal: der Confound (Schema
  des Restore-Werkzeugs) ist **unvermeidbar** und **gerichtet** (er belastet
  ausschließlich Arm B). Ein **negativer** Netto-Effekt von R44 wäre also
  ein **starker** Befund; ein **positiver** wäre **mehrdeutig**.

Die statistische Stärke von R44 ist also: **ein** gerichteter,
**konfigurationsgebundener** Messpunkt mit **vollständiger** Erfolgsmessung
— nicht mehr.

---

## 9. Verbleibende Messgrenzen

1. **Der Schema-Confound (531 Byte × 3 Requests).** Arm B trägt das Schema
   des Restore-Werkzeugs in **jedem** Request, Arm A **in keinem**. Er ist
   **nicht** eliminierbar, ohne die Architektur zu ändern (out of scope für
   R44). Die Richtung ist bekannt: er **belastet** Arm B.
2. **Ungleiche Werkzeugaufrufzahlen (1 vs. 3).** Das ist **Absicht** — der
   Restore ist notwendig. Die Aufrufe sind **in** der Bilanz.
3. **Keine robuste Gewichtung der Kategorien.** Siehe §6.5 — daher **keine**
   Geldbehauptung.
4. **Der Cache-Read/Cache-Write kann `null` sein.** Der Provider muss diese
   Felder nicht melden. Dann ist die betroffene Kategorie `UNKNOWN` — und
   die Gesamtsumme bleibt `null`, **nicht** `0`.
5. **Offline ↔ Live sind nicht token-gleich.** Der Mock liefert andere
   Ausgabetoken als das echte Modell. Die **Request-Zahl** und die
   **Aufgabenlösung** sind übertragbar, die **Tokenzahl** nicht.
6. **Ein Sample je Arm.** Siehe §8.
7. **Der Caching-Vergleich bleibt bedeutungslos.** `providers.cacheRetention`
   steht auf `none`; es gibt keinen sinnvollen Cache-Token-Vergleich, und
   der Report behauptet das auch nicht.

---

## 10. Die Architektur — kein neuer Benchmark

R44 hat **keine neue Benchmark-Architektur** gebaut. Es ist eine **dünne
Release-Bindung** über der bestehenden R40-Systematik:

- **Release-Modul** (`tk14-r44-release.mjs`) — Schema, ID, Ledger,
  Autoritäten, Pin-Prüfung, Verbrauchsmarker. Mechanische Neuzielung von R40.
- **Guard-Relay** (`tk14-r44-guard-relay.mjs`) — der bestehende Relay mit
  Per-Arm-Deckel.
- **Live-Runner** (`tk14-r44-minimax-live.mjs`) — der bestehende Runner,
  umgestellt auf die R44-Fixture, das R44-Budget und den R44-Report.
- **Erfolgsmessung** (`tk14-r44-net-token.mjs`) — die **neue** Aufgabe
  aus der Anforderung: die Messung der Netto-Tokenwirkung mit
  Anwesenheitsklassen und Erfolgsvertrag. Das ist **kein** neues
  Benchmarkgerüst, sondern die Messkontrakt-Schicht, die die Anforderung
  ausdrücklich verlangt.

Das Muster ist das im Repository etablierte: R38 → R39 → R40 haben es
**genauso** gemacht.

---

## 11. Teststand

| Suite | Tests | Grün | Rot |
|---|---|---|---|
| `test/tk14-r44-release.test.mjs` | 13 | **13** | 0 |
| `test/tk14-r44-net-token.test.mjs` | 12 | **12** | 0 |
| `test/tk14-r44-minimax-live.test.mjs` | 18 | **18** | 0 |
| `test/tk14-r44-guard-relay.test.mjs` | 13 | **13** | 0 |
| **R44 gesamt** | **56** | **56** | **0** |

Der repo-weite Stand, **gemessen** (`node --test`):

| Größe | Wert |
|---|---|
| Tests | **2343** |
| Grün | **2301** |
| Rot | **42** |

Die **42 roten** Tests sind die **unveränderte Baseline** aus R43 §6.3
(2287 Tests / 2245 grün / 42 rot): die Testanzahl ist um **+56** gewachsen
(genau die neuen R44-Tests), die Zahl der roten Tests ist **unverändert bei
42**. **Kein** R44-Test ist rot.

Die Klassen der 42 roten Tests (alle **vorbestehend**, **nicht** R44
zuzurechnen): R39 verbrauchter Pin (16), R40 verbrauchter Pin (16), R38-v1
verbrauchter Pin (4), R37-Digest-Drift, R36/R35/R31/A5-Referenz-Drift,
R34/B-2-Realkonfiguration auf dieser Maschine.

---

## 12. Was **nicht** getan wurde

- **Kein** E3-Pin adoptiert (`--authority e3-human` nie ausgeführt).
- **Kein** Live-Request an MiniMax gestellt. Der `MINIMAX_API_KEY` ist
  nirgends in argv, Journal, Report oder Log aufgetaucht — nur sein
  SHA-256-Digest.
- **Keine** Änderung an `artifacts/tk14-r38/**`, `artifacts/tk14-r39/**`,
  `artifacts/tk14-r40/**` oder an Verbrauchsmarkern in `.runtime/r38|r39|r40/
  live-runs/`.
- **Keine** weitere Kompressionsoptimierung — nur Offline-Preflight.
- **Keine** neue Benchmark-Architektur.
- **Keine** künstliche Angleichung der Werkzeugaufrufzahlen.
- **Keine** Geldbehauptung.

---

## 13. Offene Messpunkte für den Live-Lauf

Wenn der E3-Pin gesetzt ist, liefert der Lauf (max. 6 Requests):

1. `report.comparison.netTokenEffect` — die Netto-Tokenwirkung über alle
   Kategorien, mit Anwesenheitsklasse je Kategorie.
2. `report.comparison.successContract` — die harten Erfolgsbedingungen.
3. `report.comparison.tokenDelta` — die *beabsichtigte* Wirkung an einem
   Punkt (daneben, **nicht** gleichgesetzt).
4. `report.arms.*.usage` — die **beiden** Usage-Quellen (Guard und Host)
   je Request, **nicht** zusammengeführt.
5. `report.comparison.cacheComparison` — der Caching-Vergleich, mit dem
   Vermerk, dass er **nicht bedeutsam** ist.

---

## 14. Der nächste Schritt

Der Release `R44-v1` ist **bereit**, aber **nicht freigegeben**. Der
nächste Schritt ist **menschlich**:

```
node scripts/tk14-r44-adopt-release.mjs --authority e3-human \
  --release-file artifacts/tk14-r44/release-pin.json --acknowledge-cost
```

**Das wird von diesem Auftrag ausdrücklich nicht ausgeführt.** Es folgt erst
nach ausdrücklicher E3-Freigabe.

---

## 15. Zusammenfassung

| Frage | Antwort |
|---|---|
| READY oder BLOCKED? | **READY** |
| Implementierungs-Digest | `62daa3bd36a1b6a47b96367f0cc487f95125b996b8999ded43c4dd8d425fcccf` (12 Dateien) |
| Neue Release-ID | **`R44-v1`** (Schema `mco-r44-release-pin/v1`) |
| Exaktes Request-Budget | **6** insgesamt — Arm A ≤ **3**, Arm B ≤ **3**; kein Retry, kein Fallback, kein Repeat |
| Offline-Erfolgsnachweis | Beide Arme **gelöst** (`services=180 errors=365`); Restore **5986/5986 Byte byteidentisch**; `ok: true` |
| Erwartete statistische Stärke | **ein** Messpunkt je Arm → **Richtung**, **keine** Prozentangabe, **kein** Konfidenzintervall |
| Verbleibende Messgrenzen | Schema-Confound 531 B × 3 Requests; ungleiche Werkzeugaufrufe (1 vs. 3, gewollt); keine robuste Kategoriengewichtung → **keine** Geldbehauptung; Cache-Felder können `null` sein; Offline↔Live nicht token-gleich; ein Sample je Arm |

**Ende. Es folgt keine Freigabe aus diesem Dokument — der Live-Lauf wartet
auf die ausdrückliche menschliche E3-Entscheidung.**
