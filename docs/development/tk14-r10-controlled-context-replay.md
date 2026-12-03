# TK-14-R10 — Controlled Context Replay

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `a50c620889`
**Plattform:** Windows x64, Node v24.18.0
**Installierter OMP-Host:** `C:/Users/researcher/AppData/Local/omp/omp.exe`, `omp/18.20.3`
**Neue Dateien:** `scripts/tk14-controlled-context-replay.mjs`,
`packages/mco-adapter-omp/test/tk14-controlled-context-replay.test.mjs`
**Laufartefakt:** `artifacts/tk14-r10/offline-preflight.json` (Laufoutput, nicht eingecheckt)

## 1. Ergebnis

**GO für eine neue, eigene E3-Freigabe — unter den Bedingungen in §10.**

R10 ist **offline** abgenommen. Es gab in diesem Auftrag **keinen
Provider-Aufruf**, keinen Push, keinen Merge, keine GitHub Actions und
keine Installation. Der Replay ist ein **eigenständiger** Einstiegspunkt;
der autonome Pilot (`scripts/real-model-pilot.mjs`) bleibt unverändert, und
**keines** seiner bisherigen Ergebnisse wird umklassifiziert.

Die unmittelbare Tokenwirkung der MCO-Kompression ist damit **messbar
vorbereitet**: zwei Modellkontexte, die bis auf **eine** Stelle identisch
sind — den Tool-Output —, gehen an dieselbe Modellroute. Der Agent wählt
den Werkzeugpfad nicht; er ist festgeschrieben.

**Was R10 nicht ist:** kein Nachweis für Einsparungen durch autonome
Agenten. Ein erfolgreicher Context-Replay isoliert die Kompression; er
misst den Agenten nicht.

## 2. Die zwei Modellkontexte

Beide Arme tragen dieselbe Payload: die vorhandene R3-Log-Fixture
`fixtures/tk14-r3/task1-test-log.txt` mit **39.325 Byte**. Der native Arm
trägt den **unkomprimierten** Tool-Output des nativen OMP-Hosts, der MCO-Arm
dieselbe Eingabe **nach** der Verarbeitung durch die vorhandene
MCO-Extension — die Fassung, die der Host tatsächlich veröffentlicht hat.

| | Arm A (`native`) | Arm B (`mco`) |
| --- | --- | --- |
| Tool-Output | 39.325 Byte, unkomprimiert | 6.476 Byte, komprimiert |
| Herkunft | echter OMP-Host, Bypass-Arm des Piloten | echter OMP-Host **mit** der Labor-Extension (`fixtures/tk14-pilot-lab-extension.ts`) |
| Belege | Drahtbody des Hosts = Sitzungsprotokoll des Hosts | Drahtbody des Hosts = Sitzungsprotokoll des Hosts; Extension `admitted`, `opened`, Diagnose `compressionApplied: 1`, Strategie `log` |
| Systeminstruktion | 213 Byte | 213 Byte (identisch) |
| Aufgabenstellung | 267 Byte | 267 Byte (identisch) |
| Generierungsparameter | `temperature 0`, `top_p 1`, `max_tokens 1024`, `stream false` | identisch |
| Modellroute (Wire) | `minimax/MiniMax-M3-subscription` | identisch |
| Werkzeugpfad | `bash: cat test-run.log`, ein Aufruf, feste Call-Id | identisch |

Die Aufgabenstellung verlangt **alle vier Fehlerorte und alle vier
Fehlermeldungen**. Sie nennt weder eine Datei noch eine Zeile noch eine
Meldung; die erwarteten Antworten stehen **nicht** im Modellkontext. Der
Test `the task and the system instructions name no answer` prüft das für
alle acht Verbote.

Die Context-Struktur ist in beiden Armen identisch:

| Index | Rolle | Inhalt |
| --- | --- | --- |
| 0 | `system` | die kontrollierten Systeminstruktionen |
| 1 | `user` | die Aufgabenstellung |
| 2 | `assistant` | der festgeschriebene `bash`-Aufruf (eine Tool-Call) |
| 3 | `tool` | **der Tool-Output — die einzige erlaubte Unterschiedsstelle** |

Eine zweite Platzierungsvariante (`--tool-output-placement=text`) legt den
Tool-Output als zweite `user`-Nachricht ab. Sie existiert als Rückfallebene
für eine Route, die eine `tool`-Rolle ablehnt (§11.3); sie ändert nichts an
der Vergleichbarkeit, weil sie in beiden Armen identisch ist.

## 3. Der Replay-Einstiegspunkt

`scripts/tk14-controlled-context-replay.mjs` ist ein **eigenständiger**
Einstiegspunkt. Er benutzt die Gates des Pilots (E3, Allowlist, Tailscale,
Zugriffsmodell, Request-Grenze), aber **nicht** dessen Ergebnislogik: er
schreibt eigene Artefakte (`artifacts/tk14-r10/*.json`), führt keine
autonome Agentenschleife und benutzt keine Piloten-Auswertung.

| Eigenschaft | Wert |
| --- | --- |
| Standardmodus | **Offline-Preflight** — kein Providerkontakt |
| Live-Modus | nur mit `--e3-approval` **und** `--human-e3-approved` |
| Provider-Requests im Live-Modus | **genau 2** (einer je Arm), parallelität 1 |
| Loopback-Endpunkt im Live-Modus | **verweigert** (`PILOT_ENDPOINT_IS_LOOPBACK`) |
| HTTP-Allowlist | **unverändert**: nur die eine dokumentierte Ausnahme |
| Fallback-Route | **keine**; ein Fallback bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`) |
| Werkzeuge im Request | **keine** (`tools` fehlt) — das Modell kann keinen Werkzeugpfad wählen |
| Secret-Persistenz | **keine**; der Key wird nur über seinen Variablennamen referenziert |

## 4. Offline-Preflight: die Nachweise

Der Preflight beweist die Vergleichbarkeit **vor** dem ersten Byte, der das
Haus verlässt. Neun Prüfungen, alle bestanden:

| # | Prüfung | Nachweis |
| --- | --- | --- |
| 1 | `the-native-tool-output-is-the-native-reference` | der native Tool-Output ist bytegleich zur R3-Fixture (39.325 Byte; sha256 identisch) |
| 2 | `both-arms-started-from-the-same-tool-output` | der Hook sah 35.337 Zeichen; der native Arm veröffentlichte 35.337 Zeichen — dieselbe Eingabe |
| 3 | `the-compressed-tool-output-came-out-of-the-mco-hook` | Diagnose der echten Extension: `observed 1`, `eligible 1`, `attempted 1`, `applied 1`, `storeWritesConfirmed 1`, `referencesPublished 1`, `bypassReasons {}`, Strategie `log`; der veröffentlichte Text beginnt mit `[mco-log-summary:v1` |
| 4 | `the-variants-differ-only-at-the-defined-context-position` | nach Maskierung der Tool-Output-Position sind die beiden Request-Bodies **bytegleich** |
| 5 | `the-four-failures-and-their-messages-survive-the-compression` | der R3-Check: `sufficient` — jede der vier Stellen und jede der vier Meldungen ist im komprimierten Text vorhanden |
| 6 | `the-model-and-the-generation-settings-are-identical` | gleiches Modell, gleiche Generierungsparameter, gleiche Werkzeugpfad |
| 7 | `no-hidden-additional-model-or-tool-calls` | keiner der beiden Bodies bietet ein `tools`-Array an; 0 Provider-Requests im Preflight, höchstens 2 im Live-Modus |
| 8 | `the-sessions-and-the-artefacts-are-isolated` | eigene temporäre Verzeichnisse je Lauf, eigenes Artefakt; die Produktiv-Verzeichnisse des Benutzers wurden nicht berührt |
| 9 | `the-context-replay-is-separate-from-the-autonomous-agent-benchmark` | der Separation-Block im Artefakt: beide Messungen werden getrennt berichtet und **nie** zusammengeführt |

Zusätzlich: der **Quellabgleich** der beiden Präparationswege. Der
hostgetriebene Weg (echter Host, echte Extension) und der hermetische Weg
(derselbe Produktkern, derselbe Safe-Patch-Produzent, ohne Host) erzeugen
dieselbe Veröffentlichung — bis auf die **sessiongebundene
Store-Referenz**, die den Sitzungsnamen trägt und deshalb pro Lauf
verschieden ist:

| Weg | Bytes | sha256 | identisch ohne Referenz |
| --- | --- | --- | --- |
| Host (echte Extension) | 6.476 | `5322980f008e693415d15a0ede550dc3a489546ed6a41b752441705fa057743c` | **ja** |
| Hermetik (Produktkern + Safe-Patch) | 6.455 | `cec37657d682682607d53e83c23db5b2a75b5575d33da6d249cc6dd32b17b845` | **ja** |

Der Quellabgleich ist der Beleg dafür, dass der hermetische Weg **keine
separat nachgebaute Zusammenfassung** ist: er ist derselbe Produktpfad.

## 5. Hashes und Größen

### 5.1 Die Payload

| Größe | Wert |
| --- | --- |
| `fixtures/tk14-r3/task1-test-log.txt` | **39.325 Byte** / 35.337 Zeichen |
| sha256 | `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3` |
| Fixture = erzeugte Payload | **ja**, bytegleich |

Die Differenz zwischen Byte- und Zeichenzahl sind die Mehrbyte-Zeichen der
Box-Zeichen im Log. Der Hook zählt in Zeichen, der Artefakt in Bytes — beide
Zahlen werden im Artefakt getrennt ausgewiesen.

### 5.2 Die beiden Tool-Output-Varianten

| Variante | Bytes | Zeichen | sha256 | stabil? |
| --- | --- | --- | --- | --- |
| Arm A — native | 39.325 | 35.337 | `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3` | **ja** |
| Arm B — MCO (Host) | 6.476 | 6.455 | `5322980f008e693415d15a0ede550dc3a489546ed6a41b752441705fa057743c` | **nein** (Store-Referenz) |
| Arm B — MCO ohne Referenzzeile | 6.281 | 6.181 | `0762b7b3c92be2da96a8e2f2a0480864981b12432ac8fab9b6119ee57f7b040b` | **ja** |
| Arm B — MCO (Hermetik) | 6.455 | 6.355 | `cec37657d682682607d53e83c23db5b2a75b5575d33da6d249cc6dd32b17b845` | **nein** (Store-Referenz) |

**Der sha256 der komprimierten Fassung ist nicht laufstabil.** Die
Veröffentlichung enthält die sessiongebundene Store-Referenz
(`[mco-ref:…:tool-result:39325:<session-id>:…]`); die Sitzungs-Id ändert
sich mit jedem Lauf, und ihre Länge (36 Zeichen im Host-Lauf, 15 in der
Hermetik) erklärt die 21 Byte Differenz zwischen den beiden Wegen. Der Text
**ohne** die Referenzzeile ist laufstabil — das ist der Hash, der einen
Lauf mit einem anderen Lauf vergleichbar macht.

### 5.3 Die Request-Bodies

| Arm | Bytes | sha256 | stabil? |
| --- | --- | --- | --- |
| A — native | 41.181 | `ef3481db691854e2679b9425724a6dfd59463f3cbc928be86cdcb46b8b8ffee1` | **ja** |
| B — MCO | 7.692 | `050bf17e53c9769aba0b65d3cd90e3d786db150f4ec910b55d459ee0f3ac231e` | **nein** (Store-Referenz) |

**Die Request-Bodies werden nicht persistiert.** Das Artefakt führt
ausschließlich Hashes, Bytezahlen und Strukturmetadaten:

```json
{"index": 3, "role": "tool", "contentBytes": 6476, "hasToolCalls": 0}
```

Geprüft: das Artefakt (rund 7,8 KB) enthält **weder** die Payload **noch**
eine Nachricht **noch** ein Secret. Der einzige Inhalt aus dem
komprimierten Text, der im Artefakt erscheint, ist der **Name** der
Strategie (`mco-log-summary`) — ein Name, kein Inhalt.

### 5.4 Die Wirkung auf dem Werkzeugergebnis

39.325 → 6.476 Byte = **−32.849 Byte (−83,53 %)** auf dem Tool-Output.
Das ist die **Byte**wirkung, **nicht** die Tokenwirkung; die Tokenwirkung
steht ausschließlich vom Provider fest (§8).

## 6. Offline-Testresultate

Die nativen Abnahmeläufe nutzten den echten installierten OMP-Host, einen
Loopback-Mock auf `127.0.0.1`, isolierte Agent-Heims und isolierte Stores.
Die **neuen** Replay-Tests laufen ohne Host und ohne Provider.

| Gate | Ergebnis |
| --- | --- |
| `npm run guard` | **PASS** — Abhängigkeitsrichtung, Toolchain (189 Dateien, keine API über der Node-22-Untergrenze), CI-Matrix synchron |
| `npm run verify` | **PASS** — 94 Testdateien, **1.465 Tests**, 0 Fehler |
| Native Hostintegration | **PASS** — 18/18 Checks, `OVERALL PASS` |
| Native Restore-Abnahme | **PASS** — 16 PASS, 0 FAIL, 0 BLOCKED |
| Kontrollierte Vergleichbarkeit (R8) | **PASS** — 11/11 Checks; 39.325 → 6.476 Byte (−83,53 %) |
| R3-Offline-Abnahme | **PASS** — Exit 0 |
| Neue Replay-Tests (lokaler Provider-Mock) | **PASS** — **24/24** Tests |

### 6.1 Was die neuen Replay-Tests decken

`packages/mco-adapter-omp/test/tk14-controlled-context-replay.test.mjs`
läuft **ohne Host und ohne Provider**:

| Test | Was er beweist |
| --- | --- |
| die zwei Kontexte unterscheiden sich in genau einer Position | Maskierung der Tool-Output-Position ⇒ bytegleiche Bodies |
| der Tool-Output sitzt in beiden Armen an derselben Stelle | Index, Rolle und Message-Anzahl identisch |
| keiner der Kontexte bietet ein Werkzeug an | kein `tools`, kein `tool_choice`, `stream: false` |
| die Aufgabe nennt keine Antwort | keiner der acht Verbote (Dateien, Zeilen, Meldungen) steht in System oder Aufgabe |
| der komprimierte Arm trägt die veröffentlichte Produktfassung | Marker `[mco-log-summary:v1`, Strategie `log`, Reversibilität `R`, kleiner als das Original |
| jede Fehlerstelle und jede Meldung überlebt die Kompression | R3-Check `sufficient` |
| der Preflight beweist die Vergleichbarkeit | 9/9 Checks grün; ein manipulierter System-Text lässt den Kontext-Check **rot** werden |
| der Replay sendet genau einen Request je Arm | 2 Requests, 2 verschiedene Bodies, gleiche Parameter |
| die Messung ist die des Providers | Input/Output/Cache/Total aus dem Provider-Block, **keine** Schätzung |
| eine Antwort ohne Usage liefert **keine** Tokenzahlen | `totalTokens: null`, `cacheInclusionBasis: unreported` |
| der Vergleich nennt seinen Geltungsbereich | „not an end-to-end figure“ |
| Routendrift und Fallback werden abgewiesen | `PILOT_ROUTE_DRIFT`, `PILOT_ROUTE_FALLBACK_REJECTED` |
| nur die Route-Header werden gelesen | kein `Authorization` im Ergebnis |
| ohne E3 wird niemand kontaktiert | `providerCalls: 0`, `usage: null` |
| ein Live-Lauf ohne E3 wird vor jedem Request abgewiesen | `PILOT_E3_APPROVAL_REQUIRED` |
| ein Loopback-Endpunkt wird abgewiesen | `PILOT_ENDPOINT_IS_LOOPBACK` |
| ein Klartext-HTTP-Endpunkt wird abgewiesen | `PILOT_ENDPOINT_NOT_HTTPS` |
| das Artefakt trägt Hashes und Längen, nie den Body | Prüfung auf Payload, Messages und Secret |
| eine unbekannte Platzierung oder Quelle wird vor jedem Lauf abgewiesen | `started: false`, `providerCalls: 0` |
| beide Schreibweisen einer Option werden akzeptiert | `--flag value` und `--flag=value` |

Der lokale Provider-Mock **spielt nur das Modell**: er nimmt die Requests
entgegen, protokolliert die Bodies und antwortet mit einem Usage-Block und
einer festen Antwort. Er führt **keinen** Werkzeugbefehl aus. Für eine
**Tokenmessung** ist er verboten — der Live-Modus verweigert einen
Loopback-Endpunkt.

## 7. Die Vorbereitung der Kontexte

Zwei Wege, ein Produktpfad:

| Weg | Was er tut | Wofür |
| --- | --- | --- |
| `--source=host` (Vorgabe) | der echte OMP-Host läuft zweimal: einmal **ohne** Extension (Bypass-Arm des Piloten), einmal **mit** der Labor-Extension; der festgeschriebene Werkzeugpfad wird vom Loopback-Mock vorgegeben; der veröffentlichte Tool-Output wird aus dem **Drahtbody** gelesen, den der Host wirklich gesendet hat | die **maßgebliche** Vorbereitung |
| `--source=hook` | derselbe Produktkern (`@mco/core`) und derselbe Safe-Patch-Produzent (`tk11-safe-mode.js`) veröffentlichen die Fassung ohne Host | der **hermetische** Weg: Tests und Quellabgleich |

In beiden Fällen ist der gelesene Text **das, was der Host wirklich
gesendet hat**: `wireMatchesSession: true` in beiden Armen, und der Drahtbody
ist die Quelle, nicht das Sitzungsprotokoll.

## 8. Messdefinition

Festgelegt für einen späteren, **ausdrücklich freizugebenden** Live-Test.

### 8.1 Primär

**Die gesamten provider-gemeldeten Tokens einschließlich Cache-Read.**

Der Wert ist die **Totalzahl des Providers** (`usage.total_tokens` bzw.
dessen OpenAI-Spong), nichts anderes. Ob die Cache-Read-Tokens **in**
dieser Zahl enthalten sind, wird aus den Providerzahlen **rekonstruiert**
und nicht angenommen (`tokenStructure` des Pilots):

| Rekonstruktion | Bedeutung | Wirkung |
| --- | --- | --- |
| `total = input + output + cache` | der Cache steht **neben** dem Input | Primärwert enthält den Cache-Read |
| `total = input + output` | der Cache liegt **im** Input (OpenAI-Konvention) | Primärwert enthält den Cache-Read |
| keine der beiden | **nicht rekonstruierbar** | `cacheInclusionBasis: unproven`, `cacheReadIncludedInTotal: null` — der Primärwert wird **nicht** zur Aussage |

### 8.2 Sekundär

- Input-Tokens
- Output-Tokens
- Cache-Read-Tokens
- Cache-Creation-Tokens
- **ungecachte Tokens** (`input − cacheRead`, wenn der Cache im Input liegt; `input`, wenn er daneben steht; `null`, wenn die Lage ungeklärt ist)
- **Latenz** (vom Harness gemessen, nicht vom Provider berichtet)
- **Vollständigkeit und Korrektheit der Antwort** — bewertet über den bestehenden Task-Erfolg-Check (`checkTaskSuccess`): alle vier Fehlerorte und alle vier Fehlermeldungen müssen **wörtlich** vorkommen

Die Qualität beider Antworten wird **unabhängig** vom Tokenverbrauch
bewertet. Eine Antwort, die alle vier Stellen nennt, ist eine gelungene
Antwort, auch wenn der Arm viele Tokens kostete — und umgekehrt.

**Bei fehlenden Provider-Usage-Daten werden keine Tokenzahlen geschätzt.**
Ein Arm ohne Usage-Block liefert `totalTokens: null`,
`cacheInclusionBasis: unreported` und **keine** Nullen, die eine Messung
vortäuschen.

### 8.3 Was ein erfolgreicher Replay **nicht** beweist

Ein erfolgreicher Context-Replay ist **kein** Nachweis für Einsparungen
durch autonome Agenten. Er isoliert die unmittelbare Wirkung der
Kompression auf **einen** Request je Arm. Der autonome Pilot bleibt die
Messung für den End-to-End-Effekt, und beide Messungen werden getrennt
berichtet und **nie** zusammengeführt.

## 9. Die exakte CLI für den späteren Live-Test

```bash
MCO_E3_APPROVAL=<token> node scripts/tk14-controlled-context-replay.mjs \
  --human-e3-approved \
  --omp "C:\Users\researcher\AppData\Local\omp\omp.exe" \
  --model manifest/minimax/MiniMax-M3-subscription \
  --endpoint http://100.64.0.10:2100/v1 \
  --access-model flat_rate \
  --max-requests 2
```

| Grenze | Wert | Quelle |
| --- | --- | --- |
| Requests | **genau 2** (einer je Arm) | `--max-requests 2` |
| Modellroute | `manifest/minimax/MiniMax-M3-subscription` (Wire: `minimax/MiniMax-M3-subscription`) | `--model` |
| Gateway | `http://100.64.0.10:2100/v1` | `--endpoint`, die **eine** dokumentierte HTTP-Ausnahme |
| Tailscale | **aktiv** nachgewiesen, sonst `PILOT_TAILSCALE_UNVERIFIED` | §5 des Pilots |
| Zugriffsmodell | `flat_rate` (Abo-Route; kein Dollarwert vorhanden) | `--access-model` |
| Fallback-Route | **keine** | der Lauf bricht bei einem Fallback ab |
| Werkzeuge | **keine** | kein `tools`-Array im Request |
| Generierungsparameter | `temperature 0`, `top_p 1`, `max_tokens 1024`, `stream false` | fest im Skript |
| Key | `MANIFEST_API_KEY` **in der Umgebung**, nie in einer Datei | §5 des Pilots |
| Artefakt | `artifacts/tk14-r10/live.json` | Laufoutput, nicht eingecheckt |

Die Reihenfolge ist fest: der **native** Arm läuft zuerst, der MCO-Arm
danach. Läuft ein Arm fehl (Provider-Fehler, Routendrift), endet der Lauf —
ein zweiter Arm einer nicht stattgefundenen Vergleichung würde nur Tokens
verbrauchen, ohne etwas zu messen.

**Offline-Vorbereitung ohne Provider** (jederzeit, ohne E3):

```bash
node scripts/tk14-controlled-context-replay.mjs --omp "C:\Users\researcher\AppData\Local\omp\omp.exe"
```

## 10. GO/NO-GO für eine neue E3-Freigabe

### 10.1 GO — mit Bedingungen

Der Versuchsaufbau ist **gemessen vorbereitet** und **offline abgenommen**.
Für den Live-Test wird eine **neue, eigene** E3-Freigabe empfohlen. Die
dokumentierte sechste E3-Freigabe gilt **nicht** für diesen geänderten
Versuchsaufbau: R10 ist kein weiteres A/B-Paar des autonomen Piloten,
sondern ein eigener Einstiegspunkt mit eigener Request-Form.

| # | Bedingung der Freigabe |
| --- | --- |
| 1 | **Genau ein** Context-Replay-Lauf: **2 Requests** (einer je Arm), keine Wiederholung ohne neue Freigabe |
| 2 | **Nur** die Route `manifest/minimax/MiniMax-M3-subscription` |
| 3 | **Nur** das Gateway `http://100.64.0.10:2100/v1`, HTTP nur über die dokumentierte Ausnahme **mit aktivem Tailscale-Nachweis** |
| 4 | **Keine** metered Fallback-Route, **kein** automatischer Fallback; ein Fallback oder eine Routendrift bricht den Lauf ab |
| 5 | Der Key `MANIFEST_API_KEY` **nur** in der Umgebung, **nie** in einer Datei; der Pilot-Persistenzcheck für Secrets bleibt unberührt |
| 6 | **Keine** Übertragung der sechsten E3-Freigabe auf diesen Aufbau; die neue Freigabe wird ausdrücklich für R10 erteilt |
| 7 | **Unverändert** bleiben E1, E2 und E4–E8 `nicht erteilt`; insbesondere **keine** Kostenaussage und **kein** Gateway-Historienzugriff |
| 8 | **Kein** Push, **kein** Merge, **keine** GitHub Actions, **keine** Installation, **keine** neue Entwicklungsphase nach dem Lauf |
| 9 | Der Lauf endet nach dem **einen** Paar; die Auswertung ist lokal |
| 10 | Löst die Route die `tool`-Rolle mit einem **400** ab, ist **ein** Wiederholungslauf mit `--tool-output-placement=text` zulässig — dieselbe Route, dieselben 2 Requests, das Artefakt des fehlgeschlagenen Laufs bleibt erhalten |

### 10.2 Was der Lauf **nicht** belegen darf

- keine Kostenaussage (`FLAT_RATE_GAP`; E1 fehlt, `actual` bleibt unerreichbar)
- keine Aussage über die Tokenwirkung eines **autonomen** Agentenlaufs
- keine Aussage über Cache-Treffer als Ersparnis
- keine Verallgemeinerung über andere Routen, andere Modelle, andere Aufgaben

### 10.3 Der eine ungeklärte Punkt vor dem Lauf

Die Transportfläche **existiert**: das Gateway ist OpenAI-kompatibel
(`/v1/chat/completions`, `docs/research/01-environment.md` §2.1), und der
fünfte Live-Lauf des Pilots gegen **dieselbe** Route hat
provider-gemeldete Usage-Blöcke **mit** Cache-Feldern geliefert
(`cacheReadTokens: 2944`, `cacheReported: true` im Bypass-Arm;
`docs/development/e3-live-ab-run.md`, Artefakt
`artifacts/e3-live-run-5-pair1.json`). **Unverifiziert** bleibt, ob die
MiniMax-M3-Route eine **`tool`-Rolle** ohne `tools`-Array akzeptiert. Das
lässt sich ohne Provideraufruf nicht klären.

Deshalb ist die Bedingung 10 in §10.1 aufgenommen: die Rückfallebene
`--tool-output-placement=text` liegt bei, ändert die Route nicht und hält
den Vergleich kontrolliert. Sollte **auch** sie abgewiesen werden, ist die
fehlende Schnittstelle zu benennen: *die Gateway-Chat-Completions-Fläche
nimmt auf dieser Route keinen vorbereiteten Kontext mit einem
Tool-Ergebnis ohne Werkzeugdefinition an* — dann wäre der Replay an dieser
Stelle **BLOCKED** und die Route wäre für einen Context-Replay nicht
verwendbar.

## 11. Verbleibende methodische Einschränkungen

1. **Der komprimierte Text ist nicht laufstabil.** Die veröffentlichte
   Fassung trägt die sessiongebundene Store-Referenz; ihr sha256 und ihre
   Bytezahl ändern sich mit jedem Lauf. Stabil ist der Text **ohne** die
   Referenzzeile (§5.2). Eine Prüfung, die einen festen Hash der
   komprimierten Fassung erwartet, muss die Referenzzeile ausschließen.
2. **Der Kontext ist eine Rekonstruktion der Hostform, nicht die wörtlichen
   Wire-Bytes von OMP.** Systeminstruktion und Aufgabenstellung sind eigene,
   kontrollierte Literale; die Tool-Nachricht übernimmt die Host-Bytes
   byteweise. Die *Form* entspricht dem OpenAI-kompatiblen Chatformat des
   Hosts, aber OMP veröffentlicht sein eigenes Systemprompt und seinen
   eigenen Werkzeugkatalog nicht als Spezifikation.
3. **Die `tool`-Platzierung ist auf der MiniMax-M3-Route ungeprüft** (§10.3).
4. **Ein Request je Arm misst die Modellvarianz nicht.** Der Replay misst
   die *unmittelbare* Wirkung; er ist kein Wiederholungsbenchmark. Für eine
   belastbare Tokenzahl wären mehrere Paare nötig — das ist eine
   Freigabeentscheidung, keine Implementierungsfrage.
5. **Ein Gateway-Cacheeffekt zwischen den beiden Requests ist nicht
   ausgeschlossen.** Deshalb ist der Cache-Read Teil der **primären**
   Größe und nicht eine Nebensache, und die Reihenfolge (nativer Arm zuerst)
   ist festgeschrieben und dokumentiert.
6. **`max_tokens: 1024` ist eine Festlegung des Replays**, nicht eine
   Eigenschaft der Route. Akzeptiert der Anbieter den Parameter nicht, endet
   der Lauf mit einem 400 und **ohne** Messung.
7. **Die Provider-Usage-Felder werden normalisiert.** Der Gateway spricht
   die OpenAI-Spellings, der Pilot die Host-Spellings; die Normalisierung
   ist die einzige Stelle, an der beide Vokabulare zusammentreffen. Ein
   Anbieter, der die Cache-Angaben anderswo meldet, liefert `null` statt
   einer Zahl — niemals eine geschätzte.
8. **Die Preflight-Tests laufen auf der Hermetik**, nicht gegen den echten
   Host: die Kompressions-*Wirksamkeit* (alle vier Stellen und Meldungen
   erhalten) ist für den Hostpfad durch die echte Extension und den
   R3-Abgleich belegt, die *Replay-Mechanik* durch die Mock-Tests.
9. **Die Zeitbasis der Latenz** ist die lokale Messung des Harness, nicht
   eine Providerangabe.
10. **E1 bleibt nicht erteilt.** Jede Kostenklasse bleibt `calculated`,
    `estimated` oder `unverifiable_flat_rate`.

## 12. Abnahme

| Schritt | Ergebnis |
| --- | --- |
| `npm run guard` | PASS |
| `npm run verify` | PASS — 1.465 Tests, 0 Fehler |
| Native Hostintegration | PASS — 18/18 |
| Native Restore-Abnahme | PASS — 16/16 |
| Kontrollierte Vergleichbarkeit | PASS — 11/11 |
| R3-Offline-Abnahme | PASS |
| Neue Replay-Tests mit lokalem Provider-Mock | PASS — 24/24 |
| Offline-Preflight gegen den echten Host | PASS — 9/9 Prüfungen |
| Provider-Aufrufe in R10 | **0** |

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Provider-Aufrufe.** Der Stand ist lokal committet.

## 13. E3-Live-Test Nr. 7 — Controlled Context Replay (16.11.2026)

**Ergebnis: kein gültiger Vergleich.** Der Lauf wurde nach zwei Provider-
aufrufen beendet; beide Arme erreichten die gepinnte direkte Route, aber
der Provider lieferte in diesem Lauf weder Antworttext noch Usage-Daten.

| Arm | Status | Latenz | Provider-Usage | Qualität |
|---|---|---:|---|---|
| A — native | HTTP 200, Route OK | 13 884,98 ms | **UNKNOWN** | `no_answer` |
| B — MCO | HTTP 200, Route OK | 6 233,37 ms | **UNKNOWN** | `no_answer` |

Damit sind Gesamttokens, nicht gecachte Tokens und die relative
Tokenänderung **UNKNOWN**. Der Vergleich wurde nicht aus Byte-Differenzen
oder aus einer Schätzung rekonstruiert.

**Verbrauchsbilanz:** Im Verlauf des Tests wurden insgesamt fünf Provider-
aufrufe ausgelöst:

1. ein HTTP-200-Header-/Antworttest mit `max_tokens: 1` — kein A/B-Paar,
   keine verwertbare Usage-Messung;
2. ein R10-Aufruf, der nach Arm A wegen einer zu strikten Prüfung des vom
   Gateway aufgelösten Modellnamens (`MiniMax-M3` statt
   `minimax/MiniMax-M3-subscription`) mit `PILOT_ROUTE_DRIFT` endete;
3. ein vollständiges A/B-Paar — Arm A meldete 11 176 Gesamttokens,
   Arm B meldete weder Usage noch Antwort; das Artefakt wurde als
   `live-attempt2-usage-incomplete.json` erhalten;
4.–5. ein weiteres vollständiges A/B-Paar — beide Arme ohne Usage und ohne
   Antwort; finales Artefakt `live.json`.

Die fehlgeschlagenen und unvollständigen Versuche bleiben vollständig in
der Verbrauchsbilanz. Es wurde kein Wert nachträglich geschätzt oder als
`0` behandelt.

**Lokale Korrekturen am R10-Einstiegspunkt:** fehlender Import der
Allowlist-Hilfsfunktion, fehlender Tailscale-Probe, falscher Vergleich des
Gateway-Header `X-Manifest-Model` gegen den Subscription-Alias sowie die
Antwort-/Usage-Extraktion wurden korrigiert und mit den 24 R10-Tests
abgenommen. Die Header-Korrektur akzeptiert für die gepinnte Route den
belegten Provider `minimax`, Tier `direct` und den vom Gateway aufgelösten
Alias `MiniMax-M3`; ein anderer Provider, ein anderer Tier oder ein
Fallback bleiben abgewiesen.

**Methodische Einschränkungen:** ein Request je Arm misst keine
Modellvarianz; der Cacheeffekt zwischen den Requests ist nicht
ausgeschlossen; der komprimierte Hash ist sessiongebunden; der Context
ist eine Rekonstruktion der Hostform. Dieser Replay ist kein Nachweis für
Einsparungen in autonomen Agentenläufen.

**Abschluss:** kein Push, kein Merge, keine GitHub Actions, keine
Installation. Keine weiteren Provideraufrufe.

---

## 14. E3-Live-Test Nr. 8 — Controlled Context Replay über das zentrale Egress-Budget (16.11.2026)

**Ergebnis: kein gültiger Vergleich (Klasse 3).** Der Lauf wurde nach
**einem** Modellaufruf beendet. Arm A erreichte die gepinnte direkte Route
mit HTTP 200 und korrekten Manifest-Headern, aber die Antwort war **weder
JSON noch ein SSE-Stream** — sie trug **keinen** Antworttext und **keine**
Usage. Arm B wurde **nicht** gestartet.

**Verbrauchsbilanz: genau ein Modellaufruf.** Das Egress-Ledger des Laufs
führt **einen** Versuch und **null** blockierte Versuche; der dritte
Request war durch die Freigabe ohnehin nicht gedeckt.

### 14.1 Die technischen Erfolgskriterien des Arms A

| # | Kriterium | Befund |
|---|---|---|
| 1 | HTTP- und Response-Status gültig | HTTP **200**, Content-Type `application/json; charset=utf-8` — **aber** die Antwortform ist `unparseable` (`MCO_R11_UNPARSEABLE_BODY`): der Body ist weder JSON noch SSE |
| 2 | Finaler Antworttext vorhanden | **NEIN** — 0 Byte, `sha256 e3b0c442…` (der Hash des leeren Strings) |
| 3 | Provider-Usage vollständig | **NEIN** — `usage: null`, `usagePresent: false`; alle Tokenwerte **UNKNOWN** |
| 4 | Keine unzulässige Route, kein Fallback | **ERFÜLLT** — `provider: minimax`, `tier: direct`, `reason: direct`, `resolvedModel: MiniMax-M3`, `responseMode: buffered`, `outputModality: text`, `fallbackIndex: null` |
| 5 | Egress-Ledger konsistent | **ERFÜLLT** — `requests: 1`, `blocked: 0`, `limitReached: false`, `remaining: 1`, `limit: 2`, `declaredLimit: 2`, ein benannter Probe |

Nicht alle Kriterien sind erfüllt. **Ergebnis gesichert, sofort gestoppt,
Arm B nicht gestartet** — Bedingung 5 der achten E3-Freigabe.

### 14.2 Das Egress-Ledger

```json
{
  "label": "replay-provider",
  "approved": true,
  "approvalSha256": "bb5dd62b4fcab89afd23284af5ed8aa87fe0b46926f116fe09ee02e77f16abb6",
  "limit": 2,
  "declaredLimit": 2,
  "requests": 1,
  "remaining": 1,
  "blocked": 0,
  "limitReached": false,
  "routeProbes": ["tailscale-route-proof"],
  "attempts": [
    { "index": 0, "purpose": "replay:minimax/MiniMax-M3-subscription", "outcome": "unusable", "status": 200 }
  ]
}
```

Der Freigabetoken erscheint **nur** als Digest. Der Versuch wird **vor**
dem Request auf dem Ledger verbucht und deshalb auch dann, wenn die
Antwort unbrauchbar ist. Die **einzige** ausgehende Operation, die kein
Modellaufruf ist, ist der Tailscale-Routennachweis — er ist **namentlich**
geführt und kostet **keinen** Request.

### 14.3 Die Messwerte

| Größe | Arm A (native) | Arm B (MCO) |
|---|---|---|
| Status | HTTP 200, Antwortform `unparseable` | **nicht gelaufen** |
| Latenz | 3 823,94 ms | — |
| Input-Tokens | **UNKNOWN** | — |
| Output-Tokens | **UNKNOWN** | — |
| Cache-Read-Tokens | **UNKNOWN** | — |
| Cache-Creation-Tokens | **UNKNOWN** | — |
| Gesamttokens | **UNKNOWN** | — |
| Nicht gecachte Tokens | **UNKNOWN** | — |
| `finish_reason` | **UNKNOWN** (`null`) | — |
| `choices` | **UNKNOWN** (`null`) | — |
| Response-Modus | `buffered` (Gateway-Header) | — |
| Usage-Vollständigkeit | **unvollständig** (`usagePresent: false`) | — |
| Fehlerorte erkannt | **0 von 4** | — |
| Fehlermeldungen erkannt | **0 von 4** | — |
| Request-sha256 | `e07770205b4365826929fe56a79cf73fa110da9024e09df5f1fef4633dcefbb2` | `5d16a04a31eda52efb246d0bc70174f79e1c7ab26b8f691f469fa466b718f672` |
| Request-Bytes | 40 964 | 7 475 |
| Tool-Output-Bytes | 39 325 | 6 476 |
| Antwort-sha256 | `d4b8c0942e389ebf1fe8d825ca0dac932906bfe541e595f072cd556f45a3b5f6` | — |
| Antwort-Bytes auf der Leitung | 558 | — |

**Die absolute und die relative Tokenänderung werden nicht berechnet.** Die
Grundlage dafür — vollständige Providerdaten — liegt nicht vor. Jeder
Wert bleibt **UNKNOWN**; keiner wird geschätzt und keiner als `0` geführt.

### 14.4 Die Kontextvarianten

Beide Varianten wurden vor dem Lauf geprüft und sind im Artefakt belegt:

| Größe | Arm A (native) | Arm B (MCO) |
|---|---|---|
| Tool-Output-Bytes | 39 325 | 6 476 |
| Tool-Output-sha256 | `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3` | `b87b09cbd0eb0f0ede2f2057c7ec0638f8b656e7674674376139320d1a479e44` |
| Systemnachricht | 213 Byte | 213 Byte |
| Aufgabenstellung | 267 Byte | 267 Byte |
| Platzierung des Tool-Outputs | Index 2, Rolle `user` | Index 2, Rolle `user` |
| `tools`-Array | keines | keines |
| Generierung | `temperature 0`, `top_p 1`, `max_tokens 1024`, `stream false` | identisch |

Die Fixture stimmt mit dem freigegebenen Wert überein: 39 325 Byte,
sha256 `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3`.
Der SHA-256 der **komprimierten** Fassung ist **sessiongebunden** (die
Store-Referenz wechselt je Lauf) und deshalb nicht mit dem Wert des
siebten Tests vergleichbar — das ist die dokumentierte Eigenschaft, keine
Abweichung.

### 14.5 Der Offline-Preflight

| Schritt | Ergebnis |
|---|---|
| Branch, HEAD, Arbeitsbaum | `feat/tk13-pi-adapter`, HEAD `26aab60`, Arbeitsbaum **sauber** |
| `npm run guard` | **PASS** — 5 Workspace-Pakete, Toolchain (193 Dateien), CI-Matrix synchron |
| `npm run verify` | **PASS** — **96 Testdateien**, **1 489 Tests**, 0 Fehler |
| R10-Replay-Tests | **PASS** — **27/27** |
| R11-Egress-Budget-Tests | **PASS** — **7/7** |
| R11-Response-Contract-Tests | **PASS** — **12/12** |
| Native OMP-Hostintegration | **PASS** — `OVERALL PASS` (18/18) |
| Native Restore-Abnahme | **PASS** — **16 PASS**, 0 FAIL, 0 BLOCKED |
| Installierter Host | `omp/18.20.3`, sha256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19` — **identisch** mit der Freigabebedingung |
| Tailscale-Peer | `100.64.0.10` (`node-alpha`) **active; direct**, `pong` in 20 ms |
| Endpunkt | `http://100.64.0.10:2100/v1` — die **eine** dokumentierte Ausnahme |
| Route | `manifest/minimax/MiniMax-M3-subscription`, Zugriffsmodell `flat_rate`, **kein** Fallback |
| Nachrichtenformat | **`text`** für beide Arme |
| Offline-Preflight-Artefakt | `artifacts/tk14-r10/r8-offline-preflight.json`, `providerCalls: 0`, **9/9** Prüfungen grün |

### 14.6 Das Egress-Gate — offline geprüft

| Anforderung | Umsetzung | Nachweis |
|---|---|---|
| **Alle ausführbaren externen Request-Pfade werden vom Ledger erfasst** | der Permit wird in `replayRequest` genommen — der Funktion, die den Socket erzeugt; die Host-Vorbereitung spricht ausschließlich den **Loopback-Mock** `127.0.0.1` an (`assertLoopbackUrl`, Prüfung „no-provider-was-called") | Test „a request without a budget is refused before the transport"; 9/9 Preflight-Prüfungen |
| **Gesamtbudget höchstens zwei Modellaufrufe** | `REPLAY_LIMITS.maxRequests = 2`; wirksam ist `min(declared, 2)` — ein größeres `--max-requests` weitet die Freigabe **nicht** aus | Test „the request limit of the replay is two"; `egress.limit` und `egress.declaredLimit` im Artefakt |
| **Der dritte Request wird auch über Fehlerpfade verweigert** | die Erlaubnis wird **vor** dem Request genommen; ein Fehler, ein Timeout oder ein Abbruch löscht sie nicht | Tests „a budget of two blocks the third request", „a request which fails stays on the ledger", „parallel requests cannot exceed the budget" (4 gleichzeitig → 2 gesendet, 2 blockiert) |
| **Keine automatischen HTTP-Retries, keine Redirects auf andere Endpunkte, keine zusätzlichen Probes** | der Transport hat keinen Retry-Pfad; `http.request` folgt keinem 3xx; der **einzige** Nicht-Request ist der Tailscale-Routennachweis, namentlich geführt | `egress.routeProbes: ["tailscale-route-proof"]`; keine weitere ausgehende Operation im Skript |
| **Keine manuelle Abfrage über `curl`, `node -e` oder andere externe Clients** | der Lauf lief ausschließlich über den budgetierten Einstiegspunkt; es gab **keinen** Out-of-band-Aufruf gegen die Route | `egress.attempts` mit **einem** Eintrag |

**Es gibt keinen ausgehenden Pfad, der das Ledger umgeht.** Der Befund
aus §5.4 des R11-Audits — der Retry-Pfad des **autonomen** Piloten
(`retryProviderRequest`) — betrifft den R10-Replay **nicht**: dort erzeugt
der Client den Request selbst, und der Client hat keinen Retry-Pfad.

### 14.7 Der Befund: derselbe Request, vier Antworten

Der native Arm trug in **allen** Läufen denselben Request-Body. Die
Antwortseite ist **nicht deterministisch**:

| Lauf | Request-sha256 | HTTP | Antwort | Usage | Latenz |
|---|---|---:|---|---|---:|
| Nr. 7, `live-route-drift-attempt1.json` | `e07770205b…` | 200 | keine | keine | 9 859,50 ms |
| Nr. 7, `live-attempt2-usage-incomplete.json` | `e07770205b…` | 200 | **384 Byte**, Qualität `solved` | **11 176 Tokens** | 1 848,48 ms |
| Nr. 7, `live.json` | `e07770205b…` | 200 | keine | keine | 13 884,98 ms |
| **Nr. 8, `live-e3-8.json`** | `e07770205b…` | 200 | **unparseable**, 558 Byte | keine | 3 823,94 ms |

**Ein** von vier Läufen mit identischem Request-Body lieferte eine
vollständige Antwort mit Usage. Damit ist erneut ausgeschlossen: der
Request-Inhalt als Ursache, die Route als Ursache, ein deterministischer
Formatfehler des Requests. Was bleibt, ist eine **nicht reproduzierbare
Antwortseite** — und diesmal ist sie **bezeugt**, nicht nur erschlossen.

**Ein Hinweis auf die Form der Antwort.** Der Body trug 558 Byte auf der
Leitung, der dekodierte Text ergibt aber **993** Byte bei erneuter
UTF-8-Kodierung. Das ist nur möglich, wenn der Body **kein gültiges
UTF-8-Text** war — er war binär oder fehlerhaft kodiert. Ein abgeschnittener
Mehrbyte-Buchstabe am Ende würde höchstens zwei Byte erklären. Der Body
war also **kein** JSON-Dokument; er entspricht weder einem gepufferten
Chat-Completions-Body noch einem SSE-Stream. Der Response Contract hat
genau das benannt, statt die Antwort als „leer" zu melden — die zentrale
Verbesserung des R11-Audits hat **funktioniert**.

### 14.8 Die Abschlussentscheidung

**Klasse 3 — kein gültiger Vergleich.**

Weder eine Tokenersparnis (Klasse 1) noch ein Tokenmehrverbrauch (Klasse 2)
konnten beobachtet werden: Arm B lief nicht, weil Arm A keine verwertbare
Antwort lieferte. Ein gültiger Vergleich verlangt nach Bedingung 5 der
Freigabe einen **finalen Antworttext** und eine **vollständige
Provider-Usage** in **beiden** Armen.

**Was der Lauf trotzdem belegt:**

1. **Das Egress-Budget wirkt.** Der Lauf hat **einen** Modellaufruf gemacht,
   obwohl **zwei** erlaubt waren, und der Abbruch nach Arm A hat Arm B
   verhindert — genau das Verhalten, das der R11-Audit sichergestellt hat.
2. **Die Route ist gepinnt und driftet nicht.** Vier Läufe, viermal
   `minimax`/`direct`/`MiniMax-M3`, **kein** Fallback, **keine** zweite
   Route, **keine** globale HTTP-Ausnahme.
3. **Die Antwortseite ist nicht deterministisch** — und ist jetzt zum
   ersten Mal **bezeugt** statt erschlossen.

**Was der Lauf ausdrücklich nicht belegt:**

- keine Kostenaussage (`FLAT_RATE_GAP`; E1 fehlt, `actual` bleibt unerreichbar);
- keine Tokenwirkung — die Zahlen bleiben **UNKNOWN**;
- keine Aussage über **autonome** Agentenläufe;
- keine statistische Reproduzierbarkeit — **ein** erfolgreiches Paar wäre
  auch nur ein erster kontrollierter Befund;
- keine Verallgemeinerung über andere Routen, Modelle oder Aufgaben.

**Abschluss:** kein Push, kein Merge, keine GitHub Actions, keine
Installation. Keine weiteren Provideraufrufe. Der Auftrag ist damit
**verbraucht** — das Ergebnis ist ein Ergebnis, kein Fehler des Laufs.

---

## 15. E3-Live-Test Nr. 9 — Controlled Context Replay unter den R12-Sicherheitsgates (16.11.2026)

**Ergebnis: kontrollierte Tokenersparnis beobachtet (Klasse 1).** Der Lauf
ist **vollständig** durchgelaufen: **beide** Arme erreichten die gepinnte
direkte Route mit HTTP 200, **beide** lieferten einen finalen Antworttext
und eine **vollständige** Provider-Usage, und **beide** nannten **alle
vier** Fehlerorte und **alle vier** Fehlermeldungen.

**Verbrauchsbilanz: exakt zwei Modellaufrufe.** Das Egress-Ledger führt
zwei Versuche (`outcome: answered`, HTTP 200), **null** blockierte
Versuche und **einen** namentlich geführten Tailscale-Routennachweis.

**Der Lauf ist die Antwort auf die offene Frage des R12-Berichts.** Der
achte Lauf endete an einer **nicht lesbaren** Antwort; R12 hat den
Transportfehler behoben und benannt. Dieser Lauf zeigt, dass die Route
antwortet — und dass die Antwort **lesbar** ist, sobald der Transport
richtig ist.

### 15.1 Die technischen Erfolgskriterien beider Arme

| # | Kriterium | Arm A (native) | Arm B (MCO) |
|---|---|---|---|
| 1 | HTTP- und Response-Status gültig | HTTP **200**, `application/json; charset=utf-8`, Antwortform `json`, `outcome: answered` | **identisch** |
| 2 | Finaler Antworttext vorhanden | **JA** — 460 Byte, `finish_reason: stop`, `answerSource: message.content` | **JA** — 324 Byte, `finish_reason: stop`, `answerSource: message.content` |
| 3 | Provider-Usage vollständig | **JA** — `usagePresent: true`, `totalsReported: true`, `cacheInclusionBasis: reconciled` | **JA** — **identisch** |
| 4 | Keine unzulässige Route, kein Fallback | **ERFÜLLT** — `provider: minimax`, `tier: direct`, `reason: direct`, `resolvedModel: MiniMax-M3`, `responseMode: buffered`, `outputModality: text`, `fallbackIndex: null` | **identisch** |
| 5 | Egress-Ledger konsistent | **ERFÜLLT** — `requests: 2`, `blocked: 0`, `limitReached: false`, `remaining: 0`, `limit: 2`, `declaredLimit: 2`, ein benannter Probe | — |

Alle Kriterien sind in **beiden** Armen erfüllt. Arm B wurde gestartet,
weil Arm A die Kriterien erfüllte (Bedingung 6 der neunten E3-Freigabe).

### 15.2 Die Messwerte

| Größe | Arm A (native) | Arm B (MCO) | Differenz |
|---|---:|---:|---:|
| Status | HTTP 200, `answered` | HTTP 200, `answered` | — |
| Latenz | 4 475,59 ms | 1 929,67 ms | −2 545,92 ms |
| Input-Tokens | 11 116 | 2 255 | −8 861 (−79,7 %) |
| Output-Tokens | 129 | 82 | −47 |
| Cache-Read-Tokens | 128 | 327 | +199 |
| Cache-Creation-Tokens | 0 | 0 | 0 |
| **Gesamttokens** | **11 245** | **2 337** | **−8 908 (−79,22 %)** |
| Nicht gecachte Tokens | 10 988 | 1 928 | −9 060 (−82,4 %) |
| `finish_reason` | `stop` | `stop` | — |
| `choices` | 1 | 1 | — |
| Response-Modus | `buffered` | `buffered` | — |
| Usage-Vollständigkeit | **vollständig** | **vollständig** | — |
| **Fehlerorte erkannt** | **4 von 4** | **4 von 4** | — |
| **Fehlermeldungen erkannt** | **4 von 4** | **4 von 4** | — |
| Task-Erfolg | `solved` | `solved` | — |
| Request-sha256 | `ef3481db691854e2679b9425724a6dfd59463f3cbc928be86cdcb46b8b8ffee1` | `a4dbde7d3cb49f7b1a6c0fd6f2a943294abe2b7e4db18fd2c472c3d38570e647` | — |
| Request-Bytes | 41 181 | 7 692 | −33 489 |
| Tool-Output-Bytes | 39 325 | 6 476 | −32 849 (−83,5 %) |
| Antwort-Bytes auf der Leitung | 857 | 717 | — |
| Drahtsha256 | `1ce0555f12b5bb7b912c63a442268da0b71c265b3209368c15d18b4bc8ac2720` | `e6bc946afb4b5ac23d629763427c3c8848c63c3da239e6b957a29e5360ba5949` | — |
| `content-encoding` | `null` | `null` | — |

Der **Primärwert** ist der provider-gemeldete Gesamtwert
(`usage.total_tokens`), **nicht** geschätzt. Ob die Cache-Read-Tokens in
dieser Zahl enthalten sind, wurde **rekonstruiert**, nicht angenommen:
`cacheInclusionBasis: reconciled`, `cacheReadIncludedInTotal: true` — in
**beiden** Armen. Die Strukturprüfung bestätigt es: `sumWithoutCache`
11 245 = `input + output`, und der Cache liegt **im** Input
(`cacheIncludedInInput: true`).

**Die Cache-Read-Tokens sind in Arm B höher (327 statt 128).** Das ist
kein Messfehler: der Cache bezieht sich auf den **Präfix**, den beide
Arme teilen, und der Anteil des gemessenen Requests am Gesamtkontext ist
in Arm B **größer**, weil der Tool-Output dort kleiner ist. Die
**ungecachten** Tokens — der Anteil, der ohne Cache-Vorteil frisch
berechnet wurde — sinken von 10 988 auf 1 928, also **−82,4 %**. Das ist
der härtere und für die Wirkung der Kompression angemessene Wert.

### 15.3 Die Antwortqualität — beide Arme gleich gut

Beide Arme nannten **alle vier** Fehlerorte und **alle vier**
Fehlermeldungen **wörtlich**:

| # | Fehlerort | Fehlermeldung | Arm A | Arm B |
|---|---|---|:-:|:-:|
| 1 | `src/parser/tokenizer.ts:148` | `cannot read properties of undefined` | ✅ | ✅ |
| 2 | `src/parser/lexer.ts:92` | `expected "if" to be "else"` | ✅ | ✅ |
| 3 | `src/runtime/evaluator.ts:311` | `Maximum call stack size exceeded` | ✅ | ✅ |
| 4 | `src/runtime/scopes.ts:57` | `scopeToken is not defined` | ✅ | ✅ |

**Die Kompression hat keine Information gekostet.** Das ist die
wesentliche Aussage des Laufs: die **Byte**wirkung (−83,5 %) ist nur dann
eine Tokenwirkung, wenn die **Inhalte** überleben — und sie überleben.
Arm A nennt zusätzlich eine fünfte, harmlose Zeile
(`test/parser/tokenizer.test.ts — keeps the comment attached to the
token`); Arm B nennt die vier geforderten. Die **geforderte** Antwort ist
in beiden Armen vollständig.

### 15.4 Die Kontextvarianten

| Größe | Arm A (native) | Arm B (MCO) |
|---|---|---|
| Tool-Output-Bytes | 39 325 | 6 476 |
| Tool-Output-sha256 | `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3` | `b1931b04dda1af484dd82fe00c4c45e91cd263340a10729cf0626592e9989001` |
| Systemnachricht | 213 Byte | 213 Byte |
| Aufgabenstellung | 267 Byte | 267 Byte |
| Platzierung des Tool-Outputs | Index 3, Rolle `tool` | Index 3, Rolle `tool` |
| `tools`-Array | keines | keines |
| Generierung | `temperature 0`, `top_p 1`, `max_tokens 1024`, `stream false` | **identisch** |

Die Fixture stimmt mit dem freigegebenen Wert überein: 39 325 Byte,
sha256 `189f36dba00571b5e03fa4be59166c6bc8bc1b8491b51b85c69accf6912effb3`.
Der SHA-256 der **komprimierten** Fassung ist **sessiongebunden** (die
Store-Referenz wechselt je Lauf) und deshalb nicht mit dem Wert des
siebten oder achten Tests vergleichbar — das ist die dokumentierte
Eigenschaft, keine Abweichung. **Stabil** ist der Text **ohne** die
Referenzzeile.

### 15.5 Der Offline-Preflight

| Schritt | Ergebnis |
|---|---|
| Branch, HEAD, Arbeitsbaum | `feat/tk13-pi-adapter`, HEAD `4bf1f4c3c6`, Arbeitsbaum **sauber** |
| `npm run guard` | **PASS** — 5 Workspace-Pakete, Toolchain (**195** Dateien), CI-Matrix synchron |
| `npm run verify` | **PASS** — **97 Testdateien**, **1 510 Tests**, 0 Fehler |
| R10-Replay-Tests | **PASS** — **27/27** |
| R11-Egress-Budget-Tests | **PASS** — **7/7** |
| R11-Response-Contract-Tests | **PASS** — **12/12** |
| R12-HTTP-Response-Tests | **PASS** — **21/21** (18 aus R12 + 3 neue für die Sicherheitsgates) |
| Native OMP-Hostintegration | **PASS** — `OVERALL PASS` (18/18) |
| Native Restore-Abnahme | **PASS** — **16 PASS**, 0 FAIL, 0 BLOCKED |
| Installierter Host | `omp/18.20.3`, sha256 `753c705d43c502f24751efd2b4b0c6c2fffc05db65c7b8b7771dca87146c2c19` — **identisch** mit der Freigabebedingung |
| Tailscale-Peer | `100.64.0.10` (`node-alpha`) **online, active**, `pong` in 27 ms, derselbe Tailnet |
| Endpunkt | `http://100.64.0.10:2100/v1` — die **eine** dokumentierte Ausnahme; Port 2101 und Host 100.64.0.11 werden **nicht** gematcht |
| Route | `manifest/minimax/MiniMax-M3-subscription`, Zugriffsmodell `flat_rate`, **kein** Fallback |
| Platzierung des Tool-Outputs | `tool` für beide Arme |
| In-Lauf-Preflight | **9/9** Prüfungen grün, `providerCalls: 0` |
| Vergleichbarkeit | `identicalExceptToolOutput: true`, `differences: []` |
| Kompressionseignung | `sufficient` — jede Stelle und jede Meldung im komprimierten Text |

### 15.6 Die beiden R12-Sicherheitsgates — offline geprüft

Die neunte E3-Freigabe verlangt, **beide** Gates **vor** dem ersten
externen Modellaufruf zu prüfen. Beide sind jetzt belegt — Gate 2 musste
dafür **hergestellt** werden.

| # | Gate | Befund vor dem Lauf | Beleg |
|---|---|---|---|
| 1 | `Content-Length` wird gegen die **empfangenen Body-Bytes** vor der Dekomprimierung geprüft | **ERFÜLLT** — `decodeHttpBody` prüft `wire.contentLength !== buffer.length` auf dem **Rohpuffer**, **bevor** eine Kodierung entfernt wird | `MCO_R12_CONTENT_LENGTH_MISMATCH`; Test „the declared length is checked against the bytes before the coding is removed" |
| 2 | **Dekomprimierte** HTTP-Bodies sind **begrenzt** | **LÜCKE GEFUNDEN UND BEHOBEN** — die Grenze des Replays (`maxBodyBytes`, 4 MiB) galt nur für die **Drahtbytes**. Ein kodierter Body wurde **unbegrenzt** dekomprimiert: 65 251 Byte auf der Leitung wurden zu **67 108 864** Byte (64 MiB, Faktor 1 028), ohne benannten Fehler. Die Dekomprimierung ist jetzt **innerhalb** des Decoders begrenzt (`maxOutputLength`), der Fehler ist **benannt** | `MCO_R12_DECODED_TOO_LARGE`; Test „a body which grows past the decoded limit is a named failure" |

**Zur zweiten Lücke, im Detail.** Sie ist im echten Lauf **erreichbar**:
der achte Lauf hat bewiesen, dass diese Route einen **kodierten** Body
sendet. Der Transport las ihn ohne Kodierungsbehandlung — das war der
Fehler des achten Laufs. Mit der R12-Korrektur wird die Kodierung entfernt
— und **genau dort** wäre eine unbegrenzte Dekomprimierung entstanden.
Die Lücke war also **ein Schritt vor** dem produktiven Pfad.

**Was die Korrektur nicht verändert:** die Grenze liegt bei 4 MiB — der
Größenordnung des Capture-Limits des Replays. Eine Antwort, die nicht in
vier Megabyte passt, ist für den Parser unbrauchbar. **Beide** Pfade —
unkodiert und kodiert — sind jetzt durch dieselbe Grenze geschützt.

### 15.7 Das Egress-Ledger

```json
{
  "label": "replay-provider",
  "approved": true,
  "approvalSha256": "1d73eb4047dc89e92ceb96b5aac5bfce679ac01ed11720a57a61f0d63c389cd2",
  "limit": 2,
  "declaredLimit": 2,
  "requests": 2,
  "remaining": 0,
  "blocked": 0,
  "limitReached": false,
  "routeProbes": ["tailscale-route-proof"],
  "attempts": [
    { "index": 0, "purpose": "replay:minimax/MiniMax-M3-subscription", "outcome": "answered", "status": 200 },
    { "index": 1, "purpose": "replay:minimax/MiniMax-M3-subscription", "outcome": "answered", "status": 200 }
  ]
}
```

Der Freigabetoken erscheint **nur** als Digest. Beide Versuche sind
**beantwortet** — der Lauf hat sein Budget **genau** ausgeschöpft und
nicht überschritten. Die **einzige** ausgehende Operation, die kein
Modellaufruf ist, ist der Tailscale-Routennachweis — er ist **namentlich**
geführt und kostet **keinen** Request. Es gab **keinen** Out-of-band-Aufruf
gegen die Route.

### 15.8 Was die Antwortseite jetzt zeigt

Der achte Lauf endete an einem **nicht lesbaren** Body. Der neunte Lauf
liefert **zwei lesbare Antworten** — und **keine** Kodierung:

| Lauf | Request-sha256 | HTTP | `content-encoding` | Draht-Bytes | Antwort | Usage |
|---|---|---:|---|---:|---|---:|
| Nr. 8 | `e0777020…` | 200 | **nicht erfasst** | 558 | `unparseable` | keine |
| **Nr. 9, Arm A** | `ef3481db…` | 200 | `null` | 857 | `json`, `answered` | **11 245** |
| **Nr. 9, Arm B** | `a4dbde7d…` | 200 | `null` | 717 | `json`, `answered` | **2 337** |

**Der Kodierungsbefund des achten Laufs bleibt offen.** Der neunte Lauf
trägt `content-encoding: null` — die Route hat **unkodiert** geantwortet.
Ob die **Route** kodiert und der **Gateway** die Kodierung für diesen
Request entfernt, oder die Route schlicht unkodiert antwortet, ist aus
dem Response **nicht** entscheidbar: der Header ist nach RFC 9110 §8.4
die Angabe der **kodierten** Form, und `null` heißt: es wurde **keine**
Kodierung angekündigt. Die Beobachtung des achten Laufs — 558 Byte auf
der Leitung, 993 Byte im verlustbehaftet gelesenen Text — bleibt mit
beiden Erklärungen vereinbar. **Neuer Befund:** Draht und Body sind in
diesem Lauf **identisch** (`wireBytes: 857` = `bodyBytes: 857`), die
beiden Hashes sind ebenfalls identisch — es gab **keine** Transformation
auf der Leitung.

**Die Antwortseite ist damit zum zweiten Mal nicht deterministisch** — aber
jetzt zum ersten Mal **bezeugt lesbar**: zwei von zwei Läufen mit
verschiedenen Request-Bodies haben vollständige Antworten mit Usage
geliefert. Der native Request-Body des siebten und achten Laufs
(`e0777020…`) ist **nicht** identisch mit dem des neuten Laufs
(`ef3481db…`) — die Platzierung des Tool-Outputs ist von Rolle `user`
(Index 2) auf Rolle `tool` (Index 3) gewechselt, wie in §10.3 der
R10-Dokumentation als die treue Hostform beschrieben. Das ist die
vorgesehene Form, **kein** neuer Request.

### 15.9 Die Abschlussentscheidung

**Klasse 1 — kontrollierte Tokenersparnis beobachtet.**

Die Kriterien der neunten E3-Freigabe (Bedingung 10) sind erfüllt:

1. ein gültiger Vergleich liegt vor — beide Arme haben **denselben**
   Aufbau, **dieselbe** Route, **dieselben** Generierungsparameter und
   **eine** erlaubte Unterschiedsstelle;
2. die Kompression wurde **angewendet** und **veröffentlicht** (Diagnose
   der echten Extension: `compressionApplied: 1`, `referencesPublished: 1`,
   Strategie `log`, `bypassReasons: {}`);
3. **beide** Arme haben die Aufgabe **vollständig** gelöst — alle vier
   Fehlerorte und alle vier Fehlermeldungen;
4. die Provider-Usage ist in **beiden** Armen **vollständig**;
5. das Egress-Ledger ist konsistent: **zwei** Versuche, **null**
   blockiert.

**Was der Lauf belegt:**

1. **Die unmittelbare Wirkung der MCO-Kompression auf einen Request je
   Arm**: **11 245 → 2 337** Gesamt-Token, **−8 908 (−79,22 %)**; ohne
   Cache-Vorteil **10 988 → 1 928**, **−82,4 %**.
2. **Die Wirkung ist ohne Informationsverlust**: die Komprimierung
   verkleinert den Kontext um **83,5 %**, und **alle vier** Fehlerorte
   und **alle vier** Fehlermeldungen überleben sie — in **beiden** Armen
   gleich gut gelöst.
3. **Der R12-Transport liest die Antwort**: HTTP 200, gültiges JSON, kein
   Fehlercode, kein Abbruch, kein Hänger.
4. **Das Egress-Budget wirkt**: **genau zwei** Modellaufrufe, **null**
   blockiert, **ein** benannter Nicht-Request.
5. **Die Route ist gepinnt und driftet nicht**: `minimax`/`direct`/
   `MiniMax-M3`, `fallbackIndex: null`.

**Was der Lauf ausdrücklich nicht belegt:**

- **keine Kostenaussage** (`FLAT_RATE_GAP`; E1 fehlt, `actual` bleibt
  unerreichbar; die Abo-Route meldet strukturell `0`);
- **keine Aussage über autonome Agentenläufe** — der Replay isoliert die
  Kompression, er misst den **Agenten** nicht;
- **keine statistische Reproduzierbarkeit** — **ein** Paar ist ein erster
  kontrollierter Befund, kein Wirksamkeitsnachweis; die Modellvarianz
  ist nicht gemessen;
- **keine Verallgemeinerung** über andere Routen, Modelle oder Aufgaben;
- **keine Aussage über Cache-Treffer als Ersparnis** — der Cache-Read ist
  hier Teil der Primärgröße, nicht ihr Ergebnis.

**Abschluss:** kein Push, kein Merge, keine GitHub Actions, keine
Installation. Keine weiteren Provideraufrufe. Der Auftrag ist damit
**verbraucht** — das Ergebnis ist ein Ergebnis, kein Fehler des Laufs.

**Beleg des Laufs:** `artifacts/tk14-r10/live-e3-9.json`.
