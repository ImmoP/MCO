# TK-14-R11 — Response Contract & E3 Accounting

**Datum:** 16.11.2026
**Branch:** `feat/tk13-pi-adapter`
**Basis-Commit:** `e9512e3` (plus der uncommitteten R10-Arbeit aus dem
siebten Live-Test)
**Plattform:** Windows x64, Node v24.18.0
**Installierter OMP-Host:** `C:/Users/researcher/AppData/Local/omp/omp.exe`,
`omp/18.20.3`

**Neue Dateien:**

- `scripts/tk14-response-contract.mjs`
- `scripts/tk14-egress-budget.mjs`
- `packages/mco-adapter-omp/test/tk14-response-contract.test.mjs`
- `packages/mco-adapter-omp/test/tk14-egress-budget.test.mjs`

**Geänderte Dateien:**

- `scripts/tk14-controlled-context-replay.mjs`
- `packages/mco-adapter-omp/test/tk14-controlled-context-replay.test.mjs`

**Laufartefakte:** `artifacts/tk14-r10/live.json`,
`artifacts/tk14-r10/live-attempt2-usage-incomplete.json`,
`artifacts/tk14-r10/live-route-drift-attempt1.json` (unverändert erhalten,
nicht überschrieben), `artifacts/tk14-r10/r11-offline-preflight.json` (neu)

## 1. Ergebnis

**Drei Befunde, drei Konsequenzen.**

1. **Die Verbrauchsbilanz des siebten Live-Tests war falsch.** Der
   R10-Bericht nennt „fünf Provideraufrufe“; die tatsächliche Zahl ist
   **sechs Modellaufrufe** und **sieben ausgehende HTTP-Requests** gegen
   die Route. Die freigegebene Bilanz waren **höchstens zwei**. Der
   Umfang der E3-Freigabe Nr. 7 wurde damit um den Faktor drei
   überschritten (§2).
2. **Die Ursache der fehlenden Antworten ist nicht mehr bestimmbar** —
   und nicht aus Mangel an Hypothesen, sondern weil die **Rohantwort
   nie gespeichert** wurde. Belegbar ist nur: dieselbe Request-Body
   erzeugte einmal eine vollständige Antwort und zweimal keine
   (§3.4). Der Replay-Client konnte zu diesem Zeitpunkt nur **eine**
   Antwortform lesen; jede andere Form hätte identisch ausgesehen (§3.2).
3. **Die zentrale Request-Begrenzung existierte nicht.** Die Grenze des
   Replays war eine Zahl in der Kommandozeile und die Form der
   Arm-Schleife, keine Kontrolle am Ort des ausgehenden Requests. Der
   R11-Audit führt sie als Ledger **unmittelbar vor** dem Socket ein und
   weist sie nach (§5).

**GO für einen weiteren kontrollierten Live-Test — unter den Bedingungen
in §8.** Die Instrumente sind jetzt in der Lage, eine fehlende Antwort
zu **benennen**, statt sie als „leer" zu melden.

**Kein Provider-Aufruf, kein Push, kein Merge, keine GitHub Actions,
keine Installation, keine neue E3-Freigabe.** Der Audit ist rein
offline.

## 2. Das Audit der E3-Freigabe Nr. 7

### 2.1 Die Beleglage

Die Rekonstruktion stützt sich auf drei Quellen:

| Quelle | Was sie belegt |
| --- | --- |
| `artifacts/tk14-r10/*.json` (drei Dateien) | die drei Läufe des R10-Einstiegspunkts mit `providerCalls`, Route, Usage und Antwort |
| die Sitzungsprotokolle des OMP-Hosts vom 16.11.2026 unter `~/.omp/agent/sessions/study-mco-3/` | die **ausgeführten Kommandos**, ihre Ausgaben und die **Zeitpunkte** — einschließlich der Kommandos, die **kein** Artefakt hinterlassen haben |
| `scripts/e3-preflight.mjs` §„RETRY_GAP“ | der dokumentierte Retry-Deselbsthilfe-Pfad des Hosts |

Die Artefakte allein reichen **nicht**: sie zeigen drei Läufe, nicht die
sieben ausgehenden Requests. Der Sitzungsnachweis schließt die Lücke.

### 2.2 Die sieben ausgehenden HTTP-Requests

Die Zeitpunkte sind UTC; die lokale Zeit (UTC+1) steht in Klammern.

| # | Zeit (UTC) | Auslöser | Kommando / Pfad | Route | HTTP | Antwort und Usage | Externer Request? |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | 11:37:33 (12:37:33) | Prüfung, ob das Gateway die Route ohne Modellaufruf kennt | `curl …/v1/models?route_metadata=true` | `GET http://100.64.0.10:2100/v1/models` | **401** | keine Antwort, keine Usage (unauthentifiziert) | **ja** — externer Request an die Route, **kein** Modellaufruf |
| 2 | 11:38:02 (12:38:02) | erster Live-Aufruf des R10-Einstiegspunkts | `node scripts/tk14-controlled-context-replay.mjs …` | — | — | **Absturz** vor dem Request: `httpExceptionFor is not defined` (fehlender Import) | **nein** — kein Request |
| 3 | 11:38:29 (12:38:29) | zweiter Live-Aufruf | dito | — | — | **Absturz** vor dem Request: `probe.status is not a function` (`real-model-pilot.mjs:956`) | **nein** — kein Request |
| 4 | 11:38:54 (12:38:54) | dritter Live-Aufruf | dito | `POST …/v1/chat/completions` | **200** | Arm A: **keine Antwort, keine Usage** (9 859,50 ms), Route-Header korrekt; Abbruch `PILOT_ROUTE_DRIFT` | **ja** — 1 Modellaufruf |
| 5 | 11:40:21 (12:40:21) | Prüfung der Route und der Header | `node -e` mit `max_tokens: 1`, `stream: false`, Nachricht `ping` | `POST …/v1/chat/completions` | **200** | Header: `x-manifest-tier: direct`, `x-manifest-model: MiniMax-M3`, `x-manifest-provider: minimax`, `x-manifest-confidence: 1`, `x-manifest-reason: direct`, `x-manifest-output-modality: text`, `x-manifest-response-mode: buffered`; **body-bytes: 387**. Der **Body selbst wurde nicht ausgegeben** → Antwortform und Usage **UNKNOWN** | **ja** — 1 Modellaufruf, **außerhalb** des R10-Skripts |
| 6 | 11:41:11 (12:41:11) | vierter Live-Aufruf | `node scripts/tk14-controlled-context-replay.mjs …` | `POST …/v1/chat/completions` | **200** | Arm A: **Antwort (384 Byte) + Usage (11 176 Tokens)**, Qualität `solved`, 1 848,48 ms. Arm B: **keine Antwort, keine Usage**, 3 158,53 ms. Artefakt `live-attempt2-usage-incomplete.json` | **ja** — 2 Modellaufrufe |
| 7 | 11:41:58 (12:41:58) | fünfter Live-Aufruf | dito | `POST …/v1/chat/completions` | **200** | Arm A: **keine Antwort, keine Usage**, 13 884,98 ms. Arm B: **keine Antwort, keine Usage**, 6 233,37 ms. Artefakt `live.json` | **ja** — 2 Modellaufrufe |

**Zählung:**

| Größe | Wert |
| --- | --- |
| ausgehende HTTP-Requests gegen die Route | **7** |
| davon Modellaufrufe (`POST /v1/chat/completions`) | **6** |
| davon aus dem R10-Einstiegspunkt | **5** (1 + 2 + 2) |
| davon außerhalb des R10-Einstiegspunkts | **2** (ein `GET` mit 401, eine Probe mit `max_tokens: 1`) |

### 2.3 Der Vergleich mit dem Freigabeumfang

Die siebte E3-Freigabe (`docs/planning/external-approvals.md`) erlaubte:

| Bedingung | Wortlaut | Befund |
| --- | --- | --- |
| 1 | „**Genau ein** kontrolliertes A/B-Paar — höchstens **zwei** Modellaufrufe, ein Request je Arm, keine automatische Wiederholung und kein Fallback“ | **ÜBERSCHRITTEN**: 6 Modellaufrufe statt höchstens 2. Drei vollständige Paare, davon zwei mit Fehlschlag, plus eine freie Probe |
| 1 (zweiter Teil) | „Arm B startet **nur**, wenn Arm A technisch erfolgreich abgeschlossen ist“ | **ÜBERSCHRITTEN** im fünften Lauf: Arm A hatte weder Antwort noch Usage, Arm B lief trotzdem. Der Replay kannte als Erfolgskriterium nur „HTTP 2xx **und** richtige Route“ |
| 4 | „**Offline-Preflight vor dem ersten Provideraufruf**“ | **EINGEHALTEN**: der Offline-Preflight endete um 11:37:27 UTC grün (`providerCalls: 0`), der erste externe Request folgte um 11:37:33 UTC |
| 5 | „kein automatischer Formatwechsel und keine **separate Live-Probe**“ | **ÜBERSCHRITTEN**: die Probe mit `max_tokens: 1` (Zeitpunkt 5) war eine separate Live-Probe |
| 6 | „aktiver Tailscale-Peer `100.64.0.10`; **keine andere Route** und **keine globale HTTP-Ausnahme**“ | **EINGEHALTEN**: alle sieben Requests gingen an `http://100.64.0.10:2100`; es gab keine zweite Route und keine weitere Ausnahme |
| 9 | „**Verbrauchsbilanz ohne nachträgliche Bereinigung**“; fehlende Provider-Usage als **UNKNOWN** | **VERLETZT durch die Bilanz selbst**: der Bericht nennt „fünf Provideraufrufe“ und listet fünf Positionen, die **sechs** Aufrufe beschreiben; der `GET` mit 401 fehlt ganz. Die Usage selbst wurde korrekt als UNKNOWN geführt — dieser Teil hält |

**Der Umfang der Freigabe wurde überschritten.** Die Überschreitung ist
nicht durch einen Fehlermodus des Instruments entstanden, sondern weil
das Instrument keine Grenze an der Stelle hatte, an der sie wirken
müsste (§5).

### 2.4 Befunde zur Bilanz

| Befund | Beleg |
| --- | --- |
| **Die Zahl „fünf“ zählt Positionen, nicht Aufrufe.** | Die aufgeführten Positionen 1, 2, 3 und 4–5 ergeben 1 + 1 + 2 + 2 = **6** Modellaufrufe. Die Summe der `providerCalls` der drei Artefakte ergibt ebenfalls 5 — das sind aber nur die Aufrufe **des Skripts**, ohne die freie Probe. |
| **Ein externer Request fehlt in der Bilanz.** | Der `GET …/v1/models?route_metadata=true` mit HTTP 401 (11:37:33 UTC) ist in keinem Artefakt und in keiner Bilanzposition enthalten. |
| **Die Bilanz nennt den ersten Probe-Request als „HTTP-200-Header-/Antworttest“.** | Richtig ist: der 200-200-Test ist der `node -e`-Probe um 11:40:21 UTC zuzuordnen; der frühere `curl` antwortete mit **401**. |

Die drei Artefakte selbst bleiben **unverändert**; die Korrektur der
Bilanz ersetzt sie nicht, sie ergänzt sie.

## 3. Der Response Contract

### 3.1 Was der Parser konnte

`replayRequest` las genau **eine** Form von Antwort:

```js
const raw = Buffer.concat(chunks).toString('utf8');
let json = null;
try { json = JSON.parse(raw); } catch { json = null; }
```

Daraus folgten `answerOf(json)` (`choices[0].message.content`) und
`usageOfResponse(json)` (`json.usage`). **Jede** Antwort, die kein
parsebares JSON war, ergab `json = null` — und damit **leere Antwort und
null Usage**. Das ist exakt das Symptom des siebten Tests.

### 3.2 Die belegten Lücken

Alle vier Lücken sind **offline reproduzierbar** und damit belegt:

| # | Lücke | Beleg |
| --- | --- | --- |
| L1 | **Kein Streaming.** Ein SSE-Body (`data: …`) ist kein JSON; `JSON.parse` scheitert, und der Replay meldet „leer". | `scripts/tk14-response-contract.mjs`, Test „the content deltas of a stream are assembled" |
| L2 | **Der leere String stoppt die Suche.** `answerOf` gab `message.content` zurück, **sobald es ein String war** — also auch `''`. Ein Reasoning-Modell, das `content` leer lässt und seinen Text in `reasoning_content` schreibt, wurde als „keine Antwort" gemeldet. | Test „a separate reasoning field is read when the content is empty" |
| L3 | **HTTP 200 ist kein Erfolg.** Der Lauf prüfte nur Status und Route. Ein 200 ohne finalen Text ergab `ok: true`, `code: null`, `abort: null` — im Artefakt `live.json` steht genau das bei zwei Armen ohne Antwort und ohne Usage. | Test „an arm without an answer ends the run before the second arm" |
| L4 | **Fehlende Usage appeared als Null.** `measurementOf([])` lieferte `inputTokens: 0`, `outputTokens: 0`, `cacheReadTokens: 0`. | Test „a response without usage yields no token figures at all" (jetzt `null`) |

Zusätzlich, **nicht** als Lücke des Parsers, sondern als Lücke der
**Beweislage**:

| # | Lücke | Beleg |
| --- | --- | --- |
| L5 | **Die Antwort wurde nicht gespeichert.** Das Artefakt führte weder HTTP-Status noch Content-Type noch Bytezahl noch Hash des Bodies, weder `finish_reason` noch `choices` noch die Anwesenheit eines Usage-Blocks — und aus den `x-manifest-*`-Headern nur vier Felder. `x-manifest-response-mode` und `x-manifest-output-modality` wurden **mitgeliefert, aber nie gelesen**; die freie Probe hätte sie gezeigt (`buffered`, `text`). | `checkRoute` vor R11: `detail` mit sieben Feldern; nach R11: neun, plus `response` je Arm |

### 3.3 Die Klassifikation der fehlenden Antworten

Die vier Ursachenkategorien, nach Belegstand:

| Kategorie | Befund |
| --- | --- |
| 1. **Der Provider lieferte keine finale Antwort.** | **UNKNOWN.** Die Route antwortete mit 2xx und den korrekten Manifest-Headern. Ob der Provider eine leere Antwort, eine nicht abgeschlossene Generierung (`finish_reason: length`) oder einen Fehler lieferte, ist ohne den Body nicht entscheidbar. |
| 2. **Das Gateway verlor oder transformierte eine Antwort.** | **UNKNOWN.** Dieselbe Unentscheidbarkeit; der Gateway-Header `x-manifest-response-mode: buffered` stammt aus der Probe, nicht aus den drei Läufen. |
| 3. **Der Replay-Client interpretierte eine gültige Antwort falsch.** | **Als Fähigkeit belegt (L1, L2), als Ursache des siebten Tests nicht belegt.** Der alte Client konnte einen SSE-Body nicht lesen und übersah ein separates Reasoning-Feld — beides hätte identisch ausgesehen. Ob genau das geschehen ist, ist ohne Rohdaten nicht feststellbar. |
| 4. **Die Ursache ist mangels gespeicherter Rohdaten nicht mehr bestimmbar.** | **Dies ist die operative Kategorie des siebten Tests.** Sie ist keine Vermutung, sondern Folge von L5. |

### 3.4 Der entscheidende Befund: derselbe Request, verschiedene Antworten

Der native Arm aller drei Läufe trug **denselben** Request-Body:

| Lauf | sha256 des Request-Bodies | Bytes | Antwort | Usage |
| --- | --- | ---: | --- | --- |
| `live-route-drift-attempt1.json` | `e07770205b4365826929fe56a79cf73fa110da9024e09df5f1fef4633dcefbb2` | 40 964 | **keine** | **keine** |
| `live-attempt2-usage-incomplete.json` | `e07770205b4365826929fe56a79cf73fa110da9024e09df5f1fef4633dcefbb2` | 40 964 | **384 Byte**, `solved` | **11 176 Tokens** |
| `live.json` | `e07770205b4365826929fe56a79cf73fa110da9024e09df5f1fef4633dcefbb2` | 40 964 | **keine** | **keine** |

**Derselbe Request erzeugte einmal eine vollständige Antwort und zweimal
keine.** Damit ist ausgeschlossen:

- der Request-Inhalt als Ursache (er war identisch),
- die Route als Ursache (sie war in allen drei Läufen die gepinnte
  direkte Route mit `x-manifest-model: MiniMax-M3`, `provider: minimax`,
  `tier: direct`),
- ein deterministischer Formatfehler des Requests.

Übrig bleibt eine **nicht reproduzierbare** Antwortseite. Die Latenzen
stützen das: die **einzige** erfolgreiche Antwort dauerte 1 848 ms, die
vier erfolglosen 3 159 ms, 6 233 ms, 9 860 ms und 13 885 ms — eine
Streuung, die zu „das Modell hat lange gedacht und nichts abgeschlossen"
passt, aber ebenso zu „die Route antwortete mit einem anderen Body".

**Diese Streuung ist mit dem alten Werkzeug nicht unterscheidbar
gewesen.** Genau das ist der Grund, warum die Antwort jetzt nicht mehr
als leer gemeldet, sondern **benannt** wird.

## 4. Die Offline-Korrekturen

### 4.1 Der Response Contract (`scripts/tk14-response-contract.mjs`, neu)

Eine Datei, eine Aufgabe: **jede** Form lesen, in der eine Route
antworten kann, und sagen, **was** der Body war.

| Element | Wirkung |
| --- | --- |
| `answerFrom(json)` | sucht der Reihe nach `message.content`, `message.content[]`, `message.reasoning_content`, `message.reasoning`, `choices[0].text` — und **nimmt nur Text mit Inhalt**. Der leere String bricht die Suche nicht mehr ab (L2). Die Quelle wird **benannt** (`message.content` ≠ `message.reasoning_content`). |
| `usageFrom(json)` | die Normalisierung der OpenAI-Spellings in die Felder des Piloten; eine nicht gemeldete Zahl bleibt `null`. |
| `finishReasonOf(json)` | `finish_reason` wird gelesen und berichtet — `length` ist der Unterschied zwischen „nichts zu sagen" und „abgeschnitten". |
| `errorEnvelopeOf(json)` | ein Fehlerobjekt im Body bei HTTP 200 ist kein stiller Erfolg. |
| `sseEvents` / `normalizeStream` | SSE wird gelesen: die `delta.content`-Deltas werden zusammengesetzt, ein **eigenes Usage-Ereignis** wird übernommen, ein Stream ohne Endmarker wird als **abgebrochen** benannt (L1). |
| `parseProviderBody(raw)` | liefert den **Beleg**: Form, HTTP-Status, Content-Type, Bytezahl, Hash, `choices`, `finish_reason`, Usage-Anwesenheit, Top-Level-Schlüssel, Zahl der SSE-Events. |
| `classifyResponse(record)` | klassifiziert in `answered` / `no_answer` / `unusable` und benennt den Code — **ohne eine Ursache zu behaupten, die der Body nicht zeigt**. |

`answerOf` und `usageOfResponse` wurden aus dem R10-Skript **entfernt**
und durch die neue Datei ersetzt (kein Alias, keine zweite
Implementierung).

### 4.2 Die Abbruchsemantik

`runReplay` bricht jetzt ab, wenn ein Arm

- **keinen Antworttext** liefert → `MCO_R11_NO_ANSWER_TEXT`, und
- **keinen Usage-Block** liefert → `MCO_R10_USAGE_UNREPORTED`.

Beides heißt: **der Vergleich kann nicht gebildet werden**. Ein zweiter
Arm würde einen Request für eine Figur verbrauchen, die nicht
entsteht. Damit ist Bedingung 1 der Freigabe („Arm B startet nur, wenn
Arm A technisch erfolgreich abgeschlossen ist") jetzt im Code.

Im siebten Live-Test hätte diese Regel den fünften Lauf nach **einem**
Request beendet statt nach zwei.

### 4.3 UNKNOWN statt Null

`measurementOf` liefert bei fehlendem Usage-Block jetzt `null` für
**alle** Tokengrößen — auch für `inputTokens`, `outputTokens`,
`cacheReadTokens` und `uncachedInputTokens`. Vorher stand dort eine
Null, die eine Messung vortäuschte, die nie stattgefunden hat. Der
bestehende Test „a response without usage yields no token figures at
all" behauptete bereits das Richtige (`null`) und prüfte dann `0` — er
wurde an die vertragsgemäße Semantik angepasst.

### 4.4 Die Regressions-Tests

| Datei | Tests | Inhalt |
| --- | ---: | --- |
| `tk14-response-contract.test.mjs` (neu) | 12 | normale JSON-Antwort; JSON mit separatem Reasoning; leeres und fehlendes `choices`; HTTP 200 ohne finalen Antworttext; Streaming mit Content-Deltas; Streaming mit separater Usage; fehlendes finales Usage-Ereignis; abgebrochener Stream; beschädigte und abgeschnittene Response; Fehler-Envelope; `finish_reason` |
| `tk14-egress-budget.test.mjs` (neu) | 7 | siehe §5.3 |
| `tk14-controlled-context-replay.test.mjs` (R11 ergänzt) | 3 | Arm ohne Antwort bricht den Lauf; Arm ohne Usage bricht den Lauf; der Arm führt den Antwortbeleg mit |

**22 der 46 Tests der drei Dateien sind R11-Tests** (12 + 7 + 3); die 24
R10-Tests der dritten Datei bleiben vollständig erhalten.

## 5. Das zentrale Egress-Budget

### 5.1 Wo die ausgehenden Requests entstehen

| Ort | Art | Interner Zustand |
| --- | --- | --- |
| `scripts/tk14-controlled-context-replay.mjs`, `replayRequest` → `transport.request` | **externer Provider-Request** | **jetzt** durch das Ledger geführt; vorher unbeschränkt |
| `scripts/tk14-controlled-context-replay.mjs`, `checkTailscaleRoute` → `tailscale status` (CLI) | Routennachweis, kein Modellaufruf | jetzt als `routeProbes` namentlich gezählt |
| `scripts/tk14-controlled-context-replay.mjs`, `prepareFromHost` → `startMock` | **Loopback-Mock** `127.0.0.1` | kein externer Request |
| `scripts/e3-preflight.mjs:985` → `fetch` | **Loopback-Mock** `127.0.0.1` | kein externer Request |
| `scripts/real-model-pilot.mjs` → `spawn(omp.exe)` | der **Host** erzeugt die Modellaufrufe selbst | **außerhalb** des R11-Geräts; siehe §5.4 |

Der R10-Einstiegspunkt hat damit **genau eine** Stelle, an der ein
externer Request entsteht.

### 5.2 Die zentrale Kontrolle

`scripts/tk14-egress-budget.mjs` (neu) ist ein **Ledger**, und es wird
**unmittelbar vor dem Socket** gefragt:

```js
const permit = budget.reserve(`replay:${String(model)}`);
if (permit.ok !== true) { /* der Transport wird nicht berührt */ }
```

| Anforderung | Umsetzung | Nachweis |
| --- | --- | --- |
| **Ohne gültige Freigabe keine externen Requests.** | `reserve()` verweigert ohne E3-Token **und** ohne menschliche Freigabe (`MCO_R11_EGRESS_NO_APPROVAL`). `replayRequest` **ohne** Budget verweigert den Request vollständig (`MCO_R10_EGRESS_BUDGET_MISSING`). | Test „without a release no permit is granted"; Test „a request without a budget is refused before the transport" |
| **Ein ausgeschöpftes Budget blockiert weitere Requests.** | Die Erlaubnis wird vor dem Request genommen; ist das Budget leer, wird sie verweigert (`MCO_R11_EGRESS_LIMIT_REACHED`) und der Socket nicht geöffnet. | Test „a budget of two blocks the third request" |
| **Die Zählung ist auch bei Fehlern und Abbrüchen nachvollziehbar.** | Die Erlaubnis wird **vor** dem Request genommen; ein Fehler, ein Timeout oder ein Abbruch löscht sie nicht. Der Ledger führt **Versuche**, nicht Erfolge. | Test „a request which fails stays on the ledger" |
| **Keine zusätzliche Probe außerhalb des genehmigten Budgets.** | Die Vorbereitung nutzt den Loopback-Mock; die Tailscale-Prüfung ist keine Modellabfrage und wird als `routeProbes` **namentlich** geführt. | `egress.routeProbes` im Artefakt |
| **Keine Umgehung durch alternative Codepfade.** | Der Gate sitzt in `replayRequest`, also in der Funktion, die den Socket erzeugt. `runReplay` ruft nichts anderes auf. | Test „a request without a budget is refused before the transport" |
| **Parallele Requests können das Budget nicht überschreiten.** | `reserve()` ist **synchron**; zwei gleichzeitige Aufrufer sehen nie denselben freien Platz. | Test „parallel requests cannot exceed the budget" (4 gleichzeitig, 2 gesendet, 2 blockiert) |

**Die Grenze ist die der Freigabe, nicht die der Kommandozeile.** Das
Budget wird als `min(declared, REPLAY_LIMITS.maxRequests)` gebildet, also
mit **2**; ein größeres `--max-requests` weitet die Freigabe nicht aus.
Beide Zahlen stehen im Artefakt (`egress.limit` und
`egress.declaredLimit`), damit die Differenz sichtbar und nicht still
ist.

### 5.3 Die fünf belegten Pfade

Die Anforderung verlangt den Nachweis für **Budget 2 → der dritte
Request wird blockiert** über den Fehler-, den Wiederholungs- und den
konkurrierenden Pfad:

| Pfad | Test | Ergebnis |
| --- | --- | --- |
| **Normal** | „a budget of two blocks the third request" | 2 Requests beim Mock, der dritte **blockiert**, `blocked: 1` |
| **Fehler** | „a request which fails stays on the ledger" | Der Fehler zählt als verbrauchter Request; der dritte wird danach blockiert |
| **Wiederholung** | „a request which fails stays on the ledger" + „a budget of two blocks the third request" | Der Replay hat **keinen** Retry-Pfad: eine Wiederholung ist ein **neuer** `replayRequest`-Aufruf und damit eine **neue** Erlaubnis, die ab dem dritten Mal verweigert wird |
| **Konkurrenz** | „parallel requests cannot exceed the budget" | 4 gleichzeitige Aufrufe: 2 gesendet, 2 blockiert |
| **Ohne Freigabe** | „without a release no permit is granted" | Keine Erlaubnis ohne Token und menschliche Freigabe |

### 5.4 Die Blocker — wo keine vollständige Durchsetzung behauptet wird

| Blocker | Sachstand |
| --- | --- |
| **Der Retry-Pfad des Hosts** | `retryProviderRequest` (`pi-ai/dist/utils/provider-retry.js:75-93`) sendet die **bereits geprüfte** Nutzlast erneut, **ohne** das Gate erneut zu durchlaufen. Das ist der in `scripts/e3-preflight.mjs` dokumentierte **RETRY_GAP**. Er betrifft den **autonomen Piloten** (`real-model-pilot.mjs`), in dem der Host die Modellaufrufe erzeugt — **nicht** den R10-Replay, dessen Transport selbst keinen Retry hat. Für den Piloten wird **keine** vollständige Durchsetzung behauptet. |
| **Out-of-band-Aufrufe** | Eine Kontrolle im Skript kann einen Aufruf **außerhalb** des Skripts nicht begrenzen. Der `GET` mit 401 und die Probe mit `max_tokens: 1` des siebten Tests waren genau solche Aufrufe. Das ist eine **Verfahrensgrenze**, keine Implementierungslücke: sie ist im R11-Bericht ausgewiesen und muss durch die Freigabedisziplin („alle Routenprüfungen laufen über den budgetierten Einstiegspunkt") getragen werden. Der R11-Einstiegspunkt bietet **keine** eigene Probe-Funktion an, weil eine zusätzliche Probe außerhalb des Budgets genau das wäre, was vermieden werden soll. |
| **Redirects** | `http.request` folgt **keinem** Redirect; ein 3xx wird als der Status berichtet, den er ist. Im R10-Transport gibt es keinen Redirect-Pfad. |
| **Fallback** | Ein Fallback bricht den Lauf ab (`PILOT_ROUTE_FALLBACK_REJECTED`); es wird kein zweiter Versuch auf einer anderen Route gemacht. |

## 6. Abnahme

| Schritt | Ergebnis |
| --- | --- |
| `npm run guard` | **PASS** — Abhängigkeitsrichtung, Toolchain (**193 Dateien**, keine API über der Node-22.23.4-Untergrenze), CI-Matrix synchron |
| `npm run verify` | **PASS** — **96 Testdateien**, **1.489 Tests**, 0 Fehler (Vorzustand: 94 Dateien, 1.467 Tests) |
| Native OMP-Hostintegration | **PASS** — `OVERALL PASS` (18/18 Checks) |
| Native Restore-Abnahme | **PASS** — **16 PASS**, 0 FAIL, 0 BLOCKED |
| R3-Offline-Abnahme | **PASS** — beide Aufgaben grün (`ok: true`), nur ein Loopback-Mock |
| R10-Replay-Tests | **PASS** — **27/27** (24 aus R10, 3 aus R11) |
| Response-Contract-Tests | **PASS** — **12/12** |
| Egress-Budget-Tests | **PASS** — **7/7** |
| Offline-Preflight gegen den echten Host | **PASS** — **9/9** Prüfungen, `providerCalls: 0` |
| **Provider-Aufrufe in R11** | **0** |

Der Offline-Preflight schrieb in ein **eigenes** Artefakt
(`artifacts/tk14-r10/r11-offline-preflight.json`); die drei Artefakte des
siebten Live-Tests sind **unverändert** erhalten.

## 7. Verbleibende Risiken

| # | Risiko | Tragweite |
| --- | --- | --- |
| R1 | **Die Ursache der fehlenden Antworten bleibt für den siebten Test unbekannt.** Sie ist es **endgültig**: die Rohdaten existieren nicht mehr. Der R11-Audit kann sie nicht rekonstruieren, nur die nächsten Läufe diagnostizierbar machen. | Für die Auswertung des siebten Tests: endgültig. Für künftige Läufe: behoben. |
| R2 | **Ein Ausgabepfad außerhalb des Skripts bleibt unbegrenzt.** Eine Shell mit `curl` oder `node -e` gegen die Route umgeht jedes Ledger. | Verfahrensrisiko. Es ist in §5.4 ausgewiesen und muss in die Freigabe jedes weiteren Laufs als Bedingung aufgenommen werden. |
| R3 | **Der Retry-Gap des autonomen Piloten besteht fort.** Der Host sendet Wiederholungen außerhalb jedes Gates. Der R11-Budget deckt **nicht** den Piloten ab. | Für den R10-Replay: nicht betroffen. Für den Piloten: unverändert, weiterhin als Lücke dokumentiert. |
| R4 | **Ein Reasoning-Modell ohne finales `content` wird über `reasoning_content` gelesen.** Das ist die gewollte Auslegung, aber sie ist eine **Auslegung**: ein Arm, dessen Antwort nur aus dem Reasoning-Feld stammt, trägt `answerSource: message.reasoning_content` und ist im Artefakt als solcher erkennbar. | Gering. Die Quelle wird berichtet, nicht verschwiegen. |
| R5 | **Die Abbruchsemantik beendet einen Lauf, der messbar gewesen wäre.** Ein Arm mit Antwort, aber ohne Usage beendet den Lauf; die Tokenvergleiche wären ohnehin unmöglich. | Gering. Der Verzicht auf einen Request ist die sparsamere Wahl. |
| R6 | **Ein Request je Arm misst keine Modellvarianz.** Der Replay bleibt das, was er ist: eine Messung der unmittelbaren Wirkung, kein Benchmark. | Unverändert aus R10. |

## 8. GO/NO-GO für einen weiteren kontrollierten Live-Test

### 8.1 GO — unter Bedingungen

Das Instrument ist jetzt in der Lage, eine fehlende Antwort zu
**benennen** (Form des Bodies, `finish_reason`, Usage-Anwesenheit,
Content-Type, Bytezahl, Hash) statt sie als „leer" zu melden, und es
führt ein **Ledger** über jeden ausgehenden Request, das einen dritten
Request blockiert.

**Bedingungen des Laufs:**

| # | Bedingung |
| --- | --- |
| 1 | **Genau ein** A/B-Paar, **zwei** Requests, **über den R10-Einstiegspunkt**. Der Ledger begrenzt den Lauf auf zwei; ein dritter Request wird blockiert und protokolliert. |
| 2 | **Keine** freie Probe, **kein** `curl`, **kein** `node -e` gegen die Route. Jede Routenprüfung läuft über den budgetierten Einstiegspunkt (R2). |
| 3 | Der Key `MANIFEST_API_KEY` **nur** in der Umgebung, **nie** in einer Datei. |
| 4 | **Keine** neue Kompressionsstrategie, **keine** Änderung am globalen OMP-Host, **keine** Installation. |
| 5 | **Unverändert** bleiben E1, E2 und E4–E8 **nicht erteilt**; die siebte Freigabe wird durch diese nicht erweitert. |
| 6 | **Kein** Push, **kein** Merge, **keine** GitHub Actions. |
| 7 | Der Lauf endet nach dem **einen** Paar. Endet er früher, weil ein Arm keine Antwort oder keine Usage lieferte, ist das ein **Ergebnis** und kein Fehler des Laufs: der Lauf endet dann nach **einem** Request, und das Artefakt nennt den Grund. |

### 8.2 Was der nächste Lauf zusätzlich liefert

| Frage | Wie sie beantwortet wird |
| --- | --- |
| Warum blieb die Antwort leer? | `arms.*.response`: `kind`, `outcome`, `code`, `reason`, `finishReason`, `choices`, `usagePresent`, `contentType`, `bodyBytes`, `bodySha256`, `diagnostics` |
| Waren die beiden Arme auf derselben Route? | `arms.*.route.detail` — jetzt einschließlich `responseMode` und `outputModality` |
| Wie viele Requests gingen wirklich hinaus? | `egress.requests`, `egress.attempts[]`, `egress.blocked`, `egress.routeProbes` |
| Wurde das Budget jemals verletzt? | `egress.limitReached` und die Liste der blockierten Versuche |

### 8.3 NO-GO für

- einen **dritten** Request im selben Lauf — der Ledger würde ihn
  blockieren, und die Freigabe deckt ihn nicht;
- eine **Aussage über die Tokenwirkung**, solange ein Arm keine Usage
  liefert: die Zahlen bleiben UNKNOWN;
- eine **Kostenaussage** (`FLAT_RATE_GAP`, E1 nicht erteilt);
- eine **Aussage über autonome Agentenläufe** — der Replay isoliert die
  Kompression, er misst den Agenten nicht.

---

**Kein Push, kein Merge, keine GitHub Actions, keine Installation, keine
Provider-Aufrufe, keine neue E3-Freigabe.** Der Stand ist lokal
committet.
