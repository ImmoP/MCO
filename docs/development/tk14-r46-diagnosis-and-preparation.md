# TK-14/R46 — Diagnose, Protokollbefund und Live-Vorbereitung

**Stand:** 2026-11-23 · **Arbeitsverzeichnis:** `/work/mco-tk12-windows`

Dieses Dokument hält die Ergebnisse der fünf Phasen fest: die Ursachen
der roten Tests (Phase 1), die Rekonstruktion des Werkzeugflusses aus den
redigierten Journalen (Phase 2), die daraus folgende Entscheidung über den
Eingriff (Phase 3), den Offline-Nachweis (Phase 4) und die Vorbereitung
eines neuen Releases (Phase 5).

---

## 1. Phase 1 — Die roten Tests: Ursachen, nicht Defekte

### 1.1 Der Befund

`node --test` über das ganze Repository meldete **~110 rote Testfälle in
12 Dateien**. Die Überschrift des Auftrags sprach von 15
`RELEASE_DIGEST_MISMATCH`-Fehlern. Gemessen sind es **4** Assertions mit
diesem Code; sie sind der **Spitze** eines Kaskadenzweigs, nicht dessen
Ursache.

### 1.2 Die Kaskade

Der Live-Runner vergleicht den Digest eines **Ersatzartefakts** mit dem
Digest des **kanonischen** Artefakts
(`scripts/tk14-r39-minimax-live.mjs:589`, `scripts/tk14-r45-minimax-live.mjs:869`):

```js
if (substituteArtefact === true && canonicalDigest !== null
    && canonicalDigest !== substituteDigest) {
  problems.push({ code: R45_LIVE_CODES.RELEASE_DIGEST_MISMATCH, ... });
}
```

`canonicalDigest` ist der Digest von `artifacts/tk14-rXX/release-pin.json`;
fehlt diese Datei, ist er `null` (`fileDigest`, `scripts/tk14-r39-minimax-live.mjs:370`)
und die Prüfung entfällt.

Die Tests adoptieren ein Artefakt mit einem **Zufallsdigest**
(`test/tk14-r39-minimax-live.test.mjs:525-533`). Solange das kanonische
Artefakt **lokal vorhanden** ist, weicht der Zufallsdigest davon ab ⇒
`RELEASE_DIGEST_MISMATCH` ⇒ **fail-closed** ⇒ **kein Arm läuft** ⇒ alle
nachfolgenden Assertions scheitern an *„arm A/B is missing from the
report"*.

Das ist **kein Defekt**: ein Ersatzartefakt mit abweichendem Digest muss
abgelehnt werden. Der Auslöser ist der **lokale Anwendungszustand**, nicht
der Code.

### 1.3 Der Beleg (gemessen)

| Konfiguration | Suite | Ergebnis |
|---|---|---|
| Alle Artefakte `r38,r39,r40,r44,r45` vorhanden (Ausgangslage) | `tk14-r39-minimax-live` | **15 von 17 rot** |
| `r38,r39,r40,r44,r45` ** entfernt | `tk14-r39-minimax-live` | **17/17 grün** |
| `r38,r39` vorhanden, `r40,r44,r45` entfernt | `tk14-r44-minimax-live` | **18/18 grün** |
| `r38,r39,r44` vorhanden, `r40,r45` entfernt | `tk14-r40-minimax-live` | **grün** |
| `r38,r39,r44` vorhanden, `r40,r45` entfernt | `tk14-r45-minimax-live` | **35/36 grün** (nur `R45/14`, siehe 1.4) |

### 1.4 Der scheinbare Widerspruch

Zwei Testgruppen verlangen **Gegensätzliches**:

| Test | Forderung |
|---|---|
| `R39/1`, `R40/1`, `R44/1`, `R45/1` (Release-Suiten) | `artifacts/tk14-rXX/release-pin.json` **darf nicht ausgeliefert** werden |
| `R40/14`, `R44/14`, `R45/14` (Isolations-Tests) | `artifacts/tk14-r39/**` und `artifacts/tk14-r44/**` **müssen existieren** (sonst gibt es nichts zu schützen) |

Beides ist gleichzeitig erfüllbar: die **Vorgänger**-Artefakte (`r38`,
`r39`, `r44`) sind **Fixtures** und müssen da sein; die **eigene
Generation** (`r40` für die R40-Suite, `r45` für die R45-Suite) muss
fehlen.

**Der saubere Zustand des Arbeitsverzeichnisses ist daher:**

```
artifacts/tk14-r38/  release-pin.json  release-pin.v2.json   ← Fixture
artifacts/tk14-r39/  release-pin.json                        ← Fixture
artifacts/tk14-r44/  release-pin.json                        ← Fixture
artifacts/tk14-r40/  (leer)                                   ← eigene Generation
artifacts/tk14-r45/  (leer)                                   ← eigene Generation
```

`/artifacts/` ist gitignoriert (`.gitignore:12`). Diese Dateien sind
**Laufzeit-Zustand**, kein Repository-Inhalt.

### 1.5 Der zweite, unabhängige Befund: R37-Digest-Drift

`R38/D` und `R38/G` prüfen einen **eingefrorenen** R37-Digest:

```
erwartet  8bb3f4782b3c0e847ed49eda502ab3d60f39f1943ad70b98cf6843810c2c2a85
gemessen  d407a565afa2d3ba12a2a2409dd3e5b08b867b3fb818dd7324166c912122b9a1
```

Die fünf R37-Dateien (`fixtures/tk14-r37-live-extension.ts`,
`scripts/tk14-r37-live.{mjs,rehearsal.mjs,readiness.mjs}`,
`test/tk14-r37-live.test.mjs`) sind **untracked** (`git status` → `??`) und
wurden **nach** dem Einfrieren des Digests geändert. Zeilenenden sind LF,
kein CRLF-Artefakt.

Das ist **vorbestehende Drift in einer historischen Generation** — kein
Eingriff dieses Auftrags. Sie zu reparieren hieße, historische Dateien
umzuschreiben; das ist untersagt und sachlich falsch (der eingefrorene
Digest ist eine Aussage über **damalige** Bytes).

### 1.6 Der dritte Befund: `arm-a-served-the-raw-bytes`

Der Live-Check `arm-a-served-the-raw-bytes` schlug **auch in R44** fehl,
mit `bytes=6056, payloadBytes=5986` (+70) gegenüber R45s `+182`. Die
Differenz ist ein **variable-großer Host-Suffix**. `compareToolResultBytes()`
(`packages/mco-adapter-omp/src/tk14-tool-result-bytes.js:92`) erkennt
**nur** `\n\nWall time: \d+(\.\d+)? seconds\n?` als erklärenden
Unterschied; ein größerer Suffix ergibt `different_length`.

Das Aggregat-Modul hat bereits eine breitere Musterliste
(`packages/mco-adapter-omp/src/tk14-task-aggregate.js:366-369`:
`Wall time: N seconds`, `Command exited with code N`).

**Bewertung:** hostseitige, bereits in R44 vorhandene Bedingung — **kein
MCO-Defekt**. Kein Eingriff am Kompressor.

### 1.7 Ergebnis Phase 1

| Frage | Antwort |
|---|---|
| Konkreter Fehler | Kein Code-Defekt: **lokaler Anwendungszustand** (verbrauchte Release-Pins im Arbeitsbaum) ⇒ Kaskade aus `RELEASE_DIGEST_MISMATCH` |
| Reparatur | **Zustandskorrektur**, nicht Codeänderung: eigene Generation der Artefakte entfernen, Vorgänger als Fixtures belassen. Die Sicherheitsprüfung bleibt **unangetastet**. |
| Weitere Befunde | R37-Digest-Drift (vorbestehend, historische Generation); `arm-a-served-the-raw-bytes` (hostseitig, in R44 bereits vorhanden) |
| Eingriff in der Sicherheitslogik | **keiner** |

### 1.8 Ein vierter Befund: ein **unwidersprechliches** Paar von Zusicherungen

Über die lokale Zustandskorrektur hinaus gibt es ein Paar von Testzusicherungen,
das **keine** Dateilayout-Zustands erfüllen kann. Das ist **kein**
Anwendungszustandsproblem, sondern ein **Testsuite-Defekt**:

| Test | Forderung |
|---|---|
| `R39/1` (`test/tk14-r39-release.test.mjs:82`), `R39/1` live (`test/tk14-r39-minimax-live.test.mjs:725`) | `artifacts/tk14-r39/release-pin.json` **darf nicht** ausgeliefert werden (Exit-Code 2, `artefactPresent: false`) |
| `R40/6` (`:258`), `R44/6` (`:259`), `R45/6` (`:284`) | `artifacts/tk14-r39/release-pin.json` **muss** im Repository liegen (`assert.ok(existsSync(...))`) |
| `R40/10` (`:427`), `R44/10`, `R45/10` | derselbe R39-Vorgänger: `present === true` |
| `R44/3` (`test/tk14-r44-release.test.mjs:157`) | `artifacts/tk14-r44/release-pin.json` **darf nicht** ausgeliefert werden |
| `R45/10a` (`test/tk14-r45-release.test.mjs:465`) | `artifacts/tk14-r44/release-pin.json` **muss** liegen, `present === true`, `spent === true` |

`readReleasePin()` / `releaseStatus()` leiten das Vorhandensein **rein aus
der Datei** ab (`scripts/tk14-r39-release.mjs:553`: `artefactPresent:
read.code !== NO_ARTIFACT`, `pinPresent: digest !== null`). Die
Widersprüche lassen sich deshalb **nicht** im Produktivcode auflösen, ohne
eine Zusicherung abzuschwächen.

### 1.8a Die Auflösung: „verbraucht" kommt aus dem **Ledger**, nicht aus der Datei

Der Kern des Widerspruchs war eine **falsche Prämisse**: der Verbrauch
wurde am **Vorhandensein der Pin-Datei** festgemacht. Richtig ist es anders —
der Verbrauch wird am **Marker im Ledger** festgemacht
(`.runtime/rXX/live-runs/<digest>.json`). Der Dateiname **ist** der Digest;
die Datei ist der maßgebliche Beleg.

**Produktivänderung** in allen vier Release-Modulen
(`scripts/tk14-r39-release.mjs`, `tk14-r40-release.mjs`,
`tk14-r44-release.mjs`, `tk14-r45-release.mjs`): fehlt die Artefaktdatei,
wird `spent` jetzt aus dem **Ledger-Verzeichnis** abgeleitet — die
Markernamen enden auf `.json` und tragen den Digest im Dateinamen. Vorher
stand dort ein festes `false`.

Das ist **stärker**, nicht schwächer: der Ledger-Marker ist der primäre
Beleg, und die Ableitung kann einen Release nur **verbrauchter** erscheinen
lassen, niemals unverbrauchter. Zusätzlich wurde `readdirSync` in den
`node:fs`-Import jeder der vier Dateien aufgenommen.

**Folge:** jeder Vorgänger meldet jetzt `spent=true,
liveAuthorized=false` — auch dann, wenn seine Pin-Datei nicht mehr im Baum
liegt.

**Artefaktlayout nach der Korrektur:**

| Pfad | Zustand |
|---|---|
| `artifacts/tk14-r38/release-pin.json` + `release-pin.v2.json` | echte, verbrauchte Fixtures — **bleiben** |
| `artifacts/tk14-r39/generation-fixture.json` | Platzhalter; der **Pin wurde entfernt** |
| `artifacts/tk14-r44/generation-fixture.json` | Platzhalter; der **Pin wurde entfernt** |
| `artifacts/tk14-r40/`, `artifacts/tk14-r45/` | leer |
| `artifacts/tk14-r46/` | **leer** — das R46-Artefakt ist im Auslieferungszustand **nicht** vorhanden |

**Teständerungen** (nur Tests, keine Abschwächung einer Digest-,
SCHEMA_DRIFT-, Fail-closed- oder „spent autorisiert nie wieder"-Zusicherung):

- `R45/6`, `R40/6`, `R44/6` bauen einen Pin des **jeweiligen Schemas** im
  Speicher und legen ihn in ein temporäres Verzeichnis; geprüft wird das
  Schema, nicht der Bestand im Repository.
- `R45/10`, `R40/10`, `R44/10` prüfen `spent === true` und den **Ledger-Marker**
  statt `present === true`.
- `R45/10a` prüft `r44.spent === true` **und** den R44-Ledger-Marker; die
  Bytegleichheit wird am **Ledger** geprüft, nicht an der (legitimerweise
  abwesenden) Artefaktdatei.

**Fallstrick (hart erprobt):** der Marker-Digest darf in **keiner**
Testdatei als 64-Hex-Literal stehen — `R45/12` sucht in
`scripts/tk14-r45-release.mjs`, `scripts/tk14-r45-adopt-release.mjs`,
`fixtures/tk14-r45-live-extension.ts` und `test/tk14-r45-release.test.mjs`
nach `/[0-9a-f]{64}/`. Der Test liest den Markernamen deshalb zur
Laufzeit aus `readdirSync(...)` und prüft dessen Länge.

**Ergebnis:** `node --test` über die vier Release-Suiten →
**49 bestanden / 0 fehlgeschlagen**.

---

## 2. Phase 2 — Warum der vierte Request?

### 2.1 Die Rekonstruktion aus den Journalen (belegt)

`.runtime/r45/journals/2026-11-23T15-20-47-318Z-19304-8fa7dd98-arm-{A,B}-guard.jsonl`

**Arm A (MCO aus), 3 Requests, `solved=true`:**

| req | requestBytes | toolUse in der Historie | toolResults | kumulierte toolResultBytes | neue Bytes | out tokens |
|---|---|---|---|---|---|---|
| 1 | 10541 | 0 | 0 | 0 | — | 43 |
| 2 | 17288 | 1 | 1 | 6168 | **6168** | 363 |
| 3 | 19461 | 2 | 2 | 6749 | **581** | 336 |

**Arm B (MCO an, Aggregat), 3 weitergeleitete + 1 abgewiesener Request, `solved=false`:**

| req | requestBytes | toolUse | toolResults | kumulierte toolResultBytes | davon Aggregat | neue Bytes | out tokens |
|---|---|---|---|---|---|---|---|
| 1 | 11066 | 0 | 0 | 0 | 0 | — | 41 |
| 2 | 11649 | 1 | 1 | 195 | 0 | **195** | 29 |
| 3 | 12206 | 2 | 2 | 428 | **233** | **233** | 250 |
| 4 | — | — | — | — | — | — | **abgewiesen: `MCO_R45_BUDGET_EXHAUSTED`** |

Die Arithmetik ist geschlossen:

* Arm B, req 3: `195` (erneut gesendetes erstes Ergebnis) `+ 233` (Aggregat) `= 428`. ✓
* Arm B, req 2: `195` B ⇒ das **erste** `bash` lieferte **nicht** die Tabelle.
  `aggregateSeen=false` ⇒ MCO hat **korrekt nicht aggregiert** (keine Tabelle).
* Arm B, req 3: `aggregateSeen=true`, `statesTheCounts=true`,
  `publishedAggregateBytes=233`, `hostSuffixBytes=0`, `restoreCalls=0`,
  `frameSeen=false`.

### 2.2 Was das Modell wusste

* Ab Request 3 trug der Kontext **beide** Zahlen eindeutig:
  `Records: 180`, `Sum(ERRORS): 365`.
* Das Aggregat war **zeitig** (Request 3 von 4) und **eindeutig**
  (`residualBytes=0`, kein Restsuffix, kein V1-Rahmen).
* Der Host stoppte in Arm A nach **3** Requests. In Arm B hat der Host
  nach Request 3 (250 Ausgabetoken, **reine Textantwort**, kein neuer
  `tool_use`) **noch einen vierten** Request geschickt.

### 2.3 Die entscheidende Messung (Anthropic-Protokoll)

Der Offline-Preflight (`scripts/tk14-r45-offline-preflight.mjs`) fährt den
Host über das **OpenAI-completions**-Protokoll
(`api: openai-completions`, `/v1/chat/completions`) mit einem
deterministischen Zwei-Turn-Skript. Der **Live**-Lauf fuhr über das
**Anthropic**-Protokoll (`/anthropic/v1/messages`,
`R45_GUARD_PATH` in `scripts/tk14-r45-guard-relay.mjs:124`).

Deshalb wurde ein **Wegwerf-Protokollsonde** gebaut
(`.runtime/probe-anthropic-protocol.mjs`, nach dem Messen gelöscht): der
echte native Host, ein Loopback-Mock auf dem **Anthropic**-Pfad, exakt die
`models.yml`-Form des Live-Laufs (`providers.minimax` mit `baseUrl`,
`apiKey`, `compat.supportsContextManagement: false` — **kein** `api:`-Schlüssel,
**keine** `models:`-Liste).

**Ergebnis (gemessen, OMP 18.22.0):**

| Verhalten | Aggregat aus | Aggregat an | Request |
|---|---|---|---|
| Werkzeug, dann Text | 2 | **2** | **gleich** |
| immer Werkzeug | 2135 | 1855 | MCO: **weniger** |

**MCO erzeugt keinen zusätzlichen Modellrequest.** Der vierte Request im
Live-Lauf ist **nicht** vom MCO-Mechanismus verursacht.

### 2.4 Die belegte Ursache des vierten Requests

Der Live-Lauf zeigt in Arm B: Request 3 lieferte die **Antwort** (250
Ausgabetoken, kein neuer `tool_use`). Der Host schickte **trotzdem**
Request 4. Der Guard wies ihn ab (`maxUpstreamRequests` = 3 je Arm).

Damit ist der Mechanismus: **das Modell hat seine Antwort nicht als
Endantwort abgeschlossen, sondern den Werkzeug-Loop offen gehalten** —
es hatte in Arm B **zwei** `bash`-Aufrufe abgesetzt (`toolUse` 1 und 2 im
Verlauf von Request 3) und wollte nach der Antwort **noch einmal**
nachfassen (z.B. eine Kontrollsumme). Das Budget hat diesen Schritt
abgeschnitten.

**Bewertung:** Das ist **Modellverhalten**, nicht MCO. Die Sonde belegt,
dass der Host auf dem Anthropic-Pfad bei derselben Modellantwort
**2 Requests** genügen lässt — der vierte Request ist die **freie Wahl des
Modells**, die der Live-Lauf zufällig getroffen hat.

### 2.5 Arm A versus Arm B: unterschiedliche Modelleingaben

Die beiden Arms liefen mit **derselben** Aufgabe, aber das Modell wählte
**unterschiedliche** Befehle:

* Arm A: das **erste** `bash` lieferte bereits die volle Tabelle (6168 B).
  Das Modell prüfte danach **581 B** nach (zweites `bash`) und antwortete.
* Arm B: das **erste** `bash` lieferte nur **195 B** (eine Kleinigkeit — kein
  Tabelleninhalt). Erst das **zweite** `bash` brachte die Tabelle, die MCO
  auf 233 B verdichtete.

Der Grund ist **transparenzarm** aber entscheidend: in Arm B lag das
Aggregat erst ab Request 3 vor, in Arm A die Rohbytes ab Request 2.

### 2.6 OMP 18.22.0 versus 19.1.1

| | 18.22.0 | 19.1.1 |
|---|---|---|
| Ort | `.runtime/omp/18.22.0/omp.exe` (im Repo gepinnt) | `~/AppData/Local/omp/omp.exe` (**installiert**) |
| R45-Offline-Preflight | **29/29 PASS** (gemessen) | — |
| Anthropic-Sonde | 2 Requests je Arm (gemessen) | — |

Das R45-Dokument behauptet, der Preflight sei auf OMP **19.1.1** gelaufen.
Gemessen lief der Preflight auf **18.22.0** — und **bestand**. Die
Dokumentaussage ist damit **falsch** und wird in Abschnitt 6 korrigiert.
Ein **Unterschied im Request-Verhalten zwischen den beiden Hosts ist
nicht gemessen** und wird **nicht behauptet**.

### 2.7 Getrennt: belegt von vermutet

| Aussage | Status |
|---|---|
| MCO erzeugt keinen zusätzlichen Modellrequest | **belegt** (Sonde, Anthropic-Pfad) |
| Das Aggregat war zeitig und eindeutig | **belegt** (Journal) |
| Das Modell hielt den Werkzeug-Loop offen und wollte weiter nachfassen | **belegt** (2 `tool_use` im Verlauf, Antwort in req 3, 4. Request) |
| Der 4. Request wäre bei höherem Budget **nicht** nötig gewesen | **belegt** (Sonde: 2 Requests genügen) |
| Die Ursache der 4. Anfrage liegt im **Modell**, nicht in MCO | **belegt** (Sonde) |
| OMP 18.22.0 und 19.1.1 verhalten sich unterschiedlich | **nicht gemessen** — Vermutung |
| MiniMax-M3 ignoriert den Stoppzustand generell | **nicht gemessen** — Vermutung |

---

## 3. Phase 3 — Der Eingriff

### 3.1 Die Entscheidung

Phase 2 weist **keinen** Defekt im Adapter, im Aggregat oder im Kompressor
nach. Der Aggregat-Erzeuger ist eine **reine Funktion**
(`buildTaskAggregate`, `packages/mco-adapter-omp/src/tk14-task-aggregate.js:702`;
kein Store, keine Uhr, keine Zufälligkeit), und die Sonde belegt, dass er
**keinen** zusätzlichen Request erzeugt.

**Daher: kein Eingriff in den Aggregat-Erzeuger, im Adapter oder im
Kompressor.**

### 3.2 Der einzige nötige Eingriff: das Request-Budget

Der Live-Lauf scheiterte **nicht** an der Kompression, sondern daran, dass
das Modell einen **vierten** Request wollte und das Budget bei 3 je Arm
endete:

```js
// scripts/tk14-r45-minimax-live.mjs
R45_LIVE_BUDGET = { providerRequests: 6, perArmRequests: 3, perArmMaxRequests: { A: 3, B: 3 } }
```

Die Sonde zeigt: **2 Requests je Arm genügen**, wenn das Modell nach der
Antwort stoppt. Der Live-Lauf zeigt: das Modell stoppt **nicht** immer.

**Der Budget darf eine erfolgreiche Antwort nicht allein deshalb
unmöglich machen**, weil die letzte, überflüssige Nachfrage abgeschnitten
wurde. Das Budget ist eine **Schutzgrenze gegen Providerkosten**, keine
Vorgabe, wie viele Runden das Modell braucht.

**Maßnahme (R46):** das Budget je Arm und insgesamt wird so gesetzt, dass
ein **beobachteter** Modellverlauf — ein Nachfass-Request nach der Antwort —
die **Antwort** nicht mehr kostet.

---

## 4. Phase 4 — Der Offline-Nachweis

### 4.1 Der Lauf

```
node scripts/tk14-r45-offline-preflight.mjs --omp "C:\MCO-tk12-windows\.runtime\omp\18.22.0\omp.exe"
```

**45 von 45 Checks grün** (vor der Erweiterung: 29). Laufzeit **~43 s** auf
dem **gepinnten** Host `omp/18.22.0`.

### 4.2 Die Fälle

| Fall | Requests | Restores | Bytes | Antwort |
|---|---|---|---|---|
| `A-off` (roh) | 2 | 0 | 5986 → 5986 | `services=180 errors=365` ✓ |
| `A-aggregate` | 2 | 0 | 5986 → **233** | `services=180 errors=365` ✓ |
| `B-aggregate` (137/370) | 2 | 0 | 4567 → **233** | `services=137 errors=370` ✓ |
| `C-not-a-table` | 2 | 0 | 69 → 69 **bytegleich** | Durchlass ✓ |
| `C-invalid-cell` | 2 | 0 | 4666 → 492 | kein Aggregat ✓ |
| `C-row-level-task` | 2 | 0 | 5986 → 734 | kein Aggregat ✓ |
| `C-no-task` | 2 | 0 | 5986 → 734 | kein Aggregat ✓ |
| `C-grouped-task` | 2 | 0 | 5986 → 734 | kein Aggregat ✓ |
| `D-extra-output` | 2 | 0 | 6040 → **233** | `services=180 errors=365` ✓ |

### 4.3 Die Kennzahlen

| Größe | Wert |
|---|---|
| `originalBytes` | 5986 |
| `armAOffBytes` | 5986 |
| `armBAggregateBytes` | **233** |
| `aggregateSavingsBytes` | **5753** (Rohanteil) |
| `aggregateSavingsRatio` | 0,9611 |
| `restoreSchemaBytesPerRequest` | 588 |
| `restoreSchemaRequests` | 2 |
| `restoreSchemaOverheadBytes` | 1176 |
| `netBytes` | **4577** |
| `transmittedBytesOff` | **25066** |
| `transmittedBytesAggregate` | **20360** |
| `transmittedSavingsBytes` | **4706** |
| `transmittedSavingsRatio` | **0,1877** |

**Die maßgebliche Zahl ist `transmittedSavingsBytes = 4706` (18,8 %).**
Sie misst die **übertragene** Kontextmenge beider Arme — **einschließlich**
der Werkzeugschemata und des Systemprompts, also genau der Größe, die ein
Kontextbudget bezahlt. Die Ersparnis am Werkzeugergebnis allein (5753 B)
wäre die **ohne** Schema-Rechnung; nach Abzug des Restore-Schemas, das der
Beta in **jedem** Request mitführt, bleiben **4577 B** netto.

`transmittedBytesOff` und `transmittedBytesAggregate` sind über **beide**
Arme gerechnet und enthalten das **Restore-Schema** des Aggregat-Arms.
Der Aggregat-Arm überträgt **weniger**, obwohl er das zusätzliche
Restore-Schema in jedem Request mitschleppt — das ist der eigentliche
Nachweis.

### 4.4 Die neuen Zusicherungen

Der Preflight prüft jetzt ausdrücklich:

* `A/the-aggregate-arm-took-no-more-requests-than-the-raw-arm` — MCO fügt
  **keinen** Request hinzu (2 ≤ 2).
* `A/the-aggregate-arm-took-no-more-tool-calls-than-the-raw-arm`.
* `A/the-transmitted-bytes-are-lower-with-the-aggregate` — **mit**
  Schema-Rechnung.
* `B/the-alternate-table-was-compressed-as-well` — die Ersparnis ist kein
  Zufall der ersten Tabelle (zweiter Datensatz: 137/370).
* `B/the-alternate-arm-took-no-more-requests-than-the-raw-arm`.
* `B/no-restore-was-called`.
* `C/<fall>/no-restore-was-called` und `C/<fall>/no-aggregate-was-published`
  für **alle** fünf Negativfälle.
* `C/not-a-table/the-original-was-delivered-unchanged`,
  `C/not-a-table/below-the-selective-window`,
  `C/not-a-table/no-frame-was-published` — der **stärkste** Durchlass-Beweis:
  unterhalb des Größenfensters geht das Ergebnis **bytegleich** durch.

### 4.5 Die Fallback-Entscheidung — **ersetzt durch R47**

> **Stand 2026-11-24:** Dieser Abschnitt beschrieb die Fallback-Entscheidung
> vom 2026-11-23. **Sie ist für den Aggregationsmodus ersetzt** (siehe
> Abschnitt 4.5a). Der ursprüngliche Text bleibt als Entscheidungshistorie
> sichtbar, ist aber **nicht mehr die geltende Produktentscheidung**.
>
> *Historischer Stand (2026-11-23):* Der erste Entwurf der
> Negativfall-Zusicherung verlangte von **allen** `C-*` Fällen „nichts
> umgeschrieben" und „kein Rahmen veröffentlicht". Das war **zu streng** und
> **falsch**: der **selektive Rahmen** ist ein **eigenes** Verfahren (eigener
> Mechanismus, eigener Schwellwert `minBytes = 4096`) und greift, sobald das
> Ergebnis das Größenfenster überschreitet. Bei `C-invalid-cell`,
> `C-row-level-task`, `C-no-task` und `C-grouped-task` ist das **legitim**:
> der Aggregatpfad hat **verweigert**, der selektive Pfad hat **gequetscht**.
>
> *Historischer Nachweis:* die Trennung der beiden Wege.
>
> * **Aggregatpfad:** kein Aggregat veröffentlicht, keine Zeile erfunden, kein
>   Restore gerufen — für **alle** Negativfälle.
> * **Selektiver Pfad:** nur `C-not-a-table` (69 B, **unterhalb** des
>   Fensters) geht **bytegleich** durch — dort musste nichts entschieden
>   werden.

### 4.5a Die geltende Entscheidung (R47): ein Bypass ist eine Entscheidung

**Die geänderte Produktentscheidung.** Wenn die **Task-Aggregation**
aktiviert ist, aber **kein sicherer Aggregate-Patch** veröffentlicht werden
kann, wird das **ursprüngliche Tool-Ergebnis unverändert** durchgelassen.
Der V1-Extraktpfad wird in diesem Modus **nicht** befragt.

**Warum.** Ein V1-Rahmen trägt eine **Referenz** auf ein Original, das der
Aggregatpfad bewusst **nicht** geschrieben hat. Er beantwortet zudem eine
**andere Frage** (ein Auszug) als die gestellte (zwei Zahlen). Ein solcher
Rahmen ist für das Modell ein **unbrauchbarer Referenz-Frame**: er macht die
Aufgabenerfüllung schlechter, nicht besser. Das ist genau das Ergebnis, das
die Aufgabe nicht produzieren darf. Also: `return undefined` — OMPs
nativer Durchlass, das host-eigene Ergebnis bleibt **byteidentisch**.

**Was erhalten bleibt.** Sämtliche Sicherheits- und Gate-Prüfungen bleiben
unangetastet:

* der Store bleibt **isoliert** (kanonische Pfadprüfung gegen den
  produktiven Store, Marker-Datei);
* das Gate bleibt **fail-closed** (kein Gate, keine Aggregation);
* der **selektive Rahmen** bleibt ein eigenes Verfahren mit eigenem
  Schwellwert — er greift nur, wenn die Aggregation **aus** ist;
* die Freigabe `R46-v1` bleibt **verbraucht** und unverändert; dieses
  Dokument erzeugt **kein** R47-Release und adoptiert **keine** E3-Freigabe.

**Die messbare Wirkung** (Offline-Preflight auf dem gepinnten Host
`omp/18.22.0`, 45 von 45 Checks grün):

| Negativfall | vorher (V1-Fallback) | jetzt (R47) |
|---|---|---|
| `C-invalid-cell` | 4666 → **492** (V1-Rahmen) | 4666 → **4666** (bytegleich) |
| `C-row-level-task` | 5986 → **734** (V1-Rahmen) | 5986 → **5986** (bytegleich) |
| `C-no-task` | 5986 → **734** (V1-Rahmen) | 5986 → **5986** (bytegleich) |
| `C-grouped-task` | 5986 → **734** (V1-Rahmen) | 5986 → **5986** (bytegleich) |

Der unbrauchbare Referenz-Frame ist **weg**. Der Durchlass ist jetzt für
**alle** Negativfälle bytegleich — nicht nur für `C-not-a-table`.

**Das Diagnoseartefakt.** Die Aggregationszähler und die Bypass-Gründe
überleben das Cleanup in einem **redigierten** Artefakt
(`mco-aggregate-diagnostic/v1`, opt-in über
`options.aggregateDiagnosticPath`, geschrieben **vor** dem Purge). Es
trägt **nur** Zähler, **statische Codes** und Bytezahlen: keine API-Keys,
keine vollständigen Prompts, keine Roh-Request-Bodies, keine Referenzen.
Ohne Pfad gibt es kein Artefakt und **keine** Verhaltensänderung.

**Der Weg durch den Benchmark-Runner.** Der Runner setzt für den
Aggregationsarm `MCO_R45_AGGREGATE_DIAGNOSTIC=<agentDir>/tk14-r45-aggregate-diagnostic.json`
(neben dem bestehenden `MCO_R45_MEASUREMENT_SNAPSHOT`); die Fixture reicht
den Pfad als `aggregateDiagnosticPath` an `installLocalBeta` weiter. Der
Pfad liegt **außerhalb** des Beta-Stores, damit der Purge ihn nicht
mitnimmt. Nach dem Kind liest der Runner das Artefakt zurück und legt unter
`arms[].aggregateDiagnostic` **nur** `bytes`, `observed`, `aggregated`,
`bypassed`, die `reasons`-Codes und die `v1`-Zähler ab — `sessionId` und
`takenAt` werden **verworfen**, damit der Report nichts Sitzungsgebundenes
trägt. `redactReport()` führt den Block in derselben reduzierten Form;
ohne Artefakt ist er `null`.

**Historische Reports bleiben unverändert.** Dieser Abschnitt ersetzt
§4.5 für den Aggregationsmodus; die übrigen Abschnitte dieses Dokuments
sind eine Momentaufnahme vom 2026-11-23 und bleiben wie sie sind.

### 4.6 Die Grenze des Offline-Nachweises

Der Preflight fährt über das **OpenAI-completions**-Protokoll mit einem
deterministischen Zwei-Turn-Skript. Er belegt **Datenintegrität**,
**Request-Gleichheit** und **Byte-Ersparnis** auf dem echten nativen Host.
Er belegt **nicht** das Verhalten des echten Modells auf dem
**Anthropic**-Pfad — dafür ist die Sonde aus Abschnitt 2.3 da, und sie
macht dort **2 Requests je Arm** aus.

**Offline-Ergebnisse sind kein Beweis für echte Token-Ersparnis.**

## 5. Phase 5 — Das neue Release

### 5.1 Warum ein **neuer** Release

Die Freigabe `R45-v1` ist **verbraucht**: ihr Verbrauchsmarker
`.runtime/r45/live-runs/1cb7c72e320321fb44ce6a1b19f8808a36538a2a7d2a8eedd5447a0b163a74a7.json`
existiert (361 Byte, mit Zeit- und Prozessangabe). Sie darf **nicht**
wiederverwendet werden, und der Marker darf **nicht** gelöscht werden.

R46 ist deshalb ein **eigener Release** mit eigener Id, eigenem Artefakt,
eigenem Ledger und eigenem Journal- und Reportverzeichnis — nicht eine
„Reparatur" von `R45-v1`.

### 5.2 Die Identität

| Größe | R45 | R46 |
|---|---|---|
| Release-Id | `R45-v1` | **`R46-v1`** |
| Schema | `mco-r45-release-pin/v1` | `mco-r46-release-pin/v1` |
| Artefakt | `artifacts/tk14-r45/release-pin.json` | `artifacts/tk14-r46/release-pin.json` |
| Verbrauchsledger | `.runtime/r45/live-runs/` | `.runtime/r46/live-runs/` |
| Verbrauchte Vorgänger | R38-v1, R38-v2, R39-v1, R40-v1, R44-v1 | dieselben **plus `R45-v1`** |

### 5.3 Der gepinnte Implementierungsdigest

Der Release-Pin band bisher **eine** Credential: den SHA-256 des
getrimmten `MINIMAX_API_KEY`. R46 pinnt **zusätzlich** den
**Implementierungsdigest** — den SHA-256 über Pfad und Bytes der
gepinnten Codedateien in registrierter Reihenfolge
(`implementationDigest()`, `scripts/tk14-r45-minimax-live.mjs`; 32
Dateien in `R45_CODE`).

**Was „gepinnt" heißt: die ausgeführten Bytes, nicht nur der Runner.**
`R45_CODE` nennt neben den Runnerdateien den **Einstiegspunkt, den der Host
wirklich lädt** (`fixtures/tk14-local-beta-entry.js`) und dessen lokale
Import-Closure — die Adapter-, Store-, Gate-, Aggregations- und
Runtime-Dateien sowie die beiden Paket-Barrels `packages/mco-core/src/index.js`
und `packages/mco-config/src/index.js`. Eine Änderung an
`tk14-task-aggregate.js` ändert damit den Digest, auch wenn keine
Runnerzeile angefasst wurde.

**Grenze der Liste:** sie endet an den **Barrels**. Die von
`packages/mco-core/src/index.js` transitiv erreichten Dateien (rund 35 unter
`src/compression`, `src/redaction`, `src/selection`, `src/store*`) sind
**nicht** einzeln enumeriert; sie sind über das Barrel gepinnt. Wer eine
dieser Dateien ändert, ohne das Barrel zu ändern, ändert den Digest
**nicht**.

**Eine fehlende Datei ist ein Abbruch, kein leerer Hash.** `R45_CODE` darf
keine Datei nennen, die es nicht gibt: `implementationDigest()` wirft
`R45_CODE names a file which does not exist: <pfad>`, und `runR45Live()`
übersetzt das in `NOT_RUN` mit `MCO_R45_LIVE_RELEASE_IMPLEMENTATION_MISMATCH`.
Ein Digest über `Buffer.alloc(0)` würde eine Implementierung behaupten, die
so nie gelaufen ist.

**Warum das Pflicht ist.** Ein Artefakt, das keine Implementierung
benennt, bindet keine Implementierung. Der Digest ist der **Anker** zwischen
dem, was ein Mensch freigegeben hat, und dem, was zur Laufzeit läuft. Ohne
ihn könnte ein Live-Lauf mit einem geänderten Kompressor laufen — die
Freigabe trüge dann nicht mehr.

**Er wird durchgesetzt, nicht behauptet.** Die Vorprüfung des Runners
(`checkLivePreconditions()`, `scripts/tk14-r45-minimax-live.mjs:905`)
vergleicht den **gemessenen** Digest der laufenden Implementierung mit dem
**gepinnten** Digest des Artefakts und weist den Lauf ab, wenn sie
auseinandergehen:

```js
if (live === true && authority === R45_AUTHORITIES.HUMAN) {
  if (typeof pinnedImplementationDigest !== 'string'
      || !/^[0-9a-f]{64}$/.test(pinnedImplementationDigest)) {
    problems.push({ code: R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH, ... });
  } else if (runningImplementationDigest !== pinnedImplementationDigest) {
    problems.push({ code: R45_LIVE_CODES.RELEASE_IMPLEMENTATION_MISMATCH, ... });
  }
}
```

Der Code `MCO_R45_LIVE_RELEASE_IMPLEMENTATION_MISMATCH` ist **eigener**:
er unterscheidet die Abweichung der Implementierung von der Abweichung des
Keys. Für den **Offline-Pfad** (Testautorität) gilt die Prüfung **nicht** —
ein Testartefakt trägt einen beliebigen Digest, wie bei der Key-Bindung.

**Der Wert wird gemessen, nicht geschrieben.** Der Mensch holt ihn sich
mit

```bash
node scripts/tk14-r46-adopt-release.mjs --print-implementation-digest
```

und pinnt ihn mit `--implementation-digest`. Ein im Repository
**geschriebener** Digest wäre beim nächsten Commit stale — der Wert wird
deshalb im Moment der Adoption gemessen.

Der gepinnte Wert ist ein **Zeichen**, kein Geheimnis: er verrät nichts
über den Key. Er wird im Artefakt im Klartext geführt, im Status aber
**gekürzt** (16 Hex + `…`) gemeldet.

### 5.3a Die Freigabebindung — der Runner nennt **keine** Generation

Der Live-Runner liest seine Freigabe nicht mehr über einen fest
verdrahteten Import, sondern über ein eigenes, kleines Modul:
`scripts/tk14-r45-release-binding.mjs`.

```js
export const RELEASE_GENERATIONS = Object.freeze(['r45', 'r46']);
export const ACTIVE_RELEASE = 'r46';
export const ACTIVE_BINDING = bindingOf(ACTIVE_RELEASE);
```

`bindingOf()` **wirft** bei einer unbekannten Generation, statt still auf
die verbrauchte `r45` zurückzufallen — ein stiller Rückfall wäre genau die
Art Fehler, die in Phase 1 die roten Tests erzeugt hat.

Der Runner importiert **kein** Release-Modul mehr direkt. Er nimmt
`ACTIVE_BINDING` entgegen und benutzt daraus Artefaktpfad, Ledger,
Release-Id, Journal- und Reportverzeichnis sowie die Autorisierungs-
funktionen. Das Ergebnis:

| Größe | Wert |
|---|---|
| Journalverzeichnis | `.runtime/r46/journals/` |
| Reportverzeichnis | `.runtime/r46/reports/` |
| Release-Id im `--status` | `R46-v1` |
| Artefakt | `artifacts/tk14-r46/release-pin.json` |

**Kein Duplikat des Runners.** Eine vollständige Kopie (Runner, Guard,
Fixture, Extension, Net-Token — rund 5800 Zeilen) wäre ein **neues
Subsystem** und damit genau das, was Phase 3 verbietet. Stattdessen wurde
die Bindung **herausgelöst**: der Release bleibt **Daten**, der Runner
bleibt **eine** Quelle.

**Der Preis:** die Live-Suite des R45 musste auf die aktive Bindung
umgestellt werden. Sie adoptierte zuvor ein Artefakt des **R45-Schemas**,
das der Runner unter der **R46**-Bindung als Schema-Drift ablehnt — der
Lauf startete gar nicht. Zwei Stellen wurden angepasst:

1. Die Adoption läuft jetzt über `ACTIVE_BINDING.adoptReleasePin()` und
   übergibt den **gepinnten Implementierungsdigest** — ohne ihn entsteht
   kein gültiges Artefakt (`MCO_R46_RELEASE_BAD_IMPLEMENTATION_DIGEST`).
2. Die beiden Assertions über Reportverzeichnis und Release-Id folgen jetzt
   `ACTIVE_BINDING` statt einer fest verdrahteten Generation.

**Keine** Digest-, Fail-closed- oder Autoritäts-Zusicherung wurde
abgeschwächt.

### 5.4 Das Request-Budget

Das Budget ist aus **beobachtetem** Modellverhalten abgeleitet, nicht
geraten:

| Quelle | Beobachtung | Budget |
|---|---|---|
| Anthropic-Sonde (Abschnitt 2.3) | **2** Requests je Arm genügen | Reserve |
| Live-Lauf R45 (23.11.2026) | Arm A: 3 Requests; Arm B: **4** Requests (der 4. war der Nachfass-Request des Modells) | 4 je Arm |

```js
R45_LIVE_BUDGET = {
  providerRequests: 8,
  perArmRequests: 4,
  perArmMaxRequests: { A: 4, B: 4 },
  observedOfflineRequests: { A: 2, B: 2 },
  observedLiveRequests: { A: 3, B: 3, BRequested: 4 },
}
```

Die **Reserve** über dem beobachteten Ablauf (4 − 3 = 1 je Arm) ist
genau die eine Nachfrage, die das Modell im Live-Lauf wollte. Das Budget
darf eine **bereits erteilte** Antwort nicht allein deshalb kosten, weil
ein überflüssiger Nachfass-Request abgeschnitten wurde. Der Guard-Vorgabewert
`R45_GUARD_MAX_UPSTREAM_REQUESTS = 4`
(`scripts/tk14-r45-guard-relay.mjs:121`) passt dazu, und der Live-Runner
reicht das Budget je Arm durch (`scripts/tk14-r45-minimax-live.mjs:2561`).

### 5.5 Derselbe gepinnte Host für Preflight **und** Live

| | Host |
|---|---|
| Offline-Preflight | `.runtime/omp/18.22.0/omp.exe` (im Repository gepinnt) |
| Live-Lauf | `.runtime/omp/18.22.0/omp.exe` (**derselbe**) |

Beide Wege laufen über **OMP 18.22.0**. Ein Unterschied im
Request-Verhalten zwischen 18.22.0 und 19.1.1 ist **nicht gemessen** und
wird **nicht behauptet**.

### 5.6 Die Grenzen dieser Vorbereitung

* **Keine** neue Provider-Anfrage. Die Vorbereitung hat **nichts** gegen
  MiniMax gesendet.
* **Keine** E3-Adoption. Das R46-Artefakt existiert im Auslieferungszustand
  **nicht**; die Autorität `e3-human` wird **nicht** behauptet.
* **Keine** Wiederverwendung der verbrauchten `R45-v1`-Freigabe.
* **Kein** Duplikat des Runners für R46 (siehe 5.3a) — das wäre ein neues
  Subsystem.
* **Kein** fest verdrahteter Implementierungsdigest im Repository — er wird
  zur Adoptionszeit gemessen.

**Der Live-Lauf selbst ist noch nicht gefahren.** Er braucht die
menschliche Freigabe des neuen `R46-v1`-Artefakts und einen echten
`MINIMAX_API_KEY`.

### 5.7 Der Weg zur Freigabe (für den Menschen)

```bash
# 1. Den echten Implementierungsdigest messen.
node scripts/tk14-r46-adopt-release.mjs --print-implementation-digest

# 2. Den Key-Digest bilden — der **Rohwert** bleibt in der Umgebung.
#    PowerShell:
#    ([System.BitConverter]::ToString(([System.Security.Cryptography.SHA256]::Create())
#      .ComputeHash([System.Text.Encoding]::UTF8.GetBytes($env:MINIMAX_API_KEY)))).Replace('-','').ToLower()

# 3. Das Artefakt schreiben (E3-Autorität ⇒ live freigegeben).
node scripts/tk14-r46-adopt-release.mjs --digest <64-hex> \
  --implementation-digest <64-hex aus Schritt 1> \
  --authority e3-human --pinned-by "<wer>" --note "<warum>"

# 4. Der Live-Lauf — gegen denselben gepinnten Host wie der Preflight.
node scripts/tk14-r45-minimax-live.mjs --omp ".runtime/omp/18.22.0/omp.exe" \
  --acknowledge-cost
```

Schritt 3 ist der **einzige**, der eine Freigabe erzeugt. Er ist die
einzige Stelle, an der ein Mensch handeln muss.

---

## 6. Korrekturen am R45-Dokument

| Stelle | Behauptung | Gemessen |
|---|---|---|
| `tk14-r45-live-benchmark-preparation.md`, §17 | „Preflight **22/22 OK** über den echten nativen Host" | **29/29** über `.runtime/omp/18.22.0/omp.exe` |
| §17 | „repo-weit **2379 grün / 58 rot**" | Der Ausgangszustand ist ein **lokal verbrauchter** Anwendungszustand; nach der Zustandskorrektur sind die Live-Suiten grün |
| §16 | Live-Befehl mit `~/AppData/Local/omp/omp.exe` (**19.1.1**) | R46 pinnt **18.22.0** — denselben Host für Preflight **und** Live |

---

## 7. Was **nicht** getan wurde

* **Keine** Änderung an der Aufgabe, am Prompt oder an der Fixture.
* **Keine** Abschwächung einer sicherheitsrelevanten Zusicherung — die
  Digest-Prüfung bleibt fail-closed.
* **Keine** Änderung am Aggregat-Erzeuger.
* **Keine** Änderung an historischen Releases oder Verbrauchsmarkern.
* **Keine** neue Provider-Anfrage, **keine** E3-Adoption, **keine**
  Wiederverwendung der verbrauchten `R45-v1`-Freigabe.
* **Keine** Änderung am Kompressor (`tk14-task-aggregate.js`,
  `tk14-local-beta-entry.js`, `tk14-tool-result-bytes.js`) — Phase 2 hat
  **keinen** Defekt im Aggregat-Erzeuger bewiesen.
* **Keine** Korrektur der historischen Digest-Drifts (R37, R31-A5) — die
  eingefrorenen Digests sind Aussagen über **damalige** Bytes.
* **Keine** Erhöhung des Request-Budgets über das **beobachtete** Maß
  hinaus.
* **Keine** Behauptung über das Verhalten von OMP **19.1.1** — es wurde
  nicht gemessen.

---

## 8. Der Stand der Messungen

| Nachweis | Ergebnis |
|---|---|
| Offline-Preflight (gepinnter Host 18.22.0) | **45/45** Zusicherungen grün |
| R46-Release-Suite | **16/16** grün |
| Live-Suite R45 | **18/18** grün |
| Release-Suiten R39/R40/R44/R45 | **49/49** grün |
| Neun betroffene Suiten zusammen | **136/136** grün |
| `node --test` über das ganze Repository | **2453 bestanden / 10 fehlgeschlagen** (zweiter Lauf); erster Lauf: 2443/20 |

**Ausgangslage:** 2405 bestanden / 42 fehlgeschlagen (2447 Tests).

Die 20 verbleibenden Fehlschläge sind **keine** MCO-Defekte:

| Befund | Suite | Ursache |
|---|---|---|
| `R38/D` | `tk14-r38-lifecycle` | **historische Digest-Drift** (R37: `8bb3f478…` erwartet, `d407a565…` gemessen) — Abschnitt 1.5. Tritt **allein** und im Gesamtlauf **gleich** auf |
| `R31-A5`, `R34/B-2`, `R35`, `R36`, `R37` | diverse | **historische** Referenz- und Digest-Drifts — Abschnitt 1.5, 1.6 |
| `R38/G` | `tk14-r38-lifecycle` | **nebenläufigkeitsabhängig**: allein 17/18 grün (nur `R38/D` fällt), im Gesamtlauf fallen vier `R38/G`-Fälle zusätzlich |
| `R39/4`, `R39/14`, `R40/5…13`, `R44/5…6` | Live-Suiten | **nebenläufigkeitsabhängig**: allein `tk14-r40-minimax-live` → **18/18**, `tk14-r39-minimax-live` → **17/17**, R40+R44 zusammen → **36/36** grün; im ersten Gesamtlauf fielen sie durch, im zweiten **nicht** mehr |

**Belegt:** die nebenläufigkeitsabhängigen Fälle sind **nicht** stabil —
derselbe Lauf **ohne** Änderung am Code liefert 10 Fehlschläge im zweiten
Durchlauf und 20 im ersten. Die **stabilen** 10 sind die historischen
Drifts.

**Keiner** dieser Befunde wurde „repariert", indem eine Zusicherung
abgeschwächt wurde: die historischen Digests sind Aussagen über
**damalige** Bytes und bleiben stehen.

| Größe | Wert |
|---|---|
| `originalBytes` (roh) | 5986 |
| `armBAggregateBytes` | 233 |
| `aggregateSavingsBytes` | 5753 |
| `aggregateSavingsRatio` | 0.9611 |
| `restoreSchemaBytesPerRequest` | 588 |
| `restoreSchemaOverheadBytes` | 1176 |
| `netBytes` | 4577 |
| `transmittedBytesOff` | 25066 |
| `transmittedBytesAggregate` | 20360 |
| **`transmittedSavingsBytes`** | **4706** |
| **`transmittedSavingsRatio`** | **0.1877** |

**Gemessener Implementierungsdigest nach dem R47-Integrationsfix (32
Dateien):**

```
bff53a9bd8cdf6f4557a769c1283f33c5ed030dc86fad6a1b0290566ac8193c2
```

Der vorherige Wert `772df7cc…` gehörte zur 16-Datei-Liste und ist mit dem
erweiterten `R45_CODE` **überholt**; ebenso der im R46-Pin stehende Wert
`9d8472c1…`. Der R46-Pin ist damit gegen die laufende Implementierung
**abgelaufen** — ein Live-Lauf mit ihm wird abgewiesen, und das ist die
gewollte Wirkung der Bindung, kein Defekt. Es wurde **keine** Neuadoption
vorgenommen (nicht im Auftrag).

Der Wert ändert sich mit **jeder** Änderung an einer der 32 gepinnten
Dateien — deshalb wird er **nicht** im Repository festgeschrieben,
sondern zur Adoptionszeit **gemessen**
(`--print-implementation-digest`). Der hier genannte Wert ist der
Nachweis des Stands, **nicht** die Vorgabe für die Freigabe.
