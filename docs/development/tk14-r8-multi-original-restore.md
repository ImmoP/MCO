# TK-14 / R8 — Multi-Original Restore Correctness

**Datum:** 16.11.2026
**Zweig:** `feat/tk13-pi-adapter`
**Ausgangs-Commit:** `3361ed5` (`docs(e3): die fünfte E3-Freigabe und der fünfte Live-Lauf`)

## 1. Der Auftrag und was davon geliefert ist

Der fünfte Live-Lauf endete mit `PILOT_RESTORE_FAILED` — und die Ursache war
nicht das Produkt, sondern die **Prüfung** (§40 des Live-Lauf-Dokuments):
der Pilot verglich die vom Host zurückgegebenen Bytes mit `stored[0]`, dem
**ersten Eintrag der Verzeichnisauflistung** des Stores. Das ist ein
**positionsabhängiger** Vergleich. Er sagt nichts darüber, **welches**
Original der Host zurückgegeben hat.

Der Auftrag hatte fünf Teile. Alle fünf sind geliefert:

| # | Teil | Ergebnis |
| --- | --- | --- |
| 1 | Restore-Gate korrigieren | referenzgebundener Vergleich (`packages/mco-adapter-omp/src/tk14-restore-binding.js`) |
| 2 | Multi-Original-Regressionen | 14 Tests (`packages/mco-adapter-omp/test/tk14-multi-original-restore.test.mjs`) |
| 3 | Ergebnisartefakt vervollständigen | Evidenzblock (`scripts/tk14-evidence-completeness.mjs`) |
| 4 | Kontrollierte Vergleichbarkeit | `scripts/tk14-r8-controlled-comparability.mjs` |
| 5 | Abnahme | siehe §6 |

**Keine** neue Kompressionsstrategie, **kein** Adapterumbau, **kein**
Provider-Aufruf.

## 2. Der Restore-Gate: der referenzgebundene Vergleich

### 2.1 Was der Vergleich jetzt tut

Der Pilot verglich gegen eine **Position**. Er vergleicht jetzt gegen eine
**Referenz**:

1. Die Referenz wird in ihre fünf Felder zerlegt — `contentId`, `kind`,
   `sizeBytes`, `sessionId`, `authority`
   (`parseReferenceToken`).
2. Das **Journal** des Stores wird gelesen. Es ist die Buchhaltung des
   Stores selbst und bindet `contentId`, `sessionId` und `authority` an
   **eine** `storageId` (`readStoreJournal`).
3. Der Journaleintrag wird auf **alle drei** Felder gematcht
   (`journalEntryOf`). **Die `contentId` allein autorisiert nichts** — zwei
   Sessions können byte-identischen Inhalt unter verschiedenen Authorities
   halten, und nur das Tripel benennt ein Original.
4. Die `storageId` des Eintrags benennt die **Datei**, die der Store
   geschrieben hat. Die Envelope trägt die Bytes und die `contentId`.
5. Die Bytes werden gegen die **angefragte** `contentId` geprüft — die
   L4-Prüfung des Stores, hier reproduziert, damit eine manipulierte Datei
   ein **Fehlschlag** ist und nie ein stiller Erfolg.
6. Die Antwort des Hosts wird **bytegenau** gegen diese Bytes verglichen
   (`sameBytes`).

### 2.2 Was unverändert verbindlich bleibt

- **Session-ID, Autorität und TTL** bleiben unverändert verbindlich: der
  Journaleintrag muss Session-ID **und** Autorität **exakt** treffen, und
  die TTL bleibt im Journaleintrag (`expiresAt`) — der Store selbst
  verweigert einen abgelaufenen Referenz, bevor er Bytes herausgibt.
- **Keine Autorisierung allein über `contentId`** (§2.1, Schritt 3).
- **Ein nicht auflösbarer oder manipulierter Referenz bleibt ein Fehler** —
  `REFERENCE_INVALID`, `REFERENCE_UNRESOLVABLE`, `ORIGINAL_UNREADABLE`,
  `ORIGINAL_INTEGRITY_FAILED` oder `RESTORE_MISMATCH`.

### 2.3 Der Gate prüft jetzt **jeden** Referenz

`realRestoreCheck` prüft **eine** Referenz; `liveRun` ruft sie für **alle**
Referenzen der Session auf (`referencesOf`, neu). Jeder Restore wird gegen
**sein eigenes** Original verglichen. Die Reihenfolge ist unerheblich.

Die Diagnose des Gates liegt im Arm-Eintrag: `restoreChecks` (ein Eintrag
pro Referenz), `restoredCount`, `referenceCount`.

## 3. Der Defekt, reproduziert und festgenagelt

Der alte Vergleich ist im Testsuite **festgenagelt**
(`TK-14-R8: the old positional comparison would abort on a healthy store`):

- Ein Store mit sieben Originalen, **gesund**, in der Reihenfolge der
  Veröffentlichung geschrieben.
- Der **positionsabhängige** Vergleich stellt die vom Host zurückgegebenen
  Bytes des **ersten** Referenz den Bytes von `stored[0]` gegenüber — dem
  ersten Eintrag der Verzeichnisauflistung.
- Die beiden Reihenfolgen sind unabhängig: der Dateiname eines Originals
  ist `deriveStorageId(contentId, sessionId)`, ein Hash über Inhalts- und
  Session-ID, **ohne** Veröffentlichungsreihenfolge.
- Ergebnis: der positionsabhängige Vergleich **bricht ab**, der
  referenzgebundene **akzeptiert** denselben gesunden Store.

Das ist der Fehlalarm, der den fünften Live-Lauf beendet hat, im
Testsuite reproduziert — offline, ohne Host und ohne Provider.

## 4. Das Ergebnisartefakt

### 4.1 Die Lücke

Der Restore-Gate lief **vor** den Qualitäts- und den Kompressionsprüfungen.
Ein dort abgebrochener Arm trug `quality: null`, `solution: null`,
`diagnosis: null`, `compressionGate: null` — obwohl das Transkript, das
diese Werte bestimmt, bereits auf der Platte lag.

### 4.2 Die Lösung

`stopArm` ist jetzt der **eine** Ort, der die Evidenz veröffentlicht. Der
Abbruch berechnet sie aus dem Transkript (`evidenceCompleteness`) und legt
sie ab:

| Feld | Quelle |
| --- | --- |
| `providerUsage` | das Ledger-Protokoll des Arms |
| `taskQuality` | die **eigene Antwort** des Modells im Transkript |
| `compressionDiagnosis` | die Zähler der Extension |
| `restoreDiagnosis` | die Restore-Aufrufe des Transkripts |
| `agentTurns` | die Transkript-Nachrichten |
| `toolCalls` | die Transkript-Nachrichten |
| `route` / `fallback` | die `model_change`-Einträge |
| `abortCause` | der Abbruch selbst |

Ein Wert, den das Transkript **nicht** bestimmt, wird ausdrücklich als
`UNKNOWN` markiert — **nicht** `null`, und **nie** geschätzt. Die Lücke
wird in `evidenceGaps` benannt, und `evidenceComplete` ist `false`.

**Keine bereits gemessenen Tokens werden entfernt.** Die Nutzungszahlen des
Providers bleiben exakt wie gemessen; die Evidenz kommt **hinzu**.

## 5. Die kontrollierte Vergleichbarkeit

### 5.1 Das Problem

Der fünfte Live-Lauf konnte den Kompressionseffekt **nicht** vom
Modellstreue-Effekt trennen: die beiden Arme unterschieden sich im
Lesestil um das Achtfache (2 gegen 17 Werkzeugaufrufe, 3 gegen 15 Turns),
und die Divergenz begann **vor dem ersten Logbyte**. Jeder Werkzeugaufruf
ist ein eigener Turn mit eigenem Prompt und eigener Cache-Linie.

### 5.2 Die Messung

`scripts/tk14-r8-controlled-comparability.mjs` **entzieht dem Modell die
Wahl des Werkzeugpfads**. Beide Arme laufen **denselben vorgegebenen
Werkzeugpfad**:

1. derselbe `bash`-Befehl,
2. dieselbe **Anzahl** Werkzeugaufrufe,
3. dieselben **Call-Ids**,
4. derselbe **Prompt**,
5. dieselbe Datei mit denselben Bytes.

Der **einzige** Unterschied zwischen den Armen ist die Erweiterung: der
Bypass-Arm lädt keine, der MCO-Arm die Labor-Erweiterung. Die
Token-Differenz zwischen den Armen ist damit der **unmittelbare
Kompressionseffekt** der unterschiedlichen Werkzeugwahl — und nichts
anderes.

### 5.3 Die Trennung vom autonomen Agentenbenchmark

Die beiden Messungen werden **getrennt** ausgewiesen — im Bericht selbst,
nicht nur im Prosatext:

| | der autonome Agentenbenchmark | diese kontrollierte Messung |
| --- | --- | --- |
| wer wählt den Werkzeugpfad | das **Modell** | die **Messung** |
| was sie misst | der End-to-End-Effekt, Werkzeugwahl einbezogen | der **unmittelbare** Kompressionseffekt |
| was sie beanspruchen darf | eine End-to-End-Zahl | die Differenz, die die Erweiterung selbst verursacht |

Die Zahlen werden **nie** zusammengeführt. `separation.merged` ist `false`.

### 5.4 Das gemessene Ergebnis

Offline, gegen den echten OMP-Host, mit dem Loopback-Mock als Modell:

| Arm | Werkzeugaufrufe | empfangenes Werkzeugergebnis |
| --- | --- | --- |
| Bypass | 1 (`cat test-run.log`) | 39 325 Byte |
| MCO | 1 (`cat test-run.log`) | 6 476 Byte |
| **unmittelbarer Kompressionseffekt** | | **32 849 Byte (−83,53 %)** |

Das ist **keine** End-to-End-Tokenzahl und wird **nicht** als eine solche
beansprucht.

## 6. Die Abnahme

| Abnahme | Ergebnis |
| --- | --- |
| `npm run guard` | **OK** — 5 Pakete, 187 Dateien, kein API über dem Node-v22-Boden |
| `npm run verify` | **OK** — 93 Testdateien, 1 434 Tests, 0 Fehlschläge |
| Native OMP-Hostintegration | **BLOCKED** — `MCO_HI_OMP_VERSION_UNSUPPORTED` |
| Native Restore-Abnahme | **OK** — 16 PASS, 0 FAIL, 0 BLOCKED |
| Native Contracts | **OK** — 11 PASS, 0 FAIL, 0 BLOCKED |
| Multi-Original-Restore-Tests | **OK** — 14 Tests, alle 9 geforderten Fälle |
| R3-Offline-Benchmark | **OK** — alle Prüfungen PASS |
| R4-Offline-Benchmark | **OK** — alle Prüfungen PASS |
| Kontrollierte Vergleichbarkeit | **OK** — 11 Prüfungen PASS |
| Native Multi-Original-Abnahme | **OK** — 7 Prüfungen PASS |
| Negativtest: fehlerhafte Referenzzuordnung | **OK** |
| Negativtest: unvollständige Ergebnisartefakte | **OK** |

### 6.1 Der blockierte Lauf — ehrlich eingeordnet

Die native OMP-Hostintegration meldet `MCO_HI_OMP_VERSION_UNSUPPORTED`.
Das ist **kein** Fehler dieser Arbeit:

- Die installierte OMP ist `18.20.3`; der Release-Gate pinnt `18.20.2`.
- Der Lauf wurde **mit demselben Ergebnis am unveränderten Baum**
  reproduziert (`git stash`): der Blocked-Zustand besteht **vor** TK-14-R8.

Es ist eine **Umgebungsbedingung**, keine Regression. Der Ausweg wäre eine
andere OMP-Version oder eine Freigabe für `18.20.3` — beides eine
Entscheidung, die **nicht** in diesem Auftrag liegt.

### 6.2 Die native Multi-Original-Abnahme

`scripts/tk14-r8-native-multi-original.mjs` schließt die Abnahmelücke, die
§44 des Live-Lauf-Dokuments als offen benennt hat („ein Abnahmefall
*mehrere Originale im Store*"). Sie läuft gegen den **echten** OMP-Host
und beweist:

1. mehrere Originale in **einem** Store,
2. **jeder** Referenz löst auf **ihr eigenes** Original auf,
3. jeder Restore liefert **bytegenau** sein eigenes Original,
4. der **positionsabhängige** Vergleich hätte diesen gesunden Store
   **verworfen**.

Gemessen: 5 Originale, 3 unterschiedliche Referenzen, 1 Restore mit
37 019 Byte — exakt die Bytes des referenzierten Originals.

## 7. Die geänderten und die neuen Dateien

**Neu:**

- `packages/mco-adapter-omp/src/tk14-restore-binding.js` — der
  referenzgebundene Vergleich
- `packages/mco-adapter-omp/test/tk14-multi-original-restore.test.mjs` —
  die Multi-Original-Regressionen
- `packages/mco-adapter-omp/test/tk14-artifact-completeness.test.mjs` — die
  Evidenz des abgebrochenen Arms
- `packages/mco-adapter-omp/test/tk14-r8-acceptances.test.mjs` — die
  hostfreie Logik der beiden Abnahmen
- `scripts/tk14-evidence-completeness.mjs` — die Evidenzberechnung
- `scripts/tk14-r8-controlled-comparability.mjs` — die kontrollierte
  Vergleichbarkeit
- `scripts/tk14-r8-native-multi-original.mjs` — die native
  Multi-Original-Abnahme

**Geändert:**

- `scripts/real-model-pilot.mjs` — der referenzgebundene Restore-Gate, der
  Gate prüft jeden Referenz, die Evidenzveröffentlichung, `referencesOf`

## 8. Was **nicht** behauptet wird

- **Keine** Live-Provider-Aufrufe. Alle Messungen liefen gegen den
  Loopback-Mock auf `127.0.0.1`.
- **Keine** neue E3-Freigabe, **kein** Push, **kein** Merge, **keine**
  GitHub Actions, **keine** Installation.
- **Keine** Aussage über die End-to-End-Tokenwirkung der Kompression. Die
  kontrollierte Messung behauptet den **unmittelbaren** Kompressionseffekt
  auf das Werkzeugergebnis — nicht mehr.
- **Keine** Aussage über ein zweites Paar des autonomen Benchmarks.
- Der **Restore-Pfad mit mehreren Originalen** ist jetzt durch die
  Offline-Regression **und** durch die native Abnahme gegen den echten
  Host belegt. Er ist damit **nicht mehr** „weder als defekt noch als
  korrekt bewiesen" (§40) — er ist als korrekt bewiesen, **soweit** die
  Referenzbindung, die Session-Bindung, die Autorität und der Bytevergleich
  betroffen sind.

## 9. Der Stand

**GO** für die Offline-Abnahme und für den Restore-Gate.

**NO-GO** für einen weiteren Live-Lauf, aus **einem** Grund, der nicht in
dieser Arbeit liegt: die installierte OMP-Version (`18.20.3`) erfüllt den
Release-Gate-Pin (`18.20.2`) nicht. Die native Hostintegration ist damit
blockiert — **vor** und **nach** dieser Arbeit.

Die Restore-Prüfung kann in einem gesunden Store jetzt **nicht mehr** an
einem Positionsvergleich scheitern. Das zweite Paar ist damit **nicht**
automatisch freigegeben: es braucht eine **neue menschliche E3-Freigabe**,
und die fünfte Freigabe ist verbraucht (§44).
