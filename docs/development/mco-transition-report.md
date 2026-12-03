# MCO — Übergang zu messbarer Tokenoptimierung

**Stand:** 2026-11-15 · Commit `255ce62` auf `feat/tk12-host-integration`
(Vorgänger `2bf5530`).

**Arbeitsbaum:** sauber. **Kein** Push, **kein** Merge, **keine**
GitHub Actions (bekanntes Billing-Problem), **keine** zusätzliche
Installation (E5 nicht erteilt), **kein** authentifizierter
Provider-Aufruf (E3 nicht erteilt).

> **Nachfolgedokument.** Dieser Bericht beschreibt den Stand am Commit
> `255ce62`. Die **konsolidierte** Fassung mit den korrigierten Zahlen
> (Q1-Zuordnungsprüfung, Basis der Admissibilitätsrate), der nativen
> Runtime-Evidenz gegen **OMP 18.20.2** und dem erweiterten
> Realmodell-Pilot steht in
> **`docs/development/tk-14-consolidated-report.md`**. Die hier genannten
> Reduktionsraten (4,2 % / 4,3 % / 8,2 %) sind **überholt**: sie teilten
> einen Median durch eine Summe. Die korrigierten Raten sind
> **41,5 % / 42,9 % / 82,4 %** (bytegewichtet, gleiche Basis auf beiden
> Seiten).

---

## Phase 1 — TK-10 (Issue #23)

### Bestandsaufnahme

`packages/mco-config` deklarierte bereits
`compressorIds: ['json-array','log','diff','search','tabular-config','text-lines']`,
und `packages/mco-core/src/compression/index.js` dokumentierte, dass
TK-10 die Lieferpflicht sei — **implementiert war keiner der drei
Kompressoren**. Der TK-07-Satz A (JSON-Array, Log/Build, Diff) war
vorhanden.

Es fehlten also **alle drei** TK-10-Kompressoren samt Admissibilitäts-
entscheidung.

### Umgesetzt

| Datei | Inhalt |
| --- | --- |
| `packages/mco-core/src/compression/strategies/search-result.js` | `search`, Klasse R |
| `packages/mco-core/src/compression/strategies/tabular-config.js` | `tabular-config`, Klasse R |
| `packages/mco-core/src/compression/strategies/dense-lines.js` | `text-lines`, Klasse R (Auffangnetz) |
| `packages/mco-core/src/compression/strategies/set-b.js` | Registrierungsreihenfolge und Fabrik |
| `packages/mco-core/test/tk10-compressors.test.mjs` | 22 Tests |
| `docs/development/tk-10-admissibility.md` | die Admissibilitätsmatrix |

**Die Sicherheitsverträge von TK-09/TK-12 bleiben unberührt.** Kein
Kompressor führt I/O aus, hält Zustand oder wirft; ein Fehler ist
`kind: 'error'`, und die Orchestrierung antwortet mit dem
Originalwortlaut. Das Auffangnetz trägt die **niedrigste** Konfidenz
des Katalogs, damit ein spezifischer Kompressor nie verdrängt wird.

### Die Admissibilitätsmatrix

| Kompressor | Klasse | A-Bytes | B-Bytes | Delta-Bytes | Reduktion | Harte Gates | Entscheidung |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| `search` | R | 4 120 | 2 409 | 1 711 | **41,5 %** | Q1 ✓ Q2 ✓ Q3 ✓ | **admitted** |
| `tabular-config` | R | 3 847 | 2 196 | 1 651 | **42,9 %** | Q1 ✓ Q2 ✓ Q3 ✓ | **admitted** |
| `text-lines` | R | 1 954 | 343 | 1 611 | **82,4 %** | Q1 ✓ Q2 ✓ Q3 ✓ | **admitted** |

Die Entscheidung ist **gemessen**, nicht behauptet: sie ist eine Zeile
des Benchmark-Laufs, nicht eine Aussage im Quelltext. Die vollständige
Matrix mit dem Grund je Kompressor steht in
`docs/development/tk-10-admissibility.md`.

**Die Reduktion ist an eine Formatbedingung gebunden, und das ist
wesentlich.** `search` verdichtet nur einen *Payload*, der byteweise
mit einem früheren Treffer identisch ist; ein Suchergebnis mit
verschiedenen Payloads — genau der Fall, für den die Referenz **0 %**
meldet — wird **abgelehnt**. `tabular-config` entfernt nur
Ausrichtungspolsterung; eine Tabelle ohne Polsterung wird abgelehnt.
`text-lines` verdichtet Läufe ähnlicher Zeilen.

**Die feste Overhead-Grenze ist der eigentliche Befund.** Jeder
Kompressor der Klasse R trägt Summary-Header und den 64-Hex-Store-Verweis
— zusammen **rund 135–155 Byte**. Das ist der Grund, warum kleine
Eingaben abgelehnt werden: ein größerer Output ist kein Ergebnis. Alle
drei Kompressoren prüfen das vor der Freigabe explizit.

---

## Phase 2 — TK-14 (Issue #27)

### Was gebaut wurde

| Datei | Rolle |
| --- | --- |
| `scripts/build-tk14-fixtures.mjs` | erzeugt den versionierten Aufgabensatz |
| `scripts/bench-tk14.mjs` | der Lauf mit zwei verschachtelten Armen |
| `fixtures/tk14/` | 13 Fixture-Dateien + Manifest + Task-Liste |
| `packages/mco-core/test/tk14-benchmark.test.mjs` | 24 Tests |
| `docs/development/tk-14-implementation.md` | die Umsetzungsnotiz |
| `docs/development/tk-14-benchmark.{md,json}` | der Beleglauf |

**Keine zweite Benchmark-Infrastruktur.** Tokenizer, Q1/Q2-Gates,
Protected-Line-Klassifizierer und Store-Aufbau werden aus
`scripts/bench-tk07.mjs` (TK-08) **importiert**.

### Erfüllte Abnahmekriterien

| Kriterium (§10.5.1 / Issue #27) | Umsetzung |
| --- | --- |
| Herkunftszeile, Datei ohne sie **blockiert** den Lauf | `# origin: …` in jeder Datei; die Prüfung steht **vor** dem Manifest-Lesen |
| `fixture_hash` = sha256 über die **sortierte** Dateiliste | `sha256(concat(sort(path \0 sha256) \n))` |
| `task-suite-version` MAJOR.MINOR.PATCH | `1.0.0`, im Manifest und in jedem Artefakt |
| Secret-Fixture **Pflichtbestandteil** | `fixtures/tk14/protected/00-secret.txt`; der Redactor erkennt es, der Lauf prüft Q1 gegen das **persistierte (redigierte)** Original |
| Genau **zwei** Arme, paarweise verschachtelt | A = Bypass (Store leer), B = komprimiert (genau ein Original) |
| `baseline-no-mco` nur als C8-Assert | erzeugt **keine** Arm-Statistik, geht in **keine** Aggregation ein |
| Zwei-Hafen-Prinzip | Fixierung in `config.json`, Validierung in den Response-Feldern; Abweichung ⇒ Klasse 1 |
| Q1 / Q2 / Q3 | §10.5.4, je Typ fest verdrahtet, **100 %** im Lauf |
| Aggregation | Median je Task → **Summe** der Mediane; Prozent **tokengewichtet**; keine Signifikanzprüfung |
| `n` und `seed` als **Vorschlag** markiert | `BENCH_SUGGESTIONS.status = 'suggestion'`, protokolliert im Manifest |
| Keine Kosten-, Spar- oder Leistungsaussage | `evidenceType: 'estimated'`, `cost.reported: false` |
| `h15.status = "unverified_no_actual_source"` | im Manifest **und** im Report |

### A/B-Ergebnis und Qualitätsgates

```
Task-Suite 1.0.0 · Fixture-Hash e3452eef… · n = 10 · Seed 20261110 (Vorschlag)

Qualitätshälfte          100 %   (Q1 ✓, Q2 ✓, Q3 ✓ über alle Aufgaben)
Signumregel              erfüllt (kein Task verbraucht mehr als der Bypass)
Arm-Aussage              berichtsfähig
Metrik                   bytes (kein validierter Tokenizer geladen)
Gewichtete Reduktion     32,07 %
Median-Differenz-Summe   4973 Byte

Klasse 1 (ungültig)          0
Klasse 2 (Produktqualität)   0
Klasse 3 (sicherheitskrit.)  0
Arm abgebrochen (> 20 %)     nein
```

**Zur Metrik, ausdrücklich:** Ohne einen ausdrücklich angeforderten und
**validierten** lokalen Tokenizer gibt es **keine** Tokenzahl — eine
heuristische Schätzung wäre eine erfundene Zahl. Der Lauf misst dann
**Bytes**, die einzige gemessene Größe, und sagt das in jedem Bericht.
Der obenstehende Lauf ist ein **Byte**-Lauf.

**Zur Vorzeichenkonvention, ausdrücklich:** Die Quelle nennt die
Regel „Median-Differenz ≤ 0" und erläutert sie im selben Satz als „B
verbraucht nie mehr Tokens als A", während die Formel
`tokens_A − tokens_B` bei einer Einsparung **positiv** ist. Die beiden
Hälften der Quelle widersprechen sich im **Vorzeichen**, nicht im
**Sinn**. Der Lauf implementiert den **Sinn** — die Klarstellung in
`docs/planning/benchmark-proposal.md` und die Bedingung „B nie mehr als
A" — und benennt den Zähler darum `regressingTasks`.

### Fehlerklassen, getrennt ausgewiesen

Klasse 1 (ungültiger Messlauf) wird aus der Arm-Statistik ausgeschlossen
und protokolliert; Klasse 2 (Produktqualität) **bleibt vollständig in der
Qualitätsauswertung** und wird nie als ungültige Messung relabelt;
Klasse 3 (sicherheitskritisch) bricht sofort ab, unabhängig von der
20-%-Grenze. Im Lauf: 0 / 0 / 0.

### Artefakte

`artifacts/<run_id>/` mit `manifest.json`, `config.json`,
`requests.jsonl`, `responses.jsonl`, `wire/`, `usage.csv`,
`checksums.txt`, `env.json`. Die Artefakte tragen **keine Nutzlast** —
das Secret-Fixture enthält ein Credential, und ein versioniertes
Artefaktverzeichnis darf niemals eines veröffentlichen. Der SHA-256 der
Nutzlast wird protokolliert, damit der Vergleich reproduzierbar bleibt.

### Zwei Änderungen am **geteilten** TK-08-Harness

Beide wurden nötig, und beide sind in TK-07s Lauf **ohne** Wirkung
(TK-07s Kompressoren schreiben keine Zeile um; sein Lauf meldet
unverändert 0 Qualitätsfehler und Exitcode 0):

1. **Drei Q3-Assertions** für die neuen Fixture-Typen.
2. **Q1 prüft jetzt elementweise.** §6.5 schützt den Verweis
   `file:line` als **Element**, nicht als ganze Zeile. Die bisherige
   zeilenweise Prüfung hätte einen Kandidaten abgelehnt, der keine Regel
   gebrochen hat — etwa den Suchkompressor, der den Payload eines
   Treffers kürzt, den Verweis aber byteweise exakt wiedergibt. Die
   Prüfung läuft jetzt **beides**: verbatim erhalten **oder** Verweise
   byteweise exakt.

---

## Phase 3 — Realmodell-Pilot

`scripts/real-model-pilot.mjs` — **ausführbar, aber gesperrt**.

| Anforderung | Umsetzung |
| --- | --- |
| OMP als **erster** Agent | der Pilot treibt die echte `omp`-Binary; kein Host-Wechsel als Fallback |
| **Genau eine** Modellroute | ein Provider, ein Modell, ein Tier, `fallback_index = 0`; Drift bricht ab |
| Isoliertes Agent-Verzeichnis **und** Store | drei temporäre Verzeichnisse; der produktive Benutzer-Store wird nie benannt |
| Harmlose, synthetische Aufgaben | vom Pilot **erzeugt**; nichts wird gelesen oder heruntergeladen |
| Hartes USD-Budget und Request-Limit | `--budget-usd` (Default 2,00) und `--max-requests` (Default 20) sind Obergrenzen; der Pilot erhöht keine |
| Abbruch bei Secret-Leak, Restore-Fehler, Qualitätsverletzung | drei Abbruchbedingungen, Klasse 3, sofortiger Abbruch |
| **Berechnete** und **providergemeldete** Tokenwerte getrennt | zwei Felder, `providerReportedTokens` und `calculatedTokens`; nie verrechnet |
| Kein authentifizierter Aufruf ohne E3 | die Sperre wird **vor** dem ersten Byte geprüft; der Default ist der **Dry-Run** |

**Beleg der Sperre:** `node scripts/real-model-pilot.mjs --omp … --model …
--endpoint … --budget-usd 1` ⇒
`{"mode":"live","started":false,"code":"PILOT_E3_APPROVAL_REQUIRED","providerCalls":0}`.

### Konkrete fehlende Voraussetzungen für den echten Lauf

| # | Fehlt | Wirkung |
| --- | --- | --- |
| 1 | **E3** — Freigabe für kostenpflichtige API-Aufrufe | der Pilot verweigert den Start |
| 2 | ein **installiertes OMP** im Zielpfad | `--omp` verweigert einen relativen Pfad |
| 3 | eine **belastbare Zugangsberechtigung** für genau eine Route | der Pilot übergibt keine Credentials aus der Umgebung; der Aufrufer muss sie im Kindprozess bereitstellen |
| 4 | ein **lokaler, versionierter Tokenizer** | ohne ihn gibt es nur Bytes, keine Tokenzahl |
| 5 | eine **Preistabelle je Modell** (M2) | jede Kostenangabe bleibt `provider_reported`; keine `calculated`-Aussage |
| 6 | die **Live-Ziele L1–L8** als Pass/Fail-Kriterien | die Qualitätsprüfung bleibt auf Q1–Q3 beschränkt; **L1** (Cache-Treffer bei mutiertem Tool-Output) und **L5** (Modellqualität) sind offen |
| 7 | ein **Restore-Nachweis im echten Host** | `PILOT_RESTORE_FAILED` ist implementiert; der echte Restore-Pfad ist über den OMP-Host noch nicht abgenommen (Issue #40) |
| 8 | ein **Kostenabgleich gegen eine Rechnung** (M1) | H-15 bleibt `unverified_no_actual_source` |

**Punkt 6 ist der wichtigste.** Q1–Q3 prüfen, dass die Kompression
**inhaltlich** korrekt ist. Sie sagen **nicht**, ob das Modell mit der
kürzeren Fassung **bessere Antworten** gibt. Das ist eine Live-Frage
und sie braucht E3.

---

## Phase 4 — zwei kleine Sicherheitslücken

### 1. Groß-/Kleinschreibung bei Store-Pfaden (Windows, macOS)

**Befund.** `canonicalDirectoryPath` löst die **existierende** Tiefe über
`realpathSync` auf — das normalisiert die Schreibweise. Der **noch
nicht existierende** Rest des Pfades wird aber **wörtlich** angehängt und
behält die Schreibweise des Aufrufers. Der produktive Benutzer-Store ist
**genau ein solcher Pfad**: er existiert erst ab dem ersten Original.
`...\originals\sub` und `...\ORIGINALS\SUB` waren deshalb **zwei
verschiedene Strings für ein Verzeichnis**, und eine Labor-Isolations-
prüfung konnte eine Groß-/Kleinschreibungsvariante des produktiven
Stores als „isoliert" durchwinken.

**Korrektur.** Die Pfadvergleichung faltet die Schreibweise auf
case-insensitiven Dateisystemen (`win32`, `darwin`). Auf `linux` bleibt
sie case-sensitiv. Die kanonische Form selbst behält ihre Schreibweise —
sie bleibt ein benutzbarer Pfad.

**Zweite Korrektur.** `tk12-durable-store.js` trug eine **zweite**
Kopie derselben Auflösungsregel. Zwei Kopien derselben Regel sind das,
was auseinanderläuft; nichts hätte sie zusammengehalten. Der
durable Store importiert die kanonische Form jetzt aus dem
Release-Gate, wo die Isolationsbeweisung ohnehin stattfindet.

### 2. Vertrauensannahme für injizierte Store-Factories

**Befund.** Eine injizierte `createStore`-Factory bekam ein kanonisches
Verzeichnis und — **unter der Labor-Autorität** — wurde die geöffnete
Verzeichnis gegen die Deklaration geprüft. Unter der **Release-Autorität**
gab es diese Prüfung **überhaupt nicht**: eine injizierte Factory konnte
**jedes** Verzeichnis öffnen — den produktiven Benutzer-Store
eingeschlossen — und die Erweiterung meldete Erfolg.

**Korrektur.** Eine injizierte Factory wird jetzt an dem Verzeichnis
gemessen, das sie öffnen sollte: unter der Labor-Autorität das
validierte isolierte, unter der Release-Autorität das
Plattform-Standardverzeichnis. Die Prüfung gilt **nur** für eine
injizierte Factory — die eigene Standard-Store-Datei öffnet das
Plattform-Standardverzeichnis von Natur aus, sie gegen sich selbst zu
prüfen beweist nichts.

**Ehrliche Einordnung.** Die Release-Autorität ist **permanent
gesperrt** (`RELEASE_TRUST_BASIS === null`; jeder Mint-Versuch endet mit
`MCO_OMP_RELEASE_APPROVAL_UNAVAILABLE`). Die Lücke war also **latent**,
nicht ausnutzbar. Sie wird trotzdem geschlossen, damit sie sich nicht
öffnet, wenn die Release-Vertrauensbasis einmal vorliegt.

### Negativtests

`packages/mco-adapter-omp/test/tk12-path-trust.test.mjs` (9 Tests). Die
Tests sind **nicht vaku**: mit zurückgesetzter Korrektur schlagen genau
die Tests fehl, die die jeweilige Lücke beschreiben.

---

## Unabhängige Sicherheits- und Funktionsregressionen

| Lauf | Ergebnis |
| --- | --- |
| `npm run verify` (alle Pakete) | **1075 Tests in 70 Dateien, 0 Fehler** — Node v24.18.0 |
| `npm test` | 1075 / 1075 |
| `npm run guard` (Abhängigkeitsrichtung, Toolchain, CI-Matrix) | OK, 144 Dateien gescannt |
| sicherheitsrelevante Teilmenge (Store-Sicherheit, Redaktion, Credentials, C5, TK-12-Isolation, Release-Gate) | **164 / 164** |
| TK-07-Benchmark nach der Q1-Änderung | 44 Fixtures, 0 Qualitätsfehler, Exitcode 0, 26,09 % credited |
| TK-14-Benchmark | 0 / 0 / 0 Fehlerklassen, Arm berichtsfähig |
| Secret-Leak-Prüfung der Artefakte | kein Secret in irgendeinem Artefakt |

---

## Was diese Arbeit **nicht** behauptet

- **Keine Kostenaussage.** Gemessen wurde **Tokenverbrauch** bzw.
  **Byte**, nicht Geld.
- **Keine `actual`-Aussage.** Der Mock erzeugt nie `actual`.
- **H-15 bleibt** `unverified_no_actual_source`.
- **Keine Performanceaussage.** Laufzeit ist Bericht, kein Gate (§5.9).
- **Keine Live-Aussage.** Der Pilot hat keinen Provider erreicht.
- **Die Reduktionsraten gelten für diesen Fixture-Satz.** Sie
  charakterisieren die Formatfälle, die er abdeckt — insbesondere
  „wiederholter Treffer-Payload", „gepolsterte Tabelle" und „Lauf
  ähnlicher Zeilen". Ein Realfall mit anderer Verteilung kann anders
  aussehen, insbesondere dann, wenn jeder Treffer-Payload **einmalig**
  ist.
