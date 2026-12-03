# TK-07 unabhängiges Security Audit — ANSI-Kompressionspfad

**Gegenstand:** Branch `feat/ansi-spec-safety`, Commit
`a29cb9ec1e65c0cb1e3b41ab3171ee7a5adc4b96` (Draft-PR #52), Basis
`feat/node-spec-log-recognition`.

**Audit-Branch:** `audit/tk07-security-audit` (Basis = Audit-Commit).

**Methode:** Jeder Befund wurde zuerst gemessen, dann als Regressionstest
festgehalten, der auf dem unveränderten Baum fehlschlägt, dann minimal
behoben. „Nicht reproduzierbar" ist als Ergebnis ausgewiesen, wo die
Hypothese widerlegt wurde. Alle Zahlen sind selbst gemessen; es gibt keine
geschätzte Zahl in diesem Dokument.

**Ergebnis in einem Satz:** Acht Befunde bestätigt, acht behoben (H-4 in einem
zweiten Schritt nach dem Audit-Abschluss), ein Schweregrad-Modell wie unten.
Byte-Benchmark unverändert (12 322 B Ersparnis, 26,09 %), Testzahl 647 → 691.

---

## A. Befunde

| # | Befund | Schwere | Status | Reproduktion |
| --- | --- | --- | --- | --- |
| H-1 | `PATH_WITH_LINE` ist quadratisch (ReDoS) | **High** | behoben | `tk07-audit-redos.test.mjs` |
| H-2 | Fünf Fehlschlag-Symbole sind ungeschützt und werden als `repeat` elidiert | **High** | behoben | `tk07-audit-elision.test.mjs` |
| H-3 | Ein `\r` in einer Zeile tarnt ein Diagnostikum als Erfolgszeile | **High** | behoben | `tk07-audit-elision.test.mjs` |
| H-4 | PEM-Muster ist quadratisch ohne `END` | **High** | behoben | `tk07-audit-h4-pem.test.mjs` |
| M-1 | `repeat` elidiert beliebige unklassifizierte Zeilen | **Medium** | behoben | `tk07-audit-elision.test.mjs` |
| M-2 | Benchmark-Q1/Q3 erkennen weniger als die Produktion | **Medium** | behoben | `tk07-audit-elision.test.mjs` |
| M-3 | Ein unpaares Surrogat erreicht den Store und meldet `PERSISTENCE_INVALID` | **Medium** | behoben | `tk07-audit-detector.test.mjs` |
| L-1 | Code-Frame-Gutter außerhalb einer Region ist `build-progress` | **Low** | behoben | `tk07-audit-elision.test.mjs` |

### H-1 — Quadratisches Matching in `PATH_WITH_LINE`

`/[A-Za-z0-9_.\/\\-]+\.[A-Za-z0-9]+:\d+(?::\d+)?/` ist unanchored und seine
eigene Zeichenklasse enthält `.`. Auf einer langen Zeile ohne Doppelpunkt
wiederholt die Engine den gesamten Versuch an jedem Offset.

Gemessen (`lineVerdict` auf `'a'.repeat(N)`, Node 24.18.0, Windows):

| N | vorher | nachher |
| --- | --- | --- |
| 5 000 | 25,6 ms | 0,2 ms |
| 20 000 | 340,2 ms | 0,7 ms |
| 100 000 | **12 728,9 ms** | 2,5 ms |

`'a1'.repeat(50 000)` (100 000 Zeichen): **38 924,2 ms → 4,3 ms**.

End-to-End durch `createCompressionCore` mit echtem Store (Log mit
Stacktrace-Familie und einer langen Zeile):

| N | vorher | nachher |
| --- | --- | --- |
| 20 000 | 338 ms | 7 ms |
| 80 000 | 5 591 ms | 21 ms |

Das ist eine Verweigerung des Dienstes auf der Guard-Strecke: `detect()`
läuft vor jeder Entscheidung, und 4 MiB (`MAX_STRATEGY_INPUT`) sind erlaubte
Eingabe.

**Fix** (`line-rules.js`): Lookbehind-Boundary
`(?<![A-Za-z0-9_./\\-])`. Sie verbietet nur einen Treffer, der *innerhalb*
eines längeren Wortes beginnt — ein solcher Treffer wäre das Ende eines
Treffers, der am ersten Zeichen dieses Wortes beginnt. Akzeptierte Sprache für
alle Pfadformen unverändert; Messung: 0,1–0,5 ms bei 80 000 Zeichen.

### H-2 — Fehlschlag-Symbole, die keine Regel kannte

`FAILURE` kannte `\u2716`, `\u2717`, `\u00d7`, `\u25cf`. Nicht erkannt wurden
`\u2715` (jest), `\u2718` (AVA), `\u274c`, `\u2a2f`, `\u2613` — und
`FAILING`/`failing`, weil `\bfail\b` das nicht matcht.

Der Ausfall ist nicht „unbekannt, also behalten": eine solche Zeile fällt durch
`PASSING_TEST` und `FAILURE` und landet in der `repeat`-Regel. Zwölf identische
Fehlschlagzeilen wurden zu einer Zeile plus `[mco-omitted: 11 lines: repeat]`.

Gemessen durch den echten Core (12 identische Zeilen
`<marker> FAILING auth.spec.ts: expected 200 received 500`):

| Marker | Status | Fehlschlagzeilen im Output |
| --- | --- | --- |
| `\u2716`, `\u2717`, `\u00d7`, `\u25cf` | original (Bypass) | 12/12 |
| `\u2715`, `\u2718`, `\u274c`, `\u2a2f`, `\u2613` | **compressed** | **1/12** |

**Fix:** die Kreuz-Marker vollständig aufgezählt, plus
`\b(?:fail|fails|failed|failing|failure)\b`.

### H-3 — Carriage Return tarnt ein Diagnostikum

`\r` setzt den Cursor auf Spalte 0: `✓ test passed\rAborted (core dumped)`
*zeigt* den Abbruch, *klassifiziert* aber als bestandener Test. `ansiSgrView`
erlaubt `\r`, `splitLines` splittet nur auf `\n`, also steht der `\r` im
Record-Text.

Gemessen: 20 Zeilen `✔ test-N passed\rAborted (core dumped)` → eine
Bypass-Vermeidung ist unmöglich, der Core liefert `compressed` mit
`[mco-omitted: 20 lines: passing-tests]` und **einer** der zwanzig
Abbruchzeilen.

**Fix:** `routineClassOf` gibt `null` zurück, sobald die Zeile ein `\r`
enthält. `splitLines` konsumiert `\r\n` bereits, ein hier ankommendes `\r` ist
also immer ein freistehendes.

### H-4 — PEM-Muster war quadratisch (BEHOBEN)

`PEM_PRIVATE_KEY_PATTERN` war
`-----BEGIN(?:[A-Z0-9 ]+)?PRIVATE KEY-----[\s\S]*?-----END…`. Ohne `END` scannt
der Lazy-Quantor vom *jeden* `BEGIN`-Offset bis zum Textende. Neu gemessen auf
dem Audit-Baum (Node 24.18.0, Windows x64; `containsSecret`, reine
`BEGIN`-Wiederholung):

| N | vorher | nachher | Faktor |
| --- | --- | --- | --- |
| 65 536 (64 KiB) | 94,5 ms | 2,7 ms | 35× |
| 262 144 (256 KiB) | **1 561,9 ms** | 9,4 ms | 166× |
| 1 048 576 (1 MiB) | **24 848,7 ms** | 14,9 ms | 1 670× |
| 4 194 304 (4 MiB) | **366 049,0 ms** | 59,4 ms | 6 165× |

Das ist das **erste** Muster im Katalog und läuft zweimal auf jedem
Tool-Result (Rohform und SGR-View). Ein echter PEM-Block kostet 0,14 ms; der
Angriff ist die Abwesenheit des `END`.

**Warum kein Regex-Fix.** Von den drei naheliegenden Umschreibungen ist keine
sicher:

| Kandidat | Tempo | Semantik |
| --- | --- | --- |
| `(?:(?!-----BEGIN)[\s\S])*?` | linear | **falsch**: findet einen Schlüssel hinter einem unterminierten `BEGIN` nicht mehr (0 statt 1 Treffer) |
| `[\s\S]*` (greedy) | quadratisch im Fehlerfall | falsch: nimmt den *letzten* `END` statt des nächsten |
| `indexOf('END')` vor dem Regex | linear | falsch: prüft nicht, ob der `END` *nach* dem `BEGIN` liegt und ob er die Markerform hat |

Ein „schnellerer" Ausdruck, der andere Spans trifft, ist eine
Sicherheitsregression im Gewand eines Fixes.

**Fix:** Die Regel wird von einem dedizierten Scanner ausgeführt
(`packages/mco-core/src/redaction/pem-scanner.js`), der die Sprache des
Originalmusters exakt erkennt und linear läuft. Die übrigen Muster bleiben
unverändert Regexe. `detectMatches` konsultiert `pattern.scanner` und
kompiliert `pattern` für eine Scanner-Regel **nicht**; das Regex-Quelltextfeld
bleibt als Dokumentation der akzeptierten Sprache und als Definition, die der
Strict-Modus weiterhin validiert.

**Historische H-4-Auditmessung und Scanner-Semantik:** Die damalige
differenzielle Prüfung (200 000 synthetische Dokumente, Seed `0xC0FFEE`)
wies keine Abweichungen der vollständigen PEM-Spans und ihrer Reihenfolge nach
(78 606 Dokumente mit mindestens einem Block, 14 697 mit mehreren).
**Die neue Fail-Closed-Policy für unvollständige PEM-Header ist eine spätere
bewusste Verhaltensänderung**, nicht Bestandteil dieser damaligen Messung:

- Optionales Label `[A-Z0-9 ]+`; das Label darf leer sein und muss **nicht** zum
  `END`-Label passen (eine zusätzliche Gleichheitsbedingung wäre ein
  Erkennungsverlust).
- Der Span beginnt am **frühesten** `BEGIN`, der einen `END` erreicht; davor
  stehende unterminierte Marker liegen damit *im* Span und werden mit entfernt.
- Der Span endet nach dem **ersten** `END` nach dem `BEGIN` (Lazy-Semantik).
- Nach einem akzeptierten Span geht die Suche hinter dessen Ende weiter: keine
  Überlappung, aufsteigende Reihenfolge. `detectMatches` sortiert und filtert
  unverändert.
- Ein unterminierter `BEGIN` hat **keinen vollständigen Redaction-Span**:
  `scanPemPrivateKeys()` bleibt für die alte Grammatik referenzidentisch.
  Diese Aussage betrifft nur Spans, **nicht** die Sicherheitsentscheidung.

**Spätere Policy-Änderung (TK-09 Windows Security-Hardening):**
Ein syntaktisch gültiger `-----BEGIN ... PRIVATE KEY-----`-Marker **ohne
nachfolgenden vollständigen END-Marker** ist nun *verdächtig* und wird
konservativ behandelt: `containsSecret()` blockiert Kompression vor der
Persistenz; `redactText()` meldet eine typisierte Verweigerung ohne
Ausgabeinhalt; `createRedactedStore.put()` verweigert den Schreibvorgang
(String und Bytes), Metadaten werden ebenfalls abgelehnt; Previews enthalten
keinen Teil des verdächtigen Inhalts. Die separate Prüfung
`hasUnterminatedPemPrivateKey()` bleibt linear und lässt vollständig
geschlossene PEM-Spans unverändert.

Das alte Audit-Ergebnis auf dem damaligen Commit — neun unvollständige
`BEGIN`-Zeilen wurden noch verarbeitet und ein Store-Write ausgelöst — ist
ein **historischer Befund**, **keine** geltende Sicherheitsempfehlung und
**kein** Testnachweis für den neuen Stand. Der bestehende Kompressions-Core
gibt einen erkannten Secret-Payload beim Bypass *unverändert an den Aufrufer*
zurück. Ob das Agent-Wire redigiert wird, bleibt deshalb eine separate
TK-12/TK-13-Adapterpflicht; der Core allein verspricht **kein**
secret-freies Wire.

**Lineare Schranke.** `BEGIN`- und `END`-Vorkommen sind disjunkt (kein Marker
enthält den anderen), ein Label-Lauf endet am ersten Zeichen außerhalb
`[A-Z0-9 ]`, und beide Suchpositionen laufen nur vorwärts; ein erfolgloser
Terminator-Lauf beendet den Scan, weil kein späterer `BEGIN` einen `END` hinter
sich haben kann. Gemessen 64 KiB → 4 MiB: 2,7 / 9,4 / 14,9 / 59,4 ms
(Faktor ≈ 2,1 pro Verdopplung; quadratisch wäre 4).

**Totality.** Der Scanner wirft auf keinem String; er ist Teil der
Guard-Strecke. Ein Scanner-Fehler wird von `detectMatches` **nicht**
verschluckt (das wäre die Antwort „nichts gefunden"), sondern vom
Compression-Guard als `MCO_COMPRESS_PROTECTED` und von `redactText` über dessen
dokumentierten Never-throws-Vertrag behandelt. Eine Scanner-Regel mit
`group != 0` ist unbrauchbar (ein Scanner liefert ganze Spans) und wird von
`normalizePattern` verworfen bzw. im Strict-Modus abgelehnt.

Regressionstests: `test/tk07-audit-h4-pem.test.mjs` (26 Tests, A–D).

### M-1 — `repeat` als eigenständige Routine-Klasse

Byte-Gleichheit mit dem Vorgänger genügte, um zu elidieren. Damit hing jede
Retention-Garantie daran, dass `FAILURE` jeden Marker kennt (siehe H-2).
Zwanzig identische, unklassifizierte Zeilen einer Anwendung wurden elidiert.

**Fix:** Wiederholung ist nur noch innerhalb einer inhaltlich bekannten
Rausch-Klasse redundant; die Klasse bleibt `passing-tests`/`build-progress`/
`install-chatter`/`progress`. `repeat` verschwindet aus `ROUTINE_CLASSES` und
aus der `routineClassOf`-Signatur. Die Omission-Marker der 44 eingefrorenen
Goldens bleiben byte-identisch (verifiziert).

### M-2 — Benchmark-Gates waren eine zweite, kleinere Implementierung

`protectedLinesOf` (Q1) und die Q3-Fehlerprädikate prüften eine Handvoll
Formen. Gemessene Divergenzen (Produktion schützt, Gate nicht):
`panic:`, `Caused by:`, `tool_call_id`, `tool_use_id`, `BUILD FAILED`,
`--- FAIL:`, `file(l,c): error CS…`, `abc1234` (Commit-ID), `E   AssertionError`.
Eine Zeile, die die Produktion schützt, das Gate aber nicht kennt, fehlt in der
Erwartungsmenge — ein Kandidat, der sie löscht, besteht Q1 und bekommt die
Ersparnis gutgeschrieben. Das ist die Blindstelle, die H-2 überhaupt erst
unbemerkt ließ.

**Fix:** `protectedLinesOf` und der Q3-`log-build`-Prädikat importieren
`lineVerdict` statt einer Kopie. Eine handgepflegte zweite Kopie einer
geschlossenen Regelmenge ist das Artefakt, das driftet; sie zu entfernen
beseitigt die Fehlerklasse statt sie zu dokumentieren.

Zusätzlich war Q1 auf Klasse **L** falsch angewandt: Minifizieren eines
JSON-Arrays führt Zeilen per Definition zusammen, „die geschützte Zeile ist
noch als Zeile da" ist für L unerfüllbar. Q1 prüft Zeilen-Retention jetzt nur
für R; für L gilt Q2 (`decode(output) === persisted`) und die Secret-Klausel
(§6.6, unbedingt).

### M-3 — Unpaares Surrogat erreicht den Store

`ansiSgrView` akzeptierte ein unpaares UTF-16-Surrogat. `TextEncoder` ersetzt
es still durch U+FFFD, also scheitert die Größen-/Hash-Bestätigung der
Persistenz und der Aufrufer bekommt
`MCO_COMPRESS_PERSISTENCE_INVALID` — ein Diagnostikum, das den Speicher
beschuldigt, für einen Inhaltsdefekt, den ein feindliches Tool-Result
auslösen kann.

Gemessen: `\ud800` in einer Log-Zeile → `persisted !== input` an genau dieser
Position (`\ud800` → `\uFFFD`).

**Fix:** `ansiSgrView` verweigert unpaare Surrogate **auf dem Rohinput** (nicht
auf der gestrippten View — SGR-Entfernung kann zwei Hälften zusammenbringen).
Ergebnis: `MCO_COMPRESS_PROTECTED`-Bypass vor jedem Callback, `text` identisch,
0 Writes. `\uFFFD` bleibt gültig.

### L-1 — Code-Frame-Gutter außerhalb einer Region

`/^\s+\d+ \| /` stand in `BUILD_PROGRESS`. Außerhalb einer offenen
Fehlerregion ist `    5 |   const x = y;` aber ein Frame, dessen Kopfzeile
abgetrennt wurde — die Zeile, auf die das Diagnostikum zeigt.

**Fix:** Regel aus `BUILD_PROGRESS` entfernt. Innerhalb einer Region hält
`isDiagnosticBody` die Zeile weiterhin (dort ist sie beweisbar Kontext). Kein
Fixture betroffen (gemessen: 0 Gutter-Zeilen außerhalb einer Region in allen 18
`log-build`-Fixtures).

---

## B. Widerlegte Hypothesen

Diese wurden geprüft und sind **nicht** reproduzierbar; sie stehen hier, damit
sie nicht erneut untersucht werden.

| Hypothese | Messung | Ergebnis |
| --- | --- | --- |
| SGR im Secret täuscht die Erkennung | `Bearer A…` mit `\x1b[0m` an jeder Position | erkannt; der Guard prüft `text` **und** die View |
| Secret über SGR-Grenzen zerschnitten | `Bea\x1b[32mrer A…` | View = `Bearer A…`, erkannt (bestehender Test) |
| OSC-8, DCS, DEC-private, C1-CSI, doppeltes ESC | `\x1b]8;;…`, `\x1bP…`, `\x1b[?25l`, `\u009b31m`, `\x1b\x1b[31m` | alle `null` → Bypass |
| `hasCommitId` quadratisch | `'a'.repeat(80 000)` | 0,1 ms, linear |
| `ANOMALY`, `LOG_PREFIX`, `STACK_FRAME`, `DIAG_BODY`-Regeln quadratisch | 10k–80k | 0,1–0,6 ms |
| Guard-Kosten auf 4 MiB | `ansiSgrView` 1,6 ms, `containsSecret` 4,8 ms | unauffällig |
| `out += …` in `log-build` quadratisch | 100 000-Zeilen-Log (2,19 MB) | 400–471 ms, `compressed` |
| `CRLF`/`LF`-Mischung | Fixture `13-crlf-mixed` (9 CRLF, 0 lone CR) | korrekt |
| Persistenz in einem Bypass-Pfad | `persist()`-Zähler über alle Bypass-Fälle | 0 Writes |
| Falscher `storeRef`, doppelter Token, Nicht-String-`text` | bestehende Failsafe-Suite | `RESULT_INVALID` + Original |
| `SGR`-Split um `Bearer` | View war `Bearrer` (mein Tippfehler, kein Befund) | kein Befund |

---

## C. Änderungen

| Datei | Art |
| --- | --- |
| `packages/mco-core/src/compression/ansi-sgr.js` | unpaare Surrogate verweigert |
| `packages/mco-core/src/compression/strategies/line-rules.js` | Pfad-Regex linear; Kreuz-Marker + `failing`; `repeat` entfernt; `\r` hält; Gutter-Regel entfernt |
| `packages/mco-core/src/compression/strategies/log-build.js` | Aufruf an neue `routineClassOf`-Signatur |
| `scripts/bench-tk07.mjs` | Q1/Q3 nutzen den Produktions-Classifier; Q1 klassenbewusst |
| `test/tk07-audit-redos.test.mjs` | neu, 6 Tests |
| `test/tk07-audit-elision.test.mjs` | neu, 8 Tests |
| `test/tk07-audit-detector.test.mjs` | neu, 4 Tests |
| `packages/mco-core/src/redaction/pem-scanner.js` | neu: linearer PEM-Scanner (H-4), semantikgleich zum ersetzten Regex |
| `packages/mco-core/src/redaction/patterns.js` | PEM-Regel trägt `scanner`; `pattern` bleibt Dokumentation, wird nicht ausgeführt |
| `packages/mco-core/src/redaction/detect.js` | `scanner` durch Normalisierung geführt und in `detectMatches` ausgeführt; Scanner-Regeln mit `group != 0` verworfen; Scanner-Fehler nicht verschluckt |
| `test/tk07-audit-h4-pem.test.mjs` | neu, 26 Tests (A Semantik, B differentiell, C Performance, D E2E) |

Keine Architekturänderung, kein neues Paket, keine neue Abhängigkeit,
kein Fixture und kein Golden verändert.

## D. Regression

| Prüfung | Vorher | Nachher |
| --- | --- | --- |
| `npm test` | 647/647 | **691/691** (+44) |
| `node scripts/verify.mjs` | 647 in 40 Dateien | **691 in 44 Dateien** |
| `npm run guard` | 91 Dateien | **96 Dateien**, deps 0 extern, CI 8+3 |
| `git diff --check` | sauber | sauber |
| Benchmark `credited` | 12 322 B / 26,09 % | **12 322 B / 26,09 %** |
| Benchmark Q-fail | 0 | 0 |
| 44 Fixtures Byte-Parität | grün | grün |

### Testmatrix

| Plattform | Node | Ergebnis | Beleg |
| --- | --- | --- | --- |
| Windows x64 | 22.23.4 | 647/647 (Basis-Commit) | früherer Lauf |
| Windows x64 | 24.18.0 | 665/665, verify 43 Dateien, guard 94 | Audit-Commit `f84a7f0` |
| **Windows x64 (10.0.26200)** | **24.18.0** | **691/691**, verify 44/691, guard 96, diff --check sauber, bench 12 322 B / 26,09 % / 0 Q-fail, `--repeat 5` deterministisch | H-4-Fix (Arbeitsbaum) |
| **Linux WSL 2 / Ubuntu 24.04** | 22.23.4 | 665/665, verify 43/665, guard 94, bench 12 322 B | Audit-Commit `f84a7f0` |
| **Linux WSL 2 / Ubuntu 24.04** | 24.18.0 | 665/665, verify 43/665, guard 94, bench 12 322 B | Audit-Commit `f84a7f0` |
| **Linux WSL 2 / Ubuntu 24.04** | **24.18.0** | **691/691**, verify 44/691, guard 96, bench 12 322 B / 26,09 % / 0 Q-fail | H-4-Fix (gespiegelter Baum) |
| **Linux WSL 2 / Ubuntu 24.04** | **22.23.4** | **691/691**, verify 44/691, guard 96, bench 12 322 B / 26,09 % / 0 Q-fail | H-4-Fix (gespiegelter Baum) |
| Linux nativ | 22.23.4 / 24.22.2 | **offen** | kein nativer Host |
| macOS ARM64 / x64 | 22.23.4 / 24.22.2 | **offen** | keine Hardware |

Die WSL-Läufe sind **WSL-Tests** (Kernel
`6.18.54.1-microsoft-standard-WSL2`), keine native Linux-Release-Validierung.
Isolierte Kopie: `/home/researcher/mco-tk07-wsl`. Für die H-4-Läufe wurde der
Windows-Arbeitsbaum **dateiweise gespiegelt** (das Windows-Repo ist aus WSL
wegen der Ownership-Prüfung nicht fetchbar) und vor dem Lauf mit
`diff -r --exclude=node_modules` als identisch bestätigt; das Skript
verweigert den Lauf, wenn es nicht im Klon steht. Beide Runtimes reproduzieren
den Windows-Benchmark **exakt** (12 322 B, 26,09 %, 0 Q-fail) —
plattformübergreifend identische Bytes, nicht nur identische Testzahlen.
Gemessene Scanner-Zeiten (64 KiB → 4 MiB, `begin-run`): Windows 24.18.0
2,7 / 9,4 / 14,9 / 59,4 ms; WSL 24.18.0 1,5 / 2,7 / 6,8 / 29,8 ms; WSL 22.23.4
1,4 / 4,8 / 11,8 / 73,9 ms.

**Node 24.22.2 fehlt lokal** (nur 22.23.4 und 24.18.0 vorhanden) und wurde
nicht installiert. Der sichere Weg ist vorbereitet und verifiziert:
`https://nodejs.org/dist/v24.22.2/node-v24.22.2-linux-x64.tar.xz`,
`SHASUMS256.txt`, `sha256sum -c -` mit
`48cc0e21e048790e54c0cf5749c2725005313d652651c40b7a21feb9697aaf75`,
Entpacken nach `~/node/` (kein Systempaket, kein Registry-Zugriff). Derselbe
Verfahrensweg wurde an 22.23.4 gegengeprüft (Upstream-Hash == lokal).

Der Benchmark ist **byte-identisch** zum committeten Report
(`docs/development/tk-07-benchmark-report.md`): 26 867 / 11 525 / 6 879 / 1 949
Eingangsbytes, 34 898 gemessene Ausgangsbytes, 12 322 gutgeschriebene Bytes.
Bestehende Benchmark-Artefakte wurden nicht überschrieben.

## E. Verbleibende Risiken

1. **H-4 ist behoben**, ohne Abweichung bei Spans (differentiell geprüft) und
   ohne Änderung an Fixtures oder Goldens. Offen bleibt nur die
   Plattform-/Runtime-Matrix (`24.22.2`, native Linux, macOS) — siehe Punkt 3.
2. **Die Retention hängt weiterhin an einer geschlossenen Marker-Liste.** H-2
   hat fünf Glyphen nachgetragen; ein sechster Reporter mit einem weiteren
   Zeichen wäre wieder ungeschützt. Die `repeat`-Änderung (M-1) nimmt diesem
   Fehler die Elisionswirkung — eine unbekannte Fehlschlagzeile wird jetzt
   behalten — aber sie wird dann auch nicht als `test-failure` gemeldet.
3. **Keine native Linux- und keine macOS-Validierung.** Die WSL-Ergebnisse für
   `a29cb9e` und `f84a7f0` (Node 22.23.4 und 24.18.0) sind WSL-Tests. Node
   **24.22.2** — die vom CI geforderte zweite Version — fehlt lokal
   (Freigabegrenze); die macOS-Zeilen sind unberührt.
4. **`containsSecret` läuft zweimal pro Tool-Result** (Rohform und View). Das
   ist Absicht (§6.6); nach H-4 ist der PEM-Anteil beider Läufe linear
   (1 MiB: 2 × 14,9 ms).

## F. Reproduktion

```bash
node --test test/tk07-audit-redos.test.mjs      # 6 Tests
node --test test/tk07-audit-elision.test.mjs    # 8 Tests
node --test test/tk07-audit-detector.test.mjs   # 4 Tests
node --test test/tk07-audit-h4-pem.test.mjs     # 26 Tests (H-4)
npm test                                        # 691
node scripts/verify.mjs
npm run guard
node scripts/bench-tk07.mjs
```
