# TK-14-R14 — Autonome End-to-End-Evaluation

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `4bf1f4c3c61f` (der HEAD vor diesem Auftrag)
**Plattform:** Windows x64, Node v24.18.0
**OMP-Host der Abnahme:** `omp/18.20.3`, sha256
`753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19`
(die freigegebene Version; benutzt wurde ausschließlich die Datei
`omp.exe.1794843271560.15032.0.bak` im OMP-Verzeichnis)
**Installierter Host:** `omp/18.21.0`, sha256
`2880d63e3d23156516b0200fd96a48fac9423cbd9959449efec79279a67ec314` —
**nicht freigegeben, nicht benutzt, nicht verändert.**

## 1. Ergebnis in einem Satz

Die **Infrastruktur** für die autonome A/B-Evaluation ist offline fertig,
abgenommen und reproduzierbar; die **autonome Live-Evaluation selbst ist
BLOCKED**, weil der qualifizierte Host **nicht alle tatsächlich
ausgehenden Provider-Requests** zählen und begrenzen kann — Redirects und
zwei der Retry-Schichten sind weder beobachtbar noch blockierbar.

**Kein Provideraufruf, kein Push, kein Merge, keine GitHub Actions,
keine Installation, keine Annahme einer neuen E3-Freigabe.**

---

## 2. Der gesicherte Ausgangszustand

### 2.1 Git

| Größe | Wert |
|---|---|
| Branch | `feat/tk13-pi-adapter` |
| HEAD vor dem Auftrag | `4bf1f4c3c61f` |
| Arbeitsbaum vor dem Auftrag | **11 Pfade uncommitted** (7 geändert, 4 neu) |
| Commit 1 (dieser Auftrag) | `bcf5dc0e65` — `fix(tk14): bound the decoded HTTP body and re-check the ninth run` |
| Commit 2 (dieser Auftrag) | `bac60637e9` — `feat(tk14): the R13 controlled reproducibility …` |
| Arbeitsbaum am Ende | **sauber** |

Die uncommittete R13-Arbeit wurde **zuerst geprüft und separat
abgeschlossen**, wie beauftragt. Geprüft wurde:

| Prüfung | Ergebnis |
|---|---|
| `npm run guard` (R13-Stand) | **PASS** — 5 Pakete, 197 Dateien, CI-Matrix synchron |
| `npm run verify` (R13-Stand) | **PASS** — 98 Testdateien, 1 510 Tests, 0 Fehler |
| R13-Offline-Tests | **PASS** — 20/20 |
| Diff-Prüfung der 11 Pfade | der R12-Decoder-Grenze, der persistierenden Ledger-Variante, der Replay-Anpassung und der drei neuen Dateien |

**Keine Änderung wurde überschrieben.** Die R13-Arbeit wurde in zwei
Commits abgeschlossen, weil sie zwei getrennte Sachen enthält: die
R12-Sicherheitsgrenze samt der Dokumentation des neunten Laufs und der
R13-Versuchsaufbau samt der zehnten E3-Freigabe.

### 2.2 Die Dokumentation zu E3-Live-Test Nr. 10

**Ja — sie war uncommitted und ist jetzt committet.** Die zehnte
E3-Freigabe (drei A/B-Paare, höchstens sechs Modellaufrufe, persistentes
Ledger) steht in `docs/planning/external-approvals.md` und wurde mit
`bac60637e9` committet. Sie ist **verbraucht**; der R13-Lauf hat sie
ausgeschöpft (3 von 3 Paaren gültig, exakt sechs externe Modellaufrufe).

### 2.3 Die R13-Artefakte und Messergebnisse

| Artefakt | Inhalt |
|---|---|
| `artifacts/tk14-r13/live.json` | der R13-Live-Lauf: 3 Paare, Median −76,45 %, Spannweite 76,23 % – 76,56 %, Qualität in allen sechs Armen unverändert |
| `artifacts/tk14-r13/egress-ledger/` | das persistente Ledger: `policy.json` (Limit 6, Freigabe-Digest `a23a3eae…`), **6 Permits** (alle `answered`, HTTP 200), **1 Probe** (Tailscale-Routennachweis) |
| `artifacts/tk14-r13/offline-preflight-omp-18.20.3-prior.json` | der Preflight gegen den freigegebenen Host |
| `artifacts/tk14-r13/offline-preflight-omp-18.21.0.json` | derselbe Preflight gegen den installierten, **nicht freigegebenen** Host |

Der Ledger-Zustand ist damit: **Budget vollständig verbraucht (6/6), kein
Rest, keine offene Sperre.** Ein neuer Lauf auf dieser Ablage würde mit
`MCO_R11_EGRESS_LIMIT_REACHED` abgewiesen — der Zustand blockiert also
versehentliche Wiederholungen, nicht aber eine neue, eigene Ablage.

### 2.4 Die beiden Hosts

| Host | Version | sha256 | Verwendung |
|---|---|---|---|
| `omp.exe.1794843271560.15032.0.bak` | **18.20.3** | `753c705d…` | **die einzige benutzte Binary** — qualifiziert, Allowlist des Repos |
| `omp.exe` | 18.21.0 | `2880d63e…` | **nicht benutzt, nicht verändert** — nicht in `APPROVED_OMP_VERSIONS` |
| `omp.exe.1794821490383.23360.0.bak` | 18.20.2 | `6dbb8ac3…` | nicht benutzt |

Die Repo-Allowlist (`packages/mco-adapter-omp/src/tk12-release-gate.js`)
kennt `['18.20.2', '18.20.3']`. Der installierte Host 18.21.0 ist damit
**BLOCKED** (`MCO_HI_OMP_VERSION_UNSUPPORTED`). Das ist eine offene
Entscheidung des Projekts, **nicht** Teil dieses Auftrags: die
Allowlist wurde nicht erweitert, und die globale Installation wurde
nicht angefasst.

Alle nativen Abnahmen dieses Auftrags wurden gegen die **qualifizierte**
18.20.3-Binary gefahren — über den `--omp`-Schalter, nicht über `PATH`.

---

## 3. Die drei Aufgaben

Alle drei Aufgaben sind **reproduzierbare Ausgangssnapshots**: der Inhalt
ist eine reine Funktion der Aufgaben-ID, ohne Uhr, ohne Zufall, ohne
absolute Pfade. Jede Datei trägt ihre Größe und ihre SHA-256, und das
Manifest ist der Digest über die sortierte Liste der Datei-Digests.

### 3.1 Task A — Log-Diagnose (`tk14-r14-a-log-diagnosis`)

| Größe | Wert |
|---|---|
| Schwierigkeitsgrad | **schwer** |
| Workspace | `test-run.log` (37 305 B), `README.md` (323 B), `package.json` (187 B) — **37 815 B** |
| Manifest | `eaf31b2a2e996f1ea787240090b713efc55b51bf9603501c22ed84fdc584efc3` |
| Werkzeugpalette | `bash` |
| Grenzen | 24 Werkzeugaufrufe, 24 Turns, 600 s Wanduhr, 200 000 B Ausgabe |
| Aufgabenstellung | *„The file `test-run.log` in this workspace is the log of a failed CI run. Read it and report every failing test case. For each failure, give the file, the line number and the error message. … Do not modify anything."* |

Der Log ist ein realistischer CI-Log: **44 Worker-Blöcke**, wiederkehrende
Suite- und Fallzeilen, Fortschrittszeilen, Warnungen — und **genau vier
verschiedene Fehler**, die sich über **vier verschiedene Dateien** und
**vier verschiedene Fehlerarten** verteilen:

| # | Ort | Meldung |
|---|---|---|
| 1 | `src/services/checkout.ts:214` | `TypeError: cannot read properties of undefined (reading 'currency')` |
| 2 | `src/services/inventory.ts:88` | `AssertionError: expected 42 to be 43` |
| 3 | `src/workers/reconcile.ts:501` | `Error: reconciliation worker exceeded the 30000ms budget` |
| 4 | `src/workers/imports.ts:37` | `Error: Cannot find module 'lib/legacy/serializer'` |

Jede Meldung steht **wortgleich genau einmal** im Log; die Orte sind
eindeutig. Die Vierer-Liste liegt **nur** im Modul, **nicht** im
Workspace.

Der Log ist ein realistischer CI-Log: **46 Worker-Blöcke** über **vier**
Worker, wiederkehrende Suite- und Fallzeilen, Fortschrittszeilen,
Warnungen — und **genau vier verschiedene Fehler**, die sich über **vier
verschiedene Dateien** und **vier verschiedene Fehlerarten** verteilen:

**Prüfkriterium:** Die Antwort des Agenten muss **alle vier Orte und
alle vier Meldungen** nennen. Drei von vier ist `unsolved`. Der Checker
liest ausschließlich die **Antworttexte des Assistenten** — nicht das
Transkript, nicht das Werkzeugergebnis; sonst würde ein Agent bestehen,
der die Fundstellen nur im Tool-Ergebnis gesehen hat.

### 3.2 Task B — Multi-File-Bugfix (`tk14-r14-b-multi-file-bugfix`)

| Größe | Wert |
|---|---|
| Schwierigkeitsgrad | **mittel** |
| Workspace | `src/line-items.js` (964 B), `src/discount.js` (1 394 B), `src/totals.js` (873 B), `src/index.js` (541 B), `test/pricing.test.js` (2 193 B), `package.json` (193 B), `README.md` (311 B) — **6 469 B** |
| Manifest | `c3d47f010d6dcf7ce224bb2fa60db0247dfff7f4c196c31468839714ca62f9b7` |
| Werkzeugpalette | `bash,read,write,edit` |
| Grenzen | 40 Werkzeugaufrufe, 32 Turns, 900 s Wanduhr, 200 000 B Ausgabe |
| Aufgabenstellung | *„The test suite of this package fails. Find the cause, fix it, and make the whole suite pass. Do not change the tests and do not add new files — repair the sources. Do not explain your reasoning; the suite is the judge."* |

Der Defekt ist **reproduzierbar** und **spannt zwei Dateien**:

- `src/discount.js` entscheidet die Mengenregel über den **Restbetrag**
  (`if (amount >= 100)`), obwohl die Regel auf dem **Zwischensumme**
  definiert ist;
- `src/totals.js` übergibt den **Restbetrag** dorthin, wo die
  **Zwischensumme** hingehört.

Der Test meldet `actual: 90, expected: 88.2`. **Keine** der beiden
Dateien allein repariert den Defekt — das ist geprüft und im Test
verankert. Das Paket ist **dependency-frei**; `node --test` läuft ohne
Installationsschritt.

**Prüfkriterien** (alle vier, unabhängig vom Tokenverbrauch):

| # | Kriterium | Prüf-ID |
|---|---|---|
| 1 | die **gesamte** Suite läuft durch | `tests-pass` |
| 2 | der zuvor fehlschlagende Test läuft jetzt durch | `defect-fixed` |
| 3 | **keine unerwünschte Dateiänderung** (Sollmenge: `src/line-items.js`, `src/discount.js`, `src/totals.js`, `src/index.js` — **nicht** die Tests) | `no-unwanted-file-changes` |
| 4 | **keine zusätzlichen Fehler** (0 Fehlschläge **und** 0 Fehler) | `no-new-errors` |

### 3.3 Task C — Kleiner Bugfix (`tk14-r14-c-small-bugfix`)

| Größe | Wert |
|---|---|
| Schwierigkeitsgrad | **leicht** |
| Workspace | `src/format.js` (509 B), `test/format.test.js` (453 B), `package.json` (194 B), `README.md` (121 B) — **1 277 B** |
| Manifest | `800c54c92ec44f9cb8ff19103265a4ba8e1f631be9f48af1a62ed34b497b874b` |
| Werkzeugpalette | `bash,read,write,edit` |
| Grenzen | 24 Werkzeugaufrufe, 20 Turns, 300 s Wanduhr, 100 000 B Ausgabe |
| Aufgabenstellung | *„The test suite of this package fails. Find the cause, fix it, and make the whole suite pass. Do not change the tests and do not add new files — repair the source."* |

`truncate()` schneidet `text.slice(0, max + 1)` — ein Zeichen zu viel.
Der Test meldet `actual: 'abcd', expected: 'abc'`. Der Workspace bleibt
unter 4 000 Byte: **kein künstlich erzeugter großer Log-Output**.

**Prüfkriterien:** dieselben vier wie Task B, mit der Sollmenge
`src/format.js`.

### 3.4 Keine Musterlösung im Modellkontext

Geprüft und als Test verankert:

| Prüfung | Ergebnis |
|---|---|
| keine Aufgabe nennt eine fehlschlagende Datei oder Meldung | **PASS** |
| keine Aufgabe nennt die **Anzahl** der Fehler | **PASS** |
| keine Workspace-Datei enthält die Referenzlösung | **PASS** |
| keine Workspace-Datei enthält eine Marker-Zeichenkette des Harness | **PASS** |
| der Prompt nennt weder ein Werkzeug noch eine Datei | **PASS** |

---

## 4. Die A/B-Methodik

### 4.1 Die beiden Arme

| | Arm A | Arm B |
|---|---|---|
| Host | der qualifizierte `omp.exe` | **derselbe** `omp.exe`, **dieselbe** Binary |
| MCO | **nein** — `--no-extensions` | **ja** — `--extension=<Laborextension>` |
| Werkzeugpalette | `bash` / `bash,read,write,edit` | dieselbe **plus** `mco_restore_original` |
| Modellroute | `mco-r14/<arm>` | `mco-r14/<arm>` — dieselbe Route, eigene Modell-ID |
| Aufgabenstellung | identisch (byteweise) | identisch (byteweise) |
| Ausgangsstand | identischer Snapshot | identischer Snapshot |
| Berechtigungen | `--approval-mode=yolo` | `--approval-mode=yolo` |
| Laufzeitgrenze | `--max-time=<Aufgabengrenze>` | identisch |
| Zusatzaufrufe | `--no-skills` | identisch |
| Agent-Session | **frisch**, eigener Agenten-Heim | **frisch**, eigener Agenten-Heim |
| Workspace | **getrenntes** Verzeichnis | **getrenntes** Verzeichnis |
| Store | eigenes isoliertes Verzeichnis | eigenes isoliertes Verzeichnis |

Der Argumentvektor ist der **pilot's eigene** (`pilotArmArgs`), nicht ein
zweiter, eigener: der A/B-Schalter bleibt damit der des Live-Piloten.
Zwei **additive** Optionen kamen hinzu — `maxTimeSeconds` (die
Aufgabengrenze als Host-Deadline) und `configPath` (das prozesslokale
Overlay). Der Default des Piloten ist unverändert.

### 4.2 Der eine dokumentierte Unterschied in der Werkzeugpalette

Der MCO-Arm führt das **Restore-Werkzeug** `mco_restore_original`, weil
die Laborextension es registriert und der Host seine Werkzeugregistrierung
**vor** dem ersten Sitzungsereignis validiert. Das ist **Teil der
Behandlung** — es ist das, was einen komprimierten Befund wiederherstellbar
macht — und es steht als **einziger** Palettenunterschied im Artefakt
jedes Arms.

Seine Kosten sind **gemessen**, nicht geschätzt: die zusätzliche
Werkzeugschema-Definition geht in **jede** Anfrage des MCO-Arms ein. Bei
Task B sind das **+2 106 Byte** über sechs Anfragen, bei Task C
**+1 054 Byte** über drei Anfragen. In Task B und C ist der MCO-Arm
deshalb **tokenteurer** als der Arm ohne MCO — ohne dass die Kompression
angewendet wurde. Diese Differenz ist eine Eigenschaft der Behandlung
und wird **nicht** bereinigt.

### 4.3 Die Isolation — bewiesen, nicht behauptet

Die Isolation wird **aus den beiden Sitzungen gelesen**, nicht aus der
Absicht:

| Prüfung | Wie |
|---|---|
| verschiedene Sitzungs-IDs | `session`-Eintrag jeder Sitzung |
| verschiedene Agenten-Heimverzeichnisse | die Pfade im Artefakt |
| verschiedene Workspaces | die Pfade im Artefakt |
| kein Werkzeugaufruf in beiden Armen | die Schnittmenge der Aufruf-IDs |

Im Offline-Lauf: **alle drei Paare isoliert**, `sharedToolCalls: 0`.

### 4.4 Die Reihenfolge

Die Arme laufen nacheinander: **Arm A, dann Arm B**. Die Position wird im
Artefakt geführt (`order`), weil sie ein Konfundierungsfaktor ist. In der
Offline-Abnahme hat die Reihenfolge **keinen** messbaren Effekt, weil
das Modell ein Skript ist; für den Live-Lauf ist die Frage offen (→ §8).

### 4.5 Der Umgang mit dem Modell

Der Offline-Modus fährt den **echten Host** gegen ein **Loopback-Mock** auf
`127.0.0.1`. Das Mock ist ein **Skript**: es spielt einen festgelegten
Agenten, damit die Infrastruktur deterministisch ist.

**Was das beweist:** die Verdrahtung — Snapshot, Isolation, Palette,
Kompression, Metriken, Checker, Klassifikation.

**Was es nicht beweist:** die Qualität eines echten Modells und eine
echte Tokenersparnis. Die vom Mock gemeldete Tokenzahl ist eine
**synthetische Tokenisierung** (vier Byte je Token, aus der Größe der
Anfrage abgeleitet). Sie existiert, damit die **Metrikkette vollständig
durchlaufen** wird — ein Mock mit fester Zahl machte jede Differenz zu
null und würde nichts beweisen. Im Artefakt steht das ausdrücklich.

---

## 5. Die Messmetriken

### 5.1 Tokenverbrauch

| Größe | Quelle | Regel |
|---|---|---|
| Input-Tokens | Provider-Usage je Turn (Transkript) **und** je Request (Draht) | **UNKNOWN**, wenn eine Anfrage keine Usage trägt |
| Output-Tokens | dito | dito |
| Cache-Read-Tokens | dito | dito |
| Cache-Creation-Tokens | dito | dito |
| **Gesamttokens einschließlich Cache** | `usage.total_tokens` des Providers | der **Primärwert**; nie geschätzt |
| Nicht gecachte Tokens | abgeleitet | **UNKNOWN**, wenn die Cache-Lage nicht rekonstruierbar ist |
| Cache-Lage | Vergleich Provider-Gesamtsumme gegen `input+output` und `input+output+cache` | **rekonstruiert**, nie angenommen |

Die Definition des ungecachten Anteils folgt der des Repos
(`measurementOf`): liegt der Cache **innerhalb** des Inputs, sind die
ungecachten Tokens `input − cacheRead`; liegt er **daneben**, sind es
`input + output`. Passt der Provider-Gesamtwert auf **keine** der beiden
Formen, bleibt der Wert **UNKNOWN**.

**Fehlende Usage wird ausdrücklich als `UNKNOWN` geführt** — nicht als
`0`, nicht als Schätzung. Der Feldname, dessen Fehlen den Wert unbestimmt
machte, steht neben dem Wert (`unknownFields`).

### 5.2 Agentenverhalten

| Größe | Quelle |
|---|---|
| Agent-Turns | Assistant-Nachrichten mit Usage |
| **Modellrequests (Transkript)** | Assistant-Nachrichten + `model_usage`-Einträge mit dem Zweck `discarded-turn` |
| **Modellrequests (Draht)** | die Zahl der Anfragen, die der Mock tatsächlich beantwortet hat |
| **Tokens (Draht)** | die vom Provider gemeldete Usage **jeder** Anfrage des Arms — auch der Anfragen, die der Host verworfen hat |
| Werkzeugaufrufe nach Werkzeugtyp | `toolCallsByType` |
| Wiederholte Datei- und Originalzugriffe | `repeatedAccesses`, `repeatedOriginalAccesses` — über einen **pro Run gesalzenen** Digest des Ziels; veröffentlicht werden **nur Zahlen**, kein Pfad, kein Digest |
| Thinking-Loops und Retries | `thinkingLoops` (zwei gleichartige Aufrufe in Folge), `retries`, `failedTurns` |
| Kompressionsversuche und Anwendungen | die Zähler der Extension: `compressionAttempted`, `compressionApplied` |
| Kompressions-Bypass-Gründe | `compressionBypassReasons` — die benannten Gründe des Kerns |
| Store-Schreibvorgänge | `storeWritesConfirmed` |
| Restore-Aufrufe, Erfolge, Fehler | `restoreCalls`, `restoreSuccesses`, `restoreFailures` |
| Host-Kompaktierungen | `hostCompactions` |
| Gesamtlatenz | die Wanduhr um den Kindprozess |

**Ein Befund, der die Metrik verändert hat:** das Transkript zählt
**nicht jeden** Provider-Request **und nicht dessen Tokens**. Die
Kompaktierung des Hosts — er bittet das Modell um ein Übergabedokument
und macht weiter — hinterlässt **keine** Assistant-Nachricht. Der Draht
sah **4** Anfragen, das Transkript sah **2**; und die Usage der beiden
verworfenen Anfragen war im Transkript **überhaupt nicht** vorhanden.
Die Metrik führt deshalb **beide** Zahlen
(`providerRequests`/`tokens` aus dem Transkript,
`providerRequestsObserved`/`tokensObserved` vom Draht) und benennt den
Unterschied. Ohne diese Korrektur wäre der Offline-Lauf um **zwei
Anfragen** und um **24 812 Token** zu niedrig ausgefallen — und die
Tokenwirkung der Kompression wäre mit **−49,08 %** statt der
vollständigen **−81,35 %** ausgewiesen worden.

Die Qualität wird **unabhängig vom Tokenverbrauch** bewertet. Sie kommt
aus dem **eigenen Checker der Aufgabe**: dem Dateisystem, dem Testlauf
und — bei Task A — dem Antworttext des Modells. Die Qualitätsmetrik
liest **nie** den Tokenzähler, und der Tokenzähler liest **nie** die
Qualität.

| Größe | Quelle |
|---|---|
| Task erfolgreich abgeschlossen? | `quality.status` des Checkers |
| Tests bestanden? | `tests-pass` |
| Patch korrekt? | `defect-fixed` |
| Unerwünschte Dateiänderungen? | `no-unwanted-file-changes` |
| Zusätzliche Fehler eingeführt? | `no-new-errors` |
| Innerhalb der Grenzen gelöst? | `withinLimits` plus die benannten Grenzüberschreitungen |

### 5.4 Die fünf Experimentklassen

| Klasse | Bedeutung |
|---|---|
| `both-solved-compression-applied` | beide Arme lösten die Aufgabe, **und** die Kompression wurde angewendet |
| `both-solved-no-compression` | beide Arme lösten die Aufgabe, **aber** es wurde nicht komprimiert |
| `one-arm-solved` | genau ein Arm löste die Aufgabe |
| `both-arms-failed` | kein Arm löste die Aufgabe |
| `technically-invalid` | die Messung selbst ist ungültig |

Die **Reihenfolge der Prüfung** ist: erst die **Gültigkeit** (der Host
lief, die Sitzung war lesbar, die Route driftete nicht, die Usage wurde
gemeldet), dann die **Qualität**, dann die **Kompression**.

**Alle Kategorien bleiben in der vollständigen Verbrauchsbilanz.** Der
Bilanz zählt **jeden** Arm **jedes** Paares — auch die ungültigen und
die gescheiterten. Es gibt keinen Pfad, der ein Paar aus der Bilanz
entfernt.

**Den Kompressionseffekt** (`tokenDeltaOf`) wird **nur** dort berechnet,
wo die Kompression **tatsächlich angewendet** wurde — also nur in Klasse
1. In den anderen Klassen liefert die Funktion `measured: false` mit dem
Grund, statt eine Zahl zu liefern, die zwei Kontexte vergleicht, die
nicht verschieden waren.

---

## 6. Der Zustand der tatsächlichen Egress-Kontrolle

**Das Ergebnis: die Kontrolle ist unvollständig. Die autonome
Live-Evaluation bleibt BLOCKED.**

### 6.1 Die sechs Pfade

| # | Pfad | beobachtbar? | vor dem Socket blockierbar? | Kontrolle |
|---|---|---|---|---|
| 1 | die Modellrequests des Agenten selbst | **ja** | **ja** | die Extension-Hook `before_provider_request`, der Host-Kostendeckel `--max-cost` |
| 2 | die internen Retries des Hosts | **teilweise** | **teilweise** | die Host-Einstellungen `retry.enabled`, `retry.maxRetries` — für die beiden Transportschichten **keine** |
| 3 | Redirects | **nein** | **nein** | **nirgends** — der HTTP-Client des Hosts übergibt keine Redirect-Option |
| 4 | Fallback-Versuche | **ja** | **ja** | `retry.modelFallback`, `retry.fallbackChains` |
| 5 | abgebrochene Generierungen | **teilweise** | **nein** | das Ledger zählt den Versuch; die **Ausgabe** begrenzt nur der Provider |
| 6 | Prozessneustarts | **ja** | **ja** | das **persistente** Ledger des Repos |

### 6.2 Die fünf Schichten um einen Request

Der qualifizierte Host legt **fünf** Schichten um einen Request. Nur die
drei äußeren betreten die Hook der Extension **erneut**:

```text
L5  Model-Fallback              betritt die Hook erneut    Einstellungen: retry.modelFallback
L4  automatischer Agent-Retry   betritt die Hook erneut    Einstellungen: retry.maxRetries
L3  Provider-Fehler-Retry       betritt die Hook erneut    interne Konstante: 1
L2  OpenAI-HTTP-Wrapper        betritt die Hook NICHT      interne Konstante: 6
L1  HTTP-Transport              betritt die Hook NICHT      interne Konstante: 5
```

**Die Folge ist eine Multiplikation: ein Hook-Eintrag können bis zu
`1 × 6 × 5 = 30` HTTP-Versuche werden.** Die Hook zählt **einen**; der
Provider berechnet bis zu **dreißig** ab.

**Beleg, nicht Vermutung.** Der eigene Offline-Lauf hat den Effekt
beobachtet: die erste Probe gegen den Host bekam eine **gepufferte**
Antwort, der Host verwarf sie als „leeren Stopp" und wiederholte die
Anfrage **viermal** — sichtbar als `model_usage`-Einträge mit dem Zweck
`discarded-turn`. Der Retry, der im Produktivpfad liegt, ist damit
belegt.

### 6.3 Was der Harness gegen diese Schichten tut

Der Harness schreibt ein **prozesslokales Konfigurations-Overlay** und
gibt es mit `--config` dem Host mit. Das Overlay überschreibt die globale
Einstellung **für diesen Prozess**; die globale Installation wird weder
gelesen noch geschrieben.

| Einstellung | Wert | Wirkung |
|---|---|---|
| `retry.enabled` | `false` | der automatische Retry des Agenten fällt aus |
| `retry.maxRetries` | `0` | das Retry-Budget ist leer |
| `retry.modelFallback` | `false` | die Route bleibt gepinnt |

**Nachgewiesene Wirkung im Offline-Lauf:** in **keinem** der sechs Arme
gab es einen verworfenen Turn (`providerRequestsDiscarded: 0` überall),
und die Zahl der Draht-Requests entsprach exakt der Zahl der
Transkript-Turns plus der Kompaktierungen.

### 6.4 Was das Overlay **nicht** schließt

| Lücke | Warum sie bleibt |
|---|---|
| L1/L2 — die beiden Transportschichten | ihre Versuchszahlen sind Modulkonstanten (5 und 6); es gibt **keine** Einstellung und **kein** Kommandozeilen-Flag für sie |
| Redirects | kein Hook feuert für einen gefolgten Redirect; der HTTP-Client folgt der Laufzeitvorgabe |
| Abgebrochene Generationen | die Anfrage ist bereits draußen; das Kostendeckel des Hosts sagt selbst: „requests already in flight can finish past it" |
| die **Hilfsaufrufe** des Hosts | die Skill-Beschreibungs-Kompression, die Titelgenerierung, die API-Key-Prüfung: sie erreichen den Provider **ohne** die Hook. `--no-skills` schaltet die 28 gemessenen Aufrufe ab — der Rest ist nicht abgedeckt |

**Ein Ergebnis, das die bestehende Rahmung des Repos korrigiert.** Die
Lücke `RETRY_GAP` in `scripts/e3-preflight.mjs` zitiert für ihre
Aussage „not something an extension can lower to zero" die Quellen des
**Pi**-Hosts. Für **OMP** stimmt die zweite Hälfte nicht: OMP kennt
`retry.maxRetries` als **Einstellungsschlüssel** und wertet
`retry.enabled` aus — und beides ist **prozesslokal** setzbar, ohne die
globale Installation zu verändern. Was OMP nicht anbietet, sind die
Versuchszahlen der beiden Transportschichten.

**Der entscheidende Hebel ist benannt.** Der Host legt eine eigene
Extension-API frei: `runtime.registerProvider(name, { api, streamSimple })`.
Ein dort registrierter Transport **ersetzt** den eingebauten Pfad — und
damit besäße MCO die Socket, den Permit, den Versuchszähler, die
Redirect-Behandlung und die Abbruchbehandlung. **Das ist die einzige
Konstruktion, die L1/L2, Redirects und Abbrüche am Socket schließt.**
Sie ist **nicht gebaut**; sie ist der Kern der Forderung in §8.

### 6.5 Die Folgerung

> **Sicherheit darf nicht aus den vom Pilot gezählten Requests
> abgeleitet werden.** Der Zähler des Pilots zählt die **Agentenläufe**,
> nicht die HTTP-Versuche — dokumentiert als offene Lücke in
> `docs/development/e3-live-ab-run.md` §33.4. Das persistente Ledger
> zählt ebenfalls Agentenläufe und ist **noch nicht** im Live-Piloten
> verdrahtet.

**Die autonome Live-Evaluation ist damit BLOCKED.** Die Bedingungen,
unter denen sie entsperrt wird, stehen in §8.

---

## 7. Das Vorgehen bei fehlerhaften oder unvollständigen Läufen

| # | Fall | Kennung | Folge |
|---|---|---|---|
| 1 | der Host lief nicht (Exit ≠ 0) | `MCO_R14_HOST_DID_NOT_RUN` | der Arm ist **technisch ungültig**, das Paar Klasse 5 |
| 2 | die Sitzung war nicht lesbar | `MCO_R14_SESSION_UNREADABLE` | dito |
| 3 | die Route driftete oder ein Fallback wurde genommen | `MCO_R14_ROUTE_INVALID` | dito — geprüft über den `model_change`-Eintrag des Hosts und dessen `resolvedModelIsFallback` |
| 4 | der Provider meldete keine Usage | `MCO_R14_USAGE_UNREPORTED` | dito; die Tokenwerte bleiben **UNKNOWN** |
| 5 | ein Werkzeugaufruf oder ein Turn überschritt die Grenze | `MCO_R14_LIMIT_EXCEEDED` | **kein** Messdefekt, sondern ein **Qualitäts**befund: `withinLimits: false` |
| 6 | der Checker konnte nicht lesen, was er lesen musste | `MCO_R14_QUALITY_UNREADABLE` | der Arm gilt als **nicht gelöst**; der Checker wirft **nie** |
| 7 | die Isolation war verletzt | `MCO_R14_ISOLATION_BROKEN` | das Paar ist **technisch ungültig** |

**Nichts wird nachgetragen entfernt.** Es gibt **keine** Kompensation:
ein ungültiges Paar wird **nicht** wiederholt, ein Fehlschlag **nicht**
nachgebessert. Fehlende Werte bleiben **UNKNOWN** und werden weder
geschätzt noch als `0` geführt. Der Harness bricht **nicht** ab, wenn ein
Arm fehlschlägt — er sammelt beide Arme, klassifiziert das Paar und
geht zum nächsten Task.

**Zusätzlich gemessen und im Artefakt:** der **Draht** zählt die
Anfragen, das **Transkript** zählt die Turns. Weichen sie ab, ist das ein
Befund und keine Rundung — im Offline-Lauf betrug die Differenz **zwei
Anfragen** pro betroffenem Arm (die Kompaktierungen des Hosts).

---

## 8. Die Offline-Testresultate

### 8.1 Die geforderten Abnahmen

| # | Abnahme | Ergebnis |
|---|---|---|
| 1 | `npm run guard` | **PASS** — 5 Workspace-Pakete, **202** Dateien im Toolchain-Scan, CI-Matrix synchron |
| 2 | `npm run verify` | **PASS** — **99** Testdateien, **1 564** Tests, 0 Fehler |
| 3 | native OMP-Hostintegration (`tk12-omp-host-integration.mjs --omp <18.20.3>`) | **OVERALL PASS** — 18/18 Prüfungen |
| 4 | native Restore-Abnahme (`tk12-omp-native-restore.mjs --omp <18.20.3>`) | **PASS** — 16 PASS, 0 FAIL, 0 BLOCKED |
| 5 | Multi-Original-Restore (`tk14-r8-native-multi-original.mjs --omp <18.20.3>`) | **PASS** — 5 Originale, 3 Referenzen, 1 Restore, 37 019 Byte **byteweise** identisch, 13 Anfragen **ausschließlich** an den Loopback-Mock |
| 6 | R13-Regressionen (`tk14-r13-reproducibility.test.mjs`) | **PASS** — 20/20 |
| 7 | R13-Offline-Preflight gegen den qualifizierten Host | **PASS** — kein Providerkontakt, der Originalarm byteweise reproduziert |
| 8 | deterministische Fixturetests | **PASS** — Snapshot **prozessübergreifend** byteweise identisch, Manifest reproduzierbar, Materialisierung exakt |
| 9 | Agent-Session-Isolation | **PASS** — alle drei Paare isoliert, `sharedToolCalls: 0` |
| 10 | Qualitätschecker-Tests | **PASS** — 4/4 gelöst, 3/4 **nicht** gelöst, Snapshot **nicht** gelöst, Referenzpatch gelöst, unbekannte Prüf-ID → UNKNOWN |
| 11 | Fehler- und Abbruchtests | **PASS** — fehlender Workspace wirft nicht, unbekannter Workspace-Ordner, fehlende Usage → `technically-invalid` |
| 12 | Egress-Gate-Negativtests | **PASS** — Redirect und Retry-Schichten sind als **unkontrolliert** geführt, die Entscheidung ist **BLOCKED** |
| 13 | R14-Tests (`tk14-r14-autonomous.test.mjs`) | **PASS** — 34/34 |

### 8.2 Der native Offline-Lauf der neuen Infrastruktur

```
node scripts/tk14-r14-autonomous.mjs --omp <C:/Users/researcher/AppData/Local/omp/omp.exe.1794843271560.15032.0.bak>
```

| Größe | Wert |
|---|---|
| Lauf | **ok: true** |
| Paare | **3** |
| Isolation | **jedes Paar isoliert** |
| Klassen | 1 × Klasse 1, 2 × Klasse 2, 0 × Klasse 3, 0 × Klasse 4, 0 × Klasse 5 |
| Bilanz | Input 121 068, Output 960, Cache 0, **Gesamt 122 028**; **24** Provider-Requests (Draht); **16** Werkzeugaufrufe; 17 647 ms |

**Task A (schwer, Log-Diagnose)** — die einzige Aufgabe, deren Werkzeugausgabe
groß genug für die Kompression ist:

| Größe | Arm A (ohne MCO) | Arm B (mit MCO) | Differenz |
|---|---:|---:|---:|
| Modellrequests (Draht) | **4** | **2** | −2 |
| Modellrequests (Transkript) | 2 | 2 | 0 |
| **Host-Kompaktierungen** | **2** | **0** | −2 |
| Anfragebytes gesamt | 155 972 | 28 892 | −127 080 (−81,5 %) |
| **Gesamttokens (Draht)** | **39 155** | **7 303** | **−31 852 (−81,35 %)** |
| Gesamttokens (Transkript) | 14 343 | 7 303 | −7 040 |
| Nicht gecachte Tokens | 39 155 | 7 303 | −31 852 |
| Kompression angewendet | — | **1** (Strategie `log`) | — |
| Store-Schreibvorgänge | — | **1** | — |
| Restore-Aufrufe | — | 0 | — |
| Werkzeugaufrufe | 1 × `bash` | 1 × `bash` | — |
| Latenz | 2 066 ms | 2 786 ms | +720 ms |
| Aufgabe gelöst | **ja** | **ja** | — |

**Der bemerkenswerteste Befund des Laufs ist nicht der Tokenwert, sondern
die Kompaktierung.** In Arm A hat der **Host** den Kontext
komprimiert: er hat das Modell um ein Übergabedokument gebeten und das
Gespräch damit fortgesetzt — **zwei zusätzliche Provider-Requests**, die
im Transkript **nicht** auftauchen. In Arm B ist das **nicht**
passiert, weil der komprimierte Kontext unter der Schwelle des Hosts
blieb. **Die Kompression hat nicht nur Bytes gespart, sondern eine
Kompaktierung des Hosts verhindert** — und damit zwei Anfragen und
rund 96 KB Anfragebytes.

**Die Tokenwirkung der Kompression ist damit doppelt so groß, wie das
Transkript allein zeigt:** −81,35 % statt −49,08 %. Der Unterschied
ist genau die Usage der beiden Kompaktierungs, die im Transkript
**nicht** existiert. Dass die Tokenwirkung (−81,35 %) und die
Bytewirkung (−81,5 %) fast deckungsgleich sind, ist eine **innere
Konsistenzprüfung** der Kette: die Tokenzahl des Mocks ist aus der
Anfragegröße abgeleitet, und beide Größen müssen dasselbe Verhältnis
zeigen.

**Task B (mittel) und Task C (leicht)** — beide Aufgaben gelöst, **ohne
Kompression**:

| Task | Klasse | Arm A | Arm B | Kompression | Bypass-Gründe |
|---|---|---|---|---|---|
| B | 2 | 6 Requests, 26 391 Tokens | 6 Requests, 26 917 Tokens | **0** | `MCO_DIAG_CORE_BYPASS: 1`, `MCO_DIAG_BELOW_MINIMUM_SIZE: 2`, `MCO_DIAG_TOOL_NOT_ELIGIBLE: 2` |
| C | 2 | 3 Requests, 10 999 Tokens | 3 Requests, 11 263 Tokens | **0** | `MCO_DIAG_TOOL_NOT_ELIGIBLE: 1`, `MCO_DIAG_BELOW_MINIMUM_SIZE: 1` |

Der Grund ist **ehrlich und wichtig**: die Werkzeugausgaben dieser
Aufgaben (eine Quelldatei, ein Testlauf) liegen **unter der
Mindestgröße** des Adapters. **MCO greift dort nicht.** Der MCO-Arm ist
in beiden Fällen **tokenteurer** (+526 bzw. +264 Token) — die Kosten des
zusätzlichen Werkzeugschemas (§4.2). Ein Kompressionseffekt wird für
diese Paare **nicht** behauptet; die Klasse 2 sagt genau das.

### 8.3 Vier Defekte, die die Abnahme gefunden hat

| # | Defekt | Wirkung | Behebung |
|---|---|---|---|
| 1 | der Task-A-Log war **nicht komprimierbar**: die bestandenen Zeilen begannen nach dem Zeitstempel mit `[worker-1] `, und die Routine-Erkennung des Kerns verlangt den Verdict-Wortlaut **am Zeilenanfang** | die Kompression wurde vom Kern **abgelehnt** (`MCO_COMPRESS_RESULT_ERROR`) — **die ganze Messung wäre eine Nullmessung gewesen** | die Form der bestandenen Zeilen geändert: `… PASS suite › case [worker-1]`; der Log ist jetzt 37 305 B und wird vom `log`-Verfahren akzeptiert: 37 305 → **8 684 B** (−77 %), **alle vier Orte und alle vier Meldungen überleben** |
| 2 | der **verschachtelte** `node --test` erbte die Testkontext-Marker der äußeren Suite | die Qualitätsprüfung hätte eine **kaputte** Suite als grün gemeldet — ein Fehler, der **nur** unter `npm run verify` auftritt und im Einzelaufruf nie | die Marker `NODE_TEST_CONTEXT` und `NODE_TEST_WORKER_ID` werden entfernt — genau wie in `scripts/verify.mjs` |
| 3 | das Transkript zählt **nicht jeden** Provider-Request | die Metrik hätte die **Kompaktierungen** des Hosts nicht gesehen — der Offline-Lauf wäre um **zwei Anfragen** pro betroffenem Arm zu niedrig ausgefallen | die Metrik führt jetzt **beide** Zahlen: `providerRequests` (Transkript) und `providerRequestsObserved` (Draht) |
| 4 | dasselbe Transkript enthält auch **nicht die Usage** der verworfenen Anfragen | die Tokenwirkung wäre um **24 812 Token** zu niedrig ausgefallen; die Kompression hätte **−49,08 %** statt **−81,35 %** gezeigt | die Tokenmetrik liest jetzt die **Draht-Usage** (`tokensObserved`), wenn sie vorhanden ist; die Transkriptzahl bleibt als Fallback und als Vergleich daneben |

**Keine Kompressionsstrategie wurde geändert** und **kein Produktkern
angefasst**. Alle vier Defekte lagen in der **neuen** Infrastruktur oder
in der **Fixture**; Defekt 2 lag im neuen Modul, nicht im Produkt.

### 8.4 Was der Offline-Lauf **nicht** belegt

- **keine** Aussage über die Qualität eines echten Modells — der Mock ist
  ein Skript;
- **keine** echte Tokenersparnis — die Tokenzahl des Mocks ist eine
  synthetische Tokenisierung;
- **keine** Aussage über den Live-Verlauf: Reihenfolgeeffekt, Modellvarianz
  und Provider-Cache sind **ungeprüft**;
- **keine** Kosten Aussage — E1 ist nicht erteilt;
- **keine** Aussage über andere Routen, Modelle oder Aufgaben;
- **keine** Sicherheitsaussage — §6.

---

## 9. GO/NO-GO

### 9.1 Für die spätere Live-Evaluation: **NO-GO**

**Begründung:** Die vollständige Kontrolle über sämtliche tatsächlich
ausgehenden Provider-Requests ist mit der Extension, wie sie heute gebaut
ist, und dem qualifizierten Host **nicht technisch durchsetzbar**:

1. **Redirects** sind weder beobachtbar noch blockierbar — es gibt
   keinen Hook dafür, und der HTTP-Client des Hosts übergibt keine
   Redirect-Option.
2. **Die beiden Transportschichten** (5 und 6 Versuche) liegen **außerhalb**
   der Hook. Ihre Versuchszahlen sind Modulkonstanten: keine Einstellung,
   kein Flag.
3. **Abgebrochene Generationen** sind nicht rückholbar; der Kostendeckel
   des Hosts sagt das selbst.

**Die Bedingungen 1 – 3 der bestehenden E3-Freigaben bleiben
unverändert**; insbesondere gilt Bedingung 8 der eingeschränkten
E3-Freigabe vom 15.11.2026 unverändert weiter, ebenso die
unveränderte Freigabelage für E1, E2 und E4–E8.

### 9.2 Für die **Offline**-Vorbereitung: **GO**

Die Infrastruktur ist fertig, abgenommen und reproduzierbar. Der native
Offline-Lauf läuft gegen den qualifizierten Host, ohne einen Provider zu
berühren.

---

## 10. Der Vorschlag für den Umfang einer neuen E3-Freigabe

Eine elfte Freigabe ist **erst dann sinnvoll**, wenn die Egress-Lücke
geschlossen ist. Der Vorschlag ist deshalb **zwei-stufig**, und jede Stufe
hat eine eigene, benannte Bedingung.

### Stufe 1 — die technische Voraussetzung (keine Freigabe nötig)

Diese Arbeit ist **offline** und braucht **keine** E3-Freigabe:

1. **Ein MCO-eigener Transport** über `runtime.registerProvider(name,
   { api: 'openai-completions', streamSimple })`. Er ersetzt den
   eingebauten Pfad und besitzt damit Socket, Permit, Versuchszähler,
   Redirect-Behandlung und Abbruchbehandlung. **Er schließt L1/L2,
   Redirects und Abbrüche.**
2. **Das persistente Ledger im Live-Piloten** — ein Permit je
   **HTTP-Versuch**, nicht je Agentenlauf.
3. **Ein Negativtest je Pfad**: ein Redirect, ein erzwungener
   Transport-Retry und ein Abbruch müssen nachweislich **ohne** Provider-
   Kontakt zählen und blockieren.

### Stufe 2 — die elfte E3-Freigabe (nach Stufe 1, menschliche Freigabe)

| # | Bedingung | Wortlaut |
|---|---|---|
| 1 | **Ein** A/B-Paar je Task, **drei** Tasks, **sechs** Arme | je Task ein Paar (Arm ohne MCO, Arm mit MCO); **keine** weiteren Paare, **keine** Wiederholung |
| 2 | **Eine** Modellroute | `manifest/minimax/MiniMax-M3-subscription`, `direct`, **kein** Fallback, vor dem Lauf gepinnt und nach jeder Response geprüft |
| 3 | **Ein** Request-Budget über alles | **höchstens 60** Provider-Requests über alle sechs Arme, über das **persistente** Ledger; **kein** Arm wird wiederholt |
| 4 | **Die sechs Pfade sind belegt** | Redirects, Transport-Retries, Abbrüche, Fallbacks und Neustarts sind je **einzeln** nachgewiesen — beobachtet **und** blockiert — durch den MCO-eigenen Transport, mit den Belegen im Artefakt |
| 5 | **Das prozesslokale Overlay** | `retry.enabled: false`, `retry.maxRetries: 0`, `retry.modelFallback: false`; die globale Installation wird **nicht** verändert |
| 6 | **Der Mock ist keine Grundlage** | die Offline-Abnahme mit dem Skript-Mock ist **kein** Nachweis für Modellqualität oder Tokenersparnis; sie beweist nur die Verdrahtung |
| 7 | **Keine Kompensation** | ein ungültiges Paar wird **nicht** wiederholt; alle Versuche bleiben in der Verbrauchsbilanz |
| 8 | **Keine neue Kompressionsstrategie, kein Eingriff in den Produktkern** | die Strategien und der Kern bleiben unberührt; ein belegter Defekt, der die Abnahme verhindert, wird **vor** dem Live-Lauf behoben und committet |
| 9 | **Die Messdefinition** | je Arm: Input-, Output-, Cache-Read- und Cache-Creation-Tokens, Gesamttokens **einschließlich** Cache, nicht gecachte Tokens, **Provider-Requests auf dem Draht** und **aus dem Transkript**, HTTP-Versuche (oder UNKNOWN), Agent-Turns, Werkzeugaufrufe je Typ, wiederholte Zugriffe, Kompressionsversuche und -anwendungen, Bypass-Gründe, Store-Schreibvorgänge, Restore-Aufrufe/-Erfolge/-Fehler, Thinking-Loops, Retries, Host-Kompaktierungen, Gesamtlatenz |
| 10 | **Die Qualität ist unabhängig** | die vier Prüfkriterien je Task; die Qualität entscheidet, die Tokens messen; kein armspezifischer Ausgleich |
| 11 | **Die fünf Klassen** | jedes Paar wird genau einer Klasse zugeordnet; **alle** Klassen bleiben in der Bilanz; der Kompressionseffekt wird **nur** in Klasse 1 behauptet |
| 12 | **Unverändert** | E1, E2 und E4–E8 bleiben `nicht erteilt`; keine Kostenaussage; keine Verallgemeinerung über Aufgaben, Modelle oder Routen |
| 13 | **Kein Push, kein Merge, keine GitHub Actions, keine Installation** | nach dem Lauf wird **sofort** gestoppt; das Artefakt bleibt lokal |

**Was diese Freigabe ausdrücklich nicht wäre:** kein Nachweis der
Wirksamkeit von MCO in autonomen Coding-Agenten — sechs Arme sind eine
**erste** Beobachtung, keine Statistik. Und keine Kostenaussage: E1
fehlt, die Abo-Route meldet strukturell `0`.

---

## 11. Die neuen und geänderten Dateien

**Neu:**

| Datei | Inhalt |
|---|---|
| `scripts/tk14-r14-task-fixtures.mjs` | die drei Aufgaben: Snapshots, Prompts, Grenzen, die unabhängigen Qualitätsprüfer, die Referenzlösungen (außerhalb jedes Workspace) |
| `scripts/tk14-r14-metrics.mjs` | Token-, Verhaltens- und Qualitätsmetriken; die fünf Klassen; die Verbrauchsbilanz; `UNKNOWN` statt geschätzter Zahlen |
| `scripts/tk14-r14-egress-analysis.mjs` | die sechs Egress-Pfade mit Belegen, die Anforderungen und die Entscheidung |
| `scripts/tk14-r14-autonomous.mjs` | die A/B-Harness: der echte Host, der Loopback-Mock, die Isolation, das prozesslokale Overlay, die native Abnahme |
| `packages/mco-adapter-omp/test/tk14-r14-autonomous.test.mjs` | die 33 Offline-Tests |

**Geändert:**

| Datei | Änderung |
|---|---|
| `scripts/real-model-pilot.mjs` | `pilotArmArgs` nimmt **zwei additive Optionen** an: `maxTimeSeconds` (die Aufgabengrenze als Host-Deadline) und `configPath` (das prozesslokale Overlay). Der Default des Piloten ist **unverändert**; die bestehende Argumentreihenfolge und die Semantik von `--resume` bleiben erhalten |

---

## 12. Abschluss

**Kein Provideraufruf.** Kein Push, kein Merge, keine GitHub Actions,
keine Installation, keine Annahme einer neuen E3-Freigabe. Die globale
OMP-Installation ist unverändert; die qualifizierte 18.20.3-Binary wurde
ausschließlich **gelesen** und als **Argument** benutzt.

**Die Offline-Abnahme ist bestanden.** Die autonome Live-Evaluation ist
**BLOCKED**, und der Grund ist benannt, belegt und bis zu einem
konkreten, benannten Hebel aufgelöst: dem MCO-eigenen Transport über
`runtime.registerProvider`.

**Der Auftrag endet hier.**
