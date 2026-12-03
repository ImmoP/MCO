# TK-14 — Task-Suite, A/B-Arme, Q-Gates, Auswertung

**Status:** umgesetzt, offline, ohne Providerkontakt. Der Beleglauf
liegt in `docs/development/tk-14-benchmark.md` (Markdown) und
`docs/development/tk-14-benchmark.json` (maschinenlesbar).

**Quellen:** `docs/spec/mco-mvp-spec.md §10.5` (Aufgabensatz, Arme,
Häfen, Gates, Aggregation), `§10.6` (Präfix-Hash und Cache), `§10.7`
(Fehlerklassen), `§10.8` (Artefakte, Offline-Messbarkeit,
Verlustfreiheitsmaßstab), `§10.9` (unzulässige Aussagen), Issue #27,
`docs/research/05-cost-measurement.md §5` (Harness-Felder).

---

## Was gebaut wurde

| Datei | Rolle |
| --- | --- |
| `scripts/build-tk14-fixtures.mjs` | erzeugt den versionierten Aufgabensatz mit Herkunftszeile und SHA-256 |
| `scripts/bench-tk14.mjs` | der Lauf: zwei verschachtelte Arme, Q-Gates, Aggregation, Fehlerklassen, Artefakte |
| `fixtures/tk14/` | der eingefrorene Aufgabensatz (13 Dateien + Manifest) |
| `packages/mco-core/test/tk14-benchmark.test.mjs` | die Testfälle (24) |

**Es gibt keine zweite Benchmark-Infrastruktur.** Der Tokenizer, die
Q1-/Q2-Gate-Implementierungen, der Protected-Line-Klassifizierer und der
Store-Aufbau werden **importiert** aus `scripts/bench-tk07.mjs` (TK-08).
Neu in `bench-tk07.mjs` sind nur die **drei Q3-Assertions** der neuen
Fixture-Typen (Search, Tabular/Config, Zeilenverdichtung) und eine
**elementbezogene** Ergänzung der Q1-Prüfung (siehe unten).

---

## Der Aufgabensatz (§10.5.1)

**Versionierung.** `task-suite-version = 1.0.0` nach MAJOR.MINOR.PATCH
mit den Regeln aus §10.5.1. Der Wert steht im Manifest und in **jedem**
Artefakt-Manifest.

**Herkunft.** Jede Fixture-Datei trägt eine maschinenlesbare
Herkunftszeile:

```
# origin: mco-authored
```

Eine Datei **ohne** Herkunftszeile **blockiert den Lauf**. Der Lauf
prüft das, **bevor** er irgendetwas misst — die Prüfung steht am Anfang
von `runBenchmark`, vor dem Manifest-Lesen.

**Die Herkunftszeile ist Metadaten, nicht Nutzlast.** Eine
`# origin: …`-Zeile würde das Format jeder Nutzlast verändern — ein
Suchergebnis wäre kein Suchergebnis mehr, eine Tabelle keine Tabelle
mehr — und der Kompressor würde dann ein *anderes* Format messen als
das, um das es in der Fixture-Gruppe geht. Die Zeile wird deshalb vor
dem Lauf **aus der Nutzlast entfernt**, während die Datei-SHA-256 und
der `fixture_hash` die **ganze Datei** abdecken, Zeile eingeschlossen.
Die Herkunft bleibt nachweisbar, und das gemessene Artefakt bleibt das
Artefakt.

**`fixture_hash`.** sha256 über die **sortierte** Liste der
Fixture-Dateien und ihrer Bytes:

```
sha256( concat( sortierend über Pfad: pfad \0 sha256(datei) \n ) )
```

**Das Secret-Fixture ist Pflichtbestandteil** (§10.8.3):
`fixtures/tk14/protected/00-secret.txt` trägt ein synthetisches, offensichtlich
falsches Credential. Es belegt, dass Q1 gegen den **persistierten
(redigierten)** Inhalt geprüft wird.

**Aufgabenstruktur.** Sechs Fixture-Gruppen entsprechend den sechs
MVP-Kompressoren plus ein Satz Negativ-Fixtures (§6.1–§6.7). Jede
Aufgabe hat den Original-Tool-Result (byteweise fixiert), den
Werkzeug-Hinweis und ein fest verdrahtetes Pass/Fail-Kriterium.

---

## Die Arme (§10.5.2)

Genau **zwei**, **paarweise verschachtelt**:

| Arm | Label | Was passiert | Ergebnis |
| --- | --- | --- | --- |
| **A** | `baseline` | Der Hook liefert `undefined`: nichts persistiert, kein Kompressor, kein Store-Eintrag | Store **leer** |
| **B** | `compressed` | Das Original wird **vor** der Kompression persistiert (§5.5), dann komprimiert | **genau ein** persistiertes Original |

Der dritte Lauf `baseline-no-mco` existiert **nur** als **C8-Assert** und
erzeugt **keine** Arm-Statistik: er geht in keine Token-Aggregation ein.

**Identisch in beiden Armen:** `tools[]`, System-Prompt, Prompts, Route
(Provider/Tier/Modell), Session- und Cache-Bedingungen.

### Die Speicherung: eine Regel mit drei Ausnahmen

Die Regel aus §10.5.2 ist „Arm B hält genau ein Original". Sie gilt für
**jeden** Ausgang des Arms B, **außer** dort, wo die Persistenz **nie
erreicht** wurde:

| Fall | Store | Grund |
| --- | --- | --- |
| Arm A, beliebig | **0** | der Bypass schreibt nie |
| Arm B, Guard hat abgewiesen (`PROTECTED`, `SECRET`) | **0** | der Guard verweigert **vor** dem ersten Write (§6.6, §6.7) |
| Arm B, nichts erkannt (`UNCLASSIFIED`) | **0** | es wurde kein Kompressor gewählt, es gibt nichts zu persistieren |
| Arm B, Kompressor hat abgelehnt (`RESULT_ERROR`) | **1** | §5.5 schreibt das Original **vor** der Kompression |

Die Unterscheidung ist an den **Diagnostics** des Laufs ablesbar, nicht
an einer Vermutung.

---

## Die Häfen (§10.5.3)

**Fixierungs-Hafen** (`config.json`, Artefakt): `requested_model`,
`provider`, `routing_tier`, `fallback_index = 0`, `cache_ttl`,
`cache_breakpoint_count`, `stream = false`.

**Validierungs-Hafen** (je Response-Feld im Artefakt): dieselben
Größen plus `resolved_model`.

**Eine Variable gilt nur dann als kontrolliert, wenn beide übereinstimmen.**
Eine Abweichung ⇒ Klasse 1 (ungültiger Lauf), der aus der Arm-Statistik
ausgeschlossen und **protokolliert** wird.

### Der Präfix-Hash (§10.6)

§10.6 ist hier wichtig, weil zwei Dinge auseinanderfallen:

- Der **gemeinsame Ausgangspräfix** bis zur Transformationsgrenze ist in
  beiden Armen **identisch** und wird als `common_prefix_hash`
  protokolliert.
- Der **volle** `prefix_hash` **darf** nach der Transformationsgrenze
  abweichen — das ist die beabsichtigte Wirkung der Kompression und
  **keine** Ungültigkeitsbedingung.

Der Lauf vergleicht deshalb den **gemeinsamen** Präfix. Ein Lauf ist
nur dann ungültig, wenn die **Schutz**-Präfix ungewollt abweicht.

Fünf Größen werden getrennt ausgewiesen: gemeinsamer Ausgangspräfix,
Transformationsgrenze, resultierende Präfix-Hashes, Tokenzahlen vor und
nach der Kompression, beobachtbare Cache-Informationen.

---

## Die Qualitätsgates (§10.5.4)

Pass/Fail, **kein** Score. Alle drei sind **ohne Modell** auswertbar.

| Gate | Prüfung | Ergebnis im Lauf |
| --- | --- | --- |
| **Q1** — Protected-Content-Integrität | die geschützten Elemente des **persistierten (redigierten)** Originals sind im Ausgabetext erhalten; kein Secret-Wert im Ausgabetext | **100 %** |
| **Q2** — Round-Trip / Reversibilität | Klasse L: `decode(compress(persisted)) == persisted` byteweise; Klasse R: der Verweis ist **auflösbar**, die Auflösung ist lokal und netzfrei, der aufgelöste Inhalt entspricht dem persistierten Original; Klasse I: **abgelehnt** | **100 %** |
| **Q3** — Verhaltensäquivalenz | je Fixture-Typ eine **fest verdrahtete** Assertion | **100 %** |

**Q1 prüft elementweise — und prüft die Zuordnung.** §6.5 schützt den
Verweis `file:line` — als **Element**, nicht als ganze Zeile. Ein
Kompressor, der den *Rest* einer Zeile legitim kürzt (der Suchkompressor
verdichtet den Payload eines Treffers), erfüllt §6.5, solange der Verweis
selbst byteweise exakt bleibt. Die bisherige **zeilenweise** Prüfung hätte
einen Kandidaten abgelehnt, der keine Regel gebrochen hat. Die Prüfung
läuft deshalb **beides**: jede geschützte Zeile muss verbatim erhalten
sein **oder** ihre `file:line[:col]`-Verweise byteweise exakt wiedergeben.

**Die Elementprüfung ist eine Zuordnungsprüfung, keine
Mitgliedschaftsprüfung (Korrektur vom 2026-11-15).** Die erste Fassung
fragte nur, ob der Verweis **irgendwo** im Ausgabetext vorkommt
(`outputText.includes(reference)`). Damit waren drei Defekte zulässig,
die §6.5 verbietet:

| Defekt | Beispiel | alte Prüfung | neue Prüfung |
| --- | --- | --- | --- |
| **Reihenfolge** | `src/b.ts:20` und `src/a.ts:10` vertauscht | **bestanden** | `PROTECTED_REFERENCE_MOVED` |
| **Vorkommenszahl** | ein Treffer weggelassen oder verdoppelt | **bestanden** | `PROTECTED_REFERENCE_COUNT_CHANGED` / `PROTECTED_LINE_MISSING` |
| **Identität** | `src/a.ts:10` → `src/a.ts:10:5` | **bestanden** | `PROTECTED_REFERENCE_MOVED` |

Die korrigierte Prüfung vergleicht die **geordnete Referenzliste des
persistierten Originals** mit der des Ausgabetextes: gleiche Länge,
gleiches Element an jeder Position, byteweise. Die Liste des Ausgabetexts
wird dabei auf die Referenzen reduziert, die das persistierte Original
auch trägt — sonst zählte eine vom Kompressor erzeugte Zusatzreferenz als
geschützt.

**Die Korrektur war nicht kosmetisch.** Sie deckte zuerst einen
konstruktionsbedingten Zählfehler auf: der Suchkompressor verdichtet 59
von 60 Treffern, und die eine verbatim erhaltene Zeile trägt ihre
Referenz **ebenfalls** in den Ausgabetext. Ein Vergleich gegen eine
*Teilmenge* der geschützten Zeilen ist deshalb um genau diese Differenz
zu niedrig; die Prüfung vergleicht jetzt gegen die **vollständige** Liste
des persistierten Originals. Der Lauf meldet nach der Korrektur für alle
13 Aufgaben **Q1 ✓**.

**Q3 ist je Typ verdrahtet:**

- **Search** — jeder Treffer vorhanden, die **Trefferanzahl unverändert**,
  Zeilennummern und Dateipfade exakt (§6.5, Issue #23).
- **Tabular/Config** — jeder Schlüssel vorhanden, die **Schlüsselreihenfolge**
  erhalten, jeder Zellwert unverändert.
- **Zeilenverdichtung** — **keine** Zeile verschwindet stillschweigend:
  die behaltenen Zeilen plus die in Markern genannten Zeilen ergeben
  exakt die Eingangszeilenzahl.

**Zielerreichung nur bei 100 % der Qualitätshälfte.** Das ist im Lauf
erfüllt.

---

## Die Aggregation (§10.5.5)

- `token_delta_t = median_i( tokens_A(t,i) − tokens_B(t,i) )` je Task;
- `token_delta_total = Σ_t token_delta_t` — die **Summe** der Mediane,
  **kein** Mittelwert über Tasks;
- Prozentangabe **tokengewichtet**:
  `(Σ_t tokens_A(t) − Σ_t tokens_B(t)) / Σ_t tokens_A(t)`;
- **keine** Signifikanzprüfung, kein t-Test, kein Konfidenzintervall;
- **Vorzeichenregel**: berichtsfähig ist ein Arm-Vergleich nur, wenn
  **kein** Task mehr verbraucht als der Bypass **und** die Pass-Rate der
  Qualitätshälfte **100 %** ist.

### Eine Anmerkung zur Vorzeichenkonvention

Die Quelle formuliert die Regel als „die Median-Differenz ist **≤ 0**"
und erläutert sie im selben Satz als „**B verbraucht nie mehr Tokens als
A**". Die Formel `tokens_A − tokens_B` ist bei einer Einsparung
**positiv**. Die beiden Hälften der Quelle widersprechen sich also im
**Vorzeichen**, nicht im **Sinn**.

Der Lauf implementiert den **Sinn** — die Klarstellung der Quelle in
`docs/planning/benchmark-proposal.md` („kein Task mit positiver
Median-Differenz") und die Bedingung, dass **B nie mehr verbraucht als
A** — und **nicht** das Vorzeichen der Formel. Ein Task, dessen Median
`tokens_A − tokens_B` **negativ** ist, hat **mehr** verbraucht als der
Bypass; genau er blockiert die Arm-Aussage. Der Zähler heißt darum
`regressingTasks`, nicht `positiveTasks`.

**Die Klarstellung ist in der Spezifikation dokumentiert.** Die Korrektur
steht als eigener Absatz in `docs/spec/mco-mvp-spec.md §10.5.5`
(„Klarstellung der Vorzeichenregel (dokumentierte Korrektur des
Spezifikationswiderspruchs, 2026-11-15)"). Maßgeblich ist die
**inhaltliche** Bedingung „B verbraucht nie mehr als A"; für die
definierte Differenz `tokens_A − tokens_B` heißt das: die Median-Differenz
darf **nicht negativ** sein. Die Spezifikation nennt jetzt ausdrücklich,
dass eine **negative** Differenz blockiert, eine **positive** eine
Einsparung ist und **0** ebenfalls nicht blockiert (TC-P6).

---

## Die Fehlerklassen (§10.7)

Drei strikt getrennte Klassen:

| Klasse | Definition | Wirkung im Lauf |
| --- | --- | --- |
| **1 — ungültiger Messlauf** | Route-Drift, Präfix-Bruch im geschützten Bereich, Fixture-Hash-Abweichung, Store-Zustand falsch für den Arm, unerwarteter Stream-Modus | aus der Arm-Statistik ausgeschlossen; **> 20 %** ⇒ Arm abgebrochen |
| **2 — gültiger Messlauf mit fehlgeschlagener Produktqualität** | Secret-Leak im Session-Store, nicht wiederherstellbares Original, fehlerhafter Round-Trip, Q-Gate-Fehler ohne Sicherheitsbezug | **bleibt vollständig in der Qualitätsauswertung**; Arm wird unqualifiziert |
| **3 — sicherheitskritischer Fehler** | Secret im Wire, Q2-Treffer der Klasse I, unredigierte Persistenz | **sofortiger Abbruch**, unabhängig von der 20-%-Grenze |

**Lauf-Ergebnis:** 0 ungültige Läufe, 0 Produktfehler, 0
sicherheitskritische Fehler, Arm nicht abgebrochen.

Die Klassen werden **getrennt** ausgewiesen und **nicht** vermischt:
ein Produktfehler wird nie als „ungültige Messung" relabelt, und ein
ungültiger Lauf verschwindet nie spurlos.

---

## Die Admissibilitätsrate — eine Basis, nicht zwei (Korrektur vom 2026-11-15)

`buildAdmissibilityMatrix()` berechnet die Rate eines Kompressors als
`(Σ_t Δ_t) / (Σ_t Eingang_t)` — aber bis zur Korrektur stand im Zähler
die **Summe der Mediane** (`tokenDelta`) und im Nenner die **Summe der
Eingaben über `n` Iterationen** (`tokenInput`). Zwei verschiedene
Bezugsgrößen. Bei `n = 10` unterschätzt das die Rate um den Faktor `n` —
und die Rate **entscheidet** über die Zulassung (§5.9, Kriterium 2).

| Kompressor | alt (Median ÷ Summe) | neu (Summe ÷ Summe) |
| --- | ---: | ---: |
| `search` | 4,2 % | **41,5 %** |
| `tabular-config` | 4,3 % | **42,9 %** |
| `text-lines` | 8,2 % | **82,4 %** |

**Die Entscheidung ändert sich nicht** — alle drei Kompressoren waren
und sind `admitted` — aber die Zahl, die sie trägt, war falsch. Die
Matrix und die **Per-Kompressor-Tabelle** des Berichts stimmen jetzt
überein; vorher widersprachen sie sich (4,2 % gegen 41,5 %).

Der Regressionsnachweis steht in
`packages/mco-core/test/tk14-benchmark.test.mjs` („the admissibility ratio
puts the same basis on both sides").

---

## Die Artefakte (§10.8.1)

Ein Lauf erzeugt `artifacts/<run_id>/` mit:

| Datei | Inhalt |
| --- | --- |
| `manifest.json` | `run_id`, `timestamp`, `git_commit`, `git_dirty`, `config_hash`, `harness_version`, `mco_version`, `provider_mock_version`, `task_suite_version`, `fixture_hash`, `n`, `seed`, `label` |
| `config.json` | der Fixierungs-Hafen |
| `requests.jsonl` | je Lauf alle Pflichtfelder aus §10.5.6, **inklusive** `prefix_hash`, `common_prefix_hash` und `transformation_boundary` |
| `responses.jsonl` | je Lauf Status, Strategie, Klasse, Tokenzahlen, Quality-Gates, Diagnostics, Fehlerklasse |
| `wire/<n>-request.json`, `wire/<n>-response.json` | die Wire-Bytes |
| `usage.csv` | je Lauf die Kennzahlen |
| `checksums.txt` | die SHA-256 über alle Artefaktdateien |
| `env.json` | Node, Plattform, Architektur, Git-Stand |

**Die Artefakte tragen keine Nutzlast.** Das Secret-Fixture enthält ein
Credential, und ein versioniertes Artefaktverzeichnis darf niemals eines
veröffentlichen. Die Wire-Bytes enthalten die **Anfrage** und die
**Antwort-Metadaten**, nicht den Tool-Result-Body; der SHA-256 der
Nutzlast wird protokolliert, damit der Vergleich reproduzierbar bleibt,
ohne die Nutzlast selbst zu veröffentlichen.

**Die Artefakte sind ein Laufoutput, kein Quelltext.** Jeder Lauf
schreibt sie neu, und die Wire-Bytes sind laufsspezifisches Material.
Deshalb steht `/artifacts/` in `.gitignore`; die **eingecheckte** Evidenz
sind `docs/development/tk-14-benchmark.{md,json}`.

---

## Die Aussagegrenze (§10.9)

Der Lauf nennt **keine** Kosten-, Spar- oder Leistungsaussage. Jede
Meldung nennt ihren **Belegtyp**:

| Feld | Wert |
| --- | --- |
| `evidenceType` | `estimated` |
| `h15.status` | `unverified_no_actual_source` |
| `cost.reported` | `false` |
| `metric` | `tokens` **oder** `bytes` — mit dem Grund |

**Zur Metrik.** Ohne einen ausdrücklich angeforderten und **validierten**
lokalen Tokenizer gibt es **keine** Tokenzahl: eine heuristische Schätzung
wäre eine erfundene Zahl. Der Lauf misst dann **Bytes** — die einzige
gemessene Größe, die dann zur Verfügung steht — und **sagt das** in
jedem Bericht. Der gemeldete Lauf in `tk-14-benchmark.md` ist ein
**Byte**-Lauf.

Die drei zulaessigen Formulierungen aus §10.9 bleiben unberührt; der
Lauf beansprucht keine davon über seinen Beleg hinaus.

---

## Reproduktion

```bash
node scripts/build-tk14-fixtures.mjs
node scripts/bench-tk14.mjs --n 10 \
  --json docs/development/tk-14-benchmark.json \
  --markdown docs/development/tk-14-benchmark.md \
  --artefacts <verzeichnis>
```

**Erwarteter Fixture-Hash:**
`e3452eef2a094acba2b0c92bed2d6c54f3d8c91aaebe410715df1c3c3562feaa`.

Ein **Tokenlauf** braucht einen lokalen, versionierten Tokenizer, der
`{ id, version, encode(text) -> number[] }` exportiert:

```bash
MCO_BENCH_TOKENIZER=./pfad/zu/tiktoken.mjs node scripts/bench-tk14.mjs --n 10
```

Ein **angeforderter, aber unbrauchbarer** Tokenizer lässt den Lauf
**fail-closed** enden: kein Tokenwert, kein Bytewert, Exitcode ungleich 0.
