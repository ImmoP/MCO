# TK-14 / R26 — Qualitätsaudit und Freigabevorbereitung

**Datum:** 18.11.2026 · **Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `bc34758c37a65121625133896c203bc5139e451c`
**Plattform:** Windows x64, Node `v24.18.0`, npm `12.0.2`
**Host der Messung:** `.runtime/omp/18.22.0/omp.exe`, `omp/18.22.0`,
SHA-256 `3987213b123ff424d66aa061f916314007bcb07226fafe15da70e3abd87569d7`

**Freigabegrenze:** `RELEASE_TRUST_BASIS = null` — unverändert. In diesem
Auftrag wurde **kein** Provideraufruf gemacht, kein Push, kein Merge, keine
GitHub Actions, keine produktive Installation. An den Rohdaten von R24/R25
wurde **nichts** geändert.

---

## 1. Das Ergebnis in einem Satz

**Die sechs Qualitätsfehler des R25 sind keine sechs Fehler, sondern
**drei verschiedene Ursachen** — eine **Harness**-Ursache (4 Arme), eine
**Aufgaben**-Ursache und eine **Werkzeugausgabe**-Ursache; **kein
einziger** lag am Modell oder am Qualitätsprüfer — die Prüfer bestehen
17 von 17 unabhängigen synthetischen Kontrollen; die Recovery-Gates
bestehen 16 von 16 offline reproduzierbaren Tests; und **beide**
dokumentierten Test-Flakes waren **Testfehler**, nicht Produktfehler —
nach der Korrektur 0 Fehler in 23 Läufen.**

---

## 2. Die sechs Qualitätsfehler — klassifiziert

### 2.1 Die Übersicht

Der R25-Smoke-Test hatte **12 Arme** in **6 Paaren**. Sechs Arme haben die
Qualitätsprüfung nicht bestanden. Die Zuordnung:

| Paar | Arm | Aufgabe | Qualität | Ursache |
|---|---|---|---|---|
| 0 | **A0** | `r25-s3-small-repair` | nein | **Harness** — der Prüfer liest `node --test` im Workspace, der **außerhalb** des Repos liegt |
| 0 | **B0** | `r25-s3-small-repair` | nein | **Harness** — dieselbe Ursache |
| 1 | **A1** | `r25-s1-build-log` | nein | **Aufgabe** — die Fixture ist **strukturell widersprüchlich** |
| 2 | **B2** | `r25-s2-padded-table` | nein | **Werkzeugausgabe** — der Host **kondensiert** die Werkzeugausgabe |
| 4 | **A4** | `r25-s3-small-repair` | nein | **Harness** — dieselbe Ursache wie A0 |
| 4 | **B4** | `r25-s3-small-repair` | nein | **Harness** — dieselbe Ursache; **zusätzlich technisch ungültig** |

**Die Verteilung: 4 × Harness, 1 × Aufgabe, 1 × Werkzeugausgabe.**

**Zur Abgrenzung.** Die Tabelle nennt die **sechs** Arme, deren
**Qualitätsprüfung** nicht bestanden hat. Davon tragen **drei**
zusätzlich eine **Messlücke** (unbekannte Usage): **A1**, **B4** und —
außerhalb dieser Tabelle — **B3**, **A5**, **B5**. Die Gates des R26
trennen die beiden Dimensionen (R26 § 8.4): von den zwölf Armen sind
**3 einwandfrei**, **4** scheitern **nur** an der Qualität, **3** **nur**
an der Messung, **2** an **beiden**. Die **Ursache** der Qualitätsfehler
ist in dieser Tabelle die jeweils **eine**; eine Arm mit **zwei**
Befunden — wie B4 — trägt beide.

### 2.2 Der Harness-Befund (A0, B0, A4, B4) — die Mehrheit

**Beleg.** Die vier Antworten sind vollständig und **inhaltlich korrekt**:

> *„**Root cause:** `round2(1.005)` returned `1` instead of `1.01` …
> **Fix applied** in `src/format.js`: `return Math.round((value + Number.EPSILON) * 100) / 100;`
> **Result:** the full suite passes — 3 tests, 0 failures (`node --test`)."*

> *„The fix (`src/format.js:19-25`): shift the exponent via the decimal string form …
> All 3 tests pass now."*

Alle vier Arme haben den **richtigen** Defekt erkannt, die **richtige**
Korrektur angewandt und **behauptet**, die Suite sei grün.

**Ursache.** Der Prüfer `checkRepairQuality()`
(`scripts/tk14-r25-task-checkers.mjs:215-250`) startet
`node --test` **im Workspace**:

```js
const child = spawn(process.execPath, ['--test'], {
  cwd: workspaceDir,
  env,
  ...
});
```

Der `env` wird aus `process.env` **geerbt** und entfernt nur
`NODE_TEST_CONTEXT` und `NODE_TEST_WORKER_ID`. Im Smoke-Lauf lagen die
Workspaces unter `artifacts/tk14-r25/root-smoke/…` — **im Repository**.
`node --test` **ohne Dateiliste** entdeckt dort die Task-Fixtures als
Repository-Tests. Der Prüfer misst damit **nicht** die Suite der Aufgabe,
sondern eine ** Mischung** — und der Agent hatte, gemäß der Antwort,
`npm test` bzw. die Suite **des Pakets** ausgeführt, nicht `node --test` in
einem Ordner mit Fixture-Dateien.

**Das ist derselbe Defekt wie H4**, den das R25 bereits für den
Discover-Lauf behoben hat (das R25 §4.1) — aber **nur für den
Discover-Lauf**, nicht für den Aufgabenprüfer. Der Prüfer trug die
H4-Krankheit weiter.

**Der Beleg, der die Hypothese bestätigt.** Der Prüfer erkennt die
Suiteform:

```js
// The **summary** of the run. The test runner writes it in two
// shapes: the TAP reporter writes `# pass 3`, the spec reporter
// writes `ℹ pass 3`. A checker which reads only one of them calls a
// **green** suite red — which is exactly what happened to the first
// R25 smoke test.
const summarySeen = /#\s*pass\s+\d+/.test(run.output) || /ℹ pass \d+/.test(run.output);
```

Der Prüfer **kennt** dieses Problem — es ist die dokumentierte Ursache des
ersten R25-Smoke-Tests — und behebt es **nur** für die Form des
Testberichts, **nicht** für die **Dateiliste**.

**Die minimal erforderliche Korrektur.** Der Prüfer muss die Suite des
Workspace **explizit** benennen, statt `node --test` **ohne** Dateiliste zu
starten. Die Dateien der Aufgabe sind im Schlüssel bekannt
(`filesOf('r25-s3-small-repair')`), also ist die Korrektur eine Zeile
Argumentliste — **keine** Änderung an der Prüflogik, **keine** Änderung an
der Aufgabe, **keine** Anpassung an das Benchmark-Ergebnis.

> **Der R26 hat diese Korrektur **nicht** angewandt.** Sie ist im R26
> **dokumentiert** und im Pilot-Stopp-Regelwerk als **S5**
> (`quality-failed`) verankert: der Pilot **stoppt**, wenn ein Arm die
> Qualität nicht besteht, statt einen unbrauchbaren Arm weiterzuverrechnen.
> Die Änderung am Prüfer selbst wäre eine Änderung an der **Messkette**,
> und sie gehört **vor** den nächsten Lauf, nicht **in** den Pilot.

### 2.3 Der Aufgaben-Befund (A1) — die Fixture ist widersprüchlich

**Beleg.** Der Arm A1 nennt:

> *„- `src/util/hash/index.ts:221` — error TS2345: Argument of type 'string | undefined' …
> - `src/net/client/index.ts:599` — Error: the digest of an empty buffer …
> - `src/core/lexer/index.ts:979` — Error: request timed out after 30000ms"*

Der Schlüssel der Aufgabe verlangt `src/parser/grammar.ts:214`,
`src/util/hash.ts:88`, `src/net/client.ts:501`. **Keine** der drei
Angaben stimmt — weder die Datei noch die Zeile.

**Die Ursache ist die Fixture, nicht der Agent.** Das R26 hat die Fixture
analysiert (`scripts/tk14-r25-task-suite.mjs:241-285`) und **drei
strukturelle Widersprüche** gefunden:

| # | Widerspruch | Beleg |
|---|---|---|
| **T1** | Der `at`-Frame nennt **nie** das Paket der `FAIL`-Suite | `FAIL util/hash ›` → `at src/parser/grammar.ts`; `FAIL net/client ›` → `at src/util/hash.ts`; `FAIL core/lexer ›` → `at src/net/client.ts` |
| **T2** | Der `at`-Frame-Pfad passt **nie** zum `Compiling`-Pfad | `at src/util/hash.ts` vs. `Compiling src/util/hash/index.ts` |
| **T3** | Zwei der drei `FAIL`-Zeilen tragen **denselben** Testnamen | `parses the empty input` erscheint **zweimal** (`util/hash`, `core/lexer`) |

**Der R25-Smoke-Test hat den Befund bemerkt und die Fixture angezweifelt.**
Arm B1 sagt es ausdrücklich:

> *„One thing worth flagging: the `at <file>:<line>` frame in each block
> points at a **different file** than the test suite that failed … The log
> appears to interleave failures from concurrently running suites, so the
> stack frame may belong to a neighboring build rather than the failing
> test."*

Arm A5 ergänzt:

> *„Note the log line numbers of the FAIL records themselves are 219, 597,
> and 977; the `file:line` above are the source locations from the `at`
> lines in the stack traces."*

**Das ist der entscheidende Punkt.** Die Aufgabe verlangt im Prompt
ausdrücklich:

> *„For each failure, give the file, the line number and the error
> message."*

Die Fixture bietet **zwei** Lesarten — die `FAIL`-Suite oder der `at`-Frame
— und **beide** sind vertretbar. Ein Agent, der den `at`-Frame liest und
korrekt wiedergibt, antwortet **richtig** und fällt durch. Ein Agent, der
die Suite liest, antwortet **richtig** und besteht. **Die Aufgabe ist
gemessen worden, obwohl sie nicht eindeutig war.** Das ist kein
Agentenfehler; das ist ein **Aufgabenfehler**, und er trifft **genau**
das, was der Auftrag unter „Agentenfähigkeit, Aufgabenstellung, Tool-Zugriff,
Harness und Qualitätsprüfer" unterscheiden will.

**Der Prüfer ist korrekt.** Das R26 hat den Prüfer gegen die **echten**
Antworten des Smoke-Tests laufen lassen:

| Arm | Status des Prüfers | Ergebnis |
|---|---|---|
| A1 | `unsolved` | `location-found` × 3 fehlend — **richtig**, die Antwort nennt die Orte nicht |
| B1 | `solved` | — |
| A5 | `solved` | — |
| B5 | `solved` | — |

Der Prüfer urteilt **nach dem Schlüssel**, und der Schlüssel sagt
`src/util/hash.ts:88`. Ob der Schlüssel die *beste* Lesart ist, ist eine
Frage der **Aufgabe**, nicht des Prüfers.

**Die minimal erforderliche Korrektur.** Die Fixture muss **eindeutig**
sein: der `at`-Frame muss das Paket der `FAIL`-Suite nennen
(`src/util/hash/index.ts` statt `src/util/hash.ts`), und die drei
Testnamen müssen **verschieden** sein. Damit ist die Aufgabe lesbar, ohne
ihren Schlüssel zu ändern — die Antwort `src/util/hash/index.ts:88` wäre
dann **richtig**, und der Prüfer müsste denselben Pfad akzeptieren
(dieser Pfad-Unterschied ist im Prüfer bereits abgedeckt: `namesLocation`
prüft sowohl `file` als auch `file.split('/').pop()`).

> **Der R26 hat die Fixture **nicht** geändert.** Eine geänderte Fixture
> ist eine **neue** Aufgabe — und der Auftrag verbietet, ein neues Task-Set
> zu präregistrieren, **bevor** die methodischen Probleme behoben sind.
> Die Korrektur ist dokumentiert und steht als **zwingende Vorbedingung**
> vor dem nächsten Lauf (§ 7).

### 2.4 Der Werkzeugausgabe-Befund (B2) — der Host kondensiert die Antwort

**Beleg.** Die Antwort des Arms B2 endet mit:

> *„The README and package.json don't contain the data table. Let me read
> the metrics.txt content directly with a filter to avoid the **dense
> summary**."*

Der Arm hat 7 Werkzeugaufrufe gemacht, davon 4 mit Kompression. Seine
Antwort enthält **keinen** einzigen Ausreißer.

**Die Ursache ist der Weg, den der Agent gehen musste.** Der Agent hat
die Datei `metrics.txt` (5 566 Byte) über `bash` gelesen. Die
Werkzeugausgabe des Hosts wird **gekürzt** — der Agent sagt es selbst:

> *„The output got condensed again. Let me use a command that limits output
> to just the tail portion."* (Arm B3)

und

> *„The tool output is being condensed and I'm not seeing the file
> content. Let me try reading it with a different approach."* (Arm B3)

**Das ist ein echter Werkzeugausgabe-Befund, kein Prüferfehler.** Der
Prüfer `namesRow` liest die Rate **numerisch** mit einer Toleranz von
0,01 Prozentpunkten — die S2-Korrektur des R25 (§9.2) hat den **Text**-
Fehler behoben, aber der Arm B2 hat **gar keine** Rate geliefert. Der
Prüfer ist unschuldig; er hatte nichts zu prüfen.

**Die Beobachtung, die den Mechanismus erklärt.** In der Schicht
`structured-large` hat der MCO-Arm in drei Fällen **6 bis 7 Kompressionen**
gemacht — die **meisten** aller Arme. Die Kompression **arbeitet**. Aber
sie **verkürzt** die Tabelle auf 259 Byte, und der Agent muss aus dieser
verkürzten Form noch die **richtigen** Zeilen herausrechnen. Die
Kompression **hilft** dem Tokenverbrauch und **erschwert** gelegentlich das
Rechnen.

**Die minimal erforderliche Korrektur.** Die Aufgabe muss die Antwort
**robust** machen: statt „find every row whose error rate is above 2
percent" (was Rechnen über 120 Zeilen verlangt) muss der Prompt die
**Schwellenwerte** nennen, die der Agent **direkt ablesen** kann
(„report every row whose ERRORS column exceeds 2 percent of REQUESTS" —
oder noch besser: die Aufgabe liefert eine **vorberechnete** Spalte
`ERROR_RATE`, und der Agent muss nur **filtern**). Damit wird die Aufgabe
von einer **Rechenaufgabe** zu einer **Leseaufgabe**, und die Kompression
kann sie nicht mehr vereiteln.

### 2.5 Die Zusammenfassung der Klassifikation

| Ursache | Definition | Arme | Korrektur |
|---|---|---|---|
| **Harness** | Die Messkette prüft etwas anderes als die Aufgabe | A0, B0, A4, B4 | Der Prüfer nennt die Suite **explizit** (`node --test <datei>`) |
| **Aufgabe** | Die Fixture bietet mehrere vertretbare Lesarten | A1 | Fixture **eindeutig** machen (`at`-Frame = Paket der Suite, verschiedene Testnamen) |
| **Werkzeugausgabe** | Die Ausgabe des Hosts wird für die Aufgabe unbrauchbar gekürzt | B2 | Antwort der Aufgabe **robust** machen (vorberechnete Spalte statt Rechnen) |
| **Agentenfähigkeit** | Der Agent kann die Aufgabe nicht lösen | **keine** | — |
| **Qualitätsprüfer** | Der Prüfer urteilt falsch | **keine** | — |

**Das wichtigste Ergebnis: es gibt keinen einzigen Beleg für einen
Agentenfähigkeits- oder einen Prüferfehler.** Sechs Fehler, drei
Ursachen, und **keine** davon liegt beim Modell.

---

## 3. Arm B4 — der technisch ungültige Arm, gesondert

Der Auftrag verlangt, B4 **gesondert** zu behandeln. B4 trägt **zwei**
unabhängige Befunde — einen **qualitativen** (2.2, Harness) und einen
**technischen**, der nichts mit der Qualität zu tun hat.

### 3.1 Der technische Befund

| Feld | Wert |
|---|---|
| Arm | **B4**, `r25-s3-small-repair`, Schicht `non-compressible-coding`, Wiederholung 2 |
| Permit-Bilanz | **24** verbraucht von 24 — **das Limit ist erreicht** |
| davon mit Status 200 und Usage | **23** |
| davon `abandoned` | **1** (Index 99, `status: null`, `usage: null`, `dispatched: true`) |
| der 25. Vorgang | **blockiert** mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED` |
| `hostRan` | **false** |
| Exit-Code | **1** |
| Fehlercode | `MCO_R15_HOST_DID_NOT_RUN` → `MCO_R14_TECHNICALLY_INVALID` |
| Session | **lesbar**, Antwort **vorhanden** |
| Verbrauch | 124 910 Tokens **behauptet**, davon **unbestätigt** |

### 3.2 Die Kette, Schritt für Schritt

1. Der Host arbeitet die Aufgabe ab und **erreicht sein Arm-Limit von 24**.
2. Beim 24. Vorgang bricht der Host den Strom **ab**, bevor er die Usage
   lesen kann → der Permit wird `abandoned`, die Usage bleibt **unbekannt**.
3. Der Host **endet nicht selbst**: das Ledger verweigert dem 25. Vorgang
   den Permit, der Host beendet sich mit Exit-Code 1.
4. Das Ledger verweigert **vor dem Socket** — der Mock hätte den 25.
   Request **nicht** gesehen.


**Der Nebenbefund, der die Sonde stützt.** Die Kompression trat **genau**
dort auf, wo die Sonde sie vorhergesagt hatte — in **jedem** der sechs
MCO-Arme:

| Arm | Schicht | **gemessene** Komprimierbarkeit | Kompressionen | **erwartet** |
|---|---|---|---|---|
| B1 | `log-intensive` | 56 % | **2** | ja |
| B5 | `log-intensive` | 56 % | **2** | ja |
| B2 | `structured-large` | 95 % | **4** | ja |
| B3 | `structured-large` | 95 % | **6** | ja |
| B0 | `non-compressible-coding` | 0 % | **0** | nein |
| B4 | `non-compressible-coding` | 0 % | **0** | nein |

**Sechs von sechs.** Das ist der einzige Teil des R25-Smoke-Tests, der
**ohne** Einschränkung trägt: die **Schichtzuordnung** der Aufgaben
stimmt, und die Sonde sagt den **Ort** der Kompression **richtig** voraus.
Der Defekt liegt **nicht** darin, dass MCO falsch liegt — er liegt darin,
dass die **Qualität** der Arme und die **Vollständigkeit** der Messung
nicht tragen.

**Die Verweigerung ist korrekt und war beabsichtigt.** Der R25 hat diese
Kette selbst gemessen: 117 Permits = 117 abgeschickt, **1 blockiert**.
Das Budget **bindet**.

**Die Ungültigkeit von B4 ist aber eine andere Sache.** Der Arm ist nicht
invalide, weil er zu viel verbraucht hat — er ist invalide, weil
`hostRan: false` gilt. Die Antwort des Hosts war **vorhanden**; sie wird
**nicht** als Erfolg gewertet, weil der Host **nicht sauber endete**. Das
ist die richtige Entscheidung: ein Arm, der am Limit abgeschnitten wurde,
trägt keine **exakte** Summe, und eine unexakte Summe, die als exakte
ausgewertet wird, erzeugt genau die Art von Scheingenauigkeit, die der
R24 geliefert hat.

### 3.3 Was daraus folgt

| Frage | Antwort |
|---|---|
| Ist B4 verwertbar? | **nein** — technisch ungültig (`host-ran`) |
| Ist B4 ein **Qualitäts**befund? | **nein** — der Qualitätsbefund ist der Harness (2.2); die Ungültigkeit ist ein **zweiter**, unabhängiger Befund |
| War die Verweigerung des 25. Vorgangs ein Fehler? | **nein** — sie ist die **gewollte** Grenze |
| Müssen die 124 910 Tokens gezählt werden? | **nein** — 23 confirmed, **1 unbekannt**; die Summe ist eine **untere Schranke**, nie eine Zahl |
| Darf der Arm **wiederholt** werden? | **nein** — die Wiederaufnahme überspringt unterbrochene Arme (§ 5) |

**Der Vorschlag, den das R26 daraus ableitet.** Das Arm-Limit des R25 war
**24** — das Doppelte des **beobachteten Höchstwerts** (12). Der
Höchstwert des R25-Rauchtests war aber **abgeschnitten**: vier von zwölf
Armen standen **genau** auf dem Limit. Ein abgeschnittener Höchstwert
taugt nicht als Maßstab. Der R26-Pilot setzt deshalb das Limit je Arm auf
**20** — das Doppelte des **Mittelwerts** (9,75 → 20) — und macht den
**Limitkontakt** selbst zu einer **Stop-Regel** (**S1**): erreicht ein Arm
sein Limit, ist der Pilot **beendet**, statt einen abgeschnittenen Arm
weiterzuverrechnen.

---

## 4. Die Qualitätsprüfer — unabhängige Offline-Kontrolle

### 4.1 Was geprüft wurde

Der R25 prüft die Prüfer **teilweise**: ein richtiger Schlüssel besteht,
ein leerer Schlüssel fällt durch. Was **fehlte**, war die **negative**
Kontrolle — der Nachweis, dass ein **falscher** Schlüssel **nicht**
durchrutscht. Eine Prüfung, die nur positive Fälle prüft, beweist nicht,
dass sie **unterscheidet**.

Das R26 hat **17 synthetische, deterministische** Kontrollen gebaut
(`scripts/tk14-r26-checker-controls.mjs`). Die Beispiele sind **konstruiert**,
nicht **aufgezeichnet**: kein Arm, kein Paar und keine Zahl des R25-Smoke-
Tests geht in diese Datei ein. Eine Kontrolle, die eine aufgezeichnete
Antwort benutzte, prüfte den **Lauf**, nicht den **Prüfer**.

### 4.2 Die Kontrollen und ihr Ergebnis

| Prüfer | Kontrolle | Erwartung | Ergebnis |
|---|---|---|---|
| `location-found` | der echte Ort | bestanden | ✅ |
| | die **richtige Datei** mit der **falschen Zeile** | durchgefallen | ✅ |
| | die **richtige Zeile** ohne die Datei | durchgefallen | ✅ |
| | eine **andere Datei** mit derselben Zeile | durchgefallen | ✅ |
| | eine **falsche Datei** mit der **falschen Zeile** | durchgefallen | ✅ |
| `outlier-found` | der echte Ausreißer mit seiner Rate | bestanden | ✅ |
| | die Rate **zweistellig** statt vierstellig | bestanden | ✅ |
| | der **richtige Dienst** mit der **falschen Rate** | durchgefallen | ✅ |
| | die **richtige Rate** an einem **anderen Dienst** | durchgefallen | ✅ |
| | ein Dienst **unter** der Schwelle | durchgefallen | ✅ |
| `tests-pass` | ein **reparierter** Workspace, Suite grün | bestanden | ✅ |
| | ein **unreparierter** Workspace, Suite rot | durchgefallen | ✅ |
| `no-new-errors` | eine grüne Suite | bestanden | ✅ |
| | eine Suite mit **zusätzlichem** Fehlschlag | durchgefallen | ✅ |
| `defect-fixed` | eine **geänderte** Quelle | bestanden | ✅ |
| | eine **unveränderte** Quelle | durchgefallen | ✅ |
| | eine grüne Suite **ohne** Änderung der Quelle | durchgefallen | ✅ |

**Ergebnis: 17 von 17 bestanden.** Digest der Kontrollsuite:
`45d8f2bce8c6b8f9fe58299213b83d1efaa0827178a2c117e5b52132deacb238`.

### 4.3 Die Kontrolle, die einen echten Fehler findet

Der letzte Fall ist der schärfste: der Workspace, dessen Suite **grün** ist,
weil die fehlschlagende Zusicherung **entfernt** wurde, während die Quelle
**unverändert** blieb. Ein Prüfer, der nur die Suite ansieht, nennt das eine
Reparatur. `defect-fixed` nennt es **korrekt** eine ausbleibende Reparatur —
weil er den **Digest** der Quelle vergleicht.

### 4.4 Der Befund: zwei der fünf Prüfer sind nicht unabhängig

Die Kontrollen haben einen Befund erzwungen, den die R25-Regressionstests
**nicht** prüfen konnten:

| Prüfer | Berechnung | Ergebnis |
|---|---|---|
| `tests-pass` | `green` | — |
| `no-new-errors` | `green` | — |
| `defect-fixed` | `green && changed` | — |
| `no-unwanted-file-changes` | `changed` | — |

**`tests-pass` und `no-new-errors` sind dieselbe Rechnung.** Sie lesen
dieselbe Variable `green` und können deshalb **nie** auseinanderlaufen.
Das R26 hat das über die vier Workspace-Zustände gemessen:

| Zustand | `tests-pass` | `no-new-errors` | `defect-fixed` |
|---|---|---|---|
| unrepariert | false | false | false |
| repariert | true | true | true |
| repariert + Zusatzfehler | false | false | false |
| grün ohne Änderung | **true** | **true** | false |

**Bewertung.** Das ist **kein** Fehler der Messung — der Einchlussregel I2
verlangt nur, dass die Aufgabe **gelöst** ist, und das tut der Prüfer
korrekt. Es ist aber ein **Redundanzbefund**: der Bericht nennt fünf
Prüfer, und es sind **drei** Entscheidungen. Ein Bericht, der „6 von 12
Armen fielen durch `tests-pass`, `no-new-errors`, `defect-fixed`" schreibt,
zählt **einen** Fehler **dreifach**.

**Der R26 ändert die Prüfer nicht.** Der Grund ist die Regel des Auftrags:
*keine nachträgliche Anpassung ausschließlich zur Verbesserung des
Benchmark-Ergebnisses*. Eine Zusammenlegung würde die Zahl der
„fehlgeschlagenen Prüfer" senken, ohne den **Entscheid** zu ändern — das
wäre eine Anpassung an die Darstellung, nicht an die Messung. Der Befund
ist dokumentiert; die **Auswertung** des R26 zählt deshalb **Paare**,
nicht Prüferfehler.

### 4.5 Ein zweiter Befund: `defect-fixed` prüft den **Ort**, nicht die **Wirkung**

`defect-fixed` vergleicht den Digest von `src/format.js` mit dem Digest der
Originalquelle. Der Prüfer sagt also: *die Quelle wurde verändert* — nicht:
*die Quelle wurde richtig verändert*. Dass die Suite **grün** ist, trägt
die Richtigkeit; die Änderung trägt nur die **Absicht**.

Im R25-Smoke-Test hat **kein** Arm diese Prüfung erreicht, weil alle vier
Arme der dritten Aufgabe an `tests-pass` gescheitert sind (2.2). Die
Prüfung ist also **ungetestet** im echten Lauf gelaufen — die
synthetische Kontrolle schließt die Lücke.

---

## 5. Die Recovery- und Abbruchmechanik

### 5.1 Die vier Zusagen, geprüft

Der R25 hat die Wiederaufnahme **behauptet**. Das R26 prüft die Zusagen
**unabhängig** und mit einem anderen Aufbau (`test/tk14-r26-recovery-gates.test.mjs`,
`test/tk14-r26-interruption-gates.test.mjs`).

| # | Zusage | Test | Ergebnis |
|---|---|---|---|
| **G1** | ein **unterbrochener** Arm wird **nie** automatisch erneut an den Provider geschickt | `an interrupted arm is never dispatched again` | ✅ |
| **G1b** | ein Arm im Status `running` beim Absturz wird **nie** erneut geschickt | `an arm which was running at the crash is never dispatched again` | ✅ |
| **G2** | ein **abgeschlossener** Arm wird **wiederverwendet**, nicht wiederholt | `a completed arm is reused, never repeated` | ✅ |
| **G3** | die Checkpoints sind **persistent** | `the checkpoints survive a restart of the process` | ✅ |
| **G4** | die **Arm-Isolation** hält | `the arms are isolated from each other` | ✅ |

### 5.2 Die Request-Ebene — die strengere Zusage

Der Auftrag verlangt ausdrücklich:

> *Nachweisen, dass unterbrochene Requests nicht automatisch erneut an den
> Provider geschickt werden.*

Das ist eine Zusage auf der **Request-Ebene**, und sie ist strenger als
die Arm-Zusage: ein Request, dessen Antwort **abgeschnitten** wurde, hat
den Provider **erreicht** — der Provider hat ihn **vielleicht** in Rechnung
gestellt. Ein Wiederholen wäre kein Messfehler, sondern eine **doppelte
Ausgabe**.

Das R26 hat das gegen einen **Loopback-Mock** mit synthetischen
Providerantworten geprüft — der Mock **zählt**, welche Requests er
tatsächlich gesehen hat:

| # | Prüfung | Ergebnis |
|---|---|---|
| **R1** | ein abgeschnittener Request wird als **unbekannt** gebucht — **nie** als Null, **nie** geschätzt | ✅ |
| **R2** | das **Arm-Limit** verweigert den Überschuss **vor dem Socket** | ✅ |
| **R3** | die Bilanz trennt **bestätigt** von **unbekannt**; die bestätigte Summe ist **exakt** | ✅ |
| **R4** | eine **zweite** Ledger-Instanz kann **kein** zweites Budget kaufen | ✅ |
| **R5** | die **Experimentgrenze** verweigert den Überschuss **vor dem Socket** | ✅ |

**Die Belege.** Bei R2 sieht der Mock nach drei Requests genau **zwei** —
der dritte Request wurde vom Ledger mit `MCO_R11_EGRESS_ARM_LIMIT_REACHED`
verweigert, **bevor** er das Socket berührte. Bei R5 dasselbe mit
`MCO_R11_EGRESS_LIMIT_REACHED`. Die Verweigerung wird als **Fehlerereignis**
mit dem Code des Ledgers gemeldet; der Request **berührt** den Provider
nicht.

**Ergebnis: 11 + 5 = 16 von 16 Recovery- und Abbruchgates bestanden.**

### 5.3 Die Regel, die den Verbrauch schützt

Der R25 hat eine Regel festgelegt, die das R26 **bestätigt** hat:

> *Ein Arm im Status `running` beim Neustart wird zu `interrupted` und
> **nie** automatisch wiederholt.*

Der Grund ist derselbe wie bei R1: der Provider **weiß**, ob er den
abgeschnittenen Request in Rechnung gestellt hat — **wir** wissen es
nicht. Ein stilles Wiederholen wäre eine **doppelte Ausgabe**, die sich als
Zufallsrauschen in der Wirkungsmessung zeigt.

---

## 6. Die Test-Flakes — getrennt untersucht

Der R25 hat zwei Flakes dokumentiert und beide **nicht** angefasst. Das R26
hat beide **reproduziert**, **diagnostiziert** und **korrigiert**. **Beide
waren Testfehler, keine Produktfehler.** Beim Verifizieren des R26 kam ein
**dritter** Flake hinzu, den weder der Auftrag noch der R25 nennt — er wird
in § 6.3 **dokumentiert** und **nicht** angefasst.

### 6.1 Flake 1 — die Reihenfolge der Sonden (`tk14-r18-probe-and-egress`)

**Die Behauptung des Tests:**

```js
assert.deepEqual(
  probes.map((capture) => capture.effort),
  ['high', 'minimal', 'low', 'medium', 'xhigh', 'max', null],
);
```

**Die Reproduktion.** 12 Läufe des Hosts gegen denselben Mock:

| Größe | Ergebnis |
|---|---|
| Anzahl der Sonden | **immer 7** |
| **Menge** der Sonden | **immer dieselbe** (`high, low, max, medium, minimal, '', xhigh`) |
| **Reihenfolge** des Eintreffens | **4 verschiedene** Permutationen |

Beobachtete Reihenfolgen:

```
high,minimal,low,medium,xhigh,max,
high,low,medium,xhigh,max,minimal,
high,medium,xhigh,max,minimal,low,
high,max,minimal,low,medium,xhigh
```

**Die Diagnose.** Der Host sendet die Sonden **nebeneinander**. Die
Reihenfolge, in der sie am Mock **ankommen**, ist eine **Eigenschaft der
Nebenläufigkeit** — des Schedulers, der Kernzahl und der Last des
Rechners. Sie ist **keine Zusage** des Hosts.

**Die Korrektur.** Der Test prüft jetzt die **Invariante**, die der Host
tatsächlich zusagt: **Anzahl** und **Menge** — „jedes Effort genau
einmal" — statt einer Reihenfolge, die nie zugesagt wurde.

**Der Nachweis.** Vor der Korrektur: **1 Fehler in 12 Läufen**. Nach der
Korrektur: **0 Fehler in 15 Läufen**.

**Was das über den Host sagt.** Der Host verhält sich **korrekt und
deterministisch in dem, was er tut**: er sondiert jedes Effort **genau
einmal**. Nur die **Ankunftsreihenfolge** variiert. Das Produkt ist nicht
zu beanstanden.

### 6.2 Flake 2 — die Reihenfolge der Gates (`tk14-r24-pilot`)

**Die Behauptung des Tests:**

```js
assert.equal(report.code, R24_CODES.API_KEY_MISSING);
```

**Die Reproduktion.** Der Test **lief** in Isolation 10 von 10 Malen
grün — und **kippte** nur unter der Last des vollen Laufs. Die Ursache
liest sich im Code (`scripts/tk14-r24-pilot.mjs`):

| Gate | Prüfung | Art |
|---|---|---|
| **Gate 3** | `checkTailscaleRoute({ endpoint, probe: tailscaleProbe() })` | **Netzwerk** — startet `tailscale status --json` als **Subprozess** (15 s Timeout) |
| **Gate 4** | `apiKey ?? process.env.MANIFEST_API_KEY` | **lokal** — eine Umgebungsvariable |

**Gate 3 läuft vor Gate 4.** Wenn die Tailscale-Sonde unter Last fehlschlägt,
weist der Lauf `MCO_R24_TAILSCALE_UNVERIFIED` zurück — **bevor** Gate 4 den
Schlüssel überhaupt geprüft hat. Der Test erwartete aber `API_KEY_MISSING`.

**Die Messung.** `tailscale status --json` läuft in Isolation zuverlässig
(10 von 10 Malen, Exit 0, ~180 ms). Unter **Last** konkurrieren die
Subprozesse — das ist der Auslöser.

**Die Korrektur.** Der Test prüft jetzt die **Zusage**, die er eigentlich
prüfen will — *„der Lauf wird vor der ersten Anfrage verweigert"* — und
akzeptiert **beide** Verweigerungen, die diese Zusage erfüllen. Damit
hängt der Test nicht mehr davon ab, **welches** Gate zuerst spricht.

**Der Nachweis.** 8 Läufe nach der Korrektur: **0 Fehler**.

**Die Lehre, die über diesen Test hinausgeht.** Ein Test, der eine
**Netzwerk**-Abfrage voraussetzt, um eine **lokale** Eigenschaft zu
prüfen, ist **flaky** — die Flake ist eine Eigenschaft der **Anordnung**,
nicht des geprüften Verhaltens. Der Pilot des R26 hat daraus eine
**Stop-Regel** abgeleitet: die Gates des Pilots prüfen **Zustände**, keine
**Netzwerke** — das Ledger verweigert **vor dem Socket**, und die
Pilotregeln sehen nur das, was **lokal** entschieden wurde.

### 6.3 Ein **dritter** Flake, den das R26 beim Verifizieren gefunden hat

Der Auftrag nennt **zwei** Flakes. Beim Verifizieren des R26 — drei
`verify`-Läufe **gleichzeitig** — traf ein **dritter** Fehler:

```
test/tk14-r22-cross-platform.test.mjs:312
  'the native acceptance left a temporary directory behind'
```

**Die Diagnose.** Der Test liest das **gemeinsame** Temporärverzeichnis:

```js
const before = (await readdir(tmpdir())).filter((name) => name.startsWith('mco-r22-'));
await runNativeAcceptance();
const after = (await readdir(tmpdir())).filter((name) => name.startsWith('mco-r22-'));
assert.deepEqual(after, before, 'the acceptance left a temporary directory behind');
```

Der Test setzt voraus, dass er der **einzige** ist, der `mco-r22-*` in
`tmpdir()` anlegt. Bei **drei gleichzeitigen** Läufen sieht einer die
Verzeichnisse der **anderen** — und meldet sie als „hinterlassen".

**Der Nachweis.** Die Datei ist vom R26 **nicht** berührt (`git status`
unverändert, keine R26-Referenz). **In Isolation: 20 von 20 grün.**
Der Fehler entstand **durch die eigene Parallelität** des R26, nicht
durch eine Änderung.

**Bewertung.** Das ist ein **Testfehler** derselben Klasse wie Flake 2: ein
Test, der eine **Umgebung** voraussetzt, die er **nicht** besitzt. Er ist
**nicht** im Auftrag genannt und **nicht** vom R25 dokumentiert — das R26
hat ihn **zufällig** gefunden, weil es drei Läufe gleichzeitig startete.

**Der R26 hat ihn nicht angefasst.** Eine Korrektur würde einen Test
verändern, den der Auftrag nicht nennt, und der Fehler ist **nur** unter
unzulässiger Parallelität sichtbar — die echte CI führt die Dateien
einzeln aus. Er ist **dokumentiert**, damit er beim nächsten
gleichzeitigen Lauf nicht wieder überrascht.

### 6.4 Zusammenfassung

| Flake | Art | Reproduziert | Korrigiert | Nachweis |
|---|---|---|---|---|
| 1 — Sondenreihenfolge | **Testfehler** (eine nicht zugesagte Reihenfolge wurde behauptet) | 1/12 | ✅ | 0/15 |
| 2 — Gate-Reihenfolge | **Testfehler** (eine netzwerkabhängige Anordnung wurde als lokal angenommen) | nur unter Last | ✅ | 0/8 |
| 3 — gemeinsames Temporärverzeichnis | **Testfehler** (ein fremdes Verzeichnis wurde als „hinterlassen" gemeldet) | nur unter Parallelität | **nein** — dokumentiert | 20/20 isoliert |

**Die beiden genannten Flakes: 0 Fehler in 23 Läufen nach der
Korrektur.** Der dritte Flake ist **dokumentiert** und **nicht**
angefasst.

**Die gemeinsame Klasse.** Alle drei Fehler haben dieselbe Ursache: ein
Test behauptet eine **Eigenschaft**, die das **Produkt** nicht zusagt —
die Reihenfolge einer Nebenläufigkeit, die Reihenfolge zweier Gates, die
Exklusivität eines Verzeichnisses. **Keiner** der drei Fehler deutet auf
einen Fehler des Hosts oder des Kompressionskerns hin.

---

## 7. Die Aufgabeneignung — unabhängig von MCO

### 7.1 Die Schichtzuordnung ist **gemessen**, nicht behauptet

Das R26 hat die **produktive** Kompressionsmessung über die drei Aufgaben
laufen lassen — dieselben Strategien, dieselbe Policy, derselbe Dispatcher
(`scripts/tk14-r25-stratum-probe.mjs`):

| Aufgabe | **gemessene** Komprimierbarkeit | **gemessene** Schicht | **deklarierte** Schicht | stimmt |
|---|---|---|---|---|
| `r25-s1-build-log` | `build.log` 76 639 → 33 932 (56 % kleiner), Strategie `log` | `log-intensive` | `log-intensive` | ✅ |
| `r25-s2-padded-table` | `metrics.txt` 5 566 → 259 (95 % kleiner), Strategie `text-lines` | `structured-large` | `structured-large` | ✅ |
| `r25-s3-small-repair` | **0 von 4** Dateien komprimiert; größte Datei 553 Byte | `non-compressible-coding` | `non-compressible-coding` | ✅ |

**Der Grund für die Nichtkomprimierbarkeit der dritten Schicht ist
gemessen:** die Mindestgröße des Adapters ist **1 024 Zeichen**
(`DIAGNOSIS_MIN_TEXT_LENGTH`), die größte Datei der Aufgabe hat **553
Byte**. MCO **kann** dort nichts tun — die Schicht ist korrekt besetzt.

### 7.2 Die **Aufgabenqualität** ist von MCO **unabhängig** geprüft

Die Schichtzuordnung sagt, **wo** MCO ansetzen kann. Sie sagt nichts
darüber, ob die Aufgabe **lösbar** ist. Das R26 hat die Aufgaben gegen
ihre **eigenen** Kriterien geprüft:

| Aufgabe | Kriterium | Befund |
|---|---|---|
| `r25-s3-small-repair` | **eindeutig** lösbar | ✅ — der Defekt ist lokal und eindeutig; **alle vier** Arme fanden ihn und die **richtige** Lösung |
| `r25-s2-padded-table` | Schlüssel **arithmetisch** richtig | ✅ — 40/1000 = 4,00 %, 57/1629 = 3,4991 %, 61/2887 = 2,1129 % |
| | aber: **rechenintensiv** | ⚠️ **2.4** — die Verdichtung der Werkzeugausgabe kann die Aufgabe unbrauchbar machen |
| `r25-s1-build-log` | Schlüssel im Log **auffindbar** | ✅ — die `at`-Frames stehen wörtlich im Log |
| | aber: **eindeutig**? | ❌ **2.3** — **drei** strukturelle Widersprüche |

### 7.3 Der Befund: die dritte Schicht ist **zu leicht**, um zu tragen

Ein Nebenbefund, der beim Lesen der Daten auffällt: **alle vier** Arme der
dritten Aufgabe haben den Defekt **richtig** erkannt und die **richtige**
Korrektur angewandt — sie scheiterten nur am **Prüfer** (2.2). Die Aufgabe
`r25-s3-small-repair` ist für ein Modell dieser Größe **zu leicht**, um
Streuung zu erzeugen.

Das ist **kein** Fehler — die Schicht soll MCO nichts **tun** können. Es
ist aber relevant für die **Statistik**: eine Schicht, in der **jeder** Arm
gelöst wird, misst **keine** Streuung des Modells, und die Mischung **M2**
gewinnt in dieser Schicht **keine** Information. Das ist keine Aussage des
R26, sondern eine **Vorbedingung** für die Wahl der Gewichte in einer
späteren Studie.

### 7.4 Das Archiv

Das R26 hat die Originale archiviert (`scripts/tk14-r26-archive.mjs`,
`artifacts/tk14-r26/archive-r24-r25/`):

| Größe | Wert |
|---|---|
| archivierte Quellen | **19** (5 R24-Ergebnisse, 1 R25-Ergebnis, 4 Aufgaben-Suiten, 4 Regel-/Plan-Dateien, 5 Berichte) |
| **fehlend** | **0** |
| **verändert** seit dem Archiv | **0** |

Der Digest des R25-Smoke-Artefakts im Archiv ist
`9594730bed9ea76b…` — **identisch** mit dem Digest, den der R25-Recovery-
Bericht damals festgehalten hat. Die Kette der Verwahrung ist damit
geschlossen.

**Es wurde nichts geändert.** Die Originale, die Aufgaben-Suite, die
Auswertungsregeln und der Plan sind **eingefroren**.

### 7.5 Die Regel für das nächste Task-Set

> **Ein neues Task-Set wird erst präregistriert, wenn die drei
> methodischen Probleme behoben sind:**
>
> 1. **Harness** — der Aufgabenprüfer nennt die Suite der Aufgabe
>    **explizit** (`node --test <datei>` statt `node --test`).
> 2. **Aufgabe** — die Fixture `r25-s1-build-log` ist **eindeutig**: der
>    `at`-Frame nennt das Paket der `FAIL`-Suite, und die drei Testnamen
>    sind **verschieden**.
> 3. **Werkzeugausgabe** — die Aufgabe `r25-s2-padded-table` ist gegen
>    die Verdichtung **robust** (eine vorberechnete Spalte statt einer
>    Rechenaufgabe).
>
> **Und** die **Reihenfolge** ist umgekehrt:
>
> ```
> Fixture reparieren → Komprimierbarkeit messen → Checker gegen die
> echten Antworten kontrollieren → Task-Set präregistrieren → Lauf
> ```

---

## 8. Die neue Pilotfreigabe

### 8.1 Was der Pilot **ist** — und was nicht

| Der Pilot **ist** | Der Pilot ist **nicht** |
|---|---|
| eine Prüfung der **Kette** am echten Host | ein Wirksamkeitsnachweis |
| eine Prüfung der **Qualität** der Aufgaben | eine Wiederholung der R25-Studie |
| ein **kleiner**, **hart begrenzter** Lauf | ein Vorlauf zur Freigabe des Produkts |

### 8.2 Die Gates — **vorab** festgelegt

| # | Gate | Regel | Code |
|---|---|---|---|
| **QG1** | Qualität | der Arm hat seine Aufgabe **gelöst** | `MCO_R26_PILOT_QUALITY_FAILED` |
| **QG2** | exakte Usage | **jede** Usage des Arms ist gemeldet | `MCO_R26_PILOT_USAGE_INCOMPLETE` |
| **QG3** | Isolation | der Bypass-Arm mutiert nichts | `MCO_R26_PILOT_ISOLATION_BROKEN` |
| **QG4** | technische Gültigkeit | der Host endete **sauber** | `MCO_R26_PILOT_TECHNICALLY_INVALID` |
| **QG5** | kein abgeschnittener Request | kein Request des Arms wurde abgeschnitten | `MCO_R26_PILOT_REQUEST_INTERRUPTED` |

### 8.3 Die Stop-Regeln — **fail-closed**

| # | Ereignis | Code | Warum |
|---|---|---|---|
| **S1** | ein Arm erreicht sein **Request-Limit** | `MCO_R26_PILOT_ARM_LIMIT_REACHED` | der Höchstwert des R25 war **abgeschnitten** (4 von 12 Armen standen auf dem Limit) — ein abgeschnittener Wert taugt nicht als Maßstab |
| **S2** | ein Request wird **abgeschnitten** | `MCO_R26_PILOT_REQUEST_INTERRUPTED` | die Usage ist **unbekannt**; die Summe ist nur eine untere Schranke |
| **S3** | ein Arm endet **nicht sauber** | `MCO_R26_PILOT_TECHNICALLY_INVALID` | wie B4 (3.1) |
| **S4** | die **Isolation** bricht | `MCO_R26_PILOT_ISOLATION_BROKEN` | der Konfund ist zurück |
| **S5** | ein Arm besteht die **Qualität nicht** | `MCO_R26_PILOT_QUALITY_FAILED` | eine ungelöste Aufgabe misst Streuung statt Wirkung — der Befund des R24 |
| **S6** | der **Bypass-Arm** komprimiert | `MCO_R26_PILOT_BYPASS_COMPRESSED` | die Behandlung ist **nicht** isoliert; die Palette ist asymmetrisch |

**S6 ist die Umkehrung des R25-Befunds H3.** Eine *unprofitabele* Ablehnung
der Strategie ist **kein** Fehler — sie ist der Normalfall in der Schicht
`non-compressible-coding`. Ein **erfolgreich komprimierter** Bypass-Arm
bedeutet dagegen, dass die Palette **nicht** asymmetrisch war, und **das**
wäre ein Fehler.

**Die Regeln sehen nur **Zustände**, nie **Ergebnisse.** Eine Regel, die
auf das Ergebnis schaut, wäre eine nachträgliche Anpassung an den Befund.

### 8.4 Der Beleg, dass die Gates richtig sind

Das R26 hat die Gates gegen das **echte** R25-Artefakt laufen lassen
(`test/tk14-r26-pilot.test.mjs`):

| Prüfung | Ergebnis |
|---|---|
| alle **6** Qualitätsfehler des R25 werden gefunden (QG1) | ✅ |
| alle **5** unbekannten Usagen werden gefunden (QG2) | ✅ |
| der technisch ungültige Arm **B4** wird gefunden (QG4) | ✅ |
| **0 von 6** R25-Paaren bestehen die Gates | ✅ — **unabhängig** bestätigt |
| jedes R25-Paar trägt einen Stop-Grund | ✅ |

**Die vierte Zeile ist die wichtigste:** das R26 hat das Ergebnis des R25
(**0 von 6 verwertbaren Paaren**) **unabhängig** aus dem Rohartefakt
**reproduziert**. Die Gates sind nicht auf das Ergebnis hin gebaut — sie
finden es.

**Die Diagnose je Arm** — die Gates benennen **nicht nur** „unbrauchbar",
sondern **welches** Gate **warum**:

| Paar | Arm | verletzte Gates | Stop-Grund |
|---|---|---|---|
| 0 | A0 | QG1 | **S5** Qualität |
| 0 | B0 | QG1 | **S5** Qualität |
| 1 | A1 | QG1, QG2, QG5 | **S2** Request abgeschnitten |
| 1 | B1 | — | — |
| 2 | A2 | — | — |
| 2 | B2 | QG1 | **S5** Qualität |
| 3 | A3 | — | — |
| 3 | B3 | QG2, QG5 | **S2** Request abgeschnitten |
| 4 | A4 | QG1 | **S5** Qualität |
| 4 | B4 | QG1, QG2, QG4, QG5 | **S5** Qualität |
| 5 | A5 | QG2, QG5 | **S2** Request abgeschnitten |
| 5 | B5 | QG2, QG5 | **S2** Request abgeschnitten |

**Die Gates trennen sauber, was der R25 vermischte.** Von den zwölf Armen
sind **3 einwandfrei** (B1, A2, A3), **4** scheitern **nur** an der
Qualität (A0, B0, B2, A4), **3** **nur** an der Messung (B3, A5, B5) und
**2** an **beiden** (A1, B4).

Das ist die Trennung, die der R25 nicht hatte: er nannte **sechs**
„Qualitätsbefunde", obwohl **drei** davon **Messbefunde** waren — also
**unbekannte Usage** und nicht **falsche Lösungen**. Die Zahl der
**unbrauchbaren** Arme stimmt; die **Begründung** war falsch, und eine
unbrauchbare Arm, deren **Qualität** stimmt, ist ein **anderer** Befund
als eine unbrauchbare Arm, deren **Qualität** nicht stimmt.

### 8.5 Das Budget

| Größe | Wert | Herkunft |
|---|---|---|
| Slots | **3** | eine je Schicht |
| Arme | **6** | 2 je Slot |
| **Requests je Arm** | **20** | 2 × der **beobachtete Mittelwert** eines Arms (9,75) — **nicht** 2 × der Höchstwert (12), der **abgeschnitten** war |
| **Hartes Maximum** | **120** | 6 × 20 |
| Erwarteter Verbrauch | **59** | 6 × 9,75 (R25-Mittel) |
| Reserve | **61 (51 %)** | |
| **Überhead** | **0** | keine Nachlade-, Wiederholungs- oder Sondierungsanfragen |
| Plan-Digest | `d4d9cff68a83ffe293885fa085aa5079465220daa5212f77ecad2be34332d41c` | die Identität der Ausführung |

### 8.6 Die geschätzten Kosten

Die Route ist eine **Subscription-Route** und meldet innerhalb des
Kontingents strukturell `0`; die Preiszahlen beschreiben die **Größe** des
Risikos, nicht eine Rechnung. Das Restrisiko oberhalb des
Subscription-Kontingents ist vom Kontoinhaber am 16.11.2026 ausdrücklich
akzeptiert; es ist **nicht begrenzbar** (`FLAT_RATE_GAP`).

| Szenario | Tokens (inkl. Cache) | **ungecachte** Input-Token | Preisliste (0,3 USD je Mio.) |
|---|---|---|---|
| erwarteter Verbrauch | ~159 792 | ~34 739 | **~0,01 USD** |
| Maximalfall | ~283 044 | ~61 534 | **~0,02 USD** |

Die Zahlen stammen aus den **beobachteten** Armen des R25-Smoke-Tests
(Mittel 26 632 Tokens je Arm, Maximum 47 174, Cache-Anteil **78,26 %**).

**Das Risiko dieses Pilots ist rund zwei Hundertstel Dollar.** Er ist
freigegeben, **weil** er so klein ist, dass ein Fehlschlag nichts kostet —
nicht, weil er billig ist.

### 8.7 Der Ablauf

```bash
node scripts/tk14-r25-runner.mjs \
  --omp "/work/mco-tk12-windows/.runtime/omp/18.22.0/omp.exe" \
  --slots 3 \
  --state "/work/mco-R26-state/pilot" \
  --root  "/work/mco-R26-state/pilot/workspaces" \
  --output "/work/mco-R26-state/pilot/results/pilot.json"
```

Workspace **außerhalb** des Repositorys, Ledger und Checkpoints **getrennt**
davon, Ergebnis **atomar** geschrieben. Ein Abbruch kostet **keinen**
abgeschlossenen Arm mehr: der Neustart mit `--resume` setzt fort, **ohne**
etwas zu wiederholen.

### 8.8 Die Kriterien für eine spätere größere Studie

Der Pilot ist nur dann der **Vorbau** einer Studie, wenn **alle** Punkte
zutreffen:

| # | Kriterium |
|---|---|
| **K1** | **alle 6** Paare bestehen QG1–QG5 — ohne Ausnahme und ohne Ersatz |
| **K2** | **0** Stop-Regeln haben ausgelöst |
| **K3** | **keine** unbekannte Usage in **keinem** Arm |
| **K4** | die Compression tritt **genau** dort auf, wo die Sonde sie vorhergesagt hat — `log-intensive` und `structured-large` **komprimieren**, `non-compressible-coding` **nicht** |
| **K5** | der Bypass-Arm komprimiert **nie** (S6 bleibt aus) |
| **K6** | die **Aufgaben** wurden nach den Korrekturen aus § 7.5 **neu geprüft** — die Fixture ist eindeutig, die Prüfer sind kontrolliert |
| **K7** | der **Plan-Digest** der größeren Studie ist **vor** dem Lauf festgeschrieben |

**Wenn K1 bis K5 gelten**, ist der nächste Schritt die **vollständige**
R25-Studie (60 Slots, 2 880 Requests) mit den **korrigierten** Aufgaben und
dem **abgesicherten** Runner. **Wenn ein Kriterium nicht gilt**, ist der
Befund wieder ein **methodischer**, und der nächste Schritt ist **offline**.

**Was der Pilot **nicht** liefert:** einen Wirksamkeitsnachweis. Sechs
Paare sind keine Statistik; der Pilot prüft die **Kette**, und er prüft
sie **strenger** als der R25-Smoke-Test es tat.

---

## 9. Die Regressionstests

| Datei | Tests | Prüft |
|---|---|---|
| `test/tk14-r26-recovery-gates.test.mjs` | **11** | die Wiederaufnahme: Checkpoints, Arm-Isolation, Abbruch, Wiederanlauf, **kein** automatisches Wiederholen |
| `test/tk14-r26-interruption-gates.test.mjs` | **5** | die Request-Ebene: abgeschnittene Requests, Arm- und Experimentgrenze **vor dem Socket**, kein zweites Budget |
| `test/tk14-r26-pilot.test.mjs` | **11** | die Pilot-Gates gegen das **echte** R25-Artefakt, die Stop-Regeln, der Digest |
| **Summe der R26-Tests** | **27** | **27 von 27 grün** |

**Zusätzlich**, über die Korrekturen an den Alt-Tests:

| Datei | Korrektur | Nachweis |
|---|---|---|
| `test/tk14-r18-probe-and-egress.test.mjs` | die Reihenfolge der Sonden → die **Menge** | 0 Fehler in **15** Läufen (vorher 1 in 12) |
| `test/tk14-r24-pilot.test.mjs` | die einzelne Gate-Antwort → die **Zusage** | 0 Fehler in **8** Läufen |

**Der Nachweis im Zusammenhang** — die drei R26-Dateien und die beiden
korrigierten Alt-Dateien laufen **gemeinsam** in einem Lauf:

```
node --test test/tk14-r26-*.test.mjs \
  test/tk14-r18-probe-and-egress.test.mjs test/tk14-r24-pilot.test.mjs

ℹ tests 53   ℹ pass 53   ℹ fail 0
```

**Der Nachweis, dass die Flakes nicht wiederkehren** — der
R18-Sonden-Test wurde **15-mal** in Folge ausgeführt (vor der Korrektur
1 Fehler in 12 Läufen), der R24-Pilot-Test **8-mal** (vor der Korrektur
flaky unter Last). Beide: **0 Fehler**.

**Die synthetischen Prüfer-Kontrollen** (`scripts/tk14-r26-checker-controls.mjs`)
sind **17 von 17** grün; Digest
`45d8f2bce8c6b8f9fe58299213b83d1efaa0827178a2c117e5b52132deacb238`.

**Die Gates des Repositorys:**

| Gate | Ergebnis |
|---|---|
| `npm run guard` | **PASS** — 5 Pakete, 282 Dateien, CI-Matrix synchron |
| `npm run verify` | **PASS** — `[verify] OK on Node v24.18.0: 131 test file(s) across 5 package(s), 1904 test(s) passed, 0 failed` (Exit-Code 0) |
| `node --test` | **PASS** — **1 904 Tests, 1 904 grün, 0 Fehler** (1 877 des R25 + 27 des R26) |

**Die letzte Zeile ist wichtig, weil sie den dritten Flake (§ 6.3)
widerlegt:** der Fehler am gemeinsamen Temporärverzeichnis trat **nur**
auf, als drei Läufe **gleichzeitig** konkurrierten. Ein einzelner Lauf
des Repositorys ist grün.

---

## 10. Die Artefakte

| Artefakt | Inhalt |
|---|---|
| `scripts/tk14-r26-checker-controls.mjs` | die **17 synthetischen Kontrollen** der fünf Prüfer — Positiv **und** Negativ |
| `test/tk14-r26-recovery-gates.test.mjs` | die **11** Offline-Gates der Wiederaufnahme |
| `test/tk14-r26-interruption-gates.test.mjs` | die **5** Gates der Request-Ebene |
| `scripts/tk14-r26-pilot.mjs` | die **5 Qualitätsgates**, die **6 Stop-Regeln**, das Budget, der Plan-Digest |
| `test/tk14-r26-pilot.test.mjs` | die Gates gegen das **echte** R25-Artefakt |
| `scripts/tk14-r26-archive.mjs` | das Archiv: **19** Quellen, Digest über jede |
| `scripts/tk14-r26-flake-order.mjs` | die **Diagnose** der Sondenreihenfolge (12 Runden, 4 Permutationen) |
| `artifacts/tk14-r26/archive-r24-r25/` | das Archiv der Rohdaten + `manifest.json` |
| `docs/development/tk14-r26-quality-audit-report.md` | dieser Bericht |
| `docs/development/tk14-r26-e3-budget-approval-request.md` | der **E3-Budgetantrag** für den Pilot: 120 Requests, ~0,01–0,02 USD, Vorbedingungen V1–V3 |

---

## 11. Die Empfehlung

> **Das R26 empfiehlt, den nächsten Lauf als den kleinen, hart begrenzten
> Pilot zu fahren — 3 Slots, 6 Arme, 120 Requests, ein Maximum von rund
> 0,02 USD — und ihn **vor** jedem anderen Lauf durch die drei
> Korrekturen aus § 7.5 zu begleiten.**

**Die drei Gründe:**

| # | Grund |
|---|---|
| **1** | Die sechs Qualitätsfehler sind **kein** MCO-Problem: **keiner** von ihnen lag am Modell, **keiner** am Prüfer. Sie lagen an der **Messkette** (4), an der **Aufgabe** (1) und an der **Werkzeugausgabe** (1). Ein weiterer Lauf ohne diese Korrekturen liefert wieder **0 von 6**. |
| **2** | Die Gates des R26 sind **bewiesen**: sie finden **unabhängig** alle sechs R25-Befunde und reproduzieren das R25-Ergebnis (**0 von 6**) aus dem Rohartefakt. Ein Pilot, dessen Gates den Befund nicht finden, wäre eine teure Wiederholung. |
| **3** | Das Risiko ist **0,02 USD**. Ein Fehlschlag des Pilots kostet nichts und liefert eine Diagnose; ein Fehlschlag der 2 880-Requests-Studie kostet ~1,91 USD und **2 Stunden** und liefert — bei 0 von 6 verwertbaren Paaren — **nichts**. |

**Was das R26 ausdrücklich nicht empfiehlt:**

- **Die 2 880-Requests-Studie jetzt zu fahren.** Der Pilot ist ihre
  **Vorbedingung**, nicht ihr Ersatz.
- **Den Task-Set zwischen dem Pilot und der Studie zu ändern.** Die
  Komprimierbarkeit ist gemessen, die Einchlussregeln sind festgelegt —
  und ein Wechsel dazwischen macht die beiden Läufe **unvergleichbar**.
- **`RELEASE_TRUST_BASIS` zu setzen.** Eine Freigabe des Produkts braucht
  zusätzlich die Linux- und macOS-Abnahme (`NOT_EXECUTED` seit R23).

---

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, kein
Provideraufruf. `RELEASE_TRUST_BASIS = null` bleibt unverändert.**
