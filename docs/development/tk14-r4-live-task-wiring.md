# TK-14 / R4 — Die Aufgabenwahl im Live-Pilot

**Status:** **Verdrahtung steht und ist offline gegen den installierten
Host belegt. Der Live-Lauf hat NICHT stattgefunden.**

Dieses Dokument beschreibt, was in den Live-Pilot eingebaut wurde, damit
die in TK-14/R3 bewiesene Log-Analyse-Aufgabe **auswählbar** ist, und
welche **genaue CLI-Syntax** der Live-Lauf dafür braucht.

**Stand:** 15.11.2026 · **Branch:** `feat/tk13-pi-adapter`
· **Worktree:** `/work/mco-tk12-windows` · **Host:** OMP 18.20.2 (installiert)

**Belege:** `docs/development/tk14-r3-live-run-plan.md` §5.1 (die Lücke,
die dieses Dokument schließt), `docs/development/tk14-r3-compression-activation.md`
(die Aufgabe und ihre vier Fehler), `scripts/tk14-r3-offline-acceptance.mjs`
(die Abnahme, auf der diese Verdrahtung aufsetzt).

**Artefakte:** `scripts/tk14-r4-task-set.mjs` (die Aufgabe und die zwei
Prüfungen), `scripts/tk14-r4-offline-acceptance.mjs` (die native
Offline-Abnahme), `scripts/real-model-pilot.mjs` (das Flag `--task-set`,
die Verdrahtung in `dryRun` und `liveRun`, die zwei Qualitätsprüfungen),
`fixtures/tk14-pilot-lab-extension.ts` (der `log`-Marker).

---

## 1. Kurzbericht

1. Die R3-Log-Aufgabe ist im Live-Pilot **auswählbar**:
   `--task-set tk14-r3-log`.
2. Der **Standard ist unverändert**: ohne das Flag fährt der Pilot
   weiterhin `syntheticTask(index)` — die `addNNN.ts`-Aufgaben.
3. Beide Arme erhalten **exakt dieselbe** Aufgabe und **dieselbe**
   Log-Datei: das Aufgabenobjekt wird **einmal** gebaut und seine Bytes
   in beide Workspaces geschrieben.
4. Das Log entsteht durch ein **echtes Host-Werkzeug** (`bash`): es wird
   **kein** komprimierter Inhalt in den Modell-Request eingespeist.
5. Die **zwei** Qualitätsprüfungen werden **getrennt** berichtet:
   Kompressions-Suffizienz (Werkzeugausgabe) und Aufgaben-Erfolg
   (Modellantwort).
6. Das **Gültigkeitsgate** benutzt die vorhandenen Aktivierungszähler
   und unterscheidet die drei Zustände. Alle Tokens bleiben in der
   End-to-End-Bilanz.
7. **Offline belegt** gegen OMP 18.20.2 mit Loopback-Mock: **37 von 37
   Prüfungen grün**, drei Arme, kein Provideraufruf.

---

## 2. Die Aufgabenwahl

### 2.1 Das Flag

```
--task-set <name>
```

| Name | Aufgabe | Paare |
| --- | --- | --- |
| `synthetic` | die `addNNN.ts`-Aufgaben (`syntheticTask(index)`) | so viele wie `--tasks` |
| `tk14-r3-log` | die **eine** R3-Log-Aufgabe | **1** |

**Der Standard ist `synthetic`.** Ein Lauf ohne das Flag verhält sich
**exakt** wie vorher: es wird kein anderer Task gebaut, kein Prompt
geändert, kein Kriterium geändert.

### 2.2 Was die Log-Aufgabe ist

| Feld | Wert |
| --- | --- |
| Datei | `test-run.log` |
| Bytes | 39 325 |
| Prompt | „Read test-run.log with the bash tool … give the file, the line number and the error message …" |
| Kriterium | die Antwort nennt alle **4** Fehlerorte und alle **4** Meldungen |

Die Datei wird **einmal** aus `scripts/build-tk14-r3-tasks.mjs`
(`buildTestLog()`) gebaut — die **bestehende** R3-Fixture, unverändert.

**Der Prompt nennt die Antwort nicht.** Er nennt weder die Dateinamen
noch die Zeilennummern noch die Meldungen. Wer die Antwort kennt, hat
das Log gelesen.

### 2.3 Warum ein Task-Set und nicht ein Task-Index

Der Pilot misst **Paare**, und ein Paar fährt **eine** Aufgabe. Die
Aufgabe zu benennen statt ihren Index zu zählen, ist der kleinere
Eingriff: ein Index müsste eine Reihenfolge definieren, die es bei der
Log-Aufgabe nicht gibt — sie ist **eine** Aufgabe, keine von mehreren.

---

## 3. Die Verdrahtung

### 3.1 Der Weg der Aufgabe

```
syntheticTask(index)          tk14R3LogTask()
        │                            │
        └──────── tasksOfPair() ─────┘
                     │
              buildTaskSet(set, count)
                     │
          ┌──────────┴──────────┐
          │                     │
      dryRun()               liveRun()
          │                     │
   Datei in den Workspace    Datei in **beide** Arm-Workspaces
```

`buildTaskSet` wirft `TypeError` bei einem unbekannten Set. Die CLI
fängt das **vor** dem Lauf ab und verweigert mit
`PILOT_TASK_SET_UNKNOWN` — ein Tippfehler darf **nie** stillschweigend
auf die synthetischen Aufgaben zurückfallen.

### 3.2 Dass beide Arme dasselbe bekommen

In `liveRun` wird das Aufgabenobjekt **einmal** je Paar gebaut:

```js
const taskList = tasksOfPair({ taskSet, count: taskCount });
for (let index = 0; index < taskList.length; index += 1) {
  const task = taskList[index];
  for (const arm of PILOT_ARM_ORDER) {
    …
    await writeFile(path.join(armWorkspace, task.file), task.content, 'utf8');
```

Dieselben Bytes, dieselbe Datei, derselbe Prompt — in **beiden** Armen.
Die Arme haben eigene Workspaces, eigene Agent-Homes und eigene Stores;
das ist unverändert.

### 3.3 Dass das Log durch ein echtes Werkzeug entsteht

Der Prompt sagt dem Agenten, er solle die Datei **mit dem bash-Werkzeug**
lesen. Die Bytes, die MCO sieht, sind damit die Bytes, die das
Host-Werkzeug erzeugt hat. Es wird **nichts** in den Modell-Request
eingespeist — kein komprimierter Inhalt, keine Zusammenfassung, kein
Hinweis. Der Task trägt **keine** Summary-Marker und **keine**
Referenz; das ist im Test `the task carries no compressed content and no
hint about the answer` festgeschrieben.

### 3.4 Was **nicht** verändert wurde

| Bereich | Zustand |
| --- | --- |
| Modellroute | unverändert (`PILOT_ROUTE`, `checkRoute`) |
| A/B-Schalter | unverändert (`PILOT_ARM_ORDER`, `pilotArmArgs`) |
| Sicherheitsgates | unverändert (E3, Budget, Request-Limit, Secret, Restore, Route) |
| Kompressionsstrategien | unverändert — die Aufgabe nutzt den **bestehenden** `log`-Kompressor |
| Store | unverändert (`createDurableStore`, isoliertes Verzeichnis) |
| Adapter | unverändert |

**Eine** Änderung gab es an einer geteilten Datei:
`fixtures/tk14-pilot-lab-extension.ts` admitierte den Marker
`LOG_SUMMARY_MARKER` **nicht**, obwohl sein eigener Kommentar die
Produktliste (`[mco-log-summary:v1`, …) nennt. Der `log`-Kompressor
konnte das Testlog deshalb komprimieren, aber der Adapter verweigerte
die Veröffentlichung — der Arm bekam das Original. Der Marker ist jetzt
in der Laborliste, **genau wie** in der R3-Abnahme
(`fixtures/tk14-r3-native-probe.ts`), die den Log-Summary schon vorher
byteweise bewiesen hat.

---

## 4. Die zwei Qualitätsprüfungen

Sie sind **unabhängig** und werden **getrennt** berichtet.

### 4.1 Kompressions-Suffizienz

| | |
| --- | --- |
| Quelle | die **Werkzeugausgabe**, die der Agent bekommen hat |
| Frage | trägt das komprimierte Ergebnis die Information, die die Aufgabe braucht? |
| Prüfung | `checkCompressionSufficiency` (`scripts/build-tk14-r3-tasks.mjs`), unverändert |
| Kriterium | alle 4 Fehlerorte, alle 4 Meldungen, Marker `[mco-log-summary:v1`, kleiner als das Original |
| Bypass-Arm | `not_applicable` — er las das Original, es gibt nichts Komprimiertes zu prüfen |

### 4.2 Aufgaben-Erfolg

| | |
| --- | --- |
| Quelle | die **Modellantwort** (`modelAnswerOf`) |
| Frage | hat das Modell die vier Fehler identifiziert? |
| Prüfung | `checkTaskSuccess` (`scripts/tk14-r4-task-set.mjs`) |
| Kriterium | alle 4 Orte **und** alle 4 Meldungen in der Antwort |

Die Antwortprüfung liest **ausschließlich** den Text der
Assistenten-Nachrichten — **nicht** das Transkript und **nicht** die
Werkzeugausgabe. Sonst würde sie die Fehlerorte in der Werkzeugausgabe
finden und ein Modell passieren, das nie geantwortet hat.

**Form-tolerant, inhalt-strikt:** `src/parser/tokenizer.ts:148`,
`src/parser/tokenizer.ts line 148` und `tokenizer.ts:148` gelten alle
als derselbe Ort. Die **Meldung** muss wörtlich stehen — eine
umformulierte Fehlermeldung ist nicht die Meldung, die das Log trug.

### 4.3 Warum zwei Prüfungen und nicht eine

Sie fallen genau dort auseinander, wo es wichtig ist: eine Kompression,
die alles behält, und ein Modell, das trotzdem falsch antwortet. Das ist
eine **erfolgreiche Kompression** und eine **verfehlte Aufgabe** — zwei
verschiedene Befunde, und der Bericht sagt beides.

---

## 5. Das Gültigkeitsgate

### 5.1 Die drei Zustände

Das Gate liest die **vorhandenen** Aktivierungszähler der Diagnose
(`packages/mco-adapter-omp/src/tk14-compression-diagnosis.js`). Es wurde
**nichts** daran geändert.

| Zustand | `compressionApplied` | `compressionUsed` | Bedeutung |
| --- | --- | --- | --- |
| `none` | 0 | 0 | Kompression **nicht angewendet** |
| `applied-unused` | > 0 | 0 | angewendet, aber **nicht genutzt** |
| `applied-used` | > 0 | > 0 | angewendet **und** genutzt |

`checkCompressionGate` gibt `PILOT_COMPRESSION_UNUSED` zurück, wenn der
Zustand `none` oder `applied-unused` ist. Der **Bypass-Arm** wird nicht
geprüft: er ist die Referenz des Vergleichs, nicht Teil davon.

**Ein Lauf mit `compressionApplied = 0` ist kein A/B-Nachweis.** Er
wird abgewiesen, und die **Tokens bleiben trotzdem** in der
End-to-End-Bilanz: das Gate nimmt die Messung nicht aus den Kosten, es
entzieht nur die **Behauptung**, die Tokenzahl sei ein A/B-Vergleich.

### 5.2 Die drei Umwege, getrennt ausgewiesen

Das Arm-Feld `detours` zählt jeden Umweg **für sich**:

| Feld | Quelle | Bedeutung |
| --- | --- | --- |
| `restoreCalls` | die Zähler des Adapters | der Agent holte das Original zurück |
| `restoreSuccesses` | die Zähler des Adapters | der Restore **lieferte** es |
| `repeatAccesses` | die Analyse des Transkripts | der Agent las das Original **noch einmal** |
| `agentTurns` | die Session des Agenten | der Agent brauchte mehr Turns als die Aufgabe verlangt |

Sie stehen **neben** der End-to-End-Metrik, nicht in ihr. Ein Arm, der
mehr kostet, weil er mehrfach las, ist ein **Befund**, keine
Korrektur der Kennzahl.

### 5.3 Was das Arm-Feld jetzt trägt

| Feld | Bedeutung |
| --- | --- |
| `quality.compressionSufficiency` | die Kompressionsprüfung |
| `quality.taskSuccess` | die Aufgabenprüfung |
| `compressionState` | `none` \| `applied-unused` \| `applied-used` |
| `compressionApplied` / `compressionUsed` | die Zähler |
| `compressionNotApplied` / `compressionUnused` | die beiden negativen Zustände, **getrennt** |
| `detours` | die drei Umwege |
| `compressionGate` / `measuresCompression` | das Gate und sein Verdikt |

---

## 6. Die native Offline-Abnahme

### 6.1 Der Befehl

```bash
cd /work/mco-tk12-windows

node scripts/tk14-r4-offline-acceptance.mjs --omp="C:/Users/researcher/AppData/Local/omp/omp.exe"
```

**Erwartung:** `"ok": true`, **37** Prüfungen, **0** Fehler, drei Arme
(`bypass`, `mco`, `mco-restore`), Exit-Code `0`.

### 6.2 Die acht Nachweise

| # | Nachweis | Prüfung |
| --- | --- | --- |
| 1 | der Task-Selektor lädt wirklich die R3-Log-Aufgabe | `the-selector-loads-the-r3-log-task` |
| 2 | beide Arme erhalten identische Ausgangsdaten | `both-arms-started-from-identical-data` (byteweise) |
| 3 | Arm A liest den ungekürzten Log-Output | `the-bypass-arm-read-the-uncompressed-log` |
| 4 | Arm B komprimiert denselben Output | `mco-compressed-the-log-output` (39 325 → 6 476 Byte) |
| 5 | die Referenz ist gültig, das Original wiederherstellbar | `a-reference-was-published`, `the-restore-returns-the-stored-original-byte-for-byte` (der Round-Trip, **ohne** Toleranz), `the-persisted-original-is-the-payload` |
| 6 | das Validitätsgate erkennt fehlende Kompression | `the-gate-refuses-a-run-which-compressed-nothing` |
| 7 | die Modellantwort-Qualität wird unabhängig geprüft | `the-model-identified-every-failure` (echte Transkripte) + `the-answer-check-*` |
| 8 | ein normaler Dry-Run erzeugt keine externen Provideraufrufe | `the-dry-run-makes-no-provider-call` |

**Die Abnahme treibt den echten Host** (`omp.exe` 18.20.2) mit dem
Piloten-Argumentvektor (`pilotArmArgs`) und einem **Loopback-Mock** als
Modell. Der Bypass-Arm lädt **keine** Extension, der MCO-Arm die
Labor-Extension — der A/B-Schalter ist der des Piloten, nicht ein
zweiter, der hier geschrieben wurde.

### 6.3 Was der Mock antwortet

Der Mock antwortet wie ein Modell, das das Log gelesen hat: er nennt die
vier Fehlerorte mit ihren Meldungen. Die Antwort ist der **eigene** Text
des Mocks, und sie ist es, was die Aufgabenprüfung liest.

---

## 7. Die CLI-Syntax des Live-Laufs

### 7.1 Der Preflight (ohne Provider)

```bash
cd /work/mco-tk12-windows

# 1 — native OMP-Hostintegration (18 Prüfungen)
node scripts/tk12-omp-host-integration.mjs --omp "C:/Users/researcher/AppData/Local/omp/omp.exe"

# 2 — native Restore-Abnahme (16 Prüfungen)
node scripts/tk12-omp-native-restore.mjs --omp "C:/Users/researcher/AppData/Local/omp/omp.exe"

# 3 — Offline-Abnahme der R3-Aufgaben (3 Arme)
node scripts/tk14-r3-offline-acceptance.mjs --omp="C:/Users/researcher/AppData/Local/omp/omp.exe"

# 4 — Offline-Abnahme der R4-Verdrahtung (37 Prüfungen)
node scripts/tk14-r4-offline-acceptance.mjs --omp="C:/Users/researcher/AppData/Local/omp/omp.exe"

# 5 — Offline-Preflight des Piloten
node scripts/real-model-pilot.mjs --offline-preflight \
  --omp "C:/Users/researcher/AppData/Local/omp/omp.exe" \
  --extension "/work/mco-tk12-windows/fixtures/tk14-pilot-lab-extension.ts"

# 6 — Dry-Run mit der neuen Aufgabe
node scripts/real-model-pilot.mjs --dry-run --task-set tk14-r3-log --tasks 1
```

**Erwartung Schritt 6:** `providerCalls: 0`, `taskSet: "tk14-r3-log"`,
`taskCount: 1`, `tasks[0].file: "test-run.log"`, `tasks[0].bytes: 39325`.

### 7.2 Der Startbefehl

**Der Live-Lauf braucht eine neue menschliche E3-Freigabe.** Die
bestehende ist verbraucht (`docs/planning/external-approvals.md`), und sie
deckt die neue Aufgabe **nicht** ab. Der Befehl unten ist die
**technische** Form; er ist **keine** Freigabe.

```bash
cd /work/mco-tk12-windows

MCO_E3_APPROVAL='<token aus der neuen Freigabe>' \
node scripts/real-model-pilot.mjs \
  --human-e3-approved \
  --omp "C:/Users/researcher/AppData/Local/omp/omp.exe" \
  --model manifest/minimax/MiniMax-M3-subscription \
  --access-model flat_rate \
  --endpoint http://100.64.0.10:2100/v1 \
  --extension "/work/mco-tk12-windows/fixtures/tk14-pilot-lab-extension.ts" \
  --task-set tk14-r3-log \
  --tasks 1 \
  --max-requests 20
```

### 7.3 Die Flags

| Flag | Wert | Warum |
| --- | --- | --- |
| `MCO_E3_APPROVAL` | Token aus der **neuen** Freigabe | Die technische Flagge. Sie ist **allein** nicht genug. |
| `--human-e3-approved` | Flag | Die dokumentierte menschliche Entscheidung. |
| `--omp` | Pfad zu `omp.exe` 18.20.2 | Der installierte Host. |
| `--model` | `manifest/minimax/MiniMax-M3-subscription` | Die **einzige** Route. |
| `--access-model flat_rate` | Abo-Route | Die Dollargrenze entbehrlich; die **Request**-Obergrenze gilt. |
| `--endpoint` | `http://100.64.0.10:2100/v1` | Die **einzige** Allowlist-Ausnahme; nur mit aktivem Tailscale-Nachweis. |
| `--extension` | **absoluter** Pfad | Die Labor-Extension. Nur Arm B lädt sie. |
| **`--task-set tk14-r3-log`** | der Name der Aufgabe | **Die neue Auswahl.** Ohne das Flag fährt der Pilot `add100.ts`. |
| `--tasks 1` | genau ein Paar | Der Auftrag. Die Log-Aufgabe ist ohnehin **eine**. |
| `--max-requests 20` | 20 | Die Obergrenze je Arm; vor dem Request geprüft. |

**Nicht gesetzt und warum:**

| Flag | Warum nicht |
| --- | --- |
| `--budget-usd` | Auf einer Abo-Route meldet der Provider strukturell `0`. `--max-requests` ist die Grenze. |
| `--dry-run` | Kein Live-Lauf. |

### 7.4 Was der Lauf melden muss

| Feld | Wo | Erwartung |
| --- | --- | --- |
| `taskSet` | Lauf | `tk14-r3-log` |
| `taskCount` | Lauf | `1` |
| `tasks[0].file` | Lauf | `test-run.log` |
| `tasks[0].arms.bypass.quality.compressionSufficiency.status` | Arm A | `not_applicable` |
| `tasks[0].arms.bypass.quality.taskSuccess.status` | Arm A | `solved` |
| `tasks[0].arms.mco.quality.compressionSufficiency.status` | Arm B | `sufficient` |
| `tasks[0].arms.mco.quality.taskSuccess.status` | Arm B | `solved` |
| `tasks[0].arms.mco.compressionState` | Arm B | `applied-used` |
| `tasks[0].arms.mco.compressionGate.ok` | Arm B | `true` |
| `tasks[0].arms.mco.measuresCompression` | Arm B | `true` |
| `tasks[0].arms.mco.detours` | Arm B | Restore-Aufrufe, erneute Originalzugriffe, Agent-Turns **getrennt** |
| `usage` / `usageByArm` | Lauf | **unverändert** — auch bei fehlgeschlagenem Gate |

**Ein `compressionGate.ok === false` ist kein A/B-Ergebnis.** Die Tokens
bleiben trotzdem im Artefakt und in den aggregierten Kosten.

---

## 8. Die Regressionen

| # | Abnahme | Ergebnis |
| --- | --- | --- |
| 1 | `npm run guard` | ✅ deps OK · toolchain OK · CI-Matrix in Sync |
| 2 | `npm run verify` | ✅ **83 Testdateien, 1 342 Tests, 0 Fehler** |
| 3 | native OMP-Hostintegration | ✅ **OVERALL PASS** (18 Prüfungen) |
| 4 | native Restore-Abnahme | ✅ **16 PASS, 0 FAIL, 0 BLOCKED** |
| 5 | Offline-Abnahme R3 | ✅ `ok: true`, 3/3 Arme |
| 6 | Offline-Abnahme R4 | ✅ `ok: true`, **37/37 Prüfungen**, 3/3 Arme |
| 7 | neue Tests | ✅ 28 Tests (`tk14-r4-task-set.test.mjs`, `tk14-r4-cli.test.mjs`) |

**Kein Provideraufruf, keine weitere E3-Freigabe, kein Push, kein Merge,
keine GitHub Actions, keine Installation.**

---

## 9. Was dieses Dokument **nicht** ist

- **Kein ausgeführter Live-Lauf.** Kein Provideraufruf, kein Tokenwert,
  keine Sparquote.
- **Keine simulierte Freigabe.** Der Startbefehl §7.2 beantragt sie und
  ersetzt sie nicht.
- **Keine neue Kompressionsstrategie.** Die Aufgabe nutzt den
  **bestehenden** `log`-Kompressor.
- **Keine neue E3-Freigabe** und keine Annahme einer solchen.
- **Kein Push, kein Merge, keine GitHub Actions, keine Installation.**
- **Keine Reklassifizierung** der bisherigen Live-Läufe. Beide bleiben
  **negative** Ergebnisse (+78,9 % und +88,0 %).

## 10. Der Stand

**Belegt (offline, gegen den installierten Host):** die Aufgabe ist
auswählbar; beide Arme starten aus identischen Bytes; Arm A liest das
Original (39 325 Byte), Arm B die Kompression (6 476 Byte) **desselben**
Originals; die Referenz ist gültig und das Original byteweise
wiederherstellbar; das Gate weist eine fehlende Kompression ab; die
Modellantwort wird unabhängig geprüft; ein Dry-Run ruft keinen Provider.

**Belegt (live):** nichts Neues. Zwei Läufe, beide **negative**
Ergebnisse.

**Offen:** der Live-Nachweis (Freigabe nötig), die Aufbewahrung der
Arm-Transkripte (`tk14-r3-live-run-plan.md` §5.2), die Warteschlange
des `tabular-config`-Kompressors, ein zweiter Statistikpunkt.
