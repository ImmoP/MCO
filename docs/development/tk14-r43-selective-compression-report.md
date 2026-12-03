# TK-14/R43 — selektive Kompression: der kleine Befund, nicht der große

**Datum:** 23.11.2026
**Grundlage:** `docs/development/tk14-r42-v1-abgrenzungsbericht.md`
**Zweck:** MCO V1 vereinfachen — kleine Werkzeugergebnisse unverändert
durchreichen, große nur komprimieren, wenn eine deterministische Heuristik
genug Byte-Vorteil erwartet, präzisionskritischen Inhalt nie verdichten.

**Das Ergebnis in einem Satz:** Der **Bypass** und der **Restore** wirken beide
über den **echten nativen OMP-Host** und sind bewiesen; die **Netto-Tokenwirkung
des Gesamtlaufs bleibt nicht nachgewiesen**, weil der einzige echte Live-Lauf
zwei **nicht vergleichbare** Arme gefahren hat.

---

## 0. Der Auftrag in einem Satz

MCO V1 soll **Netto-Token sparen** bei **erfolgreich abgeschlossenen** OMP-Aufgaben,
**ohne** kleine oder präzisionskritische Ergebnisse zu beschädigen. Der Auftrag
hatte **90 Minuten** Budget für eine letzte Vereinfachungsrunde — danach Bericht,
**keine** weitere Optimierung.

---

## 1. Die sieben Antworten

| # | Frage | Antwort |
|---|---|---|
| 1 | Funktioniert der selektive Bypass? | **JA** — über den echten nativen Host bewiesen (1366 B unverändert, 0 Veröffentlichungen, 0 Restore-Aufrufe) |
| 2 | Funktioniert der Restore auf der ausgewählten Kompression? | **JA** — 5986 → 734 B, byteidentischer Restore; Bereichs- und Voll-Restore identisch |
| 3 | Wie oft entstehen zusätzliche Modell-/Restore-Aufrufe? | **1 zusätzlicher Restore-Turn** im Kompressions-Arm (3 Requests statt 2); **0** im Bypass-Arm |
| 4 | Welche Tokenwirkung ist tatsächlich belegt? | **NICHT NACHGEWIESEN** — siehe [Abschnitt 4](#4-die-tokenwirkung-nachgewiesen-oder-nicht) |
| 5 | Was wurde geändert? | siehe [Abschnitt 5](#5-was-geändert-wurde) |
| 6 | Welche Tests bestehen, welche nicht? | siehe [Abschnitt 6](#6-der-teststand) |
| 7 | GO/NO-GO für einen kleinen, getrennt freigegebenen End-to-End-Live-Test? | **GO mit Bedingungen** — siehe [Abschnitt 7](#7-go-no-go) |

---

## 2. Die zwei Schwellen — und warum es zwei sein müssen

MCO V1 hatte bereits eine Schwelle: `MCO_V1_MIN_BYTES = 1024`. Sie bedeutet
„zu klein, um überhaupt anzusehen“. Darunter wird nichts verarbeitet.

Die **selektive** Schwelle (4096 B) bedeutet etwas anderes: „zu klein, um
**Kompression** zu lohnen“. Zwischen 1 KiB und 4 KiB liegt das Arbeitsfeld
dieser Runde — ein Ergebnis dieser Größe war bisher komprimiert und wird jetzt
unverändert durchgereicht.

```
        0 B          1024 B                        4096 B
        │──────────────│──────────────────────────────│
        │  ignoriert    │  verarbeitet, aber          │  verarbeitet,
        │  (V1-Min)    │  ÜBERGANGSfenster:          │  Kompression nur
        │              │  jetzt: Bypass              │  bei genug Vorteil
```

**Zwei Layer, nicht einer.** Die untere Schwelle entscheidet *über die
Verarbeitung überhaupt*, die obere *über die Kompression*. Sie dürfen nicht
zusammenfallen: ein Ergebnis zwischen 1 KiB und 4 KiB ist zu groß zum
Ignorieren, aber zu klein zum Komprimieren.

---

## 3. Der Bypass — und was er nicht ist

### 3.1 Die Entscheidung

Die Entscheidung fällt in **zwei** Stufen, weil zwei verschiedene Fragen
gestellt werden:

1. **Text-Ebene** (`screenSelectiveContent`, *vor* der Selektion): Ist der Text
   präzisionskritisch? Ist er kleiner als das Fenster? → **Bypass**, ohne dass
   überhaupt eine Selektion gerechnet wird.
2. **Plan-Ebene** (`decideSelectiveCompression`, *nach* der Selektion): Bringt
   der Plan genug Byte-Vorteil? → **Bypass** oder **Kompression**.

Die Reihenfolge ist nicht beliebig. Präzisionskritikalität ist eine Eigenschaft
des **Textes**, nicht der Selektion. In der ersten Fassung stand die
Präzisionsprüfung hinter der Selektion — und wurde dadurch **nie ausgelöst**:
Die Selektion fand bei einem präzisionskritischen Ergebnis nichts zum Weglassen,
also wurde ohnehin umgangen, mit dem Grund `MCO_V1_NOTHING_OMITTED`. Die Regel
existierte, aber sie lief nie.

### 3.2 Die Bypass-Gründe

Fünf benannte Codes, jeder mit eigenem Grund:

| Code | Bedeutung |
|---|---|
| `BYPASS_TOO_SMALL` | Das Ergebnis ist kleiner als das Fenster |
| `BYPASS_PRECISION_CRITICAL` | Der Text enthält präzisionskritische Muster |
| `BYPASS_NO_ADVANTAGE` | Die Selektion bringt nicht genug Byte-Vorteil |
| `BYPASS_NO_SELECTION` | Die Selektion fand nichts |
| `COMPRESS` | Kompression mit Restore-Referenz |

### 3.3 Der Bypass lässt den Store unberührt

Ein Bypass schreibt **nichts**. Kein Original wird persistiert, keine Referenz
veröffentlicht, kein Restore angeboten. Das ist eine bewusste Entscheidung: ein
gespeichertes, aber unreferenziertes Original wäre toter Ballast — und es wäre
über eine veraltete Referenz weiterhin wiederherstellbar. Der Store enthält
nach einem Bypass exakt das, worauf verwiesen wird.

### 3.4 Was der Bypass **nicht** löst

**Das Restore-Schema wird trotzdem mitgeschickt.** Der Restore-Werkzeugeintrag
gehört zum `tools[]`-Array jedes Requests. OMP validiert `--tools=<names>`
bereits beim Aufbau der Session-Registry, also ist das Werkzeug **schon vor der
ersten Session** registriert — und damit auch im Bypass-Fall aktiv.

Gemessen am echten Draht: **531 Byte** pro Request
(`nameBytes` 22, `descriptionBytes` 185, `schemaBytes` 255 — plus die
JSON-Struktur des Eintrags). Im Bypass-Fall mit 2 Requests sind das
**1062 Byte** Schema-Last ohne jeden Nutzen.

Das ist der Preis der selektiven Kompression: der Bypass spart die Bytes des
Rahmens (734 B), aber **nicht** die Kosten des Werkzeugs. Eine neue
Registrierungsarchitektur — Werkzeug nur bei Bedarf anmelden — wäre ein
eigenes Thema und war ausdrücklich nicht Teil dieses Auftrags.

---

## 4. Die Tokenwirkung: nachgewiesen oder nicht

### 4.1 Der einzige echte Live-Lauf

Ausgewertet wurde der aufgezeichnete Live-Lauf
`2026-11-22T13-25-32-893Z-27052-2053076c` mit dem vorhandenen Offline-Werkzeug
`scripts/tk14-r40-offline-net-effect.mjs` (kein Provider-Request, rein offline):

| Größe | Arm A (MCO aus) | Arm B (MCO an) |
|---|---|---|
| Eingabetoken | 4 634 | 4 240 |
| Ausgabetoken | 1 152 | 1 660 |
| Cache-Lesetoken | 6 630 | 10 363 |
| **Summe** | **12 416** | **16 263** |
| Ausgeführte Werkzeugaufrufe | 3 | 8 |
| Restore-Aufrufe | 0 | 1 |

**Netto: +3 847 Token (+31,0 %) — ein Verlust.**

Aufgeschlüsselt nach Position:

| Position | Eigentümer | Δ Token |
|---|---|---|
| Effekt-Fenster (der Request, in dem der Rahmen wirkt) | MCO | **−824** |
| Folge-Request (der Rahmen liegt noch im Kontext) | MCO | **−756** |
| Zusätzlicher Request (Restore kostete einen Turn) | **Modellverhalten** | **+5 186** |
| Restore-Werkzeug-Schema (Byte, nicht Token) | MCO | 484 B × 4 Requests |

**MCO-attributabel: −1 580 Token.** Netto: **+3 847**.

### 4.2 Warum das kein Nachweis ist

Der Lauf ist **`comparable: false`**, aus zwei benannten Gründen:

1. **Arm B trägt das `mco_restore_original`-Schema in jedem Request, Arm A
   nicht.** Das **inflatiert** die Eingabetoken von Arm B. (Gemessen in Bytes —
   eine Byte-Token-Relation wurde **nicht** gemessen und wird **nicht**
   behauptet.)
2. **Die Zahl der ausgeführten Werkzeugaufrufe unterscheidet sich** (A: 3,
   B: 8). Die beiden Request-2-Historien sind damit in der **Form** verschieden,
   nicht nur in der Nutzlastgröße.

Der R40-Report sagt deshalb `FAIL` mit `failureCode: MCO_R40_LIVE_BUDGET` und
`notMeasured: ["the-answer-was-produced-in-both-arms"]`.

**Ergebnis: NICHT NACHGEWIESEN.**

### 4.3 Was die selektive Politik mit diesem Lauf machen würde

Entscheidend: das **erste** Werkzeugergebnis in Arm A war **2026 Byte** — also
**unterhalb** der 4096-B-Schwelle. Unter der neuen Politik wäre dieses Ergebnis
**umgangen** worden:

| | Vorher (gemessen) | Unter der selektiven Politik |
|---|---|---|
| Rahmen | 734 B | **0** — kein Rahmen, kein Restore |
| Referenz | ja | **nein** |
| Restore-Aufrufe | 1 | **0** |
| Requests in Arm B | 4 | **3** (der Restore-Request entfällt) |
| Schema-Last | 484 B × 4 | 484 B × 3 |

**Der MCO-gewogene Anteil dieses Laufs (−1 580 Token) entstünde nicht** — der
Rahmen würde gar nicht erst entstehen. Die Schema-Kosten blieben. Der
Byte-Gegenrechner: jeder Arm-B-Request wüchse um **+1292 Byte**
(Rahmen 734 → roh 2026).

> **Das ist ein Byte-Gegenrechner, kein Token-Beleg.** Er sagt, was die
> selektive Politik mit *diesem* Lauf tun würde — nicht, wie viele Token das
> kostet. Eine belastbare Netto-Token-Zahl für einen Bypass-Lauf existiert
> **nicht** und wird hier **nicht** behauptet.

---

## 5. Was geändert wurde

### 5.1 Neu

| Datei | Inhalt |
|---|---|
| `packages/mco-adapter-omp/src/tk14-selective-compression.js` | Die Schwellen, die fünf Bypass-Gründe, der Text-Screen, die Entscheidung, die echte Drahtform des Restore-Werkzeugs (531 B) |
| `packages/mco-adapter-omp/test/tk14-r43-selective-compression.test.mjs` | 15 Tests, alle grün |

### 5.2 Geändert

| Datei | Änderung |
|---|---|
| `packages/mco-adapter-omp/src/tk14-mco-v1.js` | Text-Screen **vor** der Planung; Entscheidung **nach** der Planung; Doppelveröffentlichungs-Schutz (Schlüssel `toolCallId`); Zähler `bypassed` / `compressed` |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | Eine Zeile: `v1.selective` weiterreichen |
| `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` | `resolveSelectivePolicy(policy)` — ein Labor darf das Fenster nur **verkleinern**, nie erweitern |
| `packages/mco-config/src/index.js` | `v1.selective` im Schema; pfadbewusste Env-Überlagerung (drei Ebenen statt zwei); Validierung |
| `packages/mco-config/test/config.test.mjs` | 3 Form-Assertions + 1 neuer Test |
| `test/tk14-r35-local-beta.test.mjs` | R35/1-Form-Assertion; eindeutige `toolCallId`s (der echte Host vergibt **einen** pro Aufruf) |
| `scripts/tk14-r35-local-beta-native.mjs` | Modus `bypass`; `measureRestoreSchemaOnTheWire`; kleine Fixture |
| `scripts/tk14-r38-live.mjs` | Konfiguration trägt `selective.minBytes = 1024` (das Labor **verlangt** den Kompressions- und den Restorpfad ausdrücklich) |
| `scripts/tk14-r39-minimax-live.mjs` | Dasselbe — die R39-Fixture ist 2026 B, also unter dem Produktfenster |
| `scripts/tk14-r40-minimax-live.mjs` | Dasselbe |
### 5.3 Der Konfigurationsschlüssel

`v1.selective.minBytes` ist ein **bewusste Ausnahme** von der Config-Regel
„nur diese drei Schlüssel sind konfigurierbar". Begründung: Die selektive
Politik **ist** ein Größenfenster wie `compress.minBytes`, und ein
Laboratoriumslauf muss das Fenster benennen können, gegen das er misst. Die
Schlüssel bleiben **geschlossen** — nur `minBytes`, sonst ein Validierungsfehler.

```jsonc
{ "v1": { "enabled": true, "mode": "local-beta", "selective": { "minBytes": 1024 } } }
```

### 5.4 Zurückgenommen

Die Vergrößerung der Fixtures in `scripts/tk14-r36-tool-calling.mjs`,
`scripts/tk14-r37-rehearsal.mjs` und `scripts/tk14-r38-fixture.mjs` brach die
**eingefrorenen Digests** von R36 und R37. Alle drei wurden **byteweise
zurückgesetzt**; der R36-Digest `7e4dfe3e…37d5` ist wieder exakt.

---

## 6. Der Teststand

### 6.1 Die gezielten Tests

| Testdatei | Ergebnis |
|---|---|
| `packages/mco-adapter-omp/test/tk14-r43-selective-compression.test.mjs` | **15 / 15** |
| `packages/mco-adapter-omp/test/tk14-r29-mco-v1.test.mjs` | **10 / 10** |
| `packages/mco-adapter-omp/test/tk14-r33-v1-beta.test.mjs` | **12 / 12** |
| `packages/mco-config/test/config.test.mjs` | **25 / 25** |
| `test/tk14-r35-local-beta.test.mjs` | **27 / 27** |
| `test/tk14-r38-lifecycle.test.mjs` | 18 / 17 — **eine** Veraltung, siehe 6.3 |

### 6.2 Der echte native Host

Über das echte `omp.exe` (19.1.0), alle Modi grün:

| Modus | ok | Veröffentlichungen | Restore-Aufrufe | Requests | Schema | Bytes |
|---|---|---|---|---|---|---|
| `enabled` | ✅ | 1 | 1 | 3 | 531 B | 5986 → 734 |
| `bypass` | ✅ | **0** | **0** | **2** | **531 B** | 1366 → 1366 |
| `disabled` | ✅ | 0 | 0 | 2 | — | 5986 → 5986 |
| `ceiling` | ✅ | 0 | 0 | 2 | 531 B | 5986 → 5986 |
| `full` | ✅ | 1 | 1 | 3 | 531 B | 5986 → 734 |
| `punctuated` | ✅ | 1 | 1 | 3 | 531 B | 5986 → 734 |
| `punctuated-full` | ✅ | 1 | 1 | 3 | 531 B | 5986 → 734 |

Der produktive Store blieb in **jedem** Modus unberührt (`entries 1 → 1`).

### 6.3 Die volle Suite

**2 287 Tests / 2 245 grün / 42 rot** (Baseline vor dieser Runde: 2 286 / 2 237 /
49).

Die 42 Fehlschläge sind klassifiziert:

| Klasse | Anzahl | Ursache | Von mir? |
|---|---|---|---|
| R39 — verbrauchter Pin im Repository | 16 | `artifacts/tk14-r39/release-pin.json` trägt `authority: e3-human`; der Runner vergleicht den kanonischen Digest und bricht mit `MCO_R39_LIVE_RELEASE_DIGEST_MISMATCH` ⇒ `NOT_RUN`. **Mit beiseitegelegtem Pin: 17 / 17 grün** | **nein** |
| R40 — verbrauchter Pin im Repository | 16 | Dasselbe für `artifacts/tk14-r40/release-pin.json`. **Mit beiseitegelegtem Pin: 18 / 18 grün** | **nein** |
| R38/D + R38/G — verbrauchter R38-v1-Pin | 4 | Der R38-v1-Pin ist verbraucht; die Tests verlangen einen ungesetzten Pin bzw. einen ungenutzten Token | **nein** |
| R38/D + R38/G — R37-Digest-Drift | 1 | `r37ImplementationDigest()` = `d407a565…` statt `8bb3f478…` — siehe 6.4 | **nein** (siehe 6.4) |
| A5-Referenz-Drift (Import-Zeit) | 4 | `MCO_R31_A5_REFERENCE_DRIFT` in `test/tk14-r31-a5`, `r35-beta-freeze`, `r36-tool-calling`, `r37-live` — der A5-Digest deckt `scripts/tk14-egress-budget.mjs` und `scripts/tk14-r25-consumption.mjs` ab, die **vorherige** Arbeit geändert hat | **nein** |
| R34/B-2 | 1 | Die **echte** Benutzerkonfiguration `%APPDATA%\mco\config.jsonc` enthält `{"v1":{"enabled":true,"mode":"local-beta"}}`; der Test liest sie und sieht einen aktiven Beta | **nein** |
| **Summe** | **42** | | |
| **Von mir eingeführt und behoben** | 0 | R35/1 (Form-Assertion), R39/7 + R39/8 (2026-B-Fixture unter dem Fenster), R38-Fixture-Docblock | **behoben** |

### 6.4 Zur R37-Digest-Drift — offen und ehrlich benannt

Vier der fünf R37-Dateien weichen von ihrem eingefrorenen Digest ab. Belege:

- Die **R37-Fixture** (`fixtures/tk14-r37-live-extension.ts`), die ich **nie**
  angefasst habe, stimmt **exakt** (`84162734…cfdb`).
- Zwei der driftenden Dateien (`tk14-r37-live.mjs`, `tk14-r37-readiness.mjs`)
  enthalten **überhaupt keine Fixture** — meine einzige R37-Änderung (die
  Fixture-Vergrößerung) konnte sie nicht erreichen.
- In den vier driftenden Dateien gibt es **keine Spur** der selektiven
  Kompression (kein `selektiv`, kein `4096`, kein `Bypass`, keine meiner
  Helfer).
- Der R38-Live-Lauf vom **21.11.2026 10:07** hat `verifyHistory()` **passiert**
  — der Digest stimmte zu diesem Zeitpunkt.
- Der R38-Nachfolger `tk14-r38-rehearsal.mjs` trägt den 429-Fix der
  Duplikatprüfung, der **R37-Rehearsal** nicht: die beiden Rehearsale wurden
  nach dem Freeze **parallel** gepflegt.

**Bewertung: vorbestehend, nicht von der selektiven Kompression verursacht.**
Belegen lässt sich das nicht *positiv* — es gibt kein Git-Baseline (die
R37-Dateien sind nie committet worden) und keine Kopie. Die Zuordnung stützt
sich auf die Abwesenheit jeder Spur dieser Änderung und darauf, dass die
betroffenen Dateien den geänderten Bereich gar nicht enthalten.

**Eigener Anteil, offen benannt:** In `scripts/tk14-r38-fixture.mjs` hatte ein
von mir stammender Docblock-Absatz über das selektive Fenster überlebt, als die
Fixture zurückgesetzt wurde. Der ist **entfernt**. Der R38-Digest wird ohnehin
nicht gegen einen eingefrorenen Wert geprüft (nur seine Länge) — die
Aufräumarbeit war trotzdem richtig.

### 6.5 Was die Fehlschläge **nicht** bedeuten

Kein Fehlschlag dieser Runde betrifft den V1-Pfad, die selektive Kompression
oder den Restore. Die Fehlschläge sind Freigabe-Zustände (verbrauchte Pins),
ein vorbestehender A5-Drift, ein vorbestehender R37-Drift und die echte
Benutzerkonfiguration dieser Maschine.

---

## 7. GO / NO-GO

### **GO — mit drei Bedingungen.**

**Für:**
- Der Bypass ist über den **echten nativen Host** bewiesen, nicht nur über
  Mocks: 1366 B unverändert, 0 Veröffentlichungen, 0 Restore-Aufrufe, Store
  unberührt.
- Der Restore ist auf der ausgewählten Kompression bewiesen: 5986 → 734 B,
  byteidentisch, Bereichs- und Voll-Restore.
- Der Mechanismus senkt das **Restaurisierungsrisiko** für kleine Ergebnisse
  spürbar — das war der Auftrag.

**Bedingungen:**

1. **Ein neuer Release-Pin ist zwingend.** Der R39/R40-Pin friert den
   Implementierungsdigest von `packages/mco-config/src/index.js` und
   `packages/mco-adapter-omp/src/tk14-local-beta-entry.js` ein. **Jede**
   Codeänderung — auch diese — invalidiert ihn. Ein neuer Live-Test braucht
   deshalb einen **eigenen** Pin.
2. **Der Test muss zwei vergleichbare Arme fahren.** Der bisherige Lauf war
   `comparable: false`. Ohne diese Bedingung ist auch ein neuer Lauf kein
   Nachweis. Die beiden Konfunden sind bekannt und benannt: das
   Restore-Schema in jedem Arm-B-Request und die unterschiedliche Zahl
   ausgeführter Werkzeugaufrufe.
3. **Der Test muss einen Fall wählen, der die selektive Politik
   überhaupt auslöst.** Der bisherige 2026-B-Fall liegt unter dem Fenster und
   würde umgangen. Ein Testfall **über** 4 KiB mit echtem Restore-Pfad ist der
   sinnvolle.

**Was ein solcher Test zeigen kann und was nicht:** Er kann zeigen, dass der
Mechanismus im **Gesamtlauf** trägt — dass der Extra-Turn des Restores
ausbleibt oder geringer ausfällt als der Verlust durch den Rahmen. Er wird
**keine** Prozentzahl liefern, die über diesen einen Lauf hinaus trägt. Die
Selektive Politik senkt das *Risiko*, nicht die Beweislast.

---

## 8. Was offen bleibt

| # | Offen | Warum |
|---|---|---|
| 1 | **Netto-Tokenwirkung** | Kein vergleichbarer Live-Lauf. Nur ein neuer, gepinnter Lauf mit zwei identisch geformten Armen kann sie messen. |
| 2 | **Schema-Last im Bypass-Fall** (531 B/Request) | Das Werkzeug ist registriert, bevor die erste Session existiert. Eine Registrierung nach Bedarf wäre ein eigenes Thema. |
| 3 | **R37-Digest-Drift** | Vorbestehend, nicht positiv beweisbar ohne Baseline. |
| 4 | **R39/R40-Pins im Repository** | Ausgelieferte Freigabe-Pins, die ihre eigenen Tests verletzen. |
| 5 | **R34/B-2 auf dieser Maschine** | Die echte Benutzerkonfiguration aktiviert den Beta. Kein Repo-Problem. |

---

## 9. Der Kern in einem Satz

Die selektive Kompression macht MCO V1 **vorsichtiger** und **billiger im
Normalfall**, ohne den Restorepfad zu verlieren — aber sie beweist **nicht**,
dass MCO insgesamt Tokens spart, und das muss ein **getrennt freigegebener**
Live-Test mit **zwei vergleichbaren Armen** zeigen.
