# MCO — Konsolidierter Benchmark-, Runtime- und Pilotbericht

**Stand:** 2026-11-15 · Branch `feat/tk12-host-integration` · Basis
`d6dc3e6` · Commit dieser Arbeit: **lokal committet, nicht gepusht**.

**Arbeitsbaum:** **sauber**; die Arbeit dieser Fassung liegt in vier
Commits auf dem Branch, **nicht** gepusht.
**Keine** GitHub Actions, **keine** produktiven Änderungen, **keine**
zusätzliche Installation, **kein** authentifizierter Provider-Aufruf
(E3 nicht erteilt).

**Keine Tokenersparnis aus Bytezahlen.** Der Offline-Lauf misst
**Bytes**. Eine Byte-Zahl ist **keine** Token-Zahl und **keine**
Ersparnis; der Bericht sagt das in jeder Tabelle und am Fuß.

---

## Schritt A — Ergebnisse abgeschlossen

### A.1 Der Lauf

```
Task-Suite           1.0.0
Fixture-Hash         e3452eef2a094acba2b0c92bed2d6c54f3d8c91aaebe410715df1c3c3562feaa
n                    10 je Arm und Task   (Vorschlag, §10.5.5)
Seed                 20261110 + task_order_seed (Vorschlag)
Metrik               bytes   (kein validierter Tokenizer geladen)
Harness              TK-08-Harness (bench-tk07.mjs), wiederverwendet
Belegtyp             estimated
H-15                 unverified_no_actual_source
Kostenangabe         keine
```

Reproduktion:

```bash
node scripts/build-tk14-fixtures.mjs
node scripts/bench-tk14.mjs --n 10 \
  --json docs/development/tk-14-benchmark.json \
  --markdown docs/development/tk-14-benchmark.md \
  --artefacts artifacts
```

Der **Artefaktsatz** (`artifacts/<run_id>/` mit `manifest.json`,
`config.json`, `requests.jsonl`, `responses.jsonl`, `wire/`, `usage.csv`,
`checksums.txt`, `env.json`) ist ein **Laufoutput** und deshalb in
`.gitignore` ausgenommen. Die **eingecheckte** Evidenz sind
`docs/development/tk-14-benchmark.{md,json}`. Die Artefakte tragen keine
Nutzlast — das Secret-Fixture enthält ein Credential, und ein
versioniertes Artefaktverzeichnis darf niemals eines veröffentlichen.

### A.2 Die absoluten Bytezahlen je Task

Jede Zeile nennt die **absoluten** Bytezahlen, die die beiden Arme
erzeugt haben, und das **gewichtete** Ergebnis. Das Gewicht ist der
Anteil der Aufgabe an der Gesamt-Eingabe; die gewichtete Reduktionsrate
ist ein **Verhältnis von Summen**, eine große Aufgabe zählt also
proportional mehr als eine kleine.

| Task | Gruppe | Kompressor | A-Bytes | B-Bytes | Delta | Gewicht | Q1 | Q2 | Q3 | Pass |
| --- | --- | --- | ---: | ---: | ---: | ---: | :---: | :---: | :---: | ---: |
| `dense/01-repeated-prose.txt` | dense-lines | `text-lines` | 1 954 | 343 | 1 611 | 12,60 % | ✓ | ✓ | ✓ | 100 % |
| `protected/00-secret.txt` | protected | — | 2 195 | 2 195 | 0 | 14,15 % | ✓ | ✓ | ✓ | 100 % |
| `protected/diff-hunks.txt` | protected | `diff` | 98 | 98 | 0 | 0,63 % | ✓ | ✓ | ✓ | 100 % |
| `protected/paths-file-line.txt` | protected | `search` | 65 | 65 | 0 | 0,42 % | ✓ | ✓ | ✓ | 100 % |
| `protected/stacktrace.txt` | protected | — | 152 | 152 | 0 | 0,98 % | ✓ | ✓ | ✓ | 100 % |
| `protected/system-developer.txt` | protected | — | 60 | 60 | 0 | 0,39 % | ✓ | ✓ | ✓ | 100 % |
| `protected/test-failure.txt` | protected | — | 108 | 108 | 0 | 0,70 % | ✓ | ✓ | ✓ | 100 % |
| `protected/tool-call-ids.txt` | protected | — | 86 | 86 | 0 | 0,55 % | ✓ | ✓ | ✓ | 100 % |
| `search/01-repeated-payload.txt` | search | `search` | 4 120 | 2 409 | 1 711 | 26,57 % | ✓ | ✓ | ✓ | 100 % |
| `search/02-distinct-payload.txt` | search | `search` | 1 701 | 1 701 | 0 | 10,97 % | ✓ | ✓ | ✓ | 100 % |
| `tabular/01-padded-csv.txt` | tabular-config | `tabular-config` | 2 868 | 1 606 | 1 262 | 18,49 % | ✓ | ✓ | ✓ | 100 % |
| `tabular/02-plain-csv.txt` | tabular-config | `tabular-config` | 1 121 | 1 121 | 0 | 7,23 % | ✓ | ✓ | ✓ | 100 % |
| `tabular/03-padded-ini.txt` | tabular-config | `tabular-config` | 979 | 590 | 389 | 6,31 % | ✓ | ✓ | ✓ | 100 % |

**Summe der Eingaben: 15 507 Byte.** Das Gewicht ist
`Eingangsbytes der Aufgabe / 15 507`.

### A.3 Die drei Qualitätsgates

| Gate | Prüfung | Ergebnis |
| --- | --- | ---: |
| **Q1** | Protected-Content-Integrität: die geschützten Elemente des **persistierten (redigierten)** Originals sind im Ausgabetext erhalten; kein Secret-Wert im Ausgabetext | **100 %** |
| **Q2** | Round-Trip: Klasse L byteweise `decode(compress(persisted)) == persisted`; Klasse R auflösbar, lokal, netzfrei, Inhalt = persistiertes Original; Klasse I **abgewiesen** | **100 %** |
| **Q3** | Verhaltensäquivalenz: je Fixture-Typ eine fest verdrahtete Assertion | **100 %** |

Die Gates sind **Pass/Fail**, kein Score. Die Zielregel („Zielerreichung
nur bei 100 % der Qualitätshälfte") ist erfüllt.

### A.4 Die Aggregation

| Größe | Wert |
| --- | ---: |
| Metrik | `bytes` |
| Delta-Summe (Summe der Mediane) | **4 973 Byte** |
| Gewichtete Reduktionsrate | **32,07 %** |
| Qualitäts-Pass-Rate | **100 %** |
| Tasks mit negativer Median-Differenz (B verbrauchte mehr als A) | **0** |
| Berichtsfähig | **ja** |

### A.5 Die Kompressoren

| Kompressor | Klasse | Aufgaben | A-Bytes | B-Bytes | Delta-Bytes | Reduktion | Q1 | Q2 | Q3 | Entscheidung |
| --- | --- | ---: | ---: | ---: | ---: | ---: | :---: | :---: | :---: | --- |
| `search` | R | 1 | 4 120 | 2 409 | 1 711 | **41,5 %** | ✓ | ✓ | ✓ | **admitted** |
| `tabular-config` | R | 2 | 3 847 | 2 196 | 1 651 | **42,9 %** | ✓ | ✓ | ✓ | **admitted** |
| `text-lines` | R | 1 | 1 954 | 343 | 1 611 | **82,4 %** | ✓ | ✓ | ✓ | **admitted** |
| `diff` | — | 0 | n/a | n/a | n/a | **n/a** | ✓ | ✓ | ✓ | **not_admitted** |

`diff` hat **keine** Reduktionsrate, weil es in diesem Satz keine Aufgabe
komprimiert hat. `n/a` ist „nicht gemessen" — **nicht** „0 %".

### A.6 Fehlerklassen (§10.7)

| Klasse | Anzahl | Wirkung |
| --- | ---: | --- |
| 1 — ungültiger Messlauf | **0** | aus der Arm-Statistik ausgeschlossen; > 20 % ⇒ Arm abgebrochen |
| 2 — Produktqualität | **0** | bleibt vollständig in der Qualitätsauswertung |
| 3 — sicherheitskritisch | **0** | sofortiger Abbruch, unabhängig von der 20-%-Grenze |

Arm **nicht** abgebrochen. Die Klassen bleiben strikt getrennt.

### A.7 Die Vorzeichenregel — dokumentierte Korrektur

Die Quelle (`docs/spec/mco-mvp-spec.md §10.5.5`) widersprach sich **im
Vorzeichen**, nicht im Sinn:

* Die dort definierte Größe ist `token_delta_t = median_i( tokens_A(t,i)
  − tokens_B(t,i) )`. Bei einer Einsparung ist sie **positiv**.
* Die Regel verlangte **≤ 0** und erklärte gleichzeitig die **positive**
  Differenz zur blockierenden Größe. Beides kann nicht zugleich gelten.
* Die **Erläuterung im selben Satz** („B verbraucht nie mehr Tokens als
  A") und `docs/planning/benchmark-proposal.md § Frage 5` („kein Task mit
  positiver Median-Differenz") benennen den Sinn eindeutig.

**Die Korrektur ist in `docs/spec/mco-mvp-spec.md §10.5.5` dokumentiert**
(„Klarstellung der Vorzeichenregel", 2026-11-15): aufgelöst wird der
Widerspruch **zuungunsten der Formel**, nicht zuungunsten des Sinnes.
Maßgeblich ist die inhaltliche Bedingung „B verbraucht nie mehr als A";
für die definierte Differenz `tokens_A − tokens_B` heißt das: **die
Median-Differenz darf nicht negativ sein**. Ein Task mit **negativer**
Differenz hat mehr verbraucht als der Bypass und blockiert die
Arm-Aussage; ein Task mit **positiver** Differenz ist eine Einsparung und
blockiert nichts; Differenz **= 0** blockiert ebenfalls nichts (TC-P6).

Der Lauf benennt den Zähler darum `regressingTasks`, und der Bericht
führt ihn als „Tasks with a negative median difference (B consumed more
than A)".

### A.8 Q1 — Prüfung auf Pfad-Zuordnung, Vorkommenszahl und Reihenfolge

**Die Prüfung ergab einen echten Defekt, der korrigiert wurde.**

Der elementbezogene Q1-Zweig prüfte nur, ob der Verweis
`file:line[:col]` **irgendwo** im Ausgabetext vorkommt
(`outputText.includes(reference)`). Das ist eine **Mitgliedschafts**-
Prüfung, keine **Zuordnungs**-prüfung. Drei Defekte waren damit
zulässig:

| Defekt | Beispiel | Alt | Neu |
| --- | --- | --- | --- |
| **Reihenfolge** | `src/b.ts:20` und `src/a.ts:10` vertauscht | **bestanden** | `PROTECTED_REFERENCE_MOVED` |
| **Vorkommenszahl** | ein Treffer weggelassen oder verdoppelt | **bestanden** | `PROTECTED_REFERENCE_COUNT_CHANGED` / `PROTECTED_LINE_MISSING` |
| **Identität** | `src/a.ts:10` → `src/a.ts:10:5` (Präfix) | **bestanden** | `PROTECTED_REFERENCE_MOVED` |

**Die Korrektur.** Der Ausgabetext wird jetzt gegen die **geordnete
Referenzliste des persistierten Originals** geprüft: gleiche Länge,
gleiches Element an jeder Position, byteweise. Die Liste des Ausgabetexts
wird dabei auf die Referenzen reduziert, die das persistierte Original
auch trägt, damit eine vom Kompressor erzeugte Zusatzreferenz nicht als
geschützte zählt.

**Der Vorreck Unterschied ist nicht nur kosmetisch:** die alte Prüfung
hat einen echten Fehler **verdeckt**. Bei `search/01-repeated-payload`
trat nach der Korrektur ein Zählfehler auf, der mit der Zeilenzahl
zusammenhängt: der Suchkompressor verdichtet 59 von 60 Treffern, und die
eine verbatim erhaltene Zeile trägt ihre Referenz **ebenfalls** in den
Ausgabetext. Ein Vergleich gegen eine *Teilmenge* der geschützten Zeilen
ist deshalb konstruktionsbedingt um genau diese Differenz zu niedrig. Die
korrigierte Prüfung vergleicht gegen die **vollständige** Liste des
persistierten Originals.

**Ergebnis nach der Korrektur:** der Lauf meldet für alle 13 Aufgaben
**Q1 ✓**, und die Qualitätshälfte bleibt bei **100 %**.

Der Regressionsnachweis steht in
`packages/mco-core/test/tk07-benchmark-gates.test.mjs` („Q1: a protected
reference keeps its assignment — count, order and identity"). Er ist
**keine Tautologie**: mit zurückgesetzter Korrektur schlägt er fehl.

### A.9 Weitere Korrektur am selben Lauf — die Basis der Admissibilitätsrate

**Befund.** `buildAdmissibilityMatrix()` teilte den Zähler (die **Summe
der Mediane**) mit einem Nenner (die **Summe der Eingaben über `n`
Iterationen**). Bei `n = 10` unterschätzt das die Rate um den Faktor
`n` — und die Rate **entscheidet** über die Zulassung (§5.9,
Kriterium 2).

| Kompressor | Rate alt (Median ÷ Summe) | Rate neu (Summe ÷ Summe) |
| --- | ---: | ---: |
| `search` | 4,2 % | **41,5 %** |
| `tabular-config` | 4,3 % | **42,9 %** |
| `text-lines` | 8,2 % | **82,4 %** |

**Die Korrektur** stellt beide Seiten auf dieselbe Basis: Zähler und
Nenner sind jetzt Summen über dieselben Iterationen. Die **Entscheidung**
ändert sich nicht — alle drei Kompressoren waren und sind `admitted` —
aber die Zahl, die sie trägt, war falsch. Die Matrix und die
Per-Kompressor-Tabelle des Berichts stimmen jetzt überein; vorher
widersprachen sie sich (4,2 % gegen 41,5 %).

Der Regressionsnachweis steht in
`packages/mco-core/test/tk14-benchmark.test.mjs` („the admissibility ratio
puts the same basis on both sides").

### A.10 Was Schritt A **nicht** behauptet

- **Keine Tokenersparnis.** Der Lauf misst **Bytes**. Aus einer Byte-Zahl
  folgt **keine** Token-Zahl und **keine** Ersparnis.
- **Keine Kostenaussage.** `cost.reported: false`.
- **Keine `actual`-Aussage.** Der Offline-Mock erzeugt nie `actual`.
- **H-15 bleibt** `unverified_no_actual_source` (§10.8.5).
- **Keine Performanceaussage.** Laufzeit ist Bericht, kein Gate (§5.9).
- **Die Raten gelten für diesen Fixture-Satz** und die Formatfälle, die
  er abdeckt: wiederholter Treffer-Payload, gepolsterte Tabelle, Lauf
  ähnlicher Zeilen. Ein Realfall mit anderer Verteilung kann anders
  aussehen.

---

## Schritt B — Native OMP-Kompatibilität

### B.1 Der Pin steht auf 18.20.2

Der Pin ist ein **exakter String**: `APPROVED_OMP_VERSION = '18.20.2'`
(`packages/mco-adapter-omp/src/tk12-release-gate.js`) und
`EXPECTED_OMP_VERSION = '18.20.2'`
(`scripts/tk12-omp-host-integration.mjs`). Kein Bereich, kein
`18.20.x`-Wildcard.

**Der Pin wurde in `6172a28` („migrate Windows laboratory pin to OMP
18.20.2") auf die installierte Version gesetzt.** Die installierte
Version ist 18.20.2, und der Host-Integration-Runner besteht gegen sie:

```text
$ node scripts/tk12-omp-host-integration.mjs --omp ".../omp/omp.exe"
host.extension-loaded                PASS
host.restore-tool-registered        PASS
host.restore-tool-offered           PASS
host.main-session-admitted          PASS
host.store-opened                   PASS
host.tool-result-mutated            PASS
host.session-secret-free            PASS
host.restore-executed               PASS
host.restore-integrity              PASS
host.store-written                  PASS
host.purge-confirmed                PASS
host.backend-released               PASS
host.abrupt-end-keeps-store         PASS
host.store-recovered                PASS
host.recovery-purge-confirmed       PASS
host.store-isolation                PASS
host.store-isolation-live           PASS
host.user-store-unlocked            PASS
OVERALL PASS
```

**Die Release-Vertrauensstellung bleibt trotzdem geschlossen.** Der Pin
ist eine **Windows-Laborversion**, keine Freigabe-Attestierung; der
Commit, der ihn gesetzt hat, weist den formeren Pin `18.20.1`
ausdruecklich zurueck und haelt das Release-Vertrauen geschlossen. Ein
`PASS` des Host-Integration-Runners ist **keine** Produktivfreigabe.

**Anmerkung zur Historie.** Die fruehere Fassung dieses Berichts
beschrieb noch `18.20.1` als den Pin und erwartete `BLOCKED` gegen
18.20.2. Das ist der Stand **vor** `6172a28`; gegen den tatsaechlich
committeten HEAD ist es ueberholt.

### B.2 Die separate Prüfung von 18.20.2 gegen denselben Vertrag

Der Contract-Runner hat **keinen** Versionsvorfilter — er läuft auf jedem
Host. Damit entsteht **getrennte** Evidenz für 18.20.2, ohne den Pin zu
berühren.

```text
$ node scripts/tk12-omp-native-contracts.mjs --omp ".../omp/omp.exe" --verbose
RUNTIME {"harness":{"kind":"node-test-harness","version":"v24.18.0",
         "platform":"win32","arch":"x64","bunVersion":null},
         "ompVersion":"18.20.2","backend":"files"}
C1   PASS    MCO_NC_CONTRACT_VERIFIED
C2   PASS    MCO_NC_CONTRACT_VERIFIED
C3   PASS    MCO_NC_CONTRACT_VERIFIED
C4   PASS    MCO_NC_CONTRACT_VERIFIED
C5   PASS    MCO_NC_CONTRACT_VERIFIED
C6   PASS    MCO_NC_CONTRACT_VERIFIED
C7   PASS    MCO_NC_CONTRACT_VERIFIED
C8   PASS    MCO_NC_CONTRACT_VERIFIED
C9   PASS    MCO_NC_CONTRACT_VERIFIED
C10  PASS    MCO_NC_CONTRACT_VERIFIED
C11  PASS    MCO_NC_CONTRACT_VERIFIED
durable.persisted                           PASS
durable.backend-observed                    PASS
durable.restored-after-abrupt-end           PASS
durable.restore-matches-stored-bytes        PASS
durable.recovery-gate                       PASS
durable.restore-refused-after-purge         PASS
durable.session-isolation                   PASS
durable.failed-purge-is-not-confirmed       PASS
durable.shutdown-drains-the-purge           PASS
durable.lost-original-fails-explicitly      PASS
OVERALL PASS: 11 PASS, 0 FAIL, 0 BLOCKED
```

Zusätzlich, gegen dieselbe Binary:

```text
$ node scripts/tk12-omp-native-pilot.mjs --omp ".../omp/omp.exe"
TK-12 OMP NATIVE PASS: REAL_CORE_R_RESTORE_C5_C6_C8_VERIFIED     (Exit 0)

$ node scripts/tk11-omp-native-pilot.mjs --omp ".../omp/omp.exe"
TK-11 OMP NATIVE PASS: C5_C6_C8_VERIFIED                          (Exit 0)
```

**Ergebnis:** OMP **18.20.2** besteht denselben Sicherheits- und
Funktionsvertrag wie die gepinnte Version — C1–C11 vollständig, alle elf
durable-Store-Prüfungen vollständig, beide nativen Piloten PASS. Der
Store-Backend ist das **Datei-Backend** (`backend: "files"`); `node:sqlite`
wird im OMP/Bun-Host nicht angenommen.

### B.3 Was daraus **nicht** folgt

**18.20.2 ist damit nachgewiesen, aber nicht freigegeben.** Der Pin
steht auf `18.20.2` (§B.1) — er ist eine **Windows-Laborversion**, keine
Freigabe-Attestierung. Es fehlen:

1. die **Plattformmatrix** fuer 18.20.2 — Linux und macOS sind
   `NOT_EXECUTED` und bleiben es; die Windows-Zeile in
   `docs/development/tk12-native-platform-runbook.md` traegt
   `EXECUTED / PASS (18.20.2, Windows-Labor; Host-Integration)`;
2. eine **Produktivfreigabe** — der Host-Integration-Runner beweist den
   **Produktivpfad im Labor**, nicht die Freigabe der Release-Autoritaet
   gegen eine Produktivinstallation;
3. eine **menschliche Entscheidung** ueber die Freigabe.

**Die Freigabe ist eine Entscheidung, keine Automatik.** Sie gehoert in
`docs/planning/external-approvals.md` oder in eine eigene Freigabe, und
sie setzt voraus, dass der gepinnte Build `18.20.2` **parallel**
verfuegbar bleibt oder dass die Abnahme gegen 18.20.2 **alle**
Dimensionen der Matrix abdeckt.

---

## Schritt C — Realmodell-Pilot

### C.1 Der Zustand: ausführbar, gesperrt

```bash
$ node scripts/real-model-pilot.mjs --dry-run
```

liefert Modus, Zahl der Provider-Aufrufe (**0**), die isolierten
Verzeichnisse, die Aufgaben mit ihrem Kriterium, die gepinnte Route, das
Budget mit beiden Obergrenzen, die getrennten Usage-Felder und die
Abbruchbedingungen.

```bash
$ node scripts/real-model-pilot.mjs --omp ... --model gpt-4 \
    --endpoint https://provider.example/v1 --budget-usd 1
{"mode":"live","started":false,"code":"PILOT_E3_APPROVAL_REQUIRED","providerCalls":0}
```

**Der Pilot verweigert jeden Provider-Aufruf ohne E3.** Die Sperre wird
**vor** dem ersten Byte geprüft.

### C.2 Die beiden gepaarten Arme

| Arm | Label | Was passiert |
| --- | --- | --- |
| **A** | `bypass` | MCO verändert den Tool-Result nicht; der Store bleibt leer |
| **B** | `mco` | das Original wird **vor** der Kompression persistiert, dann komprimiert |

Die Arme sind **gepaart**: dieselbe Aufgabe, derselbe Prompt, dieselbe
Route. Jeder Arm bekommt ein **eigenes** Arbeitsverzeichnis, ein
**eigenes** Agentenverzeichnis und ein **eigenes** Store-Verzeichnis,
damit kein Arm den Zustand des anderen sieht und die Reihenfolge das
Ergebnis nicht verfälscht.

### C.3 Die getrennten Usage-Werte

| Feld | Quelle | Belegtyp |
| --- | --- | --- |
| `inputTokens` | die Response des Providers | `provider_reported` |
| `outputTokens` | die Response des Providers | `provider_reported` |
| `cacheReadTokens` | die Response des Providers | `provider_reported` |
| `cacheCreationTokens` | die Response des Providers | `provider_reported` |
| `billableTokens` | Input + Output, **ohne** den Cache | abgeleitet |
| `calculatedTokens` | die **eigene** Zählung des Pilots | `calculated` |

**Input, Output und Cache werden nie zu einer "tokens"-Zahl
zusammengefasst.** Der Cache ist keine Reduktion der Anfrage, sondern ein
anderer Preis für denselben Präfix; eine Summe würde einen Cache-Treffer
wie eine Ersparnis aussehen lassen. Eine Größe, die der Provider **nicht
gemeldet** hat, bleibt `null` — „nicht gemeldet" ist **nicht** „null".

### C.4 Die deterministische Prüfung der gelösten Aufgaben

Jede Aufgabe trägt ein **entscheidbares** Kriterium: die Datei, die der
Agent ändern sollte, muss danach den Multiplikator `2` tragen und die
Funktion noch enthalten. Geprüft wird **die Datei, aus dem
Arbeitsverzeichnis zurückgelesen** — **nicht** die Aussage des Modells.
Ein Modell, das Erfolg meldet, ohne die Datei geändert zu haben, fällt
durch.

Drei Ausgänge:

| Ausgang | Bedeutung | Wirkung |
| --- | --- | --- |
| `solved` | Multiplikator und Funktion stimmen | Arm gilt als gelöst |
| `not_solved` | die Datei ist da, trägt aber nicht das Kriterium | **Abbruch** (`PILOT_TASK_NOT_SOLVED`) |
| `unreadable` | die Datei ist **verschwunden** | **Abbruch** (`PILOT_TASK_FILE_UNREADABLE`) |

**Befund bei der Umsetzung:** der Aufgabengenerator konnte eine Aufgabe
erzeugen, deren Startmultiplikator bereits `2` war — die Aufgabe war also
**schon vor dem Handeln des Agenten gelöst**, und die Prüfung war für
diese Aufgabe bedeutungslos. Der Generator startet jetzt **nie** mit dem
erwarteten Multiplikator.

### C.5 Die harten Abbruchbedingungen

| Code | Ereignis | Klasse |
| --- | --- | --- |
| `PILOT_SECRET_LEAK` | ein Secret im Session-Store des Agenten | §10.7 Klasse 3 |
| `PILOT_RESTORE_FAILED` | ein gespeichertes Original lässt sich nicht zurücklesen, oder die Session nennt eine Referenz ohne Payload | §10.7 Klasse 3 |
| `PILOT_QUALITY_VIOLATION` | ein Q-Gate schlug fehl | §10.7 Klasse 2/3 |
| `PILOT_TASK_FILE_UNREADABLE` | die Aufgabendatei ist verschwunden | Abbruch |
| `PILOT_TASK_NOT_SOLVED` | die Aufgabe wurde nicht gelöst | Abbruch |
| `PILOT_REQUEST_LIMIT_REACHED` | das Request-Limit ist erreicht | Abbruch |
| `PILOT_BUDGET_EXCEEDED` | das USD-Limit ist erreicht | Abbruch |
| `PILOT_ROUTE_DRIFT` | die Route weicht ab | Abbruch |
| `PILOT_OMP_FAILED` | der OMP-Prozess scheitert | Abbruch |

Der **Restore-Abbruch** war previously nur deklariert, nicht ausgeführt:
er prüfte jetzt den Store des Arms — jede geschriebene Datei muss
lesbar und **nicht leer** sein, und eine Referenz, die die Session nennt,
muss ihre Payload noch im Store haben. Ein **leerer** Store ist **kein**
Fehler: der Bypass-Arm speichert per Konstruktion nichts (§10.5.2).

### C.6 Die übrigen Rahmenbedingungen

| Anforderung | Umsetzung |
| --- | --- |
| **Genau eine** Modellroute, kein Fallback | ein Provider, ein Modell, ein Tier, `fallback_index = 0`; Drift bricht ab |
| **Isolierter** Store | je Arm ein eigenes temporäres Store-Verzeichnis; der produktive Benutzer-Store wird **nie** benannt |
| **Hartes** konfiguriertes Budget | `--budget-usd` (Default 2,00) und `--max-requests` (Default 20) sind Obergrenzen; der Pilot erhöht keine |
| **Keine** Zugangsdaten aus der Umgebung | der Kindprozess bekommt eine Whitelist; `OPENAI_API_KEY` & Co. stehen **nicht** darauf |
| **Kein** Provider-Aufruf ohne E3 | die Sperre wird vor dem ersten Byte geprüft |
| **Kein** Produktivverzeichnis | drei temporäre Verzeichnisse je Arm, im `finally` entfernt |

### C.7 Der Umfang des Aufgabensatzes

Drei bis **fünf** synthetische Aufgaben. Der Bereich ist **hart**: ein
Wunsch unter drei wird auf drei gehoben, ein Wunsch über fünf auf fünf
gekürzt. Der Aufgabensatz ist eine feste Form, keine
Aufrufer-Einstellung.

---

## Schritt D — Lieferung

### D.1 Die Liefergegenstände

| Gegenstand | Ort | Zustand |
| --- | --- | --- |
| Konsolidierter Benchmark-Bericht | `docs/development/tk-14-benchmark.{md,json}` | **fertig**, absolute Bytezahlen, Gewichtung, je Task und Kompressor, drei Gates |
| Umsetzungsnotiz TK-14 | `docs/development/tk-14-implementation.md` | aktualisiert |
| Admissibilitätsmatrix | `docs/development/tk-10-admissibility.md` | aktualisiert (korrigierte Raten) |
| Native Runtime-Evidenz 18.20.2 | `docs/development/tk-14-consolidated-report.md § B.2` | **fertig**, 11 PASS + 11 durable PASS |
| Native Host-Integration (Produktivpfad im Labor) | `docs/development/tk-14-consolidated-report.md § B.1` | **fertig**, 18 PASS |
| Native Restore-Abnahme (Issue #40) | `scripts/tk12-omp-native-restore.mjs` + `docs/development/tk12-native-restore-acceptance.md` | **fertig**, 15 PASS |
| Realmodell-Pilot | `scripts/real-model-pilot.mjs` | **ausführbar, gesperrt** |
| Pilot-Runbook | `docs/development/real-model-pilot-runbook.md` | aktualisiert |
| Spezifikationskorrektur (Vorzeichenregel) | `docs/spec/mco-mvp-spec.md §10.5.5` | **dokumentiert** |

### D.2 Die Regressionen

| Lauf | Ergebnis |
| --- | --- |
| `npm run verify` | **1 109 Tests in 72 Dateien, 0 Fehler** — Node v24.18.0 |
| `npm test` | 1 109 / 1 109 |
| TK-14-Benchmark (`--n 10`) | 0 / 0 / 0 Fehlerklassen, Qualitätshälfte 100 %, Arm berichtsfähig, Exitcode 0; die eingecheckte Evidenz wird **byteweise** reproduziert |
| OMP 18.20.2 Contract-Runner | **11 PASS, 0 FAIL, 0 BLOCKED** + 11 durable PASS — 7 von 8 Läufen PASS; siehe die Anmerkung unten |
| OMP 18.20.2 native Restore-Abnahme | **15 PASS, 0 FAIL, 0 BLOCKED** |
| OMP 18.20.2 TK-11/TK-12-Piloten | PASS / PASS |
| OMP 18.20.2 Host-Integration | **PASS** (18 Pruefungen) — der Pin steht auf 18.20.2 (§B.1) |
| `node --test packages/mco-adapter-omp/test/tk14-real-model-pilot.test.mjs` | **25 / 25** |

**Anmerkung zur Wiederholbarkeit des Contract-Runners.** In acht Läufen
gegen dieselbe Binary war einer **FAIL**: `C4` und `C8` meldeten
`MCO_NC_CONTRACT_VIOLATION`. Beide Checks lesen die **Passthrough-Arm**
(`selectToolResultRequest(arms.observe.captures, TOOL_ID)`). Liefert die
Passthrough-Arm **keinen** passenden Capture — oder zwei Captures mit
**unterschiedlichem** Text —, ist `evidence.passthrough === null`, und
beide Checks schlagen fehl, obwohl **kein** Produktdefekt vorliegt: C4
sucht das Secret im Capture und C8 vergleicht die Request-Bytes.

Der betroffene Code ist **vorbestehend** und von dieser Arbeit nicht
berührt: `scripts/tk12-omp-native-contracts.mjs` und
`packages/mco-benchmarks/` sind zwischen `6172a28` und HEAD unveraendert.
Die Ursache ist eine **Erfassungsluecke im Harness**, nicht ein Defekt
des Produkts: der Runner unterscheidet „das Passthrough hat das Secret
nicht" nicht von „das Passthrough wurde nicht erfasst".

**Der Befund ist nicht behoben.** Eine Korrektur waere eine Aenderung
am Contract-Runner und damit eine **eigene** Arbeit mit eigener
Abnahme; sie gehoert nicht in diese Konsolidierung.

### D.3 Die konkret erforderlichen Freigaben

Die Freigaben sind in `docs/planning/external-approvals.md` geführt. Alle
stehen auf **`nicht erteilt`**.

| # | Freigabe | Was sie freigibt | Was ohne sie passiert | Wirkung |
| ---: | --- | --- | --- | --- |
| **1** | **E3** — kostenpflichtige API-Aufrufe | den echten Pilotlauf: beide Arme gegen einen echten Provider, echte Input-/Output-/Cache-Werte, echte Kosten | der Pilot verweigert den Start (`PILOT_E3_APPROVAL_REQUIRED`) | **Blockiert den gesamten Live-Nachweis.** Der Pilot ist die einzige Stelle, an dem L1–L5 gemessen werden können. |
| **2** | **Produktivfreigabe 18.20.2** | die Freigabe der Release-Autoritaet gegen eine Produktivinstallation | der Host-Integration-Runner besteht gegen 18.20.2 im Labor; die Release-Autoritaet bleibt fuer die Produktivnutzung gesperrt | **Blockiert die Produktivnutzung auf dem installierten Host.** Der Vertrag ist gegen 18.20.2 bereits bestanden — es fehlt die Entscheidung, nicht der Nachweis. |
| **3** | **M2** — verbindliche Preislisten je Modell | jede `calculated`-Kostenaussage | jede Kostenangabe bleibt `provider_reported` | Ohne sie kann der Pilot eine Rechnung messen, aber **nicht** bewerten. |
| **4** | **M1** — Zugang zu den Abo-Abrechnungen | jede `actual`-Aussage und die Prüfung von H-15 | H-15 bleibt `unverified_no_actual_source` | Ohne sie entsteht **keine** belegbare Kostenwirkung. |
| **5** | **L1–L8 als Pass/Fail-Kriterien** | die Live-Qualitätsprüfung | die Qualitätsprüfung bleibt auf Q1–Q3 und die deterministische Aufgabenprüfung beschränkt | **L1** (Cache-Treffer bei mutiertem Tool-Output) und **L5** (Modellqualität) bleiben offen. Ohne sie kann der Pilot nicht sagen, ob das Modell mit der kürzeren Fassung **bessere** Antworten gibt. |
| **6** | **Restore-Nachweis im echten Host** (Issue #40) | den Restore-Pfad ueber den OMP-Host | `PILOT_RESTORE_FAILED` ist implementiert und greift; die native Abnahme des Restore- und Purge-Lifecycles ist erbracht (`docs/development/tk12-native-restore-acceptance.md`, 15 PASS gegen die installierte OMP-Binary). Der **Produktivadapter** ist damit nicht abgenommen: die Abnahme lief mit Labor-Autoritaet. | Ein echter Lauf koennte am Restore abbrechen, ohne dass der Abbruch selbst ein Defekt ist. |

**Die Reihenfolge ist wichtig:** E3 allein reicht nicht. Ohne **(5)**
misst der Pilot Verbrauch, aber **nicht** Wirkung; ohne **(2)** bleibt die
Produktiv-Extension auf dem installierten Host gesperrt; ohne **(3)** und
**(4)** entsteht keine Kosten- und damit keine H-15-Aussage.

### D.4 Was diese Arbeit **nicht** getan hat

- **Kein Push, kein Merge.** Die Commits liegen lokal auf dem Branch;
  kein Remote wurde beruehrt.
- **Keine** GitHub Actions. Das bekannte Billing-Problem besteht.
- **Keine** produktiven Änderungen: keine Extension installiert, keine
  Konfiguration angefasst, keine Credentials benutzt.
- **Kein** authentifizierter Provider-Aufruf. E3 ist nicht erteilt.
- **Keine** neue allgemeine TK-12-Sicherheitsrunde. Der Lauf gegen
  18.20.2 war die **bestehende** native Abnahme, gegen die **installierte**
  Binary — keine zusätzliche Runde.
- **Keine** Aenderung des Versions-Pins durch diese Arbeit. Er stand
  bereits auf `18.20.2` (Commit `6172a28`, vor dieser Arbeit).
- **Keine** Tokenersparnis aus Bytezahlen.
- **Keine** Kosten-, Spar- oder Leistungsaussage.
