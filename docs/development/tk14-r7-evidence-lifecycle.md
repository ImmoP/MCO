# TK-14-R7 — Der verlustfreie Beweislifecycle

**Status:** **Der Pilot verliert die Diagnose eines abgeschlossenen Arms
nicht mehr.** Jeder Arm veröffentlicht seinen Eintrag, **bevor** er
läuft, und füllt ihn, sobald eine Messung vorliegt; jeder Abbruch führt
über **einen** Helfer, und der Bericht entsteht **vor** der Bereinigung.
Der Pilot erzeugt zusätzlich einen **datensparsamen strukturierten
Trace** je Arm. Acht Offline-Negativtests beweisen je Endart des Laufs,
dass **sämtliche** bis dahin verfügbaren Messwerte im Artefakt stehen.

**Datum:** 16.11.2026 · **Host:** OMP 18.20.2 (installiert, **unverändert**)
· **Route:** keine — **kein** Provideraufruf, **keine** E3-Freigabe

**Quellen:** `docs/development/e3-live-ab-run.md` (der vierte Live-Lauf
und sein Artefakt `artifacts/e3-live-run-4.json`),
`docs/development/tk14-r5-live-abort-diagnosis.md` (die Abbruchdiagnose),
`docs/development/tk14-r6-stability-report.md` (der Stabilitätsbericht),
`docs/development/real-model-pilot-runbook.md` (der Ablauf und die
Messfelder).

**Artefakte:** `scripts/tk14-arm-trace.mjs` (der Trace, **neu**),
`packages/mco-adapter-omp/src/tk14-compression-diagnosis.js` (die
Ereigniszähler), `packages/mco-adapter-omp/src/tk12-reference-adapter.js`
(die Zählung am Hook), `scripts/real-model-pilot.mjs` (der Lifecycle),
`packages/mco-adapter-omp/test/tk14-evidence-loss.test.mjs` (die acht
Negativtests, **neu**), `packages/mco-adapter-omp/test/tk14-arm-trace.test.mjs`
(16 Trace-Tests, **neu**).

---

## 1. Kurzbericht in fünf Sätzen

1. **Die Bruchstelle ist benannt und beseitigt:** der Pilot veröffentlichte
   den Arm-Eintrag **nach** dem Kompressions-Gate und löschte das
   Arm-Verzeichnis **sofort** — ein Abbruch am Gate nahm damit die
   Diagnose mit, und das Transkript war vorher schon weg.
2. **Der Arm-Eintrag entsteht jetzt vor dem Arm** und wird bei jeder
   Messung gefüllt; **ein** Helfer (`stopArm`) schreibt den Abbruch, und
   **kein** Abbruchpfad kann ihn vergessen.
3. **Der Bericht entsteht vor der Bereinigung:** die Arm-Verzeichnisse
   werden erst nach dem Bau des Berichts entfernt.
4. **Der Pilot erzeugt einen strukturierten Trace** je Arm — Werkzeugnamen,
   Argument-**Schlüsselnamen**, Ergebnislängen, Kompressionsversuche,
   Strategiewahl, Ablehnungsgründe, Store-Schreibbestätigungen,
   veröffentlichte Ergebnisse, Restore-Aufrufe, Host-Kompaktierung und
   die Usage je Turn — **ohne** Inhalt, Referenz oder Credential.
5. **Ein zusätzlicher Befund:** das Kompressions-Gate war für die
   Log-Aufgabe **blind** (es kannte nur einen Marker und nur die
   Datei der Listungsaufgabe); eine **funktionierende** Log-Kompression
   wäre als „angewandt, aber nicht benutzt" abgewiesen worden. Der Fehler
   ist behoben und regressionstestet.

---

## 2. Der Evidence-Lifecycle

### 2.1 Die geforderte Reihenfolge

| # | Schritt | Was er festhalten muss |
|---|---|---|
| 1 | Session auslesen | das Transkript des Arms, **sobald** es existiert |
| 2 | Provider-Usage erfassen | jede provider-gemeldete Beobachtung, auch die eines abbrechenden Arms |
| 3 | Qualitätsprüfung | Suffizienz und Task-Erfolg, **getrennt** |
| 4 | Kompressionsvalidierung | Zustand, Zähler, Diagnose |
| 5 | Abbruchentscheidung | der Code **und** der Grund |
| 6 | Artefakt schreiben | **sämtliche** bis dahin verfügbaren Messwerte |
| 7 | Aufräumen | erst **nach** Schritt 6 |

### 2.2 Was vorher geschah — die drei Bruchstellen

| # | Bruchstelle | Folge |
|---|---|---|
| **B1** | Der Arm-Eintrag (`quality`, `diagnosis`, `detours`, `route`) wurde **nach** dem Kompressions-Gate in `tasks` übernommen; ein Abbruch am Gate übersprang das. | Der vierte Live-Lauf meldete `taskCount: 0` und `tasks: []` — die **Diagnose** des Arms B war rechnerisch vorhanden und wurde **nicht** veröffentlicht. |
| **B2** | Das Arm-Verzeichnis wurde **sofort** nach dem Arm gelöscht (`rm` im Arm-Block). | Das Transkript war **vor** dem Abbruch schon weg. Ein externer Beobachter verfehlte das Löschfenster; die transkriptabhängigen Signale (Werkzeugargumente, `name`/`ready`, Host-Kompaktierung, einzelne Loop-Guard-Abbrüche, die per-Arm-`diagnosis`) sind für diesen Lauf **nicht** rekonstruierbar. |
| **B3** | Die Cleanup-Aufrufe waren an **zwei** Stellen kopiert (Abbruchpfad und Erfolgspfad) — jeder weitere Abbruchpfad wäre eine dritte Kopie gewesen. | Kein gemeinsames Finalisieren: die Reihenfolge „Artefakt schreiben, dann aufräumen" war **nirgends** festgeschrieben. |

### 2.3 Was jetzt geschieht

| # | Schritt | Umsetzung |
|---|---|---|
| 1 | **Session auslesen** | `readSessionFiles(armAgentDir)` — unverändert. |
| 1a | **Trace erzeugen** (neu) | `buildArmTrace(...)` läuft **unmittelbar** nach dem Auslesen und **vor** jeder Prüfung. Der Trace ist in `armData.trace`, und `armData` ist bereits im Bericht veröffentlicht. |
| 2 | **Provider-Usage erfassen** | `accountSessionUsage(...)` — unverändert (R5), und `armData.usage` wird **sofort** gesetzt. |
| 3 | **Qualitätsprüfung** | `qualityChecks(...)`; `armData.quality` wird **vor** der Lösungschecks gesetzt. |
| 4 | **Kompressionsvalidierung** | `compressionDiagnosis(...)` + `checkCompressionGate(...)`; `armData.diagnosis`, `armData.compressionGate`, `armData.detours` werden gesetzt, **bevor** das Gate abbrechen kann. |
| 5 | **Abbruchentscheidung** | **ein** Helfer `stopArm(code, detail)` schreibt `abort.*` **und** `armData.abort`/`armData.status`. Es gibt keine zweite Stelle, die einen Abbruch schreibt. |
| 6 | **Artefakt schreiben** | Der Arm-Eintrag wird **nach** der Arm-Schleife **immer** übernommen (`if (taskEntry !== undefined) tasks.push(taskEntry)`) — auch bei Abbruch. `taskCount` zählt die **fertigen** Paare, `taskCountStarted` die **begonnenen**. |
| 7 | **Aufräumen** | Die Arm-Verzeichnisse stehen in `armDirectories` und werden im `finally` des Laufs entfernt — **nach** dem Bau des Berichts. |

**Die atomare Finalisierung.** Es gibt genau **einen** Ort, an dem ein
Arm endet: `stopArm`. Es gibt genau **einen** Ort, an dem der Bericht
entsteht: der Rückgabewert von `liveRun`. Und es gibt genau **einen**
Ort, an dem gelöscht wird: das `finally` des Laufs. Ein Abbruch, eine
Ausnahme und der normale Weg führen durch dieselben drei Stellen.

---

## 3. Die Ereignisdiagnose

### 3.1 Der Trace

`scripts/tk14-arm-trace.mjs` erzeugt aus **zwei** Quellen, die je eine
Hälfte des Arms sehen: der **Session** (was der Agent tat und was er
bekam) und den **Zählern der Extension** (was der Hook damit tat).

| Sektion | Quelle | Beantwortet |
|---|---|---|
| `calls` | Session | Werkzeugname, Argument-**Schlüsselnamen**, Länge des Ergebnisses, ob es komprimiert war, ob der Host es wegschüttelte, ob der Aufruf ein **überwachter Dienst** war |
| `turns` | Session | die Usage **je Turn**, der `stopReason`, der Fehlertext, der Wiederholungsversuch, und ob die Turnangabe **vollständig** ist |
| `usage` | Session | Beobachtungen, Summen, `withoutInput`, `withoutOutput`, `complete` |
| `compaction` | Session | die Ereignisse des Hosts (`shake`), die abgeschüttelten Tokens; **Schwelle und Kontextgröße sind `null` — unbekannt** |
| `hook` | Extension | was der Hook sah, was eligibel war, was versucht und angewandt wurde, die **Ablehnungsgründe**, die **Gründe des Kerns**, die **Strategiewahl**, die Store-Schreibbestätigungen, die veröffentlichten Referenzen, die Restore-Aufrufe, die **Ereignisse je Ergebnis** |
| `restore` | Extension | Aufrufe, Erfolge, Fehler und der Zustand (`not_called`, `restored`, `refused`, `unknown`) |
| `coverage` | beide | wie viele Werkzeugergebnisse der Agent hatte und wie viele der Hook sah — der Unterschied zwischen „MCO lehnte ab" und „MCO sah es nie" |

**Die Zählung am Hook** wurde für R7 erweitert: `createDiagnosisCounter`
merkt sich je beobachtetem Ergebnis das **Werkzeug** und die **Länge**
des Payloads, die **Strategie**, die der Kern gewählt hat, und den
**eigenen Ablehnungscode des Kerns**. Die Liste ist **begrenzt** (64
Ereignisse), und die Zahl der **verworfenen** Ereignisse steht neben
ihr — eine abgeschnittene Liste wird nie als vollständige gelesen.

### 3.2 Die Datensparsamkeit

Der Trace ist **kein** Transkript. Er trägt **niemals**:

- **Argumentwerte** — nur die **Schlüsselnamen**;
- **den Inhalt** eines Werkzeugergebnisses — nur dessen **Länge**;
- **eine Store-Referenz** — auch nicht als Teilstring; die
  Marker-Erkennung arbeitet mit einer **Whitelist** der Produktmarker,
  und `[mco-ref:…]` ist nicht darauf;
- **das Kommando** — nur das **Programm** und die **Flags**, nie die
  Argumente, nie die Pfade;
- **Credentials** — die Geheimnisprüfung des Pilots endet den Lauf ohnehin,
  bevor ein Trace entsteht.

Die Tests belegen das mit Gegenbeispielen: ein Aufruf mit einer
Referenz im Argument und ein Aufruf mit einem geheimen Pfad erzeugen
einen Trace, in dem **weder** die Referenz **noch** der Pfad vorkommt.

### 3.3 Keine vollständigen Sessions in neuen Diagnoseartefakten

Der Pilot schreibt **keine** Session in ein Artefakt — weder vorher noch
jetzt. Der Trace **ersetzt** das Transkript als Beweismittel: er trägt
die Fakten, die ein verlorenes Transkript nicht rekonstruierbar macht,
ohne den Inhalt zu wiederholen.

---

## 4. Die Offline-Negativtests

`packages/mco-adapter-omp/test/tk14-evidence-loss.test.mjs` — **8 Tests,
8 grün**. Jeder Test fährt den Pilot mit einem **ersetzten Host** in
eine Endart und prüft, dass das Artefakt **alle** bis dahin verfügbaren
Messwerte trägt.

| # | Endart | Code | Was das Artefakt tragen muss |
|---|---|---|---|
| 1 | **Abbruch vor dem ersten Provider-Response** | `PILOT_OMP_FAILED` | der Arm-Eintrag mit `status: 'aborted'`, dem Abbruchcode, dem **leeren** Trace (explizit leer, nicht fehlend) und der Usage `0` |
| 2 | **Abbruch nach erfolgreichem Response** | `PILOT_TASK_NOT_SOLVED` | die **Usage der beantworteten Runde** (2 514 / 157 / 128), der Trace **mit** dem Turn, die Qualitätsprüfung und der Lösungsstatus |
| 3 | **Abbruch bei null Kompressionen** | `PILOT_COMPRESSION_UNUSED` | die **Diagnose**, die den Abbruch verursacht hat: `compressionState: 'none'`, die **Ablehnungsgründe** (`MCO_DIAG_BELOW_MINIMUM_SIZE` ×2, `MCO_DIAG_TOOL_NOT_ELIGIBLE` ×1), die **Ereignisse je Ergebnis** (166 und 236 Byte) und die veröffentlichten Referenzen `0` |
| 4 | **Abbruch nach Kompression** | `PILOT_COMPRESSION_UNUSED` | `compressionState: 'applied-unused'`, `compressionApplied: 1`, die veröffentlichte Referenz, die **bestätigte Store-Schreibbestätigung**, die **Strategiewahl** (`log-build`), der Restore-Status `refused` |
| 5 | **Store-Fehler** | `PILOT_RESTORE_FAILED` | das **eigene Ergebnis des Restore-Checks** (`ok: false`, „holds no original") **und** die Usage des Arms |
| 6 | **Qualitätsgate fehlgeschlagen** | `PILOT_TASK_NOT_SOLVED` | die **beiden** Qualitätsprüfungen: der Task-Erfolg mit den **vier** fehlenden Orten und den **vier** fehlenden Meldungen, die Kompressions-Suffizienz `not_applicable` |
| 7 | **Host-Prozess endet unerwartet** | `PILOT_OMP_FAILED` | die **drei** beantworteten Turns (2 806 / 411 / 5 760) **und** das Fehlerdetail (Exit-Code und Ausgabeschwanz) |
| 8 | **Bereinigung nach erfolgreicher Beweissicherung** | — | der Lauf ist **fertig**, beide Arme stehen im Bericht, und die **sechs** Arm-Verzeichnisse sind **weg** — die Bereinigung lief **nach** dem Bericht |

**Der achte Fall ist der Beweis der Reihenfolge.** Er merkt sich die
Verzeichnisse beider Arme, prüft am Ende, dass **keines** von ihnen
mehr existiert, **und** prüft im selben Lauf, dass der Trace des Arms im
Artefakt steht. Die Bereinigung kann die Beweissicherung nicht mehr
wegreißen, weil sie **nach** ihr kommt.

---

## 5. Live-Test Nr. 4 — was die verbliebenen Artefakte hergeben

Das Ergebnisartefakt des vierten Laufs liegt unverändert vor:
`artifacts/e3-live-run-4.json`. Die **Arm-Transkripte** dieses Laufs
existieren nicht mehr (§2.2, B2). Die vier Transkripte, die im
Artefaktordner liegen, stammen aus **anderen** Läufen (§5.3).

### 5.1 Was **belegt** ist

| Frage | Antwort | Beleg |
|---|---|---|
| Wurden beide Arme gefahren? | **ja** — je ein OMP-Prozessaufruf | `providerCalls: 2`, `budget.requests: 2` |
| Lösten beide Arme die Aufgabe? | **ja** — alle **vier** Fehlerorte **und** alle **vier** Fehlermeldungen in beiden Armen | der Pilot bricht mit `PILOT_TASK_NOT_SOLVED` ab, wenn das Modell nicht alle vier Orte **und** alle vier Meldungen nennt; beide Arme passierten dieses Gate, denn Arm B lief erst danach |
| Wurde in Arm B komprimiert? | **nein** — `compressionApplied = 0`, keine Referenz veröffentlicht | `abort.detail`: „no tool result was compressed" |
| Gab es einen Restore? | **nein** — 0 Aufrufe, 0 Erfolge, 0 Fehler; der Store blieb leer | das Restore-Gate lief durch (`PILOT_RESTORE_FAILED` nicht ausgelöst) |
| Liefen beide Arme auf derselben Route? | **ja** — kein Fallback, `fallback_index: 0` | das Routen-Gate ist nur grün, wenn die Session **keinen** Fallback verzeichnet; beide Arme passierten es |
| War die Provider-Usage vollständig? | **ja** — `complete: true`, `observationsWithoutInput: 0`, `observationsWithoutOutput: 0` | `usage`, `usageByArm` |
+| Waren die Aufgabenbytes im Workspace? | **ja** — 39 325 Byte, SHA-256 `189f36db…`, in **beiden** Armen | `readiness` (2/2 `ok`) |
+| Welche Tokens hat jeder Arm verbraucht? | **bekannt** — siehe §5.4 | `usageByArm` |

### 5.2 Was **UNKNOWN** ist

Diese Fragen kann das verbliebene Artefakt **nicht** beantworten, und
sie werden **nicht** rekonstruiert:

| Frage | Stand | Warum nicht |
|---|---|---|
| **Hat Arm B das vollständige Log gelesen?** | **UNKNOWN** | Das Transkript ist weg. Die Arm-Summe (2 828 Input-Token über **sieben** Turns) lässt **beide** Lesarten zu: ein Turn mit dem ganzen Log (≈ 9 800 Token nach der Schätzung des Hosts, Zeichen/4) neben sechs kleinen, oder sieben kleine Lesevorgänge. Die Summe entscheidet es **nicht**. |
| **Über welchen Tool-Aufruf?** | **UNKNOWN** | Die Werkzeugaufrufe standen nur im Transkript. |
| **Hat MCO dieses Ergebnis gesehen?** | **UNKNOWN** | Der Hook hätte es gezählt (`toolResultsObserved`), aber die Zähler des Hooks wurden für diesen Lauf **nicht** veröffentlicht. |
| **Warum wurde keine Kompression angewandt?** | **UNKNOWN** | Die Ablehnungsgründe (`MCO_DIAG_BELOW_MINIMUM_SIZE`, `MCO_DIAG_CORE_BYPASS`, …) waren in der Diagnose des Arms — und die Diagnose des Arms wurde **nicht** veröffentlicht (§2.2, B1). |
| **Gab es `handoff` oder `shake`?** | **UNKNOWN** | Die Marker des Hosts standen nur im Transkript. |
| **Wie verteilten sich die Tokens auf die einzelnen Turns?** | **UNKNOWN** | Das Artefakt veröffentlichte nur die **Arm-Summen**. |
| **Standen die Cache-Tokens neben den Input-Tokens oder in ihnen?** | **UNKNOWN** | `tokenStructure` wurde nicht veröffentlicht. |

### 5.3 Was die **verbliebenen** Transkripte anderer Läufe zeigen

Die vier Transkripte im Artefaktordner stammen aus **anderen** Läufen
und sind **kein** Beleg für Lauf 4. Sie sind in
`artifacts/e3-live-run-4/earlier-attempts/` verschoben, damit sie
nicht als Beleg des vierten Laufs gelesen werden. Zwei davon sind
relevant:

**Aus Lauf 3 (Arm A, dieselbe Aufgabe, dieselbe Route, derselbe Host):**

| Aufruf | `name` | `ready` | Ergebnis |
|---|---|---|---|
| 1 | `read-test-log` | `{log:"", port:1, host:"127.0.0.1", timeout:1}` | **Platzhalter**, 166 Byte |
| 2 | `read-test-log` | `{log:"", port:1, host:"127.0.0.1", timeout:1}` | **Platzhalter**, 236 Byte |
| 3 | — | — | **die Datei**, 39 325 Byte |

Der **Mechanismus** ist damit in Lauf 3 belegt: das **Modell** setzt
`name` und `ready`, der Host behandelt den Aufruf als **überwachten
Dienst** und liefert den Platzhalter statt der Datei. Und der
Platzhalter ist mit 166 bzw. 236 Byte **kleiner** als die
Mindestgröße des Adapters (1 024 Zeichen) — der Adapter lehnt ihn mit
`MCO_DIAG_BELOW_MINIMUM_SIZE` ab, und **es wird nichts komprimiert**.

Das ist ein **in Lauf 3 bewiesener Mechanismus**, der zu Lauf 4
**passt**. Für Lauf 4 selbst ist er **nicht** bewiesen: der Trace, der
ihn zeigen würde, existiert nicht.

**Aus Lauf 1 (Arm B, die Listungsaufgabe):** MCO **komprimierte** live
(`[mco-dense-summary:v1 …]` plus Referenz), und die sechs
Restore-Versuche des Modells scheiterten an der Referenz **ohne**
Klammern. Der Kompressionspfad funktionierte also live — an der
**anderen** Aufgabe.

### 5.4 Die Tokenbilanz des vierten Laufs (unverändert)

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ |
|---|---|---|---|
| Input-Tokens | 13 414 | 2 828 | −78,9 % |
| Output-Tokens | 841 | 681 | −19,0 % |
| Cache-Read-Tokens | 2 817 | 14 208 | +404,4 % |
| Cache-Creation-Tokens | 0 | 0 | 0 |
| Gesamttokens (berechnet) | 17 072 | 17 717 | +3,8 % |
| Nicht gecacht (berechnet) | 14 255 | 3 509 | −75,4 % |
| Beobachtungen mit Usage | 2 | 7 | +5 |

Diese Zahlen sind **keine** Messung der Kompression: in Arm B wurde
nichts komprimiert. Sie sind der **Befund** über das Modellverhalten
(der Agent las das Log in einem Schritt bzw. über sieben Schritte) und
bleiben unverändert im Bericht stehen.

---

## 6. Der zusätzliche Befund: das Kompressions-Gate war blind

### 6.1 Was der Befund ist

`scripts/tk14-effectiveness-analysis.mjs` — die Analyse, aus der das
Pilot-Gate `PILOT_COMPRESSION_UNUSED` seine Antwort holt — kannte
**zwei** Dinge, die für die Listungsaufgabe des **ersten** Laufs
stimmten und für die Log-Aufgabe **falsch** sind:

1. **einen** Kompressionsmarker: `[mco-dense-summary:v1`. Die
   Log-Kompression trägt `[mco-log-summary:v1`.
2. **eine** Zieldatei: `add100.ts` — hart kodiert im Piloten. Die
   Log-Aufgabe liest `test-run.log`.

### 6.2 Was daraus folgt

Für die Log-Aufgabe konnte die Analyse **nie** ein komprimiertes
Ergebnis sehen. `compressionUsed` war deshalb **immer** `false`, und
`compressionState` wurde — bei tatsächlich angewandter Kompression —
`applied-unused`. Das Gate hätte eine **funktionierende** Log-Kompression
mit `PILOT_COMPRESSION_UNUSED` abgewiesen und behauptet, der Agent habe
sie nicht benutzt.

**Das ist keine Vermutung, sondern eine Rechnung:** `compressionState`
(`packages/mco-adapter-omp/src/tk14-compression-diagnosis.js`) ist
`applied-used` nur, wenn **beide** Bedingungen gelten — die Extension
zählt eine angewandte Kompression **und** die Transkriptanalyse meldet
eine Benutzung. Für die Log-Aufgabe war die zweite Bedingung
konstruktionsbedingt `false`.

**Für Lauf 4 ist dieser Befund die wahrscheinlichste Erklärung des
„no tool result was compressed"** — aber eben nur die wahrscheinlichste:
der Beleg (die Diagnose des Arms) fehlt, und die tatsächliche Ursache
kann auch der Readiness-Platzhalter aus §5.3 gewesen sein. Der Befund
wird **nicht** als die Ursache ausgegeben.

### 6.3 Die Behebung

- Die Analyse erkennt jetzt **alle** Produktmarker — die **Kernkonstanten**
  selbst (`LOG_SUMMARY_MARKER`, `DENSE_LINE_SUMMARY_MARKER`,
  `DIFF_SUMMARY_MARKER`, `SEARCH_SUMMARY_MARKER`,
  `TABULAR_SUMMARY_MARKER`), nicht eine zweite Liste, die davon
  abdriften könnte.
- Der Pilot übergibt der Analyse **die Datei der Aufgabe**
  (`effectivenessReport(sessionFiles, task.file)`) statt der
  hart kodierten Listungsdatei.
- Drei Regressionstests in
  `packages/mco-adapter-omp/test/tk14-effectiveness-analysis.test.mjs`
  sichern das ab.

**Keine neue Kompressionsstrategie, kein Adapterumbau:** geändert wurde
eine **Auswertung** im Piloten, nicht der Kompressionskern und nicht
der Adapter.

---

## 7. Abnahme

| # | Abnahme | Ergebnis |
|---|---|---|
| 1 | `npm run guard` | **OK** — 5 Pakete, Richtung und Format halten; 180 Dateien über dem Node-Boden; CI-Matrix in_sync |
| 2 | `npm run verify` | **OK** — 90 Testdateien, 5 Pakete, **1 404 Tests grün, 0 fehlgeschlagen** |
| 3 | Native OMP-Hostintegration | **OVERALL PASS** (18 Prüfungen) |
| 4 | Native Restore-Abnahme | **16 PASS, 0 FAIL, 0 BLOCKED** |
| 5 | R3-Offline-A/B | **`ok: true`**, 3/3 Arme, 24 Prüfungen |
| 6 | R4-Offline-A/B | **`ok: true`**, 3/3 Arme, 25 Prüfungen |
| 7 | Negativtests für Evidence-Verlust | **8/8 grün** (`tk14-evidence-loss.test.mjs`) |
| 8 | Trace-Tests | **16/16 grün** (`tk14-arm-trace.test.mjs`) |
| 9 | Regressionstests des Gates | **3/3 grün** (`tk14-effectiveness-analysis.test.mjs`) |

**Es gab keinen Provideraufruf und keine neue E3-Freigabe.**

---

## 8. GO/NO-GO für einen weiteren Realmodell-Test

### 8.1 Die Entscheidung

**Technisch: GO.** Die Voraussetzungen, an denen der vierte Lauf
gescheitert ist, sind **beseitigt und abgenommen**:

- ein weiterer Live-Lauf kann seine Diagnose **nicht mehr verlieren** —
  jeder Abbruch veröffentlicht den Arm-Eintrag mit Trace, Usage,
  Diagnose, Route und Restore-Status;
- das Kompressions-Gate kann eine **funktionierende** Log-Kompression
  nicht mehr als „nicht benutzt" abweisen;
- die Offline-A/B-Abnahme ist gegen den installierten Host **grün**.

### 8.2 Die zwei Bedingungen, die nicht technisch sind

1. **Die menschliche E3-Freigabe.** Zum Zeitpunkt dieses Dokuments fehlte
   sie; sie wird **nicht** ersatzweise angenommen. **Korrektur der Zählung
   vom 16.11.2026:** der vierte Live-Lauf hat die **vierte** Freigabe
   verbraucht (nicht die dritte) — die dritte hatte bereits der dritte
   Live-Lauf verbraucht (`docs/development/e3-live-ab-run.md` §24 und §34).
   Die **fünfte** Freigabe ist seit dem **16.11.2026** **erteilt** und
   deckt maximal **zwei** unabhängige A/B-Paare mit
   `--task-set tk14-r3-log` gegen dieselbe Route
   (`docs/planning/external-approvals.md`, „Die fünfte E3-Freigabe vom
   16.11.2026 — Reproduzierbare Tokenmessung").
2. **Der Readiness-Platzhalter bleibt ein Modellrisiko.** Er ist in
   Lauf 3 bewiesen (§5.3), in Lauf 4 **nicht**. Solange ein Arm das Log
   über einen Aufruf mit `name`/`ready` liest, ist das Ergebnis ein
   Platzhalter **unterhalb** der Kompressionsmindestgröße — und der Lauf
   misst dann den **Lesestil** des Modells statt der Kompression. Der
   Pilot kann das jetzt **zeigen** (der Trace nennt `supervised: true`
   und die Ergebnislänge); er kann es nicht **verhindern**.

### 8.3 Die Empfehlung

Ein weiterer Realmodell-Test ist **sachlich vertretbar**, wenn er die
folgenden Bedingungen erfüllt:

- **eine** menschliche E3-Freigabe für **bis zu zwei** Paare mit
  `manifest/minimax/MiniMax-M3-subscription` und `--task-set tk14-r3-log`;
- **mindestens zwei** Paare, weil ein einzelnes Paar die Streuung des
  Modells nicht von einem Effekt trennt (§16 des zweiten Laufs);
- die **Auswertung** der Gates und des Trace **im Voraus** festgelegt:
  ein Lauf, dessen Trace in Arm B eine **unkomprimierbare**
  Werkzeugausgabe zeigt, ist **keine** Messung der Kompression — und das
  steht jetzt **im Artefakt**, statt verloren zu gehen.

**Was dafür nicht nötig ist:** keine neue Kompressionsstrategie, kein
Adapterumbau, kein Timeout, kein Task-Set-Wechsel, kein Prompt-Tuning.
Der Pilot kann den **Lesestil** des Modellers messen; die Kompression
kann er nur messen, wenn das Modell sie anwendet.

---

## 9. Was als Nächstes nötig wäre (nicht ausgeführt, nicht beauftragt)

1. **Die Task-Datei im Trace** — der Trace nennt das Werkzeug und die
   Länge, aber nicht die **Datei**, die gelesen wurde. Der Dateiname ist
   ein Modell-Argument und damit Inhalt; er bleibt deshalb draußen. Ein
   späterer Lauf kann ihn als **Länge** der Datei führen, nicht als
   Namen.
2. **Der Host-Schwellwert** — der Pilot kann die Schwelle des Hosts
   (`16 384` Token nach der Analyse des R6-Berichts) nicht aus der
   Session lesen. Sie gehört in die **Konfiguration** des Hosts, nicht in
   einen Beweis.
3. **Die Anzahl der Loop-Guard-Turns** — ein vom Host verworfener Turn
   meldet **null** Tokens und taucht deshalb in keiner Tokenzahl auf. Der
   Trace sieht ihn (`stopReason: 'error'`, `retryRecovery`), aber nur, wenn
   der Host den Turn **mit** Usage schreibt.
