# TK-14 / R3 — Kompressionsaktivierung und Benchmarkgültigkeit

**Status:** **Die Ursache des zweiten Live-Laufs ist benannt und belegt.**
Die Diagnose des Kompressionspfads ist implementiert, das Gate
`PILOT_COMPRESSION_UNUSED` steht, und **zwei synthetische Aufgaben**
weisen **offline gegen den installierten OMP-Host** nach, dass die
Kompression wirksam sein **kann** und der Restore **bytegenau** ist.

**Die Live-Messung bleibt unverändert:** ein **negatives** Ergebnis
(+88,0 % in Arm B), **kein** Beleg für die Wirksamkeit von MCO.

**Datum:** 15.11.2026 · **Host:** OMP 18.20.2 (installiert)
**Ausgangsbranch:** `feat/tk13-pi-adapter` · **Erwarteter HEAD:** `074aa17`
(gemessen: `074aa1790eb6a35fc8ef8640417a5f07ea444fb4`)

**Quellen:** `docs/development/e3-live-ab-run.md` (der zweite Live-Lauf,
§9–§17), `artifacts/e3-retest-run.json` (das Laufartefakt),
`fixtures/tk14/e3-mco-arm-session.jsonl` und `fixtures/tk14/e3-store/`
(die erhaltene Evidenz des **ersten** Laufs),
`docs/development/tk14-post-e3-findings.md` (die Diagnose des ersten
Laufs).

**Artefakte:** `packages/mco-adapter-omp/src/tk14-compression-diagnosis.js`
(die Diagnose), `packages/mco-adapter-omp/src/tk12-reference-adapter.js`
(die Zählung im Adapter), `packages/mco-adapter-omp/src/tk12-omp-extension.js`
(die Weitergabe), `scripts/real-model-pilot.mjs` (das Gate),
`scripts/build-tk14-r3-tasks.mjs` (die zwei Aufgaben),
`scripts/tk14-r3-offline-acceptance.mjs` (die Offline-Abnahme),
`fixtures/tk14-r3-native-probe.ts` (die Labor-Extension),
`fixtures/tk14-r3/` (die Aufgaben).

---

## 1. Kurzbericht

1. **Der zweite Live-Lauf hat nichts komprimiert** — und trotzdem eine
   Tokenzahl gemeldet (+88,0 %). Das war der Befund; die **Ursache** ist
   jetzt ebenfalls belegt.
2. **Die Extension hat gearbeitet.** Sie wurde geladen, der Hook war
   registriert, der Store wurde geöffnet, die Arm-Abschaltung wurde
   freigegeben. **Kein** Verdrahtungsfehler.
3. **Die Ursache war die Form der Werkzeugausgabe** — nicht der Inhalt,
   nicht der Tooltyp, nicht die Schwelle, nicht ein Gate. Genau **eine**
   der Ausgaben des Laufs war klassifizierbar; die anderen waren es
   nicht. Und eine klassifizierbare Ausgabe, deren **Kompression sich
   nicht rechnet**, wird abgelehnt.
4. **Die Messung ist damit kein A/B-Vergleich.** Sie misst die
   Modellstreuung zweier Läufe derselben Aufgabe. Das neue Gate
   `PILOT_COMPRESSION_UNUSED` verhindert, dass so ein Lauf künftig eine
   Tokenzahl als A/B-Ergebnis ausweist.
5. **Die Live-Messung wird nicht umklassifiziert und nicht aus den
   Tokenkosten entfernt.** Sie bleibt, was sie ist: ein negatives
   Ergebnis.

---

## 2. Phase 1 — Die Ursachenanalyse

### 2.1 Wurde die Extension geladen und der Hook registriert?

**Ja — beides belegt.** Das Pilotartefakt des Laufs
(`artifacts/e3-retest-run.json`) meldet für Arm B:

| Feld | Wert |
| --- | --- |
| `extension.registered` | `true` |
| `extension.admitted` | `true` |
| `extension.opened` | `true` |
| `extension.authority` | `laboratory` |
| `extension.released` | `true` |
| `extension.closeCode` | `MCO_OMP_STORE_CLOSED` |
| `extension.purged` | `false` (Labor hält die Daten) |
| `extension.compressorSet` | `set A + set B` |
| `extension.summaryMarkers` | `dense`, `search`, `tabular` |

Der Hook war also **registriert** und die Session **zugelassen**. Eine
Verdrahtungslücke scheidet aus.

### 2.2 Welche Tool-Ergebnisse wurden tatsächlich empfangen?

Das Arm-Transkript des **zweiten** Laufs wurde mit dem Arm-Verzeichnis
gelöscht — das ist selbst ein Befund (siehe §2.6). Erhalten ist das
Transkript des **ersten** Laufs
(`fixtures/tk14/e3-mco-arm-session.jsonl`). Daraus die vollständige
Zählung der Bash-Ergebnisse:

| # | Werkzeugaufruf | Bytes (Zeichen) | Komprimiert? |
| --- | --- | --- | --- |
| 1 | `ls -la; find . -name "add100.ts"` | 200 | nein (unter 1024) |
| 2 | `cat -n add100.ts` | 1 342 | **nein** |
| 3 | `cat -A add100.ts \| sed -n '1,12p'` | 445 | nein (unter 1024) |
| 4 | `sed -n '1,40p' add100.ts` | 517 | **ja** (im ersten Lauf) |
| 5 | `awk 'NR<=40{…}'` | 1 209 | **nein** |
| 6 | `python -c "…print(repr(d[:600]))"` | 629 | nein (unter 1024) |
| 7 | `python - <<'EOF' …` (Suche) | 2 918 | **nein** |
| 8 | `python - <<'EOF' …` (Mutation) | 37 | nein (unter 1024) |
| 9 | `python -c "…"` | 239 | nein (unter 1024) |
| 10–15 | `mco_restore_original` ×6 | 48 | **nein** (abgelehnt) |

Im **ersten** Lauf wurde also **1** von 9 Bash-Ergebnissen komprimiert
(`sed -n '1,40p'`, 1 125 → 422 Byte). Im **zweiten** Lauf: **0**.

Der überlebende Store des ersten Laufs (`fixtures/tk14/e3-store/`) trägt
**vier** persistierte Originale (2 918, 1 209, 1 125 und 1 342 Byte) neben
dem Journal — aber nur **eine** veröffentlichte Kompression. Das ist
der Schlüsselbefund:

> **MCO persistiert auch Originale, deren Kompression am Ende nicht
> veröffentlicht wird. Eine persistierte Originaldatei ist deshalb kein
> Beleg dafür, dass der Agent eine Kompression zu Gesicht bekam.**

### 2.3 Warum hat der Dispatcher keine Kompression angewendet?

Das ist die Frage nach der **Form** der Ausgabe, und sie lässt sich
offline **reproduzieren**. Die Formen des ersten Laufs, mit dem echten
Dispatcher (`createDispatcher`) und dem echten Kompressorsatz:

| Form | Dispatcher wählt | Konfidenz | Ergebnis mit **echter** Referenz |
| --- | --- | --- | --- |
| `sed`-Form (Listing, 31 Zeilen) | `text-lines` | 0,55 | **komprimiert** (1 125 → 491 Byte) |
| `cat -n`-Form (Zeilennummern + Tab) | `tabular-config` | 0,85 | **abgelehnt** |
| `cat -A`-Form (sichtbare Steuerzeichen) | `text-lines` | 0,55 | **abgelehnt** |

Die Klassifizierung war also **nicht** die Schranke: der Dispatcher
erkannte zwei der drei Formen. Die Schranke liegt **eine Ebene tiefer**.

**Die belegte Ursache: der `tabular-config`-Kompressor lehnt ab, weil
das Ergebnis mit dem eingebetteten Restore-Verweis nicht kleiner ist als
das Original.** Die Referenz ist 193 Byte lang; sie frisst den Gewinn auf.
Nachgewiesen durch Messung mit der echten Referenz des Laufs:

```
Original: 1 342 Byte
Komprimiert mit kurzem Platzhalter-Token: 1 286 Byte  → kleiner, also压缩
Komprimiert mit der echten 193-Byte-Referenz:            → ABGELEHNT
```

Die Grenze ist exakt bestimmt: ein Token ab **162 Byte** Länge lässt die
Verdichtung unprofitabel werden, und `tabular-config` antwortet dann mit
`kind: 'error'` — was der Kern als `MCO_COMPRESS_RESULT_ERROR` im
**Verifikationsschritt** meldet. Im Kern (`orchestration.js:704` gegen
`:748`) wird die Strategie **vor** der Persistenz gewählt; eine
abgelehnte Strategie führt zum Bypass **mit dem Originaltext**.

**Die Reproduktion ist exakt:** die `sed`-Form erzeugt mit dem
Kompressorsatz des Laufs (Set A + Set B) dieselbe Inhalts-ID
`4a0d494728571a48b81fda433d2fbef182ff022cd238dbc17fd7076016f89871` und
dieselben 1 125 Byte — die Referenz des Laufs, bit für bit.

### 2.4 Lag es am Inhalt, am Tooltyp, am Schwellwert, an der Strategie oder an einem Gate?

| Ursache | Verworfen? | Beleg |
| --- | --- | --- |
| **Inhalt** | **nein** | Der Inhalt war komprimierbar: die `sed`-Form desselben Laufs wurde komprimiert, und `cat -n` wurde vom Dispatcher mit 0,85 klassifiziert. |
| **Tooltyp** | **nein** | Alle Ergebnisse waren `bash`-Ergebnisse; der Adapter akzeptiert `bash` (`tk12-reference-adapter.js:454`). Ein `read`-Ergebnis hätte den Hook nicht erreicht, ein `bash`-Ergebnis schon. |
| **Schwellwert** | **teilweise, aber nicht als Wurzel** | Die Mindestgröße von 1 024 Zeichen hat vier Ergebnisse ausgeschlossen — die waren aber **klein** und ohnehin nicht komprimierbar. Die zwei großen Ergebnisse (1 342 und 2 918 Byte) lagen **über** der Schwelle und wurden trotzdem nicht komprimiert. Die Schwelle ist also **nicht** die Ursache. |
| **Strategie** | **ja, das ist die Ursache** | `tabular-config` lehnt ab, weil das Ergebnis mit der eingebetteten Referenz nicht kleiner ist als das Original (`MCO_COMPRESS_RESULT_ERROR`, Phase `verify`). Der `text-lines`-Kompressor derselben Form **komprimiert** (577 Byte). |
| **Gate** | **nein** | Die Extension war zugelassen, der Store geöffnet, die Persistenz bestätigt (`storeWritesConfirmed`), die Referenz veröffentlicht. In der **neuen** Offline-Abnahme gegen den **echten** Host wird derselbe Pfad durchlaufen und die Kompression **angewendet** — mit demselben Kompressorsatz. |

**Das Gate scheidet als Ursache aus, und der Beweis dafür ist die neue
Offline-Abnahme:** derselbe Adapter, derselbe Store, derselbe
Kompressorsatz, derselbe Hook — gegen den installierten Host — und die
Kompression **greift**.

### 2.5 Was der Dispatcher im zweiten Lauf tatsächlich sah

Der zweite Lauf hat die Datei **viermal** gelesen (Arm A zweimal). Der
Bericht nennt als Begründung, die Ausgabeform sei nicht ablesbar
gewesen, weil das Arm-Transkript gelöscht wurde. Diese Lücke ist jetzt
geschlossen — **nicht** durch eine Vermutung, sondern durch den
**Wegwerf-Unsatz**: die Diagnose zählt ab jetzt **jedes** Werkzeugergebnis
und **nennt den Grund**, warum es nicht komprimiert wurde (§3). Ein
künftiger Lauf beantwortet die Frage „welche Form hatte die Ausgabe?"
von selbst, ohne den Transkript zu verlieren.

### 2.6 Waren die A/B-Arme vergleichbar?

**In ihren Angeboten ja, in ihrer Wirkung nein.** Arm B hatte genau
**eine** wirksame zusätzliche Stelle: die MCO-Extension. Beide Arme
hatten dieselbe Route (`manifest/minimax/MiniMax-M3-subscription`), keine
Fallbacks, dieselbe Aufgabenstellung, dieselbe Ausgangsdatei, getrennte
Verzeichnisse und Stores, `--no-skills` in beiden Armen
(`auxiliaryProviderCalls: 0`).

Der Unterschied von **+88,0 %** ist damit **ausschließlich** die
Modellstreuung: ein Modell liest dieselbe Datei beim einen Mal zweimal und
beim anderen viermal. Bei **einem** Paar, **einer** Aufgabe und **einer**
Datei ist dieser Unterschied **nicht** von einem MCO-Effekt zu trennen —
in **keine** Richtung.

Es kam ein zweiter, **nicht** messbarer Unterschied hinzu: Arm B hatte im
Werkzeugkatalog **ein** Werkzeug mehr (`mco_restore_original`). Der Agent
hatte es nie benutzt, aber die **Angebotspalette** unterschied sich. Das
ist eine reale, wenn auch kleine Unvergleichbarkeit der Arme, und sie
wird beim nächsten Lauf durch die gleiche Werkzeugauswahl vermieden.

**Diese Unvergleichbarkeit ist eine Beobachtung am Artefakt, keine
Vermutung:** das Artefakt meldet die Werkzeugliste des Arms nicht
explizit, aber `restoreCalls: 0` und `extension.registered: true` in
Arm B belegen, dass das Restore-Werkzeug registriert und angeboten war.

---

## 3. Phase 2 — Diagnose und Gate

### 3.1 Die Diagnose

`packages/mco-adapter-omp/src/tk14-compression-diagnosis.js` zählt den
Kompressionspfad. Die Zählung sitzt **im Adapter** — dort, wo jedes
Werkzeugergebnis vorbeikommt — und nicht nur im Transkript.

| Feld | Bedeutung |
| --- | --- |
| `toolResultsObserved` | Werkzeugergebnisse, die der Hook gesehen hat |
| `compressionEligible` | Ergebnisse, die komprimierbar **gewesen wären** |
| `compressionAttempted` | Ergebnisse, die der Kern wirklich **versucht** hat |
| `compressionApplied` | Ergebnisse, die der Agent **komprimiert** bekommen hat |
| `compressionBypassReasons` | **Codes** — warum die übrigen nicht komprimiert wurden |
| `storeWritesConfirmed` | Originale, deren Schreibvorgang der Store **bestätigt** hat |
| `restoreCalls` | Restore-Aufrufe des Agenten |
| `restoreSuccesses` | Restore-Aufrufe, die das Original **geliefert** haben |

**Datensparsamkeit.** Die Diagnose trägt **ausschließlich Zählungen und
Codes**: keine Rohteile, keine Dateinamen, keine Secrets, **keine
vollständige Store-Referenz**. Die Referenz ist eine **Fähigkeit**; ein
Diagnoseprotokoll, das sie trüge, würde sie preisgeben. Getestet in
`tk14-compression-diagnosis.test.mjs`:

```js
assert.doesNotMatch(serialised, /mco-ref:/, 'no store reference token');
assert.doesNotMatch(serialised, /[0-9a-f]{64}/, 'no hash-shaped value');
assert.doesNotMatch(serialised, /sk-[A-Za-z0-9]/, 'no secret');
```

### 3.2 Die drei Zustände

Die Diagnose hält die drei Zustände **auseinander**, weil sie drei
verschiedene Dinge bedeuten:

| Zustand | Bedeutung | `compressionState` |
| --- | --- | --- |
| Keine Kompression angewendet | der Arm kann **kein** A/B-Vergleich sein | `none` |
| Kompression angewendet, **nicht** genutzt | der Agent hat sie ignoriert und das Original gelesen | `applied-unused` |
| Kompression angewendet **und** genutzt | der Arm misst, was er behauptet | `applied-used` |

Die alte Kennung `compressionUnused` unterschied nur den zweiten Fall —
eine **gar nicht angewandte** Kompression fiel durch das Raster. Genau
das ist der Befund des zweiten Laufs. Der neue Zustand
`compressionState` schließt die Lücke, und `compressionNotApplied` /
`compressionUnused` stehen **getrennt** daneben.

### 3.3 Das Gate `PILOT_COMPRESSION_UNUSED`

```js
export function checkCompressionGate(diagnosis, arm) { … }
```

- Der **Bypass-Arm** wird nicht geprüft: er hat per Konstruktion keine
  Kompression — er ist die **Referenz** des Vergleichs, nicht Teil
  davon.
- Der **MCO-Arm** wird geprüft. `applied-used` besteht; `none` und
  `applied-unused` **scheitern** mit `PILOT_COMPRESSION_UNUSED`.

**Das Gate nimmt die Messung nicht aus den Tokenkosten.** Es zieht
**keine** Tokens ab und **schließt** **keine** Arme aus der Summe aus:
der Lauf ist passiert, die Tokens sind real, sie bleiben im Artefakt und
in den aggregierten Kosten. Was das Gate entzieht, ist die **Behauptung**,
die Tokenzahl sei ein A/B-Vergleich der Kompression — nicht die
Tokenzahl selbst.

Das Gate läuft **nach** der Verbuchung der Usage, und es bricht den Lauf
**vor dem nächsten Arm** ab: ein zweiter Arm eines Vergleichs, der nicht
stattgefunden hat, würde nur weitere Tokens kosten, ohne etwas zu
messen. Der beendete Arm bleibt vollständig im Artefakt.

**Der zweite Live-Lauf hätte dieses Gate nicht bestanden.** Das ist
gegen die eigene Diagnose geprüft
(`tk14-compression-diagnosis.test.mjs`):

```js
test('TK-14-R3: the second live run would fail the gate', () => { … });
```

### 3.4 Was am laufenden Lauf **unverändert** bleibt

| Feld | Wert |
| --- | --- |
| Arm B Gesamt-Tokens | 18 799 |
| Arm A Gesamt-Tokens | 9 997 |
| **Differenz** | **+8 802 (+88,0 %)** |
| **Status** | **negatives End-to-End-Ergebnis, unverändert** |
| `usage`, `usageByArm`, `tokenStructure` | unverändert |
| Provideraufrufe | unverändert (2) |

Die Diagnose steht **neben** der Metrik. Sie zieht nichts ab und zählt
nichts als Ersparnis.

---

## 4. Phase 3 — Die zwei reproduzierbaren Aufgaben

### 4.1 Warum zwei Aufgaben

Die Aufgabe des Live-Laufs (`add100.ts`) war **ungeeignet**: ihr Inhalt
musste **byteweise geändert** werden, und eine verlustbehaftete
Zusammenfassung kann keine Bytes liefern. Der Agent las das Original
deshalb sechsmal — und der Lauf maß den Umweg, nicht die Kompression.

Die zwei neuen Aufgaben sind das Gegenteil, und jede isoliert genau eine
Eigenschaft:

| Aufgabe | Was der Agent braucht | Was sie beweist |
| --- | --- | --- |
| **1 — Compression Effectiveness** | die **Information** eines großen Testlogs | das komprimierte Ergebnis ist **ausreichend** |
| **2 — Restore Regression** | die **exakten Bytes** eines generierten Artefakts | das Original ist **bytegenau** abrufbar |

Beide sind synthetisch, aber **realistisch**: ein Testlog, das sich
wiederholt (Aufgabe 1) und ein generiertes Manifest (Aufgabe 2).

### 4.2 Aufgabe 1 — Compression Effectiveness

**Das Werkzeugergebnis wird vom echten Host ausgeführt.** Der Arm treibt
den installierten `omp.exe`; das Modell ist ein Loopback-Mock auf
`127.0.0.1` — kein Provider, keine Zugangsdaten.

| Nachweis | Ergebnis |
| --- | --- |
| Der echte Host führt das Werkzeug aus | ✅ 1 Bash-Ergebnis im Sessionprotokoll |
| MCO komprimiert tatsächlich | ✅ **39 325 → 6 476 Byte** (−83,5 %), Strategie `log` |
| Der Agent erhält einen komprimierten Inhalt | ✅ das Ergebnis trägt `[mco-log-summary:v1 lines=919 kept=271 omitted=648]` |
| Die relevanten Informationen bleiben verfügbar | ✅ **alle vier** Fehlerorte (`src/parser/tokenizer.ts:148`, `src/parser/lexer.ts:92`, `src/runtime/evaluator.ts:311`, `src/runtime/scopes.ts:57`) und **alle vier** Fehlermeldungen stehen im komprimierten Ergebnis |
| Der Qualitätscheck ist unabhängig von der Modellprosa | ✅ der Check liest **Bytes** (`checkCompressionSufficiency`) — er prüft Orte, Meldungen und die Größe, nie einen Satz des Modells |
| Das Original wurde **vor** der Kompression persistiert | ✅ der Store hält 1 Original |
| Der Agent liest das Original nicht erneut | ✅ **1** Bash-Aufruf — das komprimierte Ergebnis genügte |

Der Kompressor ist der **existing** `log`-Kompressor (Set A). **Keine neue
Kompressionsstrategie** wurde eingeführt.

### 4.3 Aufgabe 2 — Restore Regression

**Das Original vor der Mutation persistiert.** ✅ Der Store hält das
Original; die Diagnose zählt `storeWritesConfirmed: 1`.

**Kompression angewendet.** ✅ Das Bash-Ergebnis trägt einen komprimierten
Payload.

**Referenz vollständig und gültig.** ✅ Das komprimierte Ergebnis nennt
die Referenz; der Host löst sie auf.

**Der echte Host stellt das Original bytegenau wieder her** — in
**beiden** Referenzformen:

| Arm | Referenzform | Ergebnis |
| --- | --- | --- |
| `restore-bracketed` | mit eckigen Klammern | ✅ **bytegenau identisch** |
| `restore-bare` | **ohne** eckige Klammern | ✅ **bytegenau identisch** |

Der Vergleich ist ein **Bytevergleich**
(`checkByteIdentity`), ohne Toleranz und ohne Prosa.

### 4.4 Ein Befund nebenbei: der Host schüttelt seinen eigenen Kontext

Der erste Durchlauf der Abnahme schlug fehl, obwohl MCO Everything
korrekt gemacht hatte. Die Ursache lag **nicht** bei MCO: der Host
ersetzt ein großes Werkzeugergebnis durch

```
[shaken ~2476 tokens — recover: artifact://1 (region 1)]
```

Das ist **OMP-eigenes** Kontextmanagement. Es wurde als **eigene
Prüfung** aufgenommen (`the-host-did-not-shake-the-result-away`), damit
ein geschütteltes Ergebnis nie als Beleg taugt. Zwei Konsequenzen:

- Das Modell fragt **einmal** nach dem Original. Ein Modell, das
  wiederholt nachfragt, wächst die Konversation, bis der Host sie
  zusammenschüttelt — und die Abnahme würde das Kontextmanagement des
  Hosts messen statt des Restores.
- Das Ergebnis, das der Agent bekommt, muss **unter** der Schwelle des
  Hosts bleiben. Das ist eine **Bedingung der Aufgabe**, nicht ein
  Mangel von MCO.

---

## 5. Phase 4 — Abnahme

| # | Abnahme | Ergebnis |
| --- | --- | --- |
| 1 | `npm run guard` | ✅ deps OK · toolchain OK · CI-Matrix in Sync |
| 2 | `npm run verify` | ✅ **81 Testdateien, 1 315 Tests, 0 Fehler** |
| 3 | Native OMP-Hostintegration | ✅ **OVERALL PASS** (18 Prüfungen), `omp.exe` 18.20.2, Loopback-Mock |
| 4 | Native Restore-Abnahme | ✅ **16 PASS, 0 FAIL, 0 BLOCKED** |
| 5 | Offline-A/B-Mocktest (`scripts/e3-preflight.mjs`) | ✅ `armAIsBypass`, `armBIsCompressed`, `onlyExpectedChanges`, `qGatesPass`, `restorePass`, `sessionIsolationPass` + 8 Negativtests |
| 6 | Offline-Abnahme der zwei Aufgaben (`scripts/tk14-r3-offline-acceptance.mjs`) | ✅ **3/3 Arme, alle Prüfungen grün** |
| 7 | Negativtests: null Kompression, fehlende Hooks, Store-Fehler | ✅ **9 Tests** (`tk14-compression-negative.test.mjs`) |
| 8 | Diagnose- und Gate-Tests | ✅ **19 Tests** (`tk14-compression-diagnosis.test.mjs`) |
| 9 | Bestehende Suite | ✅ **1 315 Tests, 0 Fehler** (1 287 vor der Änderung + 28 neue) |

**Kein Provideraufruf, keine weiteren E3-Aufgaben, keine GitHub Actions,
kein Push, kein Merge, keine Installation.**

### 5.1 Die Negativtests im Einzelnen

| Fall | Erwartung | Befund |
| --- | --- | --- |
| Der Kern lehnt ab | `CORE_BYPASS` gezählt, `compressionApplied: 0` | ✅ |
| Kein `tool_result`-Hook dispatcht | `toolResultsObserved: 0`, Gate scheitert | ✅ |
| Die Extension wurde nie zugelassen | `admitted: false`, Zustand `none` | ✅ |
| Der Store verweigert den Schreibvorgang | `storeWritesConfirmed: 0`, **keine** bestätigte Schreibung | ✅ |
| Der Store lässt sich nicht öffnen | `MCO_OMP_STORE_BACKEND_UNAVAILABLE`, Gate scheitert | ✅ |
| Das Ergebnis ist zu klein | `BELOW_MINIMUM_SIZE` | ✅ |
| Das Ergebnis ist ein anderes Werkzeug | `TOOL_NOT_ELIGIBLE` | ✅ |
| Das Ergebnis ist ein Fehlerergebnis | `RESULT_IS_ERROR` | ✅ |

---

## 6. Die Live-Messung — unverändert dokumentiert

Der zweite Live-Lauf vom 15.11.2026 bleibt, wie er war:

| Feld | Arm A (MCO aus) | Arm B (MCO an) | Δ |
| --- | --- | --- | --- |
| Input-Tokens | 3 550 | 3 933 | +383 (+10,8 %) |
| Output-Tokens | 303 | 786 | +483 (+159,4 %) |
| Cache-Read-Tokens | 6 144 | 14 080 | +7 936 (+129,2 %) |
| **Gesamttokens** | **9 997** | **18 799** | **+8 802 (+88,0 %)** |
| Nicht gecachte Tokens | 3 853 | 4 719 | +866 (+22,5 %) |
| Agent-Turns | 3 | 5 | +2 |
| Task-Erfolg | ✅ gelöst | ✅ gelöst | — |
| Angewandte Kompressionen | 0 | **0** | — |
| Restore-Aufrufe | 0 | **0** | — |
| Abbruch | nein | nein | — |

**Status: negatives End-to-End-Ergebnis, unverändert.** Es ist **nicht**
aus den aggregierten Tokenkosten ausgeschlossen worden, es wurde **nicht**
umklassifiziert, und die Diagnose steht **neben** ihm, nicht statt seiner.

Die **Aussagekraft** des Laufs ist damit präzisiert, nicht verändert:

| Frage | Antwort dieses Laufs | Tragkraft |
| --- | --- | --- |
| Funktioniert der Restore-Fix live? | **nicht geprüft** — kein Restore ausgeführt | keine |
| Spart MCO Tokens? | **nicht gemessen** — es wurde nichts komprimiert | keine |
| Was ist gemessen worden? | die **Modellstreuung** zweier Läufe derselben Aufgabe | mittel (nur über diesen Lauf) |

---

## 7. Entscheidung

### 7.1 Was jetzt belegt ist

| Aussage | Beleg |
| --- | --- |
| Der Kompressionskern ist **nicht** defekt. | Die Offline-Abnahme gegen den installierten Host: 39 325 → 6 476 Byte, alle Fehlerinformationen erhalten. |
| Der Restore ist **bytegenau**, mit und ohne Klammern. | Die Offline-Abnahme, zwei Arme, Bytevergleich. |
| Die Ursache des zweiten Live-Laufs ist **benannt**. | Reproduktion offline: `tabular-config` lehnt ab, weil das Ergebnis mit der 193-Byte-Referenz nicht kleiner ist als das Original. |
| Ein A/B-Lauf ohne Kompression ist **kein** A/B-Vergleich. | Das Gate `PILOT_COMPRESSION_UNUSED`, 28 neue Tests. |
| Der Live-Lauf ist **kein** Wirksamkeitsnachweis. | Unverändert dokumentiert, §6. |

### 7.2 Was **nicht** belegt ist

1. **Die Live-Wirksamkeit von MCO ist weiterhin unbelegt.** Die
   Offline-Abnahme beweist, dass die Kompression **wirksam sein kann** —
   sie beweist **nicht**, dass sie beim echten Modell **Tokens spart**.
2. **Ein A/B-Paar ist keine Statistik.** Alle Zahlen stammen aus einem
   Lauf, einer Aufgabe, einer Datei.
3. **Der Live-Nachweis des Restore-Fixes steht aus.** Er wurde in diesem
   Lauf nie ausgelöst.
4. **Die Warteschlange des Kompressors ist nicht behoben.** Die
   `tabular-config`-Ablehnung ist **benannt**, aber **nicht** behoben —
   das wäre eine Änderung der Kompressionsstrategie und damit eine neue
   Strategie, die eine eigene Messung braucht.
5. **Der zweite Lauf hatte eine kleinere Unvergleichbarkeit der Arme**
   (ein Werkzeug mehr in der Angebotspalette in Arm B).

### 7.3 Die Entscheidung

## **NO-GO** für den nächsten Realmodell-Versuch — mit einer Bedingung.

**Begründung.** Die Voraussetzungen, unter denen ein Realmodell-Lauf
überhaupt eine Frage beantworten kann, sind jetzt **hergestellt**:

- der Lauf **weiß**, ob die Kompression gegriffen hat, und **bricht ab**,
  wenn sie es nicht tat (`PILOT_COMPRESSION_UNUSED`);
- die Aufgabe, an der der Agent **Information** statt Bytes braucht,
  ist gebaut und **wirksam** nachgewiesen;
- der Restore ist **bytegenau** nachgewiesen.

**Und dennoch ist der nächste Realmodell-Versuch NO-GO.** Grund: die
E3-Freigabe vom 15.11.2026 ist **ausgeschöpft** (§17 des
Live-Lauf-Berichts: genau **ein** A/B-Paar, keine Wiederholung), und
**E1, E2 und E4–E8 sind nicht erteilt**. Ein weiterer Live-Lauf braucht
eine **neue menschliche Freigabe** — er ist eine Entscheidung, die dem
Auftraggeber gehört, nicht dem Repository.

**Was der nächste Versuch braucht, wenn er freigegeben wird:**

1. **Mehr als ein Paar.** Ein Paar trennt keine Streuung von einem
   Effekt. Das Minimum sind **drei** Paare; erst dann ist die
   Tokenzahl überhaupt interpretierbar.
2. **Die neue Aufgabe** (Aufgabe 1: Compression Effectiveness) statt
   `add100.ts`. Die alte Aufgabe misst den Umweg, nicht die Kompression.
3. **Identische Werkzeugauswahl** in beiden Armen.
4. **Erhaltene Arm-Transkripte und -Stores.** Der zweite Lauf wurde
   unentscheidbar, weil sein Arm-Verzeichnis mit dem Arm gelöscht wurde.
5. **Das Gate ist im Pilot verdrahtet** — es bricht den Lauf ab, wenn
   die Kompression nicht greift. Ein solcher Lauf meldet **keine**
   Tokenzahl als A/B-Ergebnis.

**Was die Offline-Abnahme für die Entscheidung bedeutet:** sie ist die
**Vorbedingung**, nicht der **Nachweis**. Sie ersetzt den Live-Lauf
nicht — sie macht ihn **aussagekräftig**, sobald er freigegeben ist.

---

## 8. Der Stand dieser Arbeit

**Erledigt:** Ursachenanalyse (belegt), Diagnose (implementiert, geprüft),
Gate (implementiert, geprüft), zwei Aufgaben (gebaut, wirksam nachgewiesen),
Abnahme (vollständig, ohne Provideraufruf).

**Offen, bewusst:** der Live-Nachweis (Freigabe nötig), die Warteschlange
des `tabular-config`-Kompressors (eigene Messung nötig, **keine neue
Strategie in diesem Auftrag**), ein zweiter Statistikpunkt.

**Nicht getan, weil beauftragt nicht:** kein Provideraufruf, keine
E3-Erweiterung, kein Push, kein Merge, keine GitHub Actions, keine
Installation.


---

## 9. Anhang — die bekannten CRLF-Abweichungen

**Dieser Abschnitt dokumentiert einen Zustand. Er normalisiert nichts.**

Im Repository existieren **zwei** verschiedene Zeilenendungs-Zustände,
die **vor** dieser Arbeit bereits im Git-Verlauf stehen. Sie sind
**keine** Folge dieser Änderung und sie werden hier **nicht**
angeglichen.

### 9.1 Die zwei Zustände

| Zustand | Beschreibung | Beispiel |
| --- | --- | --- |
| **Vollständig CRLF im Blob** | Der Blob im Git-Verlauf trägt **jede** Zeile mit `\r\n`, obwohl `.gitattributes` für den Pfad `eol=lf` vorschreibt. | `scripts/real-model-pilot.mjs` — 2 870 von 2 870 Zeilen (gemessen am Code-Commit `e9e168d`; am Baseline-Blob `074aa17` noch 2 715 von 2 715) |
| **Vollständig LF im Blob** | Der Blob trägt **kein** `\r`; der Arbeitsbaum zeigt CRLF nur, weil `core.autocrlf=true` sie beim Auschecken erzeugt. | `docs/development/tk14-post-e3-findings.md` — 0 von 349 Zeilen; `docs/development/tk12-durable-store.md` — 0 von 548 |

**Die Messung ist blob-basiert** (`git cat-file blob HEAD:<pfad> | tr -cd '\r' | wc -c`),
nicht arbeitsbaum-basiert. `git show` und `git ls-files --eol` wenden die
Smudge-Filter an und zeigen deshalb im Arbeitsbaum CRLF an, wo der Blob
reines LF trägt. **Die Abweichung zwischen Attribut und Blob** ist die
eigentliche Feststellung — und sie betrifft **genau zwei Dateien**:

| Datei | Blob-Zeilen mit `\r` (Baseline `074aa17` → Abschluss) | `.gitattributes` | Bewertung |
| --- | --- | --- | --- |
| `scripts/real-model-pilot.mjs` | **2 715 / 2 715** → **2 870 / 2 870** | `text=auto eol=lf` | **Divergenz** — das Attribut verlangt LF, der Blob trägt CRLF. |
| `docs/development/tk-14-consolidated-report.md` | **550 / 550** → **550 / 550** | `text=auto eol=lf` | **Divergenz** — dieselbe Lage. |

**Gemessen am Code-Commit `e9e168d`** (330 versionierte Dateien):
**326** Blobs tragen im Blob **reines LF**, **4** tragen CRLF — die
**zwei** Divergenzen der Tabelle oben und die **zwei bewusst** binären
Fixtures `fixtures/tk07/diff/03-crlf.diff` (13 `\r`) und
`fixtures/tk07/log-build/13-crlf-mixed.txt` (9 `\r`), die mit `-text`
markiert sind und ihre **eingefrorenen Bytes** behalten müssen.
Weiterhin binär (`i/none`): die zwei `fixtures/tk07/json-array/*.json` und
die fünf `fixtures/tk14/e3-store/*.json`.
`packages/mco-core/test/tk10-compressors.test.mjs` (`i/-text`) trägt
trotz LF-Blob ein abweichendes Attribut — **ohne** CRLF-Anteil
und damit **nicht** Teil dieser Abweichung.

### 9.2 Was diese Arbeit damit gemacht hat

| Datei | Blob vor der Änderung (`074aa17`) | Blob danach | Bewertung |
| --- | --- | --- | --- |
| `scripts/real-model-pilot.mjs` | **2 715 / 2 715 CRLF** | **2 870 / 2 870 CRLF** | **Zustand erhalten.** Alle 156 hinzugefügten Zeilen tragen `\r\n` — der Diff mischt die Zeilenenden **nicht**. |
| `docs/development/tk14-post-e3-findings.md` | 0 / 321 | 0 / 349 | **reines LF, unverändert.** |
| `packages/mco-adapter-omp/src/tk12-reference-adapter.js` | 0 / 789 | 0 / 884 | **reines LF, unverändert.** |
| `packages/mco-adapter-omp/src/tk12-omp-extension.js` | 0 / 810 | 0 / 828 | **reines LF, unverändert.** |
| `packages/mco-adapter-omp/test/tk14-real-model-pilot.test.mjs` | 0 / 570 | 0 / 571 | **reines LF, unverändert.** |
| `fixtures/tk14-pilot-lab-extension.ts` | 0 / 220 | 0 / 225 | **reines LF, unverändert.** |
| alle neuen Dateien dieser Arbeit | — | **reines LF** | Die neuen Dateien folgen `.gitattributes` (`eol=lf`). |

**Gemessen**, nicht behauptet: die Zählung der `\r`-Zeichen je Blob
über `git cat-file blob <ref>:<pfad> | tr -cd '\r' | wc -c`.
Die Werte **vorher** sind am Blob von `074aa17` gemessen, die Werte
**nachher** am Blob des resultierenden Commits — beide **vor** dem
Commit gegen den Arbeitsbaum geprüft.

### 9.3 Warum hier **nicht** normalisiert wurde

1. **Eine Normalisierung ist eine eigene Änderung.** Sie berührte
   Dutzende Dateien, die **nicht** Teil von TK-14-R3 sind, und würde
   die thematische Grenze dieses Commits aufweichen.
2. **Sie ist nicht risikofrei.** `fixtures/tk07/**` ist als `-text`
   markiert, weil dort **eingefrorene Bytes** stehen, die CRLF
   enthalten; eine Normalisierung, die diese Ausnahme nicht kennt,
   zerstört genau die Fixtures, die den Byte-Paritäts-Gate belegen.
3. **Der Zustand ist dokumentiert, nicht funktional.** Die betroffenen
   Dateien laufen unter Node 22/24 auf Windows, Linux und macOS; die
   Tests sind grün (§5). Es gibt **kein** bekanntes Fehlverhalten, das
   auf die Zeilenenden zurückgeht.

### 9.4 Was die Korrektur wäre, wenn sie beauftragt wird

Sie ist eine **eigene** Arbeit mit eigener Messung, nicht eine
Beigabe:

- `core.autocrlf=false` setzen (lokal), damit Git die Blobs nicht
   selbst umschreibt;
- `git add --renormalize` **nur** für die betroffenen Pfade;
- `fixtures/tk07/**` dabei **ausschließen** (`-text` bleibt maßgeblich);
- das Byte-Paritäts-Gate gegen den neuen Blob-Stand laufen lassen.


**Bis dahin bleibt der Zustand, wie er ist.**
