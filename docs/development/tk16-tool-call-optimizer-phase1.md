# TK-16 — Werkzeugaufruf-Optimierer, Phase 1: Erkennung im Shadow-Modus

**Datum:** 24.11.2026
**Grundlage:** OMP 19.1.1, Sitzungsjournale unter `~/.omp/agent/sessions`
**Zweck:** Erkennen, ob ein Agent Werkzeugaufrufe wiederholt, deren Ergebnis er
schon hat — ohne einen einzigen Aufruf zu verändern.

**Das Ergebnis in einem Satz:** Der Detektor ist gebaut, getestet und über
**176** echte Sitzungen gelaufen; er findet **74 bewiesene** und **15
Kandidaten-Wiederholungen** sowie **2219** überlappende Lesebereiche, aber diese
Zahlen sind **erkannte Wiederholungen, keine gemessenen Token- oder
Anfrageeinsparungen**.

**Belegregel.** `[QUELLE]` = im Quelltext nachgelesen (Pfad:Zeile) ·
`[MESS]` = in einem Lauf dieser Runde gemessen · `[INFERENZ]` =
Schlussfolgerung, als solche markiert · `[UNBEKANNT]` = nicht belegbar.

---

## 1. Die implementierte Funktion

Ein **Beobachter**, kein Regler. Er zählt vier Dinge und antwortet dem Host auf
**jedes** Ereignis mit `undefined` — OMPs natives Durchreichen.

| Klasse | bewiesen | Kandidat |
|---|---|---|
| identischer `read` (gleiches Ziel, gleicher Bereich, byteidentisches Ergebnis, noch im Kontext) | ✓ | nach einer Kompaktierung |
| überlappender `read`-Bereich, dessen Zeilen schon geliefert wurden | — | ✓ |
| identisches `grep`/`glob`/`find` (gleiche Argumente, byteidentisches Ergebnis) | ✓ | nach einer Kompaktierung |
| wiederholte Aufruffolge (3-Gramm erneut gesehen) | — | ✓ |

**Bewiesen** heißt: jede Behauptung ist beobachtet — dieselbe Anfrage, derselbe
Ergebnis-Digest, und seit dem früheren Ergebnis keine Kompaktierung. Alles
andere ist **Kandidat**. Die beiden Zahlen werden nie addiert. `[QUELLE]`
`packages/mco-adapter-omp/src/tk16-tool-call-optimizer.js:1-43`

**Was gespeichert wird:** kein Werkzeuginhalt, kein Argumentwert, kein Pfad,
kein Geheimnis. Ein Datensatz trägt einen gekürzten SHA-256 der kanonischen
Argumente, einen gekürzten SHA-256 des Ergebnistextes und einige Ganzzahlen.
`[QUELLE]` `…:28-33`

**Grenzen des Zustands:** `reads 256`, `searches 128`, `sequences 512`,
`pending 256`, `sequenceLength 3`, `digestChars 32`. `[QUELLE]`
`…:57-65`. Der Zustand wird bei `session_shutdown`, `session_switch` und
`session_branch` verworfen. `[QUELLE]` `…:562-590`

**Der Opt-in** ist `v1.optimizer.enabled`, Vorgabe `false`. `[QUELLE]`
`packages/mco-config/src/index.js:58-60`. Ohne den Schlüssel registriert das
Modul **keinen** Handler. `[MESS]` Default-Export ohne Opt-in:
`{"code":"MCO_OPT_DISABLED","handlers":[]}`; mit
`MCO_V1_OPTIMIZER_ENABLED=1`: `["session_compact","session_shutdown",
"session_switch","session_branch","tool_call","tool_result"]`.

**Getestet:** `node --test packages/mco-adapter-omp/test/tk16-tool-call-optimizer.test.mjs`
→ **19 bestanden, 0 fehlgeschlagen**; `node --test packages/mco-config/test/config.test.mjs`
→ **25 bestanden, 0 fehlgeschlagen**. `[MESS]`

---

## 2. Die benutzte OMP-Schnittstelle

**Der native Hook existiert und ist geeignet.** `[QUELLE]` OMP 19.1.1,
`omp.exe` (Bun-Bundle), gelesen über `strings`:

| Ereignis | Nutzlast | Beleg |
|---|---|---|
| `tool_call` | `{ type, toolName, toolCallId, input }` | `[QUELLE]` `strings` 1293405 |
| `tool_result` | `{ toolCallId, toolName, content[], details, isError }` | `[QUELLE]` 809339 |
| `session_compact` | `{ type, compactionEntry, fromExtension }` | `[QUELLE]` 1324057 |
| `session_switch` / `session_branch` | `{ type, reason, previousSessionFile }` | `[QUELLE]` 1389809, 1391135 |
| `session_shutdown` | 2000 ms Budget | `[QUELLE]` 1292003 |

**Der Rückgabewert wird nur an einer Stelle gelesen:** `ExtensionRunner.emitToolCall`
prüft `block`, `input` und `additionalContext`; `undefined` ist Durchreichen.
`[QUELLE]` `…:1293405-1293430`. Das Modul gibt auf keinem Pfad etwas anderes
zurück. `[MESS]` 19 Tests prüfen das je Ereignis.

**Warum nicht hinter dem TK-12-Gate:** das Gate bewacht die **Veränderung**
eines Werkzeugs. Dieses Modul hat keine Veränderungsfläche — jeder Beobachter
antwortet `undefined` —, also gibt es nichts, was eine Freigabe erlauben
könnte. Der Opt-in ist die Konfiguration. `[QUELLE]` `…:35-40`

**Ein gefundener Fehler in der ersten Fassung:** ein `session_switch` (also
`/new`) startet eine Sitzung im **selben Prozess** ohne `session_shutdown`.
Ohne Behandlung hätte der Detektor Datensätze der alten Sitzung auf die neue
bezogen. Behoben durch Verwerfen des Zustands (und Zurücksetzen des
Kompaktierungs-Epochs) auf beiden Ereignissen. `[QUELLE]` `…:573-590`

**Lastprofil:** keine zusätzliche Anfrage an einen Anbieter, keine Nachricht,
keine Blockade, keine Mutation eines übertragenen Kontexts.

---

## 3. Offline-Testergebnis

`node --expose-gc scripts/tk16-tool-optimizer-replay.mjs` über **176**
Projekt-Sitzungen (`*.jsonl` direkt unter einem Projektverzeichnis; die 312
Subagenten-Transkripte eine Ebene tiefer sind **keine** Sitzungen und bleiben
außen vor). Der Lauf ist **reproduzierbar**, und zwar mit zwei Mechanismen,
die man prüfen kann statt glauben: `[MESS]`
- **Ein Korpus-Fingerabdruck.** `corpusSha256` hasht Pfad und Größe jeder
  gelesenen Datei. Er ist die Antwort auf „sind zwei Läufe verschieden, weil
  sich der Korpus bewegt hat oder weil der Detektor andere Zahlen liefert?".
- **Zwei Ausschlüsse für laufende Sitzungen.** Ein Journal, das schon beim
  Auflisten nach dem Startzeitpunkt fortgeschrieben wurde, wird übersprungen;
  eines, das **während** des Lesens wächst, wird nach dem Lesen verworfen,
  weil der Startzeitpunkt es nicht sehen konnte.

Der Korpus ist **lebendig**: `~/.omp/agent/sessions` enthält die Sitzung, die
diesen Lauf gerade protokolliert. Ohne die beiden Ausschlüsse wandert die
Überlappungszahl zwischen zwei Läufen (2 217 → 2 219), was hier tatsächlich
beobachtet wurde. Mit ihnen sind zwei Läufe über denselben Fingerabdruck
zahlengleich.

| Größe | Wert |
|---|---|
| Sitzungen | 176 |
| Sitzungen mit `read` | 154 |
| Sitzungen mit Kompaktierung | 19 |
| Journalzeilen | 116 845 (0 unlesbar) |
| Kompaktierungen | 56 |
| `read`-Aufrufe | 8 806 |
| beobachtete Aufrufe | 39 061 |
| gepaarte Ergebnisse | 9 537 |
| nicht klassifizierbare Aufrufe | 229 |
| `read` mit unauflösbarem Bereich (nur `offset` oder nur `limit`) | 28 |

**Erkennung:**

| Klasse | bewiesen | Kandidat | geändert |
|---|---|---|---|
| `read` identisch | **28** | **15** | 116 |
| `grep`/`glob`/`find` identisch | **46** | **0** | 3 |
| überlappender `read`-Bereich | — | **2 219** Aufrufe | — |
| davon vollständig gedeckt | — | 1 213 | — |
| überlappende Zeilen | — | 60 587 | — |
| geschätztes Volumen der Überlappung | — | 3 759 560 B | — |
| wiederholte 3-Gramme | — | 225 (92 Schlüssel) | — |

**Bewiesenes Volumen:** 36 214 B in 74 Wiederholungen (24 266 B `read` +
11 948 B Suche). `[MESS]` Das ist die Summe der Ergebnistexte der **späteren**
Aufrufe; es ist **kein** Token- und **kein** Anfrage-Maß.

**Verteilung, nicht nur Summe** `[MESS]`: bewiesene Wiederholungen treten in
**21 von 176** Sitzungen auf (18 mit `read`, 4 mit Suche), höchstens **25** in
einer. Überlappungen treten in **137** Sitzungen auf; die fünf größten
Sitzungen tragen **24,5 %** des geschätzten Volumens, die größte allein
360 172 B. Wiederholte Aufruffolgen: 16 Sitzungen, höchstens 52.

**Gegenprobe:** ein unabhängiger Nachbau in Python über dieselben Journale
ergibt **28** bewiesene `read` (mit derselben Bereichs-Identität), **15**
Kandidaten und **46** bewiesene Suchen. `[MESS]` Die frühere Abweichung (33/36)
kam aus zwei Fehlern **im Nachbau bzw. in der ersten Detektor-Fassung**: einmal
wurden verschiedene unbekannte Bereiche (`offset:200` gegen
`offset:169,limit:15`) zu einem Schlüssel gefaltet, einmal wurde der
Standardbereich eines `read` ohne Selektor nicht gegen `totalLines`
aufgelöst. Beide sind behoben, beide haben jetzt einen Test.

**Aufwand** `[MESS]`:

| Größe | Wert |
|---|---|
| Zeit in den beiden Beobachtern | 1,2–2,3 s gesamt, **0,023–0,047 ms je Ereignis** |
| Replay gesamt (inkl. JSON-Parsing) | 9,6–16,6 s |
| Zustand je Sitzung, **alle Grenzen gleichzeitig gefüllt** | **203–244 KB** |
| größte je Sitzung gehaltene Zahl an Datensätzen | 193 `read`, 54 Suche, 512 Folgen |
| höchste Zahl wartender Aufrufe | 10 |
| Zustands- bzw. Warteschlangen-Verdrängungen | **0** |

Die 203–244 KB sind die einzige Speicherzahl, die dem Detektor gehört: mit
`--expose-gc` vor und nach dem Füllen gemessen, wobei der Detektor erreichbar
bleibt. Der Replay-Heap-Delta ist **kontaminiert** (Parser-Müll) und steht
deshalb nicht in der Tabelle.

---

## 4. Empirisch gefundene Optimierungsmöglichkeiten

**In der Reihenfolge, in der sie sich lohnen.**

**(a) `read` mit unverändertem Ziel und Bereich — 28 bewiesen, 24 KB.**
Der Agent liest dieselbe Datei im selben Bereich erneut, obwohl das Ergebnis
noch im Kontext steht. Median 195 B, größte 4 961 B. Über 21 Sitzungen verteilt;
kein Systemmuster, eher ein Modellausrutscher bei langen Sitzungen.
`[MESS]`

**(b) Identische Suche ohne `path` — 46 bewiesen, 12 KB.**
**Alle 46** bewiesenen Suchwiederholungen sind Aufrufe **ohne** `path`; der
Host sucht dann im Sitzungs-Arbeitsverzeichnis. `[MESS]` Von 960 Suchaufrufen
im Korpus tragen nur 83 keinen `path`; diese 83 sind die einzige Gruppe, in der
eine Wiederholung überhaupt als „gleiches Ziel" beweisbar ist, und **alle 46**
bewiesenen Wiederholungen stammen daraus. Wer die Standardauflösung nicht
kennt, verliert diese Klasse vollständig — die erste Fassung tat genau das
(46 → 0).

**(c) Überlappende Lesebereiche — 2 219 Kandidaten, ~3,8 MB geschätzt.**
Mit Abstand das größte Volumen, aber der schwächste Beleg: der Detektor sieht
nur, dass Zeilen schon einmal geliefert wurden, nicht dass der Agent sie noch
hat oder dass der neue Aufruf sie nicht aus einem anderen Grund braucht. Die
Zahl ist eine **Schätzung** aus „Bytes je Zeile des früheren Ergebnisses mal
gedeckte Zeilen“ und keine Messung. `[MESS]`, `[QUELLE]` `…:439-448`

**(d) Wiederholte Aufruffolgen — 225, in 16 Sitzungen.**
Eine Schleife, kein Einzelfall: zweimal dieselben drei Aufrufe. Das ist der
einzige Befund, der auf ein **Verhaltensmuster** statt auf einen einzelnen
Fehlgriff zeigt. `[MESS]`

**Was die Zahlen nicht sind.** Keine dieser Zahlen ist eine Token- oder
Anfrageeinsparung. Ein erkannter Wiederholungsaufruf würde nur dann Token
sparen, wenn der Aufruf **nicht** ausgeführt worden wäre — und das ist in
Phase 1 nie der Fall, weil der Detektor nichts blockiert. `[INFERENZ]`

---

## 5. Grenzen

1. **Erkennung ist nicht Einsparung.** Bewiesene Wiederholung heißt: derselbe
   Aufruf, dasselbe Ergebnis, noch im Kontext. Ob ein Ersetzen des Ergebnisses
   durch einen Verweis korrekt wäre, ist **nicht** gemessen.
2. **Bereichsauflösung.** Nur der dokumentierte Selektor (`:N`, `:N-M`, `:N-`,
   `:raw`) und ein Paar `offset`/`limit` ergeben einen benennbaren Bereich. Ein
   einzelner `offset` oder `limit` bleibt unauflösbar (28 Aufrufe). `[MESS]`
3. **Identität über Argumente.** Die Suche wird über kanonische Argumente
   identifiziert, der `read` über aufgelöstes Ziel **und** Bereich. Ein `read`
   ohne Pfad ist nicht klassifizierbar (224 Aufrufe im Korpus, alle Fehler).
4. **Kompaktierung ist grob.** Ein Epochenwechsel entwertet **alle** früheren
   Ergebnisse, auch die, die die Kompaktierung überlebt haben. Das macht
   Kandidaten zu häufig — die sichere Richtung, aber ungenau.
5. **Nicht gepaarte Ergebnisse.** 29 519 Ergebnisse gehören zu Aufrufen, die
   der Detektor nicht verfolgt (alle anderen Werkzeuge). Das ist erwartet, keine
   Lücke, aber es begrenzt die Aussage auf `read`/`grep`/`glob`/`find`.
6. **Sequenzgrenze.** 1 319 neue 3-Gramme wurden nicht mehr aufgenommen, weil
   die Map voll war. Die Zahl wiederholter Folgen ist damit eine **Untergrenze**.
   `[MESS]`
7. **Korpus.** 176 Sitzungen, ein Benutzer, ein Rechner, überwiegend
   Windows-Pfade. Keine Aussage über andere Modelle oder Arbeitsweisen.
8. **Der Replay ist nicht der Host.** Er füttert Literale aus dem Journal in
   denselben Code, den die Extension registriert; das native Ereignis selbst
   wurde in dieser Runde **nicht** live ausgelöst. `[UNBEKANNT]` bleibt, ob OMP
   `tool_call` je Aufruf genau einmal oder doppelt zustellt (der Puffer
   dedupliziert über `toolCallId`; der Detektor verträgt beides, weil er auf
   `toolCallId` schlüsselt).
9. **Der Gesamttest ist nicht grün, und zwar nicht wegen dieser Runde.**
   `node --test` meldet 2 490 Tests mit **34 bzw. 38** Fehlschlägen in zwei
   aufeinanderfolgenden Läufen. Die **Zahl selbst schwankt**, weil die
   Live-Pfad-Suiten (`R39`, `R40`, `R44`, `R45`) unterschiedliche Tests
   abwerfen. Drei Ursachen, alle geprüft: `[MESS]`
   - **Ein importweiter Abbruch.** `scripts/tk14-r31-a5-protocol.mjs` wirft
     `MCO_R31_A5_REFERENCE_DRIFT` beim Import, weil `tk12-omp-extension.js`
     außerhalb dieser Runde verändert wurde. Das reißt die R35-, R36-, R37-,
     R38- und R46-Suiten mit, weil sie dieses Modul importieren.
   - **Eine reale Konfigurationsdatei.** `%APPDATA%\mco\config.jsonc` enthält
     `{"v1":{"enabled":true,"mode":"local-beta"}}`. R34/B-2 prüft, dass keine
     Variable die Beta aktiviert, liest aber die echte Konfiguration; mit
     leerem `APPDATA` ist die Suite 5/5 grün.
   - **R45-Livepfad.** `tk14-r45-minimax-live` ist 15/18 rot **auch nach
     Entfernen** des `optimizer`-Blocks aus `mco-config` (Arm A fehlt im
     Report); die übrigen R44/R45-Suiten sind mit leerem `APPDATA` grün.
   Eine Ausnahme war echt und ist behoben: R35/1 verglich `validatePolicy({}).v1`
   mit einem Literal ohne `optimizer`. `[MESS]`
10. **Ein historischer Pin ist bereits vor dieser Runde gebrochen.**
    `R36` pinnt den `R35_CODE`-Digest, der `packages/mco-config/src/index.js`
    enthält, als Literal. Ohne den `optimizer`-Block ist er der Digest
    `599e35a8…`, nicht der gepinnte `958d7504…` — R45s `aggregate`-Erweiterung
    hat ihn verschoben. Diese Runde verschiebt ihn weiter auf `618b2f29…`.
    `[MESS]`
11. **Angeheftete Dateien bleiben unberührt.** `tk12-omp-extension.js`,
    `tk12-reference-adapter.js`, `tk14-mco-v1.js`,
    `tk15-benchmark-transport.js` und `tk14-runtime-pin.js` sind **nicht**
    verändert; der Optimierer ist eine neue Datei. Der `A5_REFERENCE`-Drift
    bestand vor dieser Runde (Punkt 9).

---

## 6. Empfehlung für den einen nächsten Schritt

**Eine Shadow-Messung im echten Host, ohne jede Verhaltensänderung:** die
Extension über `omp --extension=…/tk16-tool-call-optimizer.js` in einer
gewöhnlichen Sitzung laden, `v1.optimizer.enabled: true` setzen, und am
Sitzungsende den `snapshot()` gegen das Journal derselben Sitzung halten.

**Warum genau dieser Schritt.** Er beantwortet die einzige Frage, die der
Replay nicht beantworten kann: ob die nativen Ereignisse so ankommen, wie das
Journal sie zeigt — Reihenfolge, Doppelzustellung, `details.totalLines`,
`session_compact`-Zeitpunkt. Alles andere ist bereits belegt. Er kostet **einen**
Lauf, keine Modellanfragen über das hinaus, was die Sitzung ohnehin tut, und er
kann nichts kaputt machen: jeder Beobachter antwortet `undefined`.

**Was danach kommt, und zwar erst danach:** eine Entscheidung über **(a)** —
die 28 bewiesenen `read`-Wiederholungen —, weil sie klein, eindeutig und
risikoarm sind. Die überlappenden Bereiche (c) sind das große Volumen, aber
ihre Korrektheit ist unbelegt; sie in Phase 2 zu blockieren, wäre der Fehler,
den diese Runde gerade vermeidet.

**Nicht empfohlen:** eine zweite Stufe, die Aufrufe ersetzt, bevor (a) im
echten Host einmal gemessen wurde.

---

## Anhang: geänderte und neue Dateien

| Datei | Art | Inhalt |
|---|---|---|
| `packages/mco-adapter-omp/src/tk16-tool-call-optimizer.js` | **neu** | Detektor, Installation, Extension-Fabrik |
| `packages/mco-adapter-omp/test/tk16-tool-call-optimizer.test.mjs` | **neu** | 19 Tests |
| `packages/mco-config/src/index.js` | geändert | `v1.optimizer.enabled`, Vorgabe `false`, Validierung |
| `packages/mco-config/test/config.test.mjs` | geändert | Vorgabe und Ablehnungsfälle |
| `scripts/tk16-tool-optimizer-replay.mjs` | **neu** | Offline-Replay über die Journale |
| `test/tk14-r35-local-beta.test.mjs` | geändert | R35/1-Literal um `optimizer` ergänzt |

**Warum `mco-config` einen historischen Pin berührt.** `packages/mco-config/src/index.js`
steht in `R35_CODE`, dessen Digest R36 als Literal pinnt (`958d7504…`). Dieser
Pin ist **bereits ohne** diese Runde veraltet (`599e35a8…` mit der
R45-`aggregate`-Erweiterung), weil R45 dieselbe Datei erweitert hat. Die
Änderung hier verschiebt ihn auf `618b2f29…`. Das ist keine Reparatur des Pins
— ein Pin wird nicht nachgezogen, sondern durch eine neue Freigabe ersetzt —,
sondern eine Benennung: **R36s Pin ist durch R45 gebrochen, nicht durch TK-16.**
`[MESS]`
